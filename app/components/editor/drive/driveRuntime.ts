"use client";

import { useEditor, RECENTS_MAX } from "@/store/editor";
import { getPrefs } from "@/store/workspace";
import { useBrand } from "@/store/brand";
import { useDrive, isSignedIn } from "@/store/drive";
import { newId } from "@/lib/factory";
import { loadDocumentFonts } from "@/lib/fonts";
import { localMediaStore, setMediaStore, type MediaAsset, type MediaStore } from "@/lib/media";
import { getPageSize, type EditorDocument, type Page } from "@/lib/schema";
import { OWNER_ONLY_MESSAGE, VIEW_ONLY_SAVE_MESSAGE, activeRoleOf, resolveFileAccessRole, type FileRole } from "@/lib/drive/rbac";
import { ACCESS_DENIED_MESSAGE, COMPANY_EMAIL_ONLY_MESSAGE, DRIVE_API, ROOT_FOLDER_LABEL, googleConfig, inAllowedDomain, isAllowedWorkspaceEmail, kanvasViewLink, safeAvatarUrl, scopeCovers, verifyIdentity, type DriveExportKind } from "@/lib/drive/config";
import { classifyDesignType, designTypeOfFile, nativeFileFor, type DesignType, type NativeFile } from "@/lib/designType";
import { DriveClient, DriveError, describeDriveError, type DriveFile, type DrivePermission } from "@/lib/drive/client";
import { DriveRepo, MY_DRIVE, designName, visibleFolderOf } from "@/lib/drive/repo";
import { templateDrive } from "@/store/savedTemplates";
import {
  AuthError,
  type AuthErrorKind,
  clearSession,
  describeAuthError,
  fetchUserInfo,
  loadGis,
  readAccountHint,
  readSession,
  requestToken,
  revokeSession,
  revokeToken,
  saveAccountHint,
  saveSession,
  type DriveSession,
} from "@/lib/drive/auth";
import { pullBrand, pullFontRecents, pullRecents, pullStarred, pushBrand, pushFontRecents, pushRecents, pushStarred } from "@/lib/drive/sync";
import { useElements } from "@/store/elements";
import { showToast } from "@/store/app";
import { DOC_STORAGE_KEY, PREVIEW_STORAGE_KEY } from "@/lib/viewSource";
import { clearSessionHint, fetchPersistedSession, forgetPersistedSession, persistSession, saveSessionHint } from "@/lib/drive/persist";
import { setAiTokenProvider } from "@/lib/image/aiToken";
import { reportActivity } from "@/lib/activity";

/**
 * Batch 5 runtime: the one place that holds the Drive session and runs Drive
 * I/O for the editor (spec batch5-google-drive §4–§7).
 *
 * - The token sits in memory only (this module + lib/drive/auth; Batch 8).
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
/** Batch 17: the account Google's userinfo confirmed for this page (lower case), or null. */
let verifiedEmail: string | null = null;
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
/** Batch 8: aborts every in-flight Drive request at sign-out. */
let inflight = new AbortController();
/** Batch 8: debounced user-data pushes (cleared at sign-out). */
const syncTimers: Record<string, ReturnType<typeof setTimeout>> = {};

const token = () => (session && session.expiresAt > Date.now() ? session.accessToken : null);
// Batch 30: the lazy cloud AI client (lib/image/cloudClient) reads the in-memory token through this getter.
setAiTokenProvider(token);

function makeRepo() {
  return new DriveRepo(new DriveClient({ token, refresh: silentRefresh, signal: () => inflight.signal }));
}

// ---------------------------------------------------------------- Batch 8: folders (default save folder, names)

const DEFAULT_FOLDER_KEY = "easel:drive:defaultFolder:v1";
const EXPORT_FOLDER_KEY = "easel:drive:exportFolder:v1";

export interface FolderRef {
  id: string;
  name: string;
}

function readFolderPref(key: string): FolderRef | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null") as (FolderRef & { email?: string }) | null;
    const email = useDrive.getState().user?.emailAddress;
    if (v && typeof v.id === "string" && typeof v.name === "string" && (!v.email || v.email === email)) return { id: v.id, name: v.name.slice(0, 200) };
  } catch {
    /* ignore */
  }
  return null;
}

function writeFolderPref(key: string, f: FolderRef | null) {
  try {
    if (f) localStorage.setItem(key, JSON.stringify({ id: f.id, name: f.name, email: useDrive.getState().user?.emailAddress }));
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/** The folder new designs are saved in when none is chosen (null = Easel Designs). */
export const defaultSaveFolder = () => readFolderPref(DEFAULT_FOLDER_KEY);
export const setDefaultSaveFolder = (f: FolderRef | null) => writeFolderPref(DEFAULT_FOLDER_KEY, f);
/** Last folder an export was saved to (the export picker opens there). */
export const lastExportFolder = () => readFolderPref(EXPORT_FOLDER_KEY);

const folderNames = new Map<string, string>();

/** Display name of a Drive folder (cached; Easel Designs / My Drive known without a request). */
export async function folderNameOf(id: string | null): Promise<string | null> {
  if (!id) return null;
  if (id === MY_DRIVE) return "My Drive";
  if (id === useDrive.getState().rootId) return ROOT_FOLDER_LABEL;
  const hit = folderNames.get(id);
  if (hit) return hit;
  try {
    const f = await getRepo().getFolder(id);
    folderNames.set(id, f.name);
    return f.name;
  } catch {
    return null;
  }
}

export function rememberFolderName(id: string, name: string) {
  folderNames.set(id, name);
}

/** Keep `folderName` in step with `folderId`. */
async function syncFolderName() {
  const id = useDrive.getState().folderId;
  const name = await folderNameOf(id);
  if (useDrive.getState().folderId === id) useDrive.getState().set({ folderName: name });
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
  const before = useDrive.getState().folderId;
  // Batch 25: a teammate's file (ownedByMe false) keeps this account's own folder, never theirs.
  const parent = file && file.ownedByMe !== false ? (visibleFolderOf(file) ?? undefined) : undefined; // Batch 26: the folder it shows in (not .easel/)
  useDrive.getState().set({ fileId: file?.id ?? null, folderId: parent ?? before });
  writeBinding();
  if (useDrive.getState().folderId !== before || !useDrive.getState().folderName) void syncFolderName();
}

// ---------------------------------------------------------------- Batch 21: owner / editor / viewer

/** The role for the open design right now (fail-closed: unknown or loading = "viewer"). */
export const activeFileRole = (): FileRole => activeRoleOf(useDrive.getState());

/** Remember the role Drive's metadata gives for `file` (owned / owners / capabilities vs the verified account). */
function noteAccess(file: DriveFile): FileRole {
  const role = resolveFileAccessRole(file, verifiedEmail);
  useDrive.getState().set({ access: { fileId: file.id, role } });
  return role;
}

/**
 * The open design's role, asking Drive (one metadata GET, never a write) when
 * a bound file's role isn't known yet (e.g. after a reload restored the binding).
 * A file Drive can't find is left to the save path (which re-creates it as the user's own).
 */
async function ensureActiveRole(): Promise<FileRole> {
  const s = useDrive.getState();
  if (s.opening || !s.fileId || s.access?.fileId === s.fileId) return activeRoleOf(s);
  const fileId = s.fileId;
  try {
    const f = await getRepo().client.get(fileId);
    if (useDrive.getState().fileId === fileId) noteAccess(f);
  } catch (e) {
    if (e instanceof DriveError && e.kind === "notFound") return "owner";
    throw e;
  }
  return activeFileRole();
}

/**
 * Owner-only actions (add / remove people, General access, trash, delete
 * forever): refused before any mutating Drive request unless Drive says this
 * account owns `fileId`. The open design uses its known role; any other file
 * is checked with one metadata GET.
 */
async function requireOwner(fileId: string): Promise<void> {
  const s = useDrive.getState();
  let role: FileRole;
  if (s.opening) role = "viewer";
  else if (fileId === s.fileId && s.access?.fileId === fileId) role = s.access.role;
  else role = resolveFileAccessRole(await getRepo().client.get(fileId), verifiedEmail);
  if (role !== "owner") throw new DriveError("notOwner", OWNER_ONLY_MESSAGE, 403);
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
  // Batch 17: load GIS ahead of any click, so "Sign in" / "Reconnect" can open the popup on the click's own tick.
  void loadGis().catch(() => undefined);
  // Batch 8: already connected in this page (e.g. signed in on /login, then a client-side navigation).
  if (useDrive.getState().status === "signedIn" && session && readSession()) {
    // Batch 17: the editor mounts only after sign-in (/login), so the design it just loaded from this
    // browser is bound to its Drive file (or pushed to Drive) now, as connect() does for an open editor.
    const user = useDrive.getState().user;
    const doc = useEditor.getState().doc;
    if (user && boundDocId !== doc.id && (restoreBinding(user.emailAddress) || hasContent(doc))) void saveNow({ thumbnail: true });
    // Brand kits / recents / stars were merged on /login before the editor loaded this browser's copies: merge again.
    void pullAll();
    return "restored";
  }
  const s = readSession();
  if (s) {
    await connect(s, hint);
    return useDrive.getState().status === "signedIn" ? "restored" : "none";
  }
  useDrive.getState().set({ status: hint ? "expired" : "signedOut", hint });
  return "none";
}

/**
 * Interactive sign-in. Batch 17: call it straight from a click handler, with
 * nothing awaited before it. Everything up to `requestAccessToken` (which opens
 * the GIS popup) runs synchronously inside this call, before its first await,
 * so the click's user activation is still live and the popup is not blocked.
 */
export async function signIn(o: { scopes?: readonly string[] } = {}): Promise<AuthErrorKind | null> {
  const { clientId, domain } = googleConfig();
  const hint = useDrive.getState().hint;
  const pending = requestToken(clientId, { prompt: hint ? "" : "select_account", hint: hint?.email, domain, scopes: o.scopes });
  useDrive.getState().set({ status: "connecting", authError: null });
  try {
    const s = await pending;
    inflight = new AbortController();
    await connect(s, hint);
    return null;
  } catch (e) {
    useDrive.getState().set({ status: e instanceof AuthError && e.kind === "unconfigured" ? "unconfigured" : hint ? "expired" : "signedOut", authError: describeAuthError(e) });
    return e instanceof AuthError ? e.kind : "unavailable";
  }
}

/** Batch 19: does this tab's session hold `scope`? (`drive` covers `drive.readonly`.) */
export const hasSessionScope = (scope: string) => !!verifiedSession() && scopeCovers(session!.scope, scope);

/** Batch 19: a Drive client on this tab's token (null when signed out); used by the /view page. */
export const sessionClient = (): DriveClient | null => (verifiedSession() ? getRepo().client : null);

/**
 * Batch 20: this tab's token, but only once its identity passed every check
 * (verified @kahanievents.in, `hd`, Drive account) and it was stored by the
 * guarded `saveSession`. A token still being checked in connect() is never used.
 */
function verifiedSession(): DriveSession | null {
  const stored = readSession();
  return session && stored && stored.accessToken === session.accessToken && verifiedEmail === stored.email && isAllowedWorkspaceEmail(verifiedEmail) ? session : null;
}

/**
 * Batch 19: incremental authorization for the account already signed in
 * (e.g. `drive` on "Edit in Kanvas"). Call it straight from the click: the
 * GIS popup opens on this tick. The new token must belong to the same verified
 * account; anything else is revoked at once and the current session is kept.
 */
export async function grantScopes(scopes: readonly string[]): Promise<AuthErrorKind | "account" | null> {
  const { clientId, domain } = googleConfig();
  const email = useDrive.getState().user?.emailAddress ?? null;
  const pending = requestToken(clientId, { prompt: "", hint: email ?? undefined, domain, scopes });
  let s: DriveSession;
  try {
    s = await pending;
  } catch (e) {
    return e instanceof AuthError ? e.kind : "unavailable";
  }
  // Batch 20: the upgraded token gets all four checks itself (userinfo + its own Drive account), and must be this account.
  const [info, driveEmail] = await Promise.all([fetchUserInfo(s.accessToken), fetchDriveEmail(s.accessToken)]);
  const id = verifyIdentity(info, domain, driveEmail);
  if (!id.ok || !verifiedEmail || id.email !== verifiedEmail || email?.toLowerCase() !== verifiedEmail || !scopes.every((x) => scopeCovers(s.scope, x))) {
    await revokeToken(s.accessToken);
    return id.ok && id.email === verifiedEmail ? "scope" : "account";
  }
  session = s;
  saveSession(s, id.email);
  void persistSession(s); // Batch 26: the refresh-proof copy follows the upgraded token
  return null;
}

/** Batch 20: the Drive account of a token (`about?fields=user(emailAddress)`), or null. */
async function fetchDriveEmail(token: string): Promise<string | null> {
  try {
    const res = await fetch(`${DRIVE_API}/about?fields=${encodeURIComponent("user(emailAddress)")}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) return null;
    const j = (await res.json()) as { user?: { emailAddress?: unknown } } | null;
    return typeof j?.user?.emailAddress === "string" ? j.user.emailAddress : null;
  } catch {
    return null;
  }
}

/**
 * Batch 18: finish a same-tab (redirect) sign-in. The token came back in the
 * /login fragment (already scrubbed and state-checked by lib/drive/redirect);
 * it goes through exactly the same connect() as a popup token: Drive account,
 * verified @domain userinfo, revoke on any mismatch. Memory only.
 */
export async function signInWithSession(s: DriveSession): Promise<void> {
  const hint = useDrive.getState().hint;
  useDrive.getState().set({ status: "connecting", authError: null });
  inflight = new AbortController();
  await connect(s, hint);
}

let forgetting: Promise<void> = Promise.resolve();
let restoring: Promise<boolean> | null = null;

/**
 * Batch 26: after a reload, bring back the session the server kept in the HttpOnly
 * `kanvas_session` cookie. The token goes through exactly the same connect() as a fresh
 * sign-in (Drive account, verified @kahanievents.in userinfo, revoke on mismatch), and must
 * belong to the account the server verified; anything else clears the cookie. Resolves
 * true when this tab is signed in again. Never throws; one attempt at a time.
 */
export function restorePersistedSession(): Promise<boolean> {
  if (verifiedSession() && useDrive.getState().status === "signedIn") return Promise.resolve(true);
  restoring ??= (async () => {
    try {
      const p = await fetchPersistedSession();
      if (!p) return false;
      useDrive.getState().set({ domain: googleConfig().domain });
      const hint = useDrive.getState().hint;
      useDrive.getState().set({ status: "connecting", authError: null });
      inflight = new AbortController();
      await connect({ accessToken: p.accessToken, expiresAt: p.expiresAt, scope: p.scopes }, hint, { persist: false });
      if (useDrive.getState().status === "signedIn" && verifiedEmail === p.email) return true;
      // Not the account the server verified (or the token no longer works): never keep it.
      if (verifiedEmail && verifiedEmail !== p.email) {
        teardown();
        useDrive.getState().set({ status: "signedOut", user: null, fileId: null, access: null, folderId: null, rootId: null, sync: "local" });
      }
      await forgetPersistedSession();
      if (useDrive.getState().status === "connecting") useDrive.getState().set({ status: hint ? "expired" : "signedOut" });
      return false;
    } catch {
      return false;
    } finally {
      restoring = null;
    }
  })();
  return restoring;
}

/**
 * Use a different Google account. Batch 17: the chooser opens first, on the
 * click's tick (the old code signed out first, so the popup came after awaits
 * and was blocked); the old session is torn down and revoked once a new token
 * has been granted.
 */
export async function switchAccount(o: { scopes?: readonly string[] } = {}) {
  const { clientId, domain } = googleConfig();
  const pending = requestToken(clientId, { prompt: "select_account", domain, scopes: o.scopes });
  let s: DriveSession;
  try {
    s = await pending;
  } catch (e) {
    useDrive.getState().set({ authError: describeAuthError(e) });
    return;
  }
  if (isSignedIn()) await Promise.race([saveNow(), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]).catch(() => false);
  const old = teardown();
  if (old && old !== s.accessToken) await revokeSession(old);
  useDrive.getState().set({ user: null, hint: null, fileId: null, access: null, opening: null, viewOnly: null, folderId: null, folderName: null, rootId: null, sync: "local", syncError: null, media: [] });
  await connect(s, null);
}

/**
 * Batch 17: a 401 is never answered with a new GIS popup. Without a click the
 * browser blocks it ("[GSI_LOGGER] Failed to open popup window"), so the
 * session simply expires and the user gets one "Reconnect" click.
 */
async function silentRefresh(): Promise<string | null> {
  expire();
  return null;
}

/**
 * The session ended (401 after a refresh attempt, revoked token): Drive sync
 * pauses, every edit keeps going to the browser autosave, and the editor shows
 * "Session expired — Re-authenticate". Nothing is discarded.
 */
function expire() {
  const wasSignedIn = useDrive.getState().status === "signedIn";
  session = null;
  clearSession();
  void forgetPersistedSession(); // Batch 26: a dead token is never restored on the next reload
  clearTimeout(saveTimer);
  setMediaStore(localMediaStore);
  const d = useDrive.getState();
  d.set({ status: d.hint ? "expired" : "signedOut", sync: d.fileId ? "error" : "local", syncError: d.fileId ? describeDriveError(new DriveError("auth", "")) : null, sessionLost: wasSignedIn || d.sessionLost });
}

async function connect(s: DriveSession, hint: ReturnType<typeof readAccountHint>, o: { persist?: boolean } = {}) {
  // Batch 20: the token is only *pending* here (used for the identity checks below). It reaches the
  // stored session (saveSession, guarded) and the "signedIn" status only after all four checks pass.
  session = s;
  repo = makeRepo();
  const d = useDrive.getState();
  d.set({ status: "connecting" });
  try {
    const about = await repo.client.about();
    const { domain } = googleConfig();
    // Batch 17: Google's verified identity must be an exact @domain address and the Drive account itself.
    const info = inAllowedDomain(about.emailAddress, domain) ? await fetchUserInfo(s.accessToken) : null;
    const id = verifyIdentity(info, domain, about.emailAddress);
    if (session !== s) return; // signed out / switched while checking
    if (!id.ok) {
      await refuseAccount();
      return;
    }
    verifiedEmail = id.email;
    saveSession(s, id.email);
    const user = { displayName: String(about.displayName ?? "").slice(0, 200), emailAddress: about.emailAddress, photoLink: safeAvatarUrl(about.photoLink) ?? undefined };
    if (hint && hint.email !== user.emailAddress) localStorage.removeItem(BINDING_KEY); // another account
    const newHint = { email: user.emailAddress, name: user.displayName || user.emailAddress };
    saveAccountHint(newHint);
    d.set({ status: "signedIn", user, hint: newHint, authError: null, sessionLost: false });
    // Batch 26: refresh-proof session (HttpOnly sealed cookie, re-verified by the server) + a token-free hint.
    saveSessionHint(id.email);
    if (o.persist !== false) void persistSession(s);
    setMediaStore(driveMediaStore);
    const rootId = await repo.ensureRoot();
    const bound = restoreBinding(user.emailAddress);
    // Batch 8: an unsaved design goes to the user's default save folder (if set), else Easel Designs.
    d.set({ rootId, folderId: useDrive.getState().folderId ?? defaultSaveFolder()?.id ?? rootId });
    void syncFolderName();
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
    // Batch 17: only an identity this page already verified may stay "signed in" without the network.
    if (e instanceof DriveError && e.kind === "offline" && hint && verifiedEmail === hint.email.toLowerCase()) {
      // Token still valid but no network: stay "signed in" and retry when back online. Batch 20: kept under the
      // account this page already verified; the reconnect (connect() again once online) re-runs every check.
      saveSession(s, verifiedEmail);
      d.set({ status: "signedIn", user: { displayName: hint.name, emailAddress: hint.email }, hint, sync: "offline", syncError: describeDriveError(e) });
      restoreBinding(hint.email);
      return;
    }
    if (session === s) {
      session = null;
      clearSession();
    }
    d.set({ status: hint ? "expired" : "signedOut", authError: describeDriveError(e) });
  }
}

/** An account outside the Workspace domain: nothing is read or written; the token is revoked. */
async function refuseAccount() {
  const t = teardown();
  await revokeSession(t);
  // Batch 20: one fixed message whatever was chosen (no attacker-supplied text is echoed).
  const e = new AuthError("domain", ACCESS_DENIED_MESSAGE);
  useDrive.getState().set({ status: "signedOut", user: null, hint: null, authError: describeAuthError(e), fileId: null, access: null, opening: null, viewOnly: null, folderId: null, rootId: null, sync: "local", syncError: null });
}

/**
 * Batch 8 sign-out teardown: one last save attempt (the browser autosave keeps
 * the design whatever happens), then every in-flight Drive request is aborted,
 * autosave and sync timers stop, the token is revoked with Google, GIS
 * auto-select is disabled, and the token, profile, binding, folder caches and
 * media list are wiped. Resolves `saved: false` if the last save failed (the
 * design is still in this browser).
 */
export async function signOut(): Promise<{ saved: boolean }> {
  let saved = true;
  if (isSignedIn()) saved = (await Promise.race([saveNow(), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]).catch(() => false)) !== false;
  const t = teardown();
  await Promise.all([revokeSession(t), forgetting]);
  // Batch 17: a design already safe in Drive is not left behind in this browser (shared computers).
  if (saved) {
    try {
      localStorage.removeItem(DOC_STORAGE_KEY);
      localStorage.removeItem(PREVIEW_STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
  }
  useDrive.getState().set({ status: "signedOut", user: null, hint: null, authError: null, fileId: null, access: null, opening: null, viewOnly: null, folderId: null, folderName: null, rootId: null, sync: "local", syncError: null, lastSavedAt: null, native: null, media: [], dialog: null, sessionLost: false });
  return { saved };
}

/** Batch 17: drop the session and every Drive cache in memory; returns the token to revoke. */
function teardown(): string | null {
  const t = session?.accessToken ?? null;
  verifiedEmail = null;
  clearSession();
  // Batch 26: the server-kept session goes with the in-memory one (sign-out, switch, refused account).
  forgetting = forgetPersistedSession();
  clearSessionHint();
  inflight.abort();
  inflight = new AbortController();
  session = null;
  repo?.reset();
  repo = null;
  boundDocId = null;
  lastSavedDoc = null;
  rerun = false;
  clearTimeout(saveTimer);
  clearTimeout(companionTimer);
  companionSynced.clear();
  companionFailures = 0;
  smtpProbe = null;
  for (const k of Object.keys(syncTimers)) clearTimeout(syncTimers[k]);
  mediaCache.clear();
  folderNames.clear();
  try {
    localStorage.removeItem(BINDING_KEY);
  } catch {
    /* ignore */
  }
  setMediaStore(localMediaStore);
  return t;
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
    const { width, height } = getPageSize(doc, doc.pages[0]);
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
 * Batch 7E / 8: save an exported file (PPTX / PDF / PNG / JPG / SVG) to the Drive
 * folder the user picked (default: the open design's folder, else Easel Designs)
 * with its real extension and MIME type. The editable project keeps saving as before.
 */
export async function saveExportToDrive(o: { filename: string; kind: DriveExportKind; content: Blob; folder?: FolderRef | null }): Promise<{ file: DriveFile; folderId: string }> {
  const d = useDrive.getState();
  const r = getRepo();
  const folderId = o.folder?.id ?? d.folderId ?? d.rootId ?? (await r.ensureRoot());
  const file = await r.saveExport({ filename: o.filename, kind: o.kind, content: o.content, parentId: folderId, docId: useEditor.getState().doc.id });
  if (o.folder) {
    rememberFolderName(o.folder.id, o.folder.name);
    writeFolderPref(EXPORT_FOLDER_KEY, o.folder);
  }
  return { file, folderId: file.parents?.[0] ?? folderId };
}

/**
 * Batch 8 (File › Save to folder…): save the open design into `folder`. Not yet in Drive:
 * it is created there. Already saved elsewhere: it is moved there (same file, no copy).
 * `makeDefault` also makes it the folder new designs are saved in.
 */
export async function saveToFolder(folder: FolderRef, o: { makeDefault?: boolean } = {}): Promise<boolean> {
  rememberFolderName(folder.id, folder.name);
  if (o.makeDefault) setDefaultSaveFolder(folder);
  const d = useDrive.getState();
  if (d.fileId && d.folderId !== folder.id) {
    try {
      await getRepo().move(d.fileId, folder.id);
    } catch (e) {
      fail(e);
    }
  }
  useDrive.getState().set({ folderId: folder.id, folderName: folder.id === useDrive.getState().rootId ? ROOT_FOLDER_LABEL : folder.name });
  writeBinding();
  useDrive.getState().bumpLists();
  return saveNow({ thumbnail: true });
}

/**
 * Batch 8: Ctrl+S / File › Save to Drive with feedback: "Saving…", then
 * "Saved to <folder>" or "Save failed: … Your changes are kept in this browser."
 */
export async function saveWithFeedback(): Promise<boolean> {
  const d = useDrive.getState();
  if (d.status !== "signedIn") {
    showToast(d.status === "expired" ? "Saved in this browser. Reconnect Google Drive to save there too." : "Saved in this browser");
    return false;
  }
  showToast("Saving…");
  const ok = await saveNow({ thumbnail: true });
  if (ok) {
    companionFailures = 0; // Batch 26: an explicit Save always gets a fresh round of retries
    void syncCompanionNow();
  } // Batch 25: the native .pptx / .pdf, after the save (never blocks it)
  const after = useDrive.getState();
  showToast(ok ? `Saved to ${after.folderName ?? "Google Drive"}` : `Save failed: ${after.syncError ?? "Google Drive didn't accept the save."} Your changes are kept in this browser.`);
  return ok;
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
  // Batch 21: nothing is written while a design is being opened, nor for a view-only design (no request at all).
  if (d.opening) return false;
  if (d.fileId && boundDocId === doc.id) {
    let role: FileRole;
    try {
      role = await ensureActiveRole();
    } catch (e) {
      const kind = e instanceof DriveError ? e.kind : "invalid";
      if (kind === "auth") expire();
      else d.set({ sync: kind === "offline" ? "offline" : "error", syncError: describeDriveError(e) });
      return false;
    }
    if (role === "viewer") {
      useDrive.getState().set({ sync: "error", syncError: VIEW_ONLY_SAVE_MESSAGE });
      return false;
    }
  }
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
    reportActivity(!fileId || recreated ? "design_created" : "design_saved", doc.title, { docId: doc.id }); // Batch 37: admin Team Activity
    noteAccess(file);
    if (useEditor.getState().doc.id === doc.id) bind(doc.id, file);
    const changedSince = useEditor.getState().doc !== doc;
    useDrive.getState().set({
      sync: changedSince ? "saving" : "saved",
      lastSavedAt: file.modifiedTime ?? new Date().toISOString(),
      syncError: recreated ? "The Drive file was missing, so Kanvas saved this design as a new file." : null,
    });
    if (!fileId || recreated || renamed) useDrive.getState().bumpLists();
    if (changedSince) rerun = true;
    else scheduleCompanionSync(!fileId || recreated ? FIRST_COMPANION_MS : COMPANION_IDLE_MS); // Batch 26: a new design's native copy within ~2 s; then after COMPANION_IDLE_MS settled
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
    // Batch 34: File › Settings › Auto-save off = Drive saves on Ctrl+S / File › Save only (the browser copy always autosaves).
    if (isSignedIn() && s.doc !== lastSavedDoc && getPrefs().autosave) scheduleSave();
  });
}

// ---------------------------------------------------------------- file actions

function fail(e: unknown): never {
  if (e instanceof DriveError && e.kind === "auth") expire();
  useDrive.getState().set({ syncError: describeDriveError(e) });
  throw e;
}

/**
 * Open a design from Drive (the current one is saved first). Batch 21: while
 * its metadata loads the role is "viewer" (no save, no sharing admin). A
 * view-only design is never loaded into the editor nor bound: it resolves
 * "viewer" and the editor sends the user to /view/<id> (store `viewOnly`).
 */
export async function openDesign(fileId: string): Promise<FileRole> {
  await saveNow();
  useDrive.getState().set({ opening: fileId });
  try {
    const { file, doc } = await getRepo().openDesign(fileId);
    const role = resolveFileAccessRole(file, verifiedEmail);
    if (role === "viewer") {
      useDrive.getState().set({ viewOnly: file.id });
      return role;
    }
    boundDocId = doc.id;
    // Set before loadDocument: the document subscription runs synchronously and must not re-save it.
    lastSavedDoc = doc;
    // Batch 25: a teammate's design lives in their folder, which this account usually can't read;
    // an editor keeps their own Kanvas folder (saves still go to the shared file by id).
    const folderId = role === "owner" ? visibleFolderOf(file) : null;
    useDrive.getState().set({ fileId: file.id, access: { fileId: file.id, role }, folderId, sync: "saved", syncError: null, lastSavedAt: file.modifiedTime ?? null });
    writeBinding();
    void syncFolderName();
    useEditor.getState().loadDocument(doc);
    void loadDocumentFonts(doc.pages);
    return role;
  } catch (e) {
    return fail(e);
  } finally {
    useDrive.getState().set({ opening: null });
  }
}

/** New design in a Drive folder (created right away so it shows up in Projects); `from` starts it with template pages and a title (fresh undo history). */
export async function newDesign(folderId: string | null, width = 1920, height = 1080, from?: { pages: Page[]; title?: string }) {
  await saveNow();
  boundDocId = null;
  useDrive.getState().set({ fileId: null, folderId: folderId ?? defaultSaveFolder()?.id ?? useDrive.getState().rootId });
  writeBinding();
  void syncFolderName();
  useEditor.getState().newDocument(width, height);
  if (from?.pages.length) {
    const d = useEditor.getState().doc;
    useEditor.getState().loadDocument({ ...d, title: from.title ?? d.title, pages: from.pages });
  }
  if (isSignedIn()) await saveNow({ thumbnail: true });
}

/** Save As: a copy of the open design under a new name (Batch 8: in a chosen folder); the editor switches to the copy. */
export async function saveAs(name: string, folder?: FolderRef | null) {
  await saveNow();
  const cur = useEditor.getState().doc;
  const now = new Date().toISOString();
  const copy: EditorDocument = { ...structuredClone(cur), id: newId("doc"), title: designName(name), createdAt: now, updatedAt: now };
  try {
    const d = useDrive.getState();
    if (folder) rememberFolderName(folder.id, folder.name);
    const file = await getRepo().saveDesign(copy, { parentId: folder?.id ?? d.folderId ?? d.rootId, thumbnail: await makeThumbnail(copy) });
    reportActivity("design_created", copy.title, { docId: copy.id });
    noteAccess(file);
    boundDocId = copy.id;
    // Batch 26: the copy's JSON sits in <folder>/.easel/; the folder the user works in is the visible one.
    useDrive.getState().set({ fileId: file.id, folderId: visibleFolderOf(file) ?? d.folderId, sync: "saved", lastSavedAt: file.modifiedTime ?? now });
    writeBinding();
    void syncFolderName();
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
      void syncFolderName();
    }
    useDrive.getState().bumpLists();
    return f;
  } catch (e) {
    return fail(e);
  }
}

export async function trashFile(fileId: string) {
  try {
    await requireOwner(fileId); // Batch 21: only the owner deletes; nothing is sent otherwise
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
    await requireOwner(fileId);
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
  void syncCompanionNow(); // Batch 25: the shared file's native .pptx / .pdf is fresh in Drive
  return id;
}

export const listPermissions = (fileId: string) => getRepo().client.listPermissions(fileId);

/** Batch 19: "Make a copy to my Drive" from /view: a new design file of the signer's own (drive.file covers it). */
export async function saveCopyToDrive(doc: EditorDocument): Promise<string> {
  const copy: EditorDocument = { ...doc, id: newId("doc"), title: `Copy of ${doc.title || "design"}`.slice(0, 200) };
  const f = await getRepo().saveDesign(copy, { parentId: defaultSaveFolder()?.id ?? undefined });
  reportActivity("design_created", copy.title, { docId: copy.id });
  useDrive.getState().bumpLists();
  return f.id;
}

export async function setLinkAccess(fileId: string, anyone: boolean, current: DrivePermission[]) {
  await requireOwner(fileId); // Batch 21: General access is the owner's
  const c = getRepo().client;
  const existing = current.filter((p) => p.type === "anyone");
  if (anyone && !existing.length) await c.createPermission(fileId, { type: "anyone", role: "reader" });
  if (!anyone) for (const p of existing) await c.deletePermission(fileId, p.id);
}

export const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

/** Batch 25: who emails the person just added: Kanvas (branded, SMTP on the server) or Google Drive. */
export type ShareEmailVia = "kanvas" | "drive";

/** Batch 25: the text of Drive's own share email when Kanvas can't send one: the direct Kanvas link. */
export const driveShareMessage = (fileId: string) => `Shared a Kanvas design with you.\n\nOpen directly in Kanvas:\n${kanvasViewLink(fileId)}`;

const SMTP_PROBE_TTL_MS = 60_000;
let smtpProbe: { at: number; value: boolean } | null = null;

/**
 * Batch 25: can the server send the branded email? (GET /api/share/notify → `{ smtpConfigured }`,
 * cached for a minute.) Any failure is `false`, so Drive sends its own email: never a silent share.
 * A failed probe isn't cached.
 */
export async function shareEmailCapability(): Promise<boolean> {
  if (smtpProbe && Date.now() - smtpProbe.at < SMTP_PROBE_TTL_MS) return smtpProbe.value;
  try {
    const res = await fetch("/api/share/notify", { method: "GET", cache: "no-store", credentials: "same-origin", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(5_000) });
    const body = (await res.json().catch(() => null)) as { smtpConfigured?: unknown } | null;
    if (!res.ok || typeof body?.smtpConfigured !== "boolean") return false;
    smtpProbe = { at: Date.now(), value: body.smtpConfigured };
    return body.smtpConfigured;
  } catch {
    return false;
  }
}

/**
 * Add a @kahanievents.in person (owner only). Batch 25: exactly one email, always:
 * - SMTP configured: Drive's email off (`sendNotificationEmail=false`); the caller then sends the
 *   branded Kanvas email (notifyShareEmail);
 * - otherwise: Drive sends its own email (`sendNotificationEmail=true`) with the direct
 *   `${KANVAS_APP_ORIGIN}/view/<id>` link as its message.
 */
export async function addPerson(fileId: string, email: string, role: "reader" | "writer"): Promise<DrivePermission & { emailVia: ShareEmailVia }> {
  const e = email.trim().toLowerCase();
  if (!EMAIL.test(e) || e.length > 254) throw new DriveError("invalid", "Enter a valid email address.");
  // Batch 20: company addresses only (DriveClient.createPermission enforces it again before any request).
  if (!isAllowedWorkspaceEmail(e)) throw new DriveError("invalid", COMPANY_EMAIL_ONLY_MESSAGE);
  await requireOwner(fileId); // Batch 21: only the owner adds people
  const kanvas = await shareEmailCapability();
  const permission = await getRepo().client.createPermission(fileId, { type: "user", role, emailAddress: e }, !kanvas, kanvas ? undefined : driveShareMessage(fileId));
  // Batch 26: the teammate also sees the real .pptx / .pdf / .png in Drive (same role, no second email).
  void companionOf(fileId).then((c) => c && getRepo().client.createPermission(c.id, { type: "user", role, emailAddress: e }, false).catch(() => undefined));
  return { ...permission, emailVia: kanvas ? "kanvas" : "drive" };
}

export type ShareEmailOutcome = "sent" | "not_configured" | "failed" | "drive";

/**
 * Batch 23: ask /api/share/notify to send the branded "Open in Kanvas" email to
 * a teammate just added. Owner only (requireOwner), the in-memory token goes in
 * the Authorization header (never a URL); the server re-verifies everything.
 * Never throws: a failed or unconfigured email leaves the Drive share in place.
 */
export async function notifyShareEmail(fileId: string, email: string, role: "reader" | "writer", designTitle?: string): Promise<ShareEmailOutcome> {
  try {
    await requireOwner(fileId);
    const t = token();
    if (!t) return "failed";
    const res = await fetch("/api/share/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: JSON.stringify({ fileId, recipientEmail: email.trim().toLowerCase(), role: role === "writer" ? "editor" : "viewer", designTitle: (designTitle ?? "").slice(0, 140) }),
      cache: "no-store",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => null)) as { sent?: unknown; code?: unknown } | null;
    if (res.ok && body?.sent === true) return "sent";
    return body?.code === "SMTP_NOT_CONFIGURED" ? "not_configured" : "failed";
  } catch {
    return "failed";
  }
}

// ---------------------------------------------------------------- Batch 25: native companion (.pptx / .pdf)

/**
 * Batch 26: how long the design must stay unchanged after an autosave before its native copy is
 * re-exported (explicit Save / Ctrl+S / Share: at once). Batch 25 waited 20 s, long enough that
 * people checked Drive (or reloaded, which ended the timer) first. Still never on the keystroke
 * path: each edit restarts the wait, and nothing is exported while the design keeps changing.
 */
export const COMPANION_IDLE_MS = 4_000;
/** Batch 26: the first save of a new design gets its native copy this soon. */
export const FIRST_COMPANION_MS = 1_500;
/** Batch 26: a failed native sync is retried this long after (twice), then reported as failed. */
export const COMPANION_RETRY_MS = [10_000, 30_000];
let companionFailures = 0;
let companionTimer: ReturnType<typeof setTimeout> | undefined;
let companionRun: Promise<boolean> | null = null;
let companionAgain = false;
/** Drive file id → the document last written as its companion (same document object = nothing to do). */
const companionSynced = new Map<string, EditorDocument>();

/** Builds the native file (replaceable for tests: jsdom has no canvas). Lazy: the exporters load on first use only. */
export const companionExport = {
  async build(doc: EditorDocument, native: NativeFile): Promise<Blob> {
    const { exportDesign } = await import("@/lib/export");
    const pages = doc.pages.map((_, i) => i);
    if (native.format === "pptx") return (await exportDesign(doc, { format: "pptx", pages })).blob;
    if (native.format === "png") return (await exportDesign(doc, { format: "png", pages: [0], scale: 1 })).blob;
    return (await exportDesign(doc, { format: "pdf", pages, pdfPreset: "compressed" })).blob;
  },
};

/** Refresh the companion once the design has been idle (called after each successful autosave). */
export function scheduleCompanionSync(delay = COMPANION_IDLE_MS) {
  clearTimeout(companionTimer);
  // Batch 26: the background export waits for an idle moment (at most 3 s more), so it never competes with typing or a save.
  companionTimer = setTimeout(() => {
    const ric = typeof window !== "undefined" ? window.requestIdleCallback : undefined;
    if (ric) ric(() => void syncCompanionNow(), { timeout: 3000 });
    else void syncCompanionNow();
  }, delay);
}

// Batch 26: the native-copy status belongs to one file; switching designs (open, new, copy, sign-out) clears it.
useDrive.subscribe((s, prev) => {
  if (s.fileId !== prev.fileId && s.native) useDrive.getState().set({ native: null });
});

/** Refresh the open design's companion now (File › Save, Ctrl+S, Share). Serialized; never throws. */
export function syncCompanionNow(): Promise<boolean> {
  clearTimeout(companionTimer);
  if (companionRun) {
    companionAgain = true;
    return companionRun;
  }
  companionRun = (async () => {
    let ok = false;
    do {
      companionAgain = false;
      ok = await runCompanion();
    } while (companionAgain);
    return ok;
  })().finally(() => {
    companionRun = null;
  });
  return companionRun;
}

async function runCompanion(): Promise<boolean> {
  try {
    const d = useDrive.getState();
    const doc = useEditor.getState().doc;
    // Only the saved state of a design bound to Drive (never unsaved edits, never while one is opening).
    if (!isSignedIn() || d.opening || !d.fileId || boundDocId !== doc.id || lastSavedDoc !== doc) return false;
    return await syncNativeDriveCopy(doc, d.fileId, d.folderId ?? d.rootId ?? (await getRepo().ensureRoot()));
  } catch {
    return false;
  }
}

/**
 * Batch 25: write the design's native copy next to it in Drive (`<title>.pptx` for a
 * presentation, `<title>.pdf` otherwise; one linked file, updated in place) so Drive shows a real
 * type and preview. Owner only; best effort and isolated: an export or Drive failure is swallowed,
 * never touches the design's own save state, and is retried on the next save.
 */
export async function syncNativeDriveCopy(doc: EditorDocument, sourceFileId: string, folderId: string): Promise<boolean> {
  if (activeFileRole() !== "owner" || useDrive.getState().fileId !== sourceFileId) return false;
  if (companionSynced.get(sourceFileId) === doc) return true;
  const type = classifyDesignType(doc.size);
  const native = nativeFileFor(type, doc.pages.length);
  const ext = native.ext.slice(1).toUpperCase();
  const setNative = (v: DriveStateNative) => useDrive.getState().fileId === sourceFileId && useDrive.getState().set({ native: v });
  setNative({ state: "syncing", ext });
  try {
    const content = await companionExport.build(doc, native);
    if (activeFileRole() !== "owner" || useDrive.getState().fileId !== sourceFileId) return false;
    const f = await getRepo().saveCompanion({ sourceId: sourceFileId, type, title: doc.title, content, parentId: folderId, native });
    companionSynced.set(sourceFileId, doc);
    companionFailures = 0;
    setNative({ state: "synced", ext, fileId: f.id });
    return true;
  } catch (e) {
    // Batch 26: never silent. The reason is shown ("PPTX sync retrying…") and the sync is retried.
    const error = e instanceof DriveError ? describeDriveError(e) : (e as Error)?.message || "The export failed.";
    const retry = COMPANION_RETRY_MS[companionFailures];
    companionFailures++;
    setNative({ state: retry === undefined ? "failed" : "retrying", ext, error: error.slice(0, 200) });
    if (retry !== undefined) scheduleCompanionSync(retry);
    return false;
  }
}

type DriveStateNative = NonNullable<ReturnType<typeof useDrive.getState>["native"]>;

/** Batch 26: the open design's native copy (for mirroring Share changes), or null. */
async function companionOf(fileId: string): Promise<DriveFile | null> {
  try {
    return (await getRepo().findCompanions(fileId))[0] ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Batch 25: Shared with me

export interface SharedDesign {
  file: DriveFile;
  /** Batch 21 role for this account: "editor" (Can edit) or "viewer" (Can view); never "owner". */
  role: Exclude<FileRole, "owner">;
  type: DesignType;
  owner: { name: string; email: string };
}

/** Kanvas designs teammates shared with this account, with the role this account has on each. */
export async function listSharedWithMe(): Promise<SharedDesign[]> {
  const files = await getRepo().listSharedWithMeDesigns();
  const out: SharedDesign[] = [];
  for (const f of files) {
    const role = resolveFileAccessRole(f, verifiedEmail);
    if (role === "owner") continue;
    const o = f.owners?.[0];
    out.push({ file: f, role, type: designTypeOfFile(f), owner: { name: (o?.displayName || o?.emailAddress || "a teammate").slice(0, 80), email: (o?.emailAddress ?? "").slice(0, 254) } });
  }
  return out;
}

export async function removePermission(fileId: string, permissionId: string) {
  await requireOwner(fileId); // Batch 21: only the owner removes people
  const client = getRepo().client;
  const who = (await client.listPermissions(fileId).catch(() => [])).find((p) => p.id === permissionId)?.emailAddress?.toLowerCase();
  const r = await client.deletePermission(fileId, permissionId);
  // Batch 26: the native copy loses the same person (best effort).
  if (who)
    void companionOf(fileId).then(async (c) => {
      if (!c) return;
      const p = (await client.listPermissions(c.id).catch(() => [])).find((x) => x.emailAddress?.toLowerCase() === who && x.role !== "owner");
      if (p) await client.deletePermission(c.id, p.id).catch(() => undefined);
    });
  return r;
}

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
  const timers = syncTimers;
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
