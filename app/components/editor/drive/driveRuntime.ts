"use client";

import { useEditor, RECENTS_MAX } from "@/store/editor";
import { useBrand } from "@/store/brand";
import { useDrive, isSignedIn } from "@/store/drive";
import { newId } from "@/lib/factory";
import { loadDocumentFonts } from "@/lib/fonts";
import { localMediaStore, setMediaStore, type MediaAsset, type MediaStore } from "@/lib/media";
import type { EditorDocument, Page } from "@/lib/schema";
import { googleConfig, inAllowedDomain, type DriveExportKind } from "@/lib/drive/config";
import { DriveClient, DriveError, describeDriveError, type DriveFile, type DrivePermission } from "@/lib/drive/client";
import { DriveRepo, designName } from "@/lib/drive/repo";
import { templateDrive } from "@/store/savedTemplates";
import {
  AuthError,
  clearSession,
  describeAuthError,
  readAccountHint,
  readSession,
  requestToken,
  revokeSession,
  saveAccountHint,
  saveSession,
  type DriveSession,
} from "@/lib/drive/auth";
import { pullBrand, pullFontRecents, pullRecents, pullStarred, pushBrand, pushFontRecents, pushRecents, pushStarred } from "@/lib/drive/sync";
import { useElements } from "@/store/elements";

/**
 * Batch 5 runtime: the one place that holds the Drive session and runs Drive
 * I/O for the editor (spec batch5-google-drive §4–§7).
 *
 * - The token sits in this module + sessionStorage only.
 * - Autosave: every document change while signed in is debounced (1.5 s) into
 *   one multipart save (content + name + appProperties + thumbnail). Saves
 *   are serialized; changes made during a save trigger exactly one more.
 * - Signed out / offline / expired: the browser autosave (Editor.tsx) keeps
 *   working; the Drive copy catches up on the next successful save.
 * - Nothing here creates a zundo step except user renames of the open
 *   design (setTitle, one step), which are canvas-visible edits.
 */

const BINDING_KEY = "easel:drive:binding:v1";
const SAVE_DELAY_MS = 1500;
const THUMB_EVERY_MS = 30_000;
const SYNC_DELAY_MS = 2000;

let session: DriveSession | null = null;
let repo: DriveRepo | null = null;
/** Document id the current Drive binding belongs to. */
let boundDocId: string | null = null;
/** Last document object written to Drive (changes identical to it are not re-saved). */
let lastSavedDoc: EditorDocument | null = null;
let lastThumbAt = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<boolean> | null = null;
let rerun = false;
let applyingRemote = false;

const token = () => (session && session.expiresAt > Date.now() ? session.accessToken : null);

function makeRepo() {
  return new DriveRepo(new DriveClient({ token, refresh: silentRefresh }));
}

// Batch 7T: saved templates sync through the same repository while signed in.
templateDrive.repo = () => (repo && isSignedIn() ? repo : null);

/** The connected repository (throws `auth` when signed out). */
export function getRepo(): DriveRepo {
  if (!repo || !isSignedIn()) throw new DriveError("auth", "Sign in with Google to use Drive.", 401);
  return repo;
}

// ---------------------------------------------------------------- binding (which Drive file the open design is)

interface Binding {
  docId: string;
  fileId: string;
  folderId: string | null;
  email: string;
}

function writeBinding() {
  const d = useDrive.getState();
  try {
    if (d.fileId && boundDocId && d.user) localStorage.setItem(BINDING_KEY, JSON.stringify({ docId: boundDocId, fileId: d.fileId, folderId: d.folderId, email: d.user.emailAddress } satisfies Binding));
    else localStorage.removeItem(BINDING_KEY);
  } catch {
    /* storage unavailable */
  }
}

function restoreBinding(email: string) {
  try {
    const b = JSON.parse(localStorage.getItem(BINDING_KEY) ?? "null") as Binding | null;
    const doc = useEditor.getState().doc;
    if (b && b.email === email && b.docId === doc.id && typeof b.fileId === "string") {
      boundDocId = b.docId;
      useDrive.getState().set({ fileId: b.fileId, folderId: b.folderId ?? null });
      return true;
    }
  } catch {
    /* ignore corrupt binding */
  }
  return false;
}

function bind(docId: string | null, file: DriveFile | null) {
  boundDocId = file ? docId : null;
  useDrive.getState().set({ fileId: file?.id ?? null, folderId: file?.parents?.[0] ?? useDrive.getState().folderId });
  writeBinding();
}

// ---------------------------------------------------------------- session

/** Called once by the editor (and by the viewer for its own token use). */
/** Resolves "restored" when this tab's stored session reconnected (Batch 5B: Home is then the landing view). */
export async function initDrive(): Promise<"restored" | "none"> {
  const { clientId, domain } = googleConfig();
  useDrive.getState().set({ domain });
  const stored = readAccountHint();
  // A remembered account outside the configured Workspace domain is not offered for Reconnect.
  const hint = stored && inAllowedDomain(stored.email) ? stored : null;
  if (!clientId) {
    useDrive.getState().set({ status: "unconfigured", hint });
    return "none";
  }
  const s = readSession();
  if (s) {
    await connect(s, hint);
    return useDrive.getState().status === "signedIn" ? "restored" : "none";
  }
  useDrive.getState().set({ status: hint ? "expired" : "signedOut", hint });
  return "none";
}

/** Interactive sign-in (from a click: GIS needs a user gesture for its popup). */
export async function signIn() {
  const { clientId, domain } = googleConfig();
  const hint = useDrive.getState().hint;
  useDrive.getState().set({ status: "connecting", authError: null });
  try {
    const s = await requestToken(clientId, { prompt: hint ? "" : "select_account", hint: hint?.email, domain });
    await connect(s, hint);
  } catch (e) {
    useDrive.getState().set({ status: e instanceof AuthError && e.kind === "unconfigured" ? "unconfigured" : hint ? "expired" : "signedOut", authError: describeAuthError(e) });
  }
}

/** Use a different Google account. */
export async function switchAccount() {
  await signOut();
  await signIn();
}

async function silentRefresh(): Promise<string | null> {
  const hint = useDrive.getState().hint;
  try {
    const { clientId, domain } = googleConfig();
    const s = await requestToken(clientId, { prompt: "", hint: hint?.email, domain });
    session = s;
    saveSession(s);
    return s.accessToken;
  } catch {
    expire();
    return null;
  }
}

function expire() {
  session = null;
  clearSession();
  setMediaStore(localMediaStore);
  const d = useDrive.getState();
  d.set({ status: d.hint ? "expired" : "signedOut", sync: d.fileId ? "error" : "local", syncError: d.fileId ? describeDriveError(new DriveError("auth", "")) : null });
}

async function connect(s: DriveSession, hint: ReturnType<typeof readAccountHint>) {
  session = s;
  saveSession(s);
  repo = makeRepo();
  const d = useDrive.getState();
  d.set({ status: "connecting" });
  try {
    const user = await repo.client.about();
    const { domain } = googleConfig();
    if (!inAllowedDomain(user.emailAddress, domain)) {
      // UX check only; the OAuth consent screen's "Internal" audience is the real gate.
      await refuseAccount(user.emailAddress, domain!);
      return;
    }
    if (hint && hint.email !== user.emailAddress) localStorage.removeItem(BINDING_KEY); // another account
    const newHint = { email: user.emailAddress, name: user.displayName || user.emailAddress };
    saveAccountHint(newHint);
    d.set({ status: "signedIn", user, hint: newHint, authError: null });
    setMediaStore(driveMediaStore);
    const rootId = await repo.ensureRoot();
    const bound = restoreBinding(user.emailAddress);
    d.set({ rootId, folderId: useDrive.getState().folderId ?? rootId });
    d.bumpLists();
    void refreshMedia();
    void pullAll();
    // Push local edits made while signed out / offline; a design with content gets its Drive file now.
    if (bound || hasContent(useEditor.getState().doc)) void saveNow({ thumbnail: true });
  } catch (e) {
    if (e instanceof DriveError && e.kind === "auth") {
      d.set({ hint });
      expire();
      return;
    }
    if (e instanceof DriveError && e.kind === "offline" && hint) {
      // Token still valid but no network: stay "signed in" and retry when back online.
      d.set({ status: "signedIn", user: { displayName: hint.name, emailAddress: hint.email }, hint, sync: "offline", syncError: describeDriveError(e) });
      restoreBinding(hint.email);
      return;
    }
    d.set({ status: hint ? "expired" : "signedOut", authError: describeDriveError(e) });
  }
}

/** An account outside the Workspace domain: nothing is read or written; the token is revoked. */
async function refuseAccount(email: string, domain: string) {
  const t = session?.accessToken ?? null;
  session = null;
  repo?.reset();
  repo = null;
  setMediaStore(localMediaStore);
  await revokeSession(t);
  const e = new AuthError("domain", `Easel is for @${domain} accounts. You chose ${email}; sign in with your @${domain} Google account.`);
  useDrive.getState().set({ status: "signedOut", user: null, hint: null, authError: describeAuthError(e), fileId: null, folderId: null, rootId: null, sync: "local", syncError: null });
}

export async function signOut() {
  if (isSignedIn()) await Promise.race([saveNow(), new Promise((r) => setTimeout(r, 4000))]).catch(() => undefined);
  const t = session?.accessToken ?? null;
  session = null;
  repo?.reset();
  repo = null;
  boundDocId = null;
  lastSavedDoc = null;
  clearTimeout(saveTimer);
  try {
    localStorage.removeItem(BINDING_KEY);
  } catch {
    /* ignore */
  }
  setMediaStore(localMediaStore);
  await revokeSession(t);
  useDrive.getState().set({ status: "signedOut", user: null, hint: null, authError: null, fileId: null, folderId: null, rootId: null, sync: "local", syncError: null, lastSavedAt: null, media: [], dialog: null });
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    const d = useDrive.getState();
    if (d.status === "signedIn" && d.sync === "offline") {
      if (!d.rootId && session) void connect(session, d.hint);
      else void saveNow();
    }
  });
}

// ---------------------------------------------------------------- saving

const hasContent = (doc: EditorDocument) => doc.pages.length > 1 || doc.pages.some((p) => p.elements.length > 0 || (p.comments?.length ?? 0) > 0);

const THUMB_TIMEOUT_MS = 8000;

/**
 * Drive thumbnail: page 1, full bleed (0, 0, width, height, background
 * included), rendered like an export. Best effort: a failure or a slow render
 * (huge images) never blocks the save. Replaceable for tests (jsdom has no canvas).
 *
 * Batch 7E: Drive cannot preview an Easel project file, so its viewer shows
 * this image. At 320 px it appeared as a tiny picture in the middle of a white
 * viewer; it is now 1600 px on the long side (Drive's recommended width), JPEG,
 * and kept under Drive's 2 MB thumbnail limit.
 */
export const THUMB_LONG_SIDE = 1600;
const THUMB_MAX_BYTES = 1_500_000;
export const thumbnails = {
  async render(doc: EditorDocument): Promise<Uint8Array | null> {
    const { renderPageToCanvas, canvasToBytes } = await import("@/lib/render");
    const { width, height } = doc.size;
    const canvas = await renderPageToCanvas(doc.pages[0], width, height, { scale: Math.min(THUMB_LONG_SIDE / Math.max(width, height), 4), matte: "#ffffff" });
    for (const q of [0.85, 0.7, 0.5]) {
      const bytes = await canvasToBytes(canvas, "image/jpeg", q);
      if (bytes.length <= THUMB_MAX_BYTES) return bytes;
    }
    return null;
  },
};

async function makeThumbnail(doc: EditorDocument): Promise<Uint8Array | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([thumbnails.render(doc), new Promise<null>((r) => (timer = setTimeout(() => r(null), THUMB_TIMEOUT_MS)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Batch 7E: save an exported file (PPTX / PDF / PNG) to Google Drive next to the
 * designs (`Easel Designs/`, or the open design's folder) with its real extension
 * and MIME type. The editable Easel project itself keeps saving as before.
 */
export async function saveExportToDrive(o: { filename: string; kind: DriveExportKind; content: Blob }): Promise<DriveFile> {
  const d = useDrive.getState();
  return getRepo().saveExport({ ...o, parentId: d.folderId ?? d.rootId ?? undefined, docId: useEditor.getState().doc.id });
}

/** Debounced autosave (called on every document change while signed in). */
export function scheduleSave(delay = SAVE_DELAY_MS) {
  clearTimeout(saveTimer);
  useDrive.getState().set({ sync: "saving" });
  saveTimer = setTimeout(() => void saveNow(), delay);
}

/** Save the open design to Drive now (Ctrl+S, before open / share / sign-out). Resolves true on success. */
export function saveNow(o: { thumbnail?: boolean } = {}): Promise<boolean> {
  clearTimeout(saveTimer);
  if (!isSignedIn()) return Promise.resolve(false);
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let ok = false;
    do {
      rerun = false;
      ok = await runSave(!!o.thumbnail);
    } while (rerun && ok);
    return ok;
  })().finally(() => {
    running = null;
  });
  return running;
}

async function runSave(forceThumb: boolean): Promise<boolean> {
  const d = useDrive.getState();
  const doc = useEditor.getState().doc;
  if (!d.fileId && !hasContent(doc) && !forceThumb) {
    d.set({ sync: "local" });
    return true;
  }
  if (d.fileId && doc === lastSavedDoc) {
    d.set({ sync: "saved" });
    return true;
  }
  d.set({ sync: "saving", syncError: null });
  try {
    const r = getRepo();
    const thumb = forceThumb || !d.fileId || Date.now() - lastThumbAt > THUMB_EVERY_MS ? await makeThumbnail(doc) : null;
    if (thumb) lastThumbAt = Date.now();
    const fileId = boundDocId === doc.id ? d.fileId : null;
    // The Drive name follows the title: an open Projects list must show the new name.
    const renamed = !!fileId && lastSavedDoc?.id === doc.id && lastSavedDoc.title !== doc.title;
    let file: DriveFile;
    let recreated = false;
    try {
      file = await r.saveDesign(doc, { fileId, parentId: d.folderId ?? d.rootId, thumbnail: thumb });
    } catch (e) {
      // The Drive file was deleted elsewhere: keep the work by saving a new one.
      if (!(e instanceof DriveError && e.kind === "notFound" && fileId)) throw e;
      file = await r.saveDesign(doc, { parentId: d.rootId, thumbnail: thumb ?? (await makeThumbnail(doc)) });
      recreated = true;
    }
    lastSavedDoc = doc;
    if (useEditor.getState().doc.id === doc.id) bind(doc.id, file);
    const changedSince = useEditor.getState().doc !== doc;
    useDrive.getState().set({
      sync: changedSince ? "saving" : "saved",
      lastSavedAt: file.modifiedTime ?? new Date().toISOString(),
      syncError: recreated ? "The Drive file was missing, so Easel saved this design as a new file." : null,
    });
    if (!fileId || recreated || renamed) useDrive.getState().bumpLists();
    if (changedSince) rerun = true;
    return true;
  } catch (e) {
    const kind = e instanceof DriveError ? e.kind : "invalid";
    if (kind === "auth") expire();
    else useDrive.getState().set({ sync: kind === "offline" ? "offline" : "error", syncError: describeDriveError(e) });
    return false;
  }
}

/** Editor hook body: autosave to Drive and keep the binding consistent when the document is replaced. */
export function watchDocument(): () => void {
  return useEditor.subscribe((s, prev) => {
    if (s.doc === prev.doc) return;
    if (s.doc.id !== prev.doc.id && boundDocId !== s.doc.id) {
      // New / imported document: not bound to the previous Drive file.
      boundDocId = null;
      useDrive.getState().set({ fileId: null });
      writeBinding();
    }
    if (isSignedIn() && s.doc !== lastSavedDoc) scheduleSave();
  });
}

// ---------------------------------------------------------------- file actions

function fail(e: unknown): never {
  if (e instanceof DriveError && e.kind === "auth") expire();
  useDrive.getState().set({ syncError: describeDriveError(e) });
  throw e;
}

/** Open a design from Drive (the current one is saved first). */
export async function openDesign(fileId: string) {
  await saveNow();
  try {
    const { file, doc } = await getRepo().openDesign(fileId);
    boundDocId = doc.id;
    // Set before loadDocument: the document subscription runs synchronously and must not re-save it.
    lastSavedDoc = doc;
    useDrive.getState().set({ fileId: file.id, folderId: file.parents?.[0] ?? null, sync: "saved", syncError: null, lastSavedAt: file.modifiedTime ?? null });
    writeBinding();
    useEditor.getState().loadDocument(doc);
    void loadDocumentFonts(doc.pages);
  } catch (e) {
    fail(e);
  }
}

/** New design in a Drive folder (created right away so it shows up in Projects); `from` starts it with template pages and a title (fresh undo history). */
export async function newDesign(folderId: string | null, width = 1920, height = 1080, from?: { pages: Page[]; title?: string }) {
  await saveNow();
  boundDocId = null;
  useDrive.getState().set({ fileId: null, folderId: folderId ?? useDrive.getState().rootId });
  writeBinding();
  useEditor.getState().newDocument(width, height);
  if (from?.pages.length) {
    const d = useEditor.getState().doc;
    useEditor.getState().loadDocument({ ...d, title: from.title ?? d.title, pages: from.pages });
  }
  if (isSignedIn()) await saveNow({ thumbnail: true });
}

/** Save As: a copy of the open design under a new name; the editor switches to the copy. */
export async function saveAs(name: string) {
  await saveNow();
  const cur = useEditor.getState().doc;
  const now = new Date().toISOString();
  const copy: EditorDocument = { ...structuredClone(cur), id: newId("doc"), title: designName(name), createdAt: now, updatedAt: now };
  try {
    const d = useDrive.getState();
    const file = await getRepo().saveDesign(copy, { parentId: d.folderId ?? d.rootId, thumbnail: await makeThumbnail(copy) });
    boundDocId = copy.id;
    useDrive.getState().set({ fileId: file.id, folderId: file.parents?.[0] ?? d.folderId, sync: "saved", lastSavedAt: file.modifiedTime ?? now });
    writeBinding();
    lastSavedDoc = copy;
    useEditor.getState().loadDocument(copy);
    useDrive.getState().bumpLists();
  } catch (e) {
    fail(e);
  }
}

export async function renameFile(fileId: string, name: string) {
  const n = designName(name);
  try {
    if (fileId === useDrive.getState().fileId) {
      // The open design: one undo step on the title; autosave writes the name.
      if (useEditor.getState().doc.title !== n) useEditor.getState().setTitle(n);
      await saveNow();
    } else await getRepo().rename(fileId, n);
    useDrive.getState().bumpLists();
  } catch (e) {
    fail(e);
  }
}

export async function duplicateFile(fileId: string, name: string) {
  try {
    await getRepo().duplicate(fileId, `Copy of ${name}`);
    useDrive.getState().bumpLists();
  } catch (e) {
    fail(e);
  }
}

export async function createFolder(name: string, parentId: string) {
  try {
    const f = await getRepo().createFolder(name, parentId);
    useDrive.getState().bumpLists();
    return f;
  } catch (e) {
    return fail(e);
  }
}

export async function moveFile(fileId: string, toFolderId: string) {
  try {
    const f = await getRepo().move(fileId, toFolderId);
    if (fileId === useDrive.getState().fileId) {
      useDrive.getState().set({ folderId: toFolderId });
      writeBinding();
    }
    useDrive.getState().bumpLists();
    return f;
  } catch (e) {
    return fail(e);
  }
}

export async function trashFile(fileId: string) {
  try {
    await getRepo().trash(fileId);
    if (fileId === useDrive.getState().fileId) {
      // Keep editing the open copy in this browser; it is no longer bound to Drive.
      bind(null, null);
      useDrive.getState().set({ sync: "local", syncError: "Moved to trash. This copy stays in your browser; restore it from Projects › Trash." });
    }
    useDrive.getState().bumpLists();
  } catch (e) {
    fail(e);
  }
}

export async function restoreFile(fileId: string) {
  try {
    await getRepo().restore(fileId);
    useDrive.getState().bumpLists();
  } catch (e) {
    fail(e);
  }
}

export async function deleteForever(fileId: string) {
  try {
    await getRepo().deleteForever(fileId);
    useDrive.getState().bumpLists();
  } catch (e) {
    fail(e);
  }
}

// ---------------------------------------------------------------- sharing

/** Make sure the open design is saved to Drive; returns its file id. */
export async function ensureSavedForSharing(): Promise<string> {
  if (!isSignedIn()) throw new DriveError("auth", "Sign in with Google to share from Drive.", 401);
  if (!useDrive.getState().fileId) await saveNow({ thumbnail: true });
  else await saveNow();
  const id = useDrive.getState().fileId;
  if (!id) throw new DriveError("invalid", useDrive.getState().syncError ?? "The design could not be saved to Drive.");
  return id;
}

export const listPermissions = (fileId: string) => getRepo().client.listPermissions(fileId);

export async function setLinkAccess(fileId: string, anyone: boolean, current: DrivePermission[]) {
  const c = getRepo().client;
  const existing = current.filter((p) => p.type === "anyone");
  if (anyone && !existing.length) await c.createPermission(fileId, { type: "anyone", role: "reader" });
  if (!anyone) for (const p of existing) await c.deletePermission(fileId, p.id);
}

export const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

export async function addPerson(fileId: string, email: string, role: "reader" | "writer") {
  const e = email.trim().toLowerCase();
  if (!EMAIL.test(e) || e.length > 254) throw new DriveError("invalid", "Enter a valid email address.");
  return getRepo().client.createPermission(fileId, { type: "user", role, emailAddress: e }, true);
}

export const removePermission = (fileId: string, permissionId: string) => getRepo().client.deletePermission(fileId, permissionId);

// ---------------------------------------------------------------- media library

/** Uploads: read locally (validated, SVG sanitized) and keep a copy in Drive › Easel Designs › Uploads. */
export const driveMediaStore: MediaStore = {
  kind: "drive",
  async put(file) {
    const asset = await localMediaStore.put(file);
    if (!isSignedIn()) return asset;
    try {
      // Upload the sanitized bytes (for SVG) rather than the raw file.
      const blob = await (await fetch(asset.src)).blob();
      const f = await getRepo().uploadMedia(blob, asset.name, asset);
      const stored = { ...asset, driveId: f.id };
      mediaCache.set(f.id, Promise.resolve({ ...stored, id: f.id })); // no re-download for this session
      useDrive.getState().set({ media: [f, ...useDrive.getState().media.filter((m) => m.id !== f.id)], mediaError: null });
      return stored;
    } catch (e) {
      useDrive.getState().set({ mediaError: `Not saved to Drive: ${describeDriveError(e)}` });
      return asset;
    }
  },
};

export async function refreshMedia() {
  try {
    useDrive.getState().set({ media: await getRepo().listMedia(), mediaError: null });
  } catch (e) {
    useDrive.getState().set({ mediaError: describeDriveError(e) });
  }
}

const mediaCache = new Map<string, Promise<MediaAsset>>();

/** Download a Drive upload and validate it like a fresh upload (size, type, SVG sanitizing). */
export function loadDriveMedia(f: DriveFile): Promise<MediaAsset> {
  const hit = mediaCache.get(f.id);
  if (hit) return hit;
  const p = (async () => {
    const res = await getRepo().client.download(f.id);
    const blob = await res.blob();
    const asset = await localMediaStore.put(new File([blob], f.name, { type: blob.type || f.mimeType }));
    return { ...asset, id: f.id, driveId: f.id };
  })();
  mediaCache.set(f.id, p);
  p.catch(() => mediaCache.delete(f.id));
  return p;
}

// ---------------------------------------------------------------- user data sync (brand kits, recents)

let lastPull = 0;

export async function pullAll() {
  if (!isSignedIn()) return;
  lastPull = Date.now();
  const r = getRepo();
  applyingRemote = true;
  try {
    const b = useBrand.getState();
    const brand = await pullBrand(r, { version: b.version, activeKitId: b.activeKitId, kits: b.kits });
    useBrand.getState().replaceAll(brand.value);
    const rec = await pullRecents(r, useEditor.getState().recents, RECENTS_MAX);
    const fonts = await pullFontRecents(r, useEditor.getState().recentFonts);
    useEditor.setState({ recents: rec.value, recentFonts: fonts.value });
    // Batch 6A: starred Elements (same .easel/ merge hook pattern).
    const stars = await pullStarred(r, useElements.getState().starred);
    useElements.getState().setStarred(stars.value);
  } catch (e) {
    if (e instanceof DriveError && e.kind === "auth") expire();
  } finally {
    applyingRemote = false;
  }
}

/** Subscriptions that push local brand / recents changes to Drive (debounced). */
export function watchUserData(): () => void {
  const timers: Record<string, ReturnType<typeof setTimeout>> = {};
  const later = (k: string, fn: (r: DriveRepo) => Promise<void>) => {
    if (applyingRemote || !isSignedIn()) return;
    clearTimeout(timers[k]);
    timers[k] = setTimeout(() => {
      if (isSignedIn()) void fn(getRepo()).catch((e) => e instanceof DriveError && e.kind === "auth" && expire());
    }, SYNC_DELAY_MS);
  };
  const unBrand = useBrand.subscribe((s, p) => {
    if (s.kits !== p.kits || s.activeKitId !== p.activeKitId) later("brand", (r) => pushBrand(r, { version: s.version, activeKitId: s.activeKitId, kits: s.kits }));
  });
  const unRecents = useEditor.subscribe((s, p) => {
    if (s.recents !== p.recents) later("recents", (r) => pushRecents(r, useEditor.getState().recents));
    if (s.recentFonts !== p.recentFonts) later("fonts", (r) => pushFontRecents(r, useEditor.getState().recentFonts));
  });
  const unStars = useElements.subscribe((s, p) => {
    if (s.starred !== p.starred) later("starred", (r) => pushStarred(r, useElements.getState().starred));
  });
  const onFocus = () => {
    if (isSignedIn() && Date.now() - lastPull > 60_000) void pullAll();
  };
  window.addEventListener("focus", onFocus);
  return () => {
    unBrand();
    unRecents();
    unStars();
    window.removeEventListener("focus", onFocus);
    Object.values(timers).forEach(clearTimeout);
  };
}
