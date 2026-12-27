import type { EditorDocument } from "./schema";
import { parseDocument } from "./io";
import { DriveClient, DriveError, describeDriveError } from "./drive/client";
import { isDriveId } from "./drive/config";

/**
 * Batch 19: what /view/<fileId> can show, in order:
 *  A. this tab is signed in: the design read with the viewer's own token
 *     (works for designs shared with them by email once `drive.readonly` is
 *     granted), with their role (Can view / Can edit) from Drive;
 *  B. otherwise the public link: the browser API key when one is configured,
 *     then the server proxy (/api/share/view, no Google credentials at all);
 *  C. nothing public: "Sign in to view this shared design";
 *  D. signed in but still no access: "ask the owner… or switch accounts".
 * Every source is re-validated in the browser (zod + DOMPurify, parseDocument).
 */
export type SharedLoad =
  | { kind: "doc"; doc: EditorDocument; via: "token" | "key" | "public"; canEdit: boolean; canCopy: boolean }
  | { kind: "signin"; reason: "private" | "tooLarge" }
  | { kind: "needScope" }
  | { kind: "noAccess" }
  | { kind: "error"; message: string };

export const SHARE_API = "/api/share/view";

type Deps = {
  /** A Drive client on this tab's token, or null when signed out. */
  client: DriveClient | null;
  /** The session holds drive.readonly (or drive). */
  canReadShared: boolean;
  apiKey: string | null;
  fetch?: typeof fetch;
};

const invalid = (error: string): SharedLoad => ({ kind: "error", message: `This file isn't a valid Kanvas design: ${error}` });

async function viaToken(fileId: string, client: DriveClient): Promise<SharedLoad | DriveError> {
  try {
    const [meta, res] = await Promise.all([client.getShared(fileId), client.download(fileId)]);
    if (meta.trashed) return new DriveError("notFound", "This design is in the trash.", 404);
    const r = parseDocument(await res.text());
    if (!r.ok) return invalid(r.error);
    const doc = meta.name && meta.name !== r.doc.title ? { ...r.doc, title: meta.name } : r.doc;
    return { kind: "doc", doc, via: "token", canEdit: meta.capabilities?.canEdit === true, canCopy: meta.capabilities?.canCopy !== false };
  } catch (e) {
    return e instanceof DriveError ? e : new DriveError("server", "The shared design could not be loaded.");
  }
}

async function viaKey(fileId: string, apiKey: string, f?: typeof fetch): Promise<SharedLoad | null> {
  try {
    const res = await new DriveClient({ token: () => null, apiKey, fetch: f, retries: 1 }).download(fileId);
    const r = parseDocument(await res.text());
    return r.ok ? { kind: "doc", doc: r.doc, via: "key", canEdit: false, canCopy: false } : invalid(r.error);
  } catch {
    return null; // not public, or the key is missing / restricted: the server proxy decides
  }
}

/** The public link through the same-origin proxy. */
export async function viaPublic(fileId: string, f: typeof fetch = fetch): Promise<SharedLoad> {
  let res: Response;
  try {
    res = await f(`${SHARE_API}?id=${encodeURIComponent(fileId)}`, { cache: "no-store", credentials: "same-origin", headers: { accept: "application/json" } });
  } catch {
    return { kind: "error", message: "You're offline or the server can't be reached. Check your connection and try again." };
  }
  if (res.ok) {
    const r = parseDocument(await res.text());
    return r.ok ? { kind: "doc", doc: r.doc, via: "public", canEdit: false, canCopy: false } : invalid(r.error);
  }
  if (res.status === 403 || res.status === 404) return { kind: "signin", reason: "private" };
  if (res.status === 413) return { kind: "signin", reason: "tooLarge" };
  if (res.status === 422) return { kind: "error", message: "This file isn't a valid Kanvas design." };
  if (res.status === 400) return { kind: "error", message: "This view link isn't valid." };
  if (res.status === 429 || res.status === 503) return { kind: "error", message: "Too many requests right now. Wait a moment, then try again." };
  return { kind: "error", message: "The shared design could not be loaded. Try again in a moment." };
}

export async function loadSharedDesign(fileId: string, deps: Deps): Promise<SharedLoad> {
  if (!isDriveId(fileId)) return { kind: "error", message: "This view link isn't valid." };
  let tokenDenied = false;
  if (deps.client) {
    const r = await viaToken(fileId, deps.client);
    if (!(r instanceof DriveError)) return r;
    if (r.kind === "notFound" || r.kind === "permission") tokenDenied = true;
    else if (r.kind !== "auth") return { kind: "error", message: describeDriveError(r) };
  }
  if (deps.apiKey) {
    const k = await viaKey(fileId, deps.apiKey, deps.fetch);
    if (k) return k;
  }
  const pub = await viaPublic(fileId, deps.fetch);
  if (pub.kind !== "signin" || !tokenDenied) return pub;
  // Signed in and Drive said no: more access may be needed (drive.readonly), or this account has none.
  return deps.canReadShared ? { kind: "noAccess" } : { kind: "needScope" };
}
