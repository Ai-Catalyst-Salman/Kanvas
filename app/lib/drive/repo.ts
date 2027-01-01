import type { EditorDocument } from "../schema";
import { SCHEMA_VERSION } from "../schema";
import { parseDocument, serializeDocument } from "../io";
import { TEMPLATE_FILE_MIME, parseSavedTemplate, serializeSavedTemplate, type SavedTemplate } from "../savedTemplates";
import { DriveClient, DriveError, isSafeDriveId, qs, type DriveFile } from "./client";
import { sanitizeFilename } from "../security";
import { classifyDesignType, hasNativeMagic, nativeFileName, type DesignType, type NativeFile } from "../designType";
import {
  DESIGN_MIME,
  EXPORT_MIME,
  FOLDER_MIME,
  LEGACY_DRIVE_FOLDER_NAME,
  LEGACY_META_FOLDER_NAME,
  ROOT_FOLDER_NAME,
  SETTINGS_FILES,
  SETTINGS_MIME,
  SOURCE_FOLDER_NAME,
  SYSTEM_FOLDER_NAME,
  TEMPLATES_FOLDER_NAME,
  UPLOADS_FOLDER_NAME,
  type DriveExportKind,
  type EaselRole,
  type SettingsKey,
  kanvasViewLink,
} from "./config";

/**
 * Batch 5: Easel's Drive layout and file operations (spec batch5-google-drive §3).
 *
 *   My Drive/
 *     Kanvas/                        appProperties.easel = root
 *       <Design title>               application/vnd.easel.design+json, easel = design
 *       <Folder>/                    easel = folder (any depth)
 *       Uploads/                     easel = uploads, holds media (easel = media)
 *       .kanvas/                     easel = system
 *         brand-kits.json            easel = settings
 *         recents.json
 *         font-recents.json
 *         templates/                 easel = templates (Batch 7T, created on the first saved template)
 *           <title>.kanvas-template.json  easel = template (".easel-template.json" before Batch 36; read by role, not name)
 *
 * Kanvas finds its folders by `appProperties` first, so a folder the user renamed in Drive
 * keeps working. Batch 36: folders still called "Easel Designs" / ".easel" are renamed once to
 * "Kanvas" / ".kanvas" (best effort, same id); see `locate`.
 */

export const MAX_TITLE = 200;
export const UNTITLED = "Untitled design";

/** Drive's alias for the top of "My Drive" (used as an explicit parent). */
export const MY_DRIVE = "root";
/** Easel's internal folders: never offered as a save destination. */
const HIDDEN_ROLES = new Set(["system", "uploads", "templates", "source"]);

export const designName = (title: string) => title.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, MAX_TITLE) || UNTITLED;

export interface DesignListing {
  folders: DriveFile[];
  designs: DriveFile[];
}

export interface SaveOptions {
  fileId?: string | null;
  parentId?: string | null;
  /** PNG bytes for Drive's thumbnail (contentHints). */
  thumbnail?: Uint8Array | null;
  /** Drive file name; defaults to the document title. */
  name?: string;
}

const role = (r: EaselRole) => `appProperties has { key='easel' and value='${r}' }`;

/**
 * Batch 25: a native .pptx / .pdf copy of a design, kept next to it for Google
 * Drive (`easel = companion`, `kanvasCompanion = "true"`). Never a design in
 * Kanvas: every Kanvas listing drops it.
 */
/**
 * Batch 26: the folder a design *shows in* (the user's folder). New designs live in that folder's
 * internal `.kanvas/` sub-folder and record it in `appProperties.kanvasFolder`; older designs sit
 * directly in it (their parent).
 */
export const visibleFolderOf = (f: { parents?: string[]; appProperties?: Record<string, string> } | null | undefined): string | null => {
  const k = f?.appProperties?.kanvasFolder;
  return isSafeDriveId(k) || k === MY_DRIVE ? k : (f?.parents?.[0] ?? null);
};

export const isCompanion = (f: { appProperties?: Record<string, string> } | null | undefined) => f?.appProperties?.kanvasCompanion === "true" || f?.appProperties?.easel === "companion";
const notCompanion = <T extends { appProperties?: Record<string, string> }>(files: T[]) => files.filter((f) => !isCompanion(f));

/** Batch 25: the Drive description of a design: its type and the Kanvas link that opens it. */
export const designDescription = (type: DesignType, fileId: string) => `Kanvas ${type.label} · Open in Kanvas: ${kanvasViewLink(fileId)}`;

/** PNG or JPEG, from the bytes (Batch 7E thumbnails are JPEG; older callers pass PNG). */
export const thumbnailMime = (b: Uint8Array): "image/png" | "image/jpeg" => (b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : "image/png");

/** base64url, as Drive's contentHints.thumbnail.image expects. */
export function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export class DriveRepo {
  private folders = new Map<EaselRole, Promise<string>>();
  private settingsIds = new Map<SettingsKey, string>();

  constructor(public readonly client: DriveClient) {}

  // ---------------------------------------------------------------- folders

  /**
   * Batch 36: pick Kanvas's folder from Drive's answer (oldest first). The current name wins, then
   * the legacy name (renamed once, best effort: a refused rename still returns the same folder),
   * then a folder the user renamed (kept as is). Another person's shared folder is used only when
   * there is no own one, and is never renamed.
   */
  private async pick(files: DriveFile[] | undefined, name: string, legacy: string): Promise<string | null> {
    const all = files ?? [];
    const own = all.filter((f) => f.ownedByMe !== false);
    const pool = own.length ? own : all;
    const hit = pool.find((f) => f.name === name) ?? pool.find((f) => f.name === legacy) ?? pool[0];
    if (!hit) return null;
    if (hit.name === legacy && hit.ownedByMe !== false) await this.client.update(hit.id, { name }).catch(() => undefined);
    return hit.id;
  }

  /**
   * Batch 36: find the root / internal folder: by appProperties first (so an unrelated folder that
   * happens to be called "Kanvas" never hides existing designs), then by exact name inside
   * `parentId` (current, then legacy). Null = nothing there yet.
   */
  private async locate(r: "root" | "system", name: string, legacy: string, parentId: string): Promise<string | null> {
    const o = { orderBy: "createdTime", pageSize: 10 };
    // The root is found wherever the user moved it; the internal folder inside the root.
    const scope = r === "root" ? "" : ` and ${qs(parentId)} in parents`;
    const marked = await this.client.list(`mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role(r)}${scope}`, o);
    const id = await this.pick(marked.files, name, legacy);
    if (id) return id;
    for (const n of [name, legacy]) {
      const named = await this.client.list(`mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${qs(parentId)} in parents and name = ${qs(n)}`, o);
      const hit = await this.pick(named.files, name, legacy);
      if (hit) return hit;
    }
    return null;
  }

  /** Locate or create one of Kanvas's own folders. Cached per session. */
  private ensure(r: "root" | "uploads" | "system" | "templates", name: string, parent: () => Promise<string>, legacy?: string): Promise<string> {
    const hit = this.folders.get(r);
    if (hit) return hit;
    const p = (async () => {
      const parentId = await parent();
      if (legacy && (r === "root" || r === "system")) {
        const id = await this.locate(r, name, legacy, parentId);
        if (id) return id;
      } else {
        const found = await this.client.list(`mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role(r)} and ${qs(parentId)} in parents`, { orderBy: "createdTime", pageSize: 10 });
        if (found.files?.length) return found.files[0].id;
      }
      return (await this.client.createFolder(name, parentId, { easel: r })).id;
    })();
    this.folders.set(r, p);
    p.catch(() => this.folders.delete(r));
    return p;
  }

  /** Batch 8: created with the explicit parent "root" (My Drive); never an unparented create. */
  ensureRoot() {
    return this.ensure("root", ROOT_FOLDER_NAME, async () => MY_DRIVE, LEGACY_DRIVE_FOLDER_NAME);
  }
  ensureUploads() {
    return this.ensure("uploads", UPLOADS_FOLDER_NAME, () => this.ensureRoot());
  }
  ensureSystem() {
    return this.ensure("system", SYSTEM_FOLDER_NAME, () => this.ensureRoot(), LEGACY_META_FOLDER_NAME);
  }
  ensureTemplates() {
    return this.ensure("templates", TEMPLATES_FOLDER_NAME, () => this.ensureSystem());
  }

  private sources = new Map<string, Promise<string>>();

  /**
   * Batch 26: the internal `.kanvas/` folder of `parentId` (null when it doesn't exist yet). For
   * the Kanvas root itself that is the existing `.kanvas` system folder (settings, templates).
   */
  async findSourceFolder(parentId: string): Promise<string | null> {
    const hit = this.sources.get(parentId);
    if (hit) return hit.catch(() => null);
    if (parentId === (await this.ensureRoot().catch(() => null))) return this.ensureSourceFolder(parentId);
    const found = await this.client.list(`${qs(parentId)} in parents and mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role("source")}`, { orderBy: "createdTime", pageSize: 5 });
    const id = await this.pick(found.files, SOURCE_FOLDER_NAME, LEGACY_META_FOLDER_NAME);
    if (id) this.sources.set(parentId, Promise.resolve(id));
    return id;
  }

  /** Batch 26: find or create (lazily, once per session) the internal `.kanvas/` folder inside `parentId`. */
  ensureSourceFolder(parentId: string): Promise<string> {
    const hit = this.sources.get(parentId);
    if (hit) return hit;
    const p = (async () => {
      if (parentId === (await this.ensureRoot())) return this.ensureSystem(); // Kanvas/.kanvas/
      const found = await this.client.list(`${qs(parentId)} in parents and mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role("source")}`, { orderBy: "createdTime", pageSize: 5 });
      return (await this.pick(found.files, SOURCE_FOLDER_NAME, LEGACY_META_FOLDER_NAME)) ?? (await this.client.createFolder(SOURCE_FOLDER_NAME, parentId, { easel: "source", kanvasParent: parentId.slice(0, 128) })).id;
    })();
    this.sources.set(parentId, p);
    p.catch(() => this.sources.delete(parentId));
    return p;
  }

  /** Forget cached ids (after sign-out or if a cached folder was trashed). */
  reset() {
    this.folders.clear();
    this.settingsIds.clear();
    this.sources.clear();
  }

  async createFolder(name: string, parentId: string): Promise<DriveFile> {
    // Batch 8: folder names are sanitized (no path separators, control or reserved characters).
    return this.client.createFolder(sanitizeFilename(name, "New folder", 120), parentId, { easel: "folder" });
  }

  /**
   * Batch 8 (folder picker): folders directly inside `parentId` ("root" = My Drive) that the
   * user can save into. With `drive.file`, Drive lists only folders Easel created or was
   * given; Easel's own system / Uploads / templates folders are hidden.
   */
  async listSubfolders(parentId: string): Promise<DriveFile[]> {
    const files = await this.client.listAll(`${qs(parentId)} in parents and mimeType = ${qs(FOLDER_MIME)} and trashed = false`, { orderBy: "name", max: 500 });
    return files.filter((f) => !HIDDEN_ROLES.has(f.appProperties?.easel ?? "")).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One folder's metadata (name for "Saved to …", parents for the breadcrumb). */
  getFolder(id: string): Promise<DriveFile> {
    return this.client.get(id);
  }

  /**
   * Folders and designs inside a folder (newest designs first). Batch 26: its designs are the
   * ones in its internal `.kanvas/` folder plus any saved there directly before Batch 26; the
   * `.kanvas/` folder itself and the native .pptx / .pdf / .png copies are never listed.
   */
  async listFolder(folderId: string): Promise<DesignListing> {
    const [files, src] = await Promise.all([this.client.listAll(`${qs(folderId)} in parents and trashed = false`, { orderBy: "modifiedTime desc" }), this.findSourceFolder(folderId)]);
    const inner = src ? await this.client.listAll(`${qs(src)} in parents and trashed = false and mimeType = ${qs(DESIGN_MIME)}`, { orderBy: "modifiedTime desc" }) : [];
    const seen = new Set<string>();
    const designs = notCompanion([...files.filter((f) => f.mimeType === DESIGN_MIME), ...inner])
      .filter((f) => !seen.has(f.id) && !!seen.add(f.id))
      .sort((a, b) => String(b.modifiedTime ?? "").localeCompare(String(a.modifiedTime ?? "")));
    return {
      folders: files.filter((f) => f.mimeType === FOLDER_MIME && f.appProperties?.easel === "folder").sort((a, b) => a.name.localeCompare(b.name)),
      designs,
    };
  }

  /**
   * Most recently edited designs in any Easel folder (Home › Continue designing / My designs).
   * Batch 25: the user's own only (`'me' in owners`): with `drive.readonly` Drive would also return
   * designs teammates shared, and those belong in "Shared with me".
   */
  async listRecentDesigns(max = 24): Promise<DriveFile[]> {
    return notCompanion(await this.client.listAll(`mimeType = ${qs(DESIGN_MIME)} and trashed = false and ${role("design")} and 'me' in owners`, { orderBy: "modifiedTime desc", max }));
  }

  /**
   * Batch 25: Kanvas designs other @kahanievents.in accounts shared with this one (Home / Projects
   * › Shared with me), newest first. Needs `drive.readonly` (part of sign-in). Never a companion
   * .pptx / .pdf, never a file this account owns.
   */
  async listSharedWithMeDesigns(max = 100): Promise<DriveFile[]> {
    const files = await this.client.listAll(`sharedWithMe = true and trashed = false and mimeType = ${qs(DESIGN_MIME)}`, { orderBy: "modifiedTime desc", max });
    return notCompanion(files).filter((f) => f.ownedByMe !== true);
  }

  /** Every Easel folder (for the Move dialog), any depth. */
  async listAllFolders(): Promise<DriveFile[]> {
    return (await this.client.listAll(`mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role("folder")}`)).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Designs and folders the user put in the trash (not their implicitly trashed children). */
  async listTrash(): Promise<DriveFile[]> {
    const [designs, folders] = await Promise.all([
      this.client.listAll(`trashed = true and ${role("design")}`, { orderBy: "modifiedTime desc" }),
      this.client.listAll(`trashed = true and ${role("folder")}`, { orderBy: "modifiedTime desc" }),
    ]);
    return [...folders, ...designs].filter((f) => f.explicitlyTrashed !== false);
  }

  // ---------------------------------------------------------------- designs

  /**
   * Batch 7E: save an exported file (PPTX / PDF / PNG …) next to the designs in `Kanvas/`, with its
   * real file extension and MIME type, so Drive shows and opens it natively. Never listed as a design.
   */
  async saveExport(o: { filename: string; kind: DriveExportKind; content: Blob; parentId?: string; docId?: string }): Promise<DriveFile> {
    const mime = EXPORT_MIME[o.kind];
    const ext = `.${o.kind}`;
    // Batch 8: traversal, control and reserved characters never reach Drive (or a later local download).
    const stem = sanitizeFilename(o.filename.replace(/\.[A-Za-z0-9]{2,5}$/, ""), UNTITLED, 180);
    const content = o.content.type === mime ? o.content : new Blob([o.content], { type: mime });
    const appProperties: Record<string, string> = { easel: "export", kind: o.kind };
    if (o.docId) appProperties.docId = o.docId.slice(0, 64);
    return this.client.createFile({ name: `${stem}${ext}`, mimeType: mime, parents: [o.parentId ?? (await this.ensureRoot())], appProperties }, content, mime);
  }

  /**
   * Create or overwrite a design file: content, name, appProperties and thumbnail in one request.
   * Batch 25: also its type (`kanvasType` / `kanvasLabel`) and a description with its Kanvas link,
   * so Drive shows what it is. A new file gets the description in a second, best-effort request
   * (its id is known only then); the content is never re-sent.
   */
  async saveDesign(doc: EditorDocument, o: SaveOptions = {}): Promise<DriveFile> {
    const type = classifyDesignType(doc.size);
    const meta: Partial<DriveFile> & { contentHints?: unknown } = {
      name: designName(o.name ?? doc.title),
      // w / h / pages: Drive metadata only (the Home cards show the design type without downloading it).
      appProperties: {
        easel: "design",
        schemaVersion: String(SCHEMA_VERSION),
        docId: doc.id.slice(0, 64),
        w: String(Math.round(doc.size.width)),
        h: String(Math.round(doc.size.height)),
        pages: String(doc.pages.length),
        kanvasApp: "true",
        kanvasType: type.key,
        kanvasLabel: type.label,
      },
    };
    const visible = o.fileId ? null : (o.parentId ?? (await this.ensureRoot()));
    if (visible) meta.appProperties!.kanvasFolder = visible.slice(0, 128);
    if (o.thumbnail?.length) meta.contentHints = { thumbnail: { image: base64Url(o.thumbnail), mimeType: thumbnailMime(o.thumbnail) } };
    const body = serializeDocument(doc);
    if (o.fileId) return this.client.updateContent(o.fileId, { ...meta, description: designDescription(type, o.fileId) }, body, DESIGN_MIME);
    // Batch 26: the editable source goes into `<folder>/.kanvas/`; the folder shows the native file.
    const created = await this.client.createFile({ ...meta, mimeType: DESIGN_MIME, parents: [await this.ensureSourceFolder(visible!)] }, body, DESIGN_MIME);
    return this.client.update(created.id, { description: designDescription(type, created.id) }).catch(() => created);
  }

  /**
   * Batch 25: create or replace the native companion of a design (`<title>.pptx` for a
   * presentation, `<title>.pdf` otherwise) in `parentId`, linked by `kanvasSourceId`: one per design,
   * updated in place. A type change (e.g. resized from 16:9 to A4) replaces the old file.
   */
  async saveCompanion(o: { sourceId: string; type: DesignType; title: string; content: Blob; parentId: string; native?: NativeFile }): Promise<DriveFile> {
    const native = o.native ?? { ext: o.type.nativeExt, mime: o.type.nativeMime };
    // Batch 26: the real bytes or nothing: an empty / wrong export never reaches Drive as a "native" file.
    const head = new Uint8Array(await o.content.slice(0, 16).arrayBuffer());
    if (!o.content.size || !hasNativeMagic(head, native.ext)) throw new DriveError("invalid", `The ${native.ext.slice(1).toUpperCase()} export was empty or invalid, so it wasn't uploaded.`);
    const name = sanitizeFilename(nativeFileName(designName(o.title), native.ext, UNTITLED), UNTITLED, 190);
    const appProperties = { easel: "companion", kanvasCompanion: "true", kanvasSourceId: o.sourceId.slice(0, 64), kanvasType: o.type.key };
    const content = o.content.type === native.mime ? o.content : new Blob([o.content], { type: native.mime });
    const found = await this.findCompanions(o.sourceId);
    const same = found.find((f) => f.mimeType === native.mime);
    for (const f of found) if (f !== same) await this.client.remove(f.id).catch(() => undefined);
    if (same) return this.client.updateContent(same.id, { name, appProperties }, content, native.mime);
    return this.client.createFile({ name, mimeType: native.mime, parents: [o.parentId], appProperties, description: `Kanvas ${o.type.label} · Open in Kanvas to edit: ${kanvasViewLink(o.sourceId)}` }, content, native.mime);
  }

  /** Batch 26: the native copies linked to a design (normally one). */
  async findCompanions(sourceId: string, trashed = false): Promise<DriveFile[]> {
    if (!isSafeDriveId(sourceId)) return [];
    const q = `${role("companion")} and appProperties has { key='kanvasSourceId' and value=${qs(sourceId)} }`;
    const r = await this.client.list(trashed ? `${q} and trashed = true` : `${q} and trashed = false`, { pageSize: 10 });
    return r.files ?? [];
  }

  /** Batch 26: a design's native copy follows it to the trash, back out, or away for good (best effort). */
  private async followCompanions(sourceId: string, act: "trash" | "restore" | "delete" | { moveTo: string }) {
    try {
      // A design deleted forever is in the trash, and so is its copy: look in both places then.
      const list = act === "delete" ? [...(await this.findCompanions(sourceId, true)), ...(await this.findCompanions(sourceId, false))] : await this.findCompanions(sourceId, act === "restore");
      for (const c of list) {
        if (act === "trash") await this.client.update(c.id, { trashed: true });
        else if (act === "restore") await this.client.update(c.id, { trashed: false });
        else if (act === "delete") await this.client.remove(c.id);
        else {
          const from = (c.parents ?? []).filter((p) => p !== act.moveTo).join(",");
          await this.client.update(c.id, {}, { addParents: act.moveTo, removeParents: from || undefined });
        }
      }
    } catch {
      /* the native copy is a convenience: never fails the design action */
    }
  }

  /**
   * Download and validate a design (zod + DOMPurify via parseDocument). The
   * Drive name wins over the title stored inside, so a rename in Drive (or a
   * server-side copy) shows up on open.
   */
  async openDesign(fileId: string): Promise<{ file: DriveFile; doc: EditorDocument }> {
    const [file, res] = await Promise.all([this.client.get(fileId), this.client.download(fileId)]);
    if (file.trashed) throw new DriveError("notFound", "This design is in the trash. Restore it first.", 404);
    const r = parseDocument(await res.text());
    if (!r.ok) throw new DriveError("invalid", `This file isn't a valid Kanvas design: ${r.error}`);
    return { file, doc: file.name && file.name !== r.doc.title ? { ...r.doc, title: file.name } : r.doc };
  }

  rename(fileId: string, name: string) {
    return this.client.update(fileId, { name: designName(name) });
  }

  /**
   * Move a design or folder into another folder (single parent). Batch 26: a design that lives
   * in `.kanvas/` moves into the target's `.kanvas/` (and records the new visible folder); its
   * native copy moves into the target folder itself.
   */
  async move(fileId: string, toFolderId: string): Promise<DriveFile> {
    if (fileId === toFolderId) throw new DriveError("invalid", "A folder can't be moved into itself.");
    const f = await this.client.get(fileId);
    if (f.mimeType !== DESIGN_MIME) {
      const from = (f.parents ?? []).filter((p) => p !== toFolderId).join(",");
      return this.client.update(fileId, {}, { addParents: toFolderId, removeParents: from || undefined });
    }
    const inSource = !!f.appProperties?.kanvasFolder;
    const target = inSource ? await this.ensureSourceFolder(toFolderId) : toFolderId;
    const from = (f.parents ?? []).filter((p) => p !== target).join(",");
    const moved = await this.client.update(fileId, inSource ? { appProperties: { kanvasFolder: toFolderId.slice(0, 128) } } : {}, { addParents: target, removeParents: from || undefined });
    await this.followCompanions(fileId, { moveTo: toFolderId });
    return moved;
  }

  async trash(fileId: string) {
    const f = await this.client.update(fileId, { trashed: true });
    if (f.mimeType === DESIGN_MIME) await this.followCompanions(fileId, "trash");
    return f;
  }

  async restore(fileId: string) {
    const f = await this.client.update(fileId, { trashed: false });
    if (f.mimeType === DESIGN_MIME) await this.followCompanions(fileId, "restore");
    return f;
  }

  async deleteForever(fileId: string) {
    await this.followCompanions(fileId, "delete");
    return this.client.remove(fileId);
  }

  /** Server-side copy next to the original ("Make a copy" in Projects). */
  async duplicate(fileId: string, name: string): Promise<DriveFile> {
    const f = await this.client.get(fileId);
    return this.client.copy(fileId, { name: designName(name), parents: f.parents, appProperties: f.appProperties });
  }

  // ---------------------------------------------------------------- settings (brand kits, recents)

  private async settingsFile(key: SettingsKey): Promise<string | null> {
    const cached = this.settingsIds.get(key);
    if (cached) return cached;
    const sys = await this.ensureSystem();
    const r = await this.client.list(`${qs(sys)} in parents and trashed = false and name = ${qs(SETTINGS_FILES[key])}`, { pageSize: 5 });
    const id = r.files?.[0]?.id ?? null;
    if (id) this.settingsIds.set(key, id);
    return id;
  }

  async readSettings(key: SettingsKey): Promise<string | null> {
    const id = await this.settingsFile(key);
    if (!id) return null;
    return (await this.client.download(id)).text();
  }

  async writeSettings(key: SettingsKey, json: string): Promise<void> {
    const id = await this.settingsFile(key);
    if (id) {
      await this.client.updateContent(id, {}, json, SETTINGS_MIME);
      return;
    }
    const f = await this.client.createFile({ name: SETTINGS_FILES[key], mimeType: SETTINGS_MIME, parents: [await this.ensureSystem()], appProperties: { easel: "settings" } }, json, SETTINGS_MIME);
    this.settingsIds.set(key, f.id);
  }

  // ---------------------------------------------------------------- media (Uploads folder)

  async uploadMedia(file: Blob, name: string, meta: { width: number; height: number }): Promise<DriveFile> {
    return this.client.createFile(
      { name: name.slice(0, 200) || "image", mimeType: file.type || "application/octet-stream", parents: [await this.ensureUploads()], appProperties: { easel: "media", w: String(Math.round(meta.width)), h: String(Math.round(meta.height)) } },
      file,
      file.type || "application/octet-stream",
    );
  }

  // ---------------------------------------------------------------- Batch 7T: saved / brand templates

  /** Saved templates in Drive (newest first). Never creates a folder: none yet = none saved. */
  async listTemplates(max = 200): Promise<{ file: DriveFile; template: SavedTemplate }[]> {
    const folders = await this.client.list(`mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role("templates")}`, { pageSize: 5 });
    const folder = folders.files?.[0]?.id;
    if (!folder) return [];
    const files = await this.client.listAll(`${qs(folder)} in parents and trashed = false and ${role("template")}`, { orderBy: "modifiedTime desc", max });
    const out: { file: DriveFile; template: SavedTemplate }[] = [];
    for (const file of files) {
      try {
        const t = parseSavedTemplate(await (await this.client.download(file.id)).json());
        if (t) out.push({ file, template: t });
      } catch {
        // A damaged file is skipped, not fatal for the list.
      }
    }
    return out;
  }

  /** Create (or overwrite, with fileId) one template file. */
  async saveTemplate(t: SavedTemplate, fileId?: string | null): Promise<DriveFile> {
    const meta = {
      name: `${designName(t.title).slice(0, 120)}.kanvas-template.json`,
      appProperties: { easel: "template", tplId: t.id, brand: t.brand ? "1" : "0", category: t.category.slice(0, 40), schemaVersion: String(SCHEMA_VERSION) },
    };
    const body = serializeSavedTemplate(t);
    if (fileId) return this.client.updateContent(fileId, meta, body, TEMPLATE_FILE_MIME);
    return this.client.createFile({ ...meta, mimeType: TEMPLATE_FILE_MIME, parents: [await this.ensureTemplates()] }, body, TEMPLATE_FILE_MIME);
  }

  deleteTemplate(fileId: string) {
    return this.client.remove(fileId);
  }

  async listMedia(max = 200): Promise<DriveFile[]> {
    const up = await this.ensureUploads();
    return this.client.listAll(`${qs(up)} in parents and trashed = false and ${role("media")}`, { orderBy: "createdTime desc", max });
  }
}
