import type { EditorDocument } from "../schema";
import { SCHEMA_VERSION } from "../schema";
import { parseDocument, serializeDocument } from "../io";
import { TEMPLATE_FILE_MIME, parseSavedTemplate, serializeSavedTemplate, type SavedTemplate } from "../savedTemplates";
import { DriveClient, DriveError, qs, type DriveFile } from "./client";
import { sanitizeFilename } from "../security";
import { classifyDesignType, type DesignType } from "../designType";
import {
  DESIGN_MIME,
  EXPORT_MIME,
  FOLDER_MIME,
  ROOT_FOLDER_NAME,
  SETTINGS_FILES,
  SETTINGS_MIME,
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
 *     Easel Designs/                 appProperties.easel = root
 *       <Design title>               application/vnd.easel.design+json, easel = design
 *       <Folder>/                    easel = folder (any depth)
 *       Uploads/                     easel = uploads, holds media (easel = media)
 *       .easel/                      easel = system
 *         brand-kits.json            easel = settings
 *         recents.json
 *         font-recents.json
 *         templates/                 easel = templates (Batch 7T, created on the first saved template)
 *           <title>.easel-template.json   easel = template
 *
 * Easel finds its folders by `appProperties`, never by name alone, so
 * renaming "Easel Designs" in Drive does not break anything. With the
 * `drive.file` scope, Drive only returns files Easel created.
 */

export const MAX_TITLE = 200;
export const UNTITLED = "Untitled design";

/** Drive's alias for the top of "My Drive" (used as an explicit parent). */
export const MY_DRIVE = "root";
/** Easel's internal folders: never offered as a save destination. */
const HIDDEN_ROLES = new Set(["system", "uploads", "templates"]);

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

  /** Locate (by appProperties) or create one of Easel's own folders. Cached per session. */
  private ensure(r: "root" | "uploads" | "system" | "templates", name: string, parent: () => Promise<string>): Promise<string> {
    const hit = this.folders.get(r);
    if (hit) return hit;
    const p = (async () => {
      const parentId = await parent();
      // "Easel Designs" is found wherever the user moved it; Easel's own sub-folders inside it.
      const scope = r === "root" ? "" : ` and ${qs(parentId)} in parents`;
      const found = await this.client.list(`mimeType = ${qs(FOLDER_MIME)} and trashed = false and ${role(r)}${scope}`, { orderBy: "createdTime", pageSize: 10 });
      if (found.files?.length) return found.files[0].id;
      return (await this.client.createFolder(name, parentId, { easel: r })).id;
    })();
    this.folders.set(r, p);
    p.catch(() => this.folders.delete(r));
    return p;
  }

  /** Batch 8: created with the explicit parent "root" (My Drive); never an unparented create. */
  ensureRoot() {
    return this.ensure("root", ROOT_FOLDER_NAME, async () => MY_DRIVE);
  }
  ensureUploads() {
    return this.ensure("uploads", UPLOADS_FOLDER_NAME, () => this.ensureRoot());
  }
  ensureSystem() {
    return this.ensure("system", SYSTEM_FOLDER_NAME, () => this.ensureRoot());
  }
  ensureTemplates() {
    return this.ensure("templates", TEMPLATES_FOLDER_NAME, () => this.ensureSystem());
  }

  /** Forget cached ids (after sign-out or if a cached folder was trashed). */
  reset() {
    this.folders.clear();
    this.settingsIds.clear();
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

  /** Folders and designs directly inside a folder (newest designs first). */
  async listFolder(folderId: string): Promise<DesignListing> {
    const files = await this.client.listAll(`${qs(folderId)} in parents and trashed = false`, { orderBy: "modifiedTime desc" });
    return {
      folders: files.filter((f) => f.mimeType === FOLDER_MIME && f.appProperties?.easel === "folder").sort((a, b) => a.name.localeCompare(b.name)),
      designs: notCompanion(files.filter((f) => f.mimeType === DESIGN_MIME)),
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
   * Batch 7E: save an exported file (PPTX / PDF / PNG …) next to the designs in `Easel Designs/`, with its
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
    if (o.thumbnail?.length) meta.contentHints = { thumbnail: { image: base64Url(o.thumbnail), mimeType: thumbnailMime(o.thumbnail) } };
    const body = serializeDocument(doc);
    if (o.fileId) return this.client.updateContent(o.fileId, { ...meta, description: designDescription(type, o.fileId) }, body, DESIGN_MIME);
    const created = await this.client.createFile({ ...meta, mimeType: DESIGN_MIME, parents: [o.parentId ?? (await this.ensureRoot())] }, body, DESIGN_MIME);
    return this.client.update(created.id, { description: designDescription(type, created.id) }).catch(() => created);
  }

  /**
   * Batch 25: create or replace the native companion of a design (`<title>.pptx` for a
   * presentation, `<title>.pdf` otherwise) in `parentId`, linked by `kanvasSourceId`: one per design,
   * updated in place. A type change (e.g. resized from 16:9 to A4) replaces the old file.
   */
  async saveCompanion(o: { sourceId: string; type: DesignType; title: string; content: Blob; parentId: string }): Promise<DriveFile> {
    const name = `${sanitizeFilename(designName(o.title), UNTITLED, 180)}${o.type.nativeExt}`;
    const appProperties = { easel: "companion", kanvasCompanion: "true", kanvasSourceId: o.sourceId.slice(0, 64), kanvasType: o.type.key };
    const content = o.content.type === o.type.nativeMime ? o.content : new Blob([o.content], { type: o.type.nativeMime });
    const found = await this.client.list(`${role("companion")} and appProperties has { key='kanvasSourceId' and value=${qs(o.sourceId)} } and trashed = false`, { pageSize: 10 });
    const same = found.files?.find((f) => f.mimeType === o.type.nativeMime);
    for (const f of found.files ?? []) if (f !== same) await this.client.remove(f.id).catch(() => undefined);
    if (same) return this.client.updateContent(same.id, { name, appProperties }, content, o.type.nativeMime);
    return this.client.createFile({ name, mimeType: o.type.nativeMime, parents: [o.parentId], appProperties, description: `Kanvas ${o.type.label} (exported copy) · Open in Kanvas: ${kanvasViewLink(o.sourceId)}` }, content, o.type.nativeMime);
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

  /** Move a design or folder into another folder (single parent). */
  async move(fileId: string, toFolderId: string): Promise<DriveFile> {
    if (fileId === toFolderId) throw new DriveError("invalid", "A folder can't be moved into itself.");
    const f = await this.client.get(fileId);
    const from = (f.parents ?? []).filter((p) => p !== toFolderId).join(",");
    return this.client.update(fileId, {}, { addParents: toFolderId, removeParents: from || undefined });
  }

  trash(fileId: string) {
    return this.client.update(fileId, { trashed: true });
  }

  restore(fileId: string) {
    return this.client.update(fileId, { trashed: false });
  }

  deleteForever(fileId: string) {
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
      name: `${designName(t.title).slice(0, 120)}.easel-template.json`,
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
