import { COMPANY_EMAIL_ONLY_MESSAGE, DRIVE_API, DRIVE_UPLOAD_API, FOLDER_MIME, WORKSPACE_DOMAIN, isAllowedWorkspaceEmail } from "./config";
import { driveQueryLiteral } from "../security";
import { ACCESS_FIELDS } from "./rbac";

/**
 * Batch 5: a small, dependency-free Google Drive v3 REST client.
 *
 * - Every request carries `Authorization: Bearer <token>`. Without a token, it
 *   falls back to `key=<apiKey>`, which works only for files shared with
 *   "Anyone with the link".
 * - A 401 asks the token source for a fresh token once, then gives up with `auth`.
 * - 429 / 5xx (and 403 rate-limit reasons) retry with exponential backoff.
 * - Errors are classified into `DriveErrorKind`, which the UI turns into clear
 *   offline / signed-out / permission / not-found states.
 */

/** Batch 21: "notOwner" = refused by Kanvas before any request (owner-only action, or a view-only design). */
export type DriveErrorKind = "offline" | "auth" | "permission" | "notFound" | "rateLimit" | "server" | "invalid" | "notOwner";

export class DriveError extends Error {
  constructor(
    public kind: DriveErrorKind,
    message: string,
    public status = 0,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  trashed?: boolean;
  explicitlyTrashed?: boolean;
  createdTime?: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
  /** Batch 25: "Kanvas <type> · Open in Kanvas: <link>" on designs. */
  description?: string;
  thumbnailLink?: string;
  size?: string;
  /** Batch 21: who may do what (lib/drive/rbac resolveFileAccessRole). */
  ownedByMe?: boolean;
  owners?: { emailAddress?: string; displayName?: string }[];
  capabilities?: { canEdit?: boolean; canCopy?: boolean; canShare?: boolean; canDelete?: boolean };
}

export interface DrivePermission {
  id: string;
  type: "user" | "group" | "domain" | "anyone";
  role: "owner" | "organizer" | "fileOrganizer" | "writer" | "commenter" | "reader";
  emailAddress?: string;
  displayName?: string;
}

export interface DriveUser {
  displayName: string;
  emailAddress: string;
  photoLink?: string;
}

// Batch 21: ownership and capabilities come with every file, so the role is known wherever a file is.
export const FILE_FIELDS = `id,name,mimeType,parents,trashed,explicitlyTrashed,createdTime,modifiedTime,appProperties,description,thumbnailLink,size,${ACCESS_FIELDS}`;

export interface DriveClientOptions {
  /** Current access token, or null when signed out. */
  token: () => string | null;
  /** Called once on a 401; resolves to a fresh token or null. */
  refresh?: () => Promise<string | null>;
  apiKey?: string | null;
  fetch?: typeof fetch;
  /** Backoff sleep (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
  /** Batch 8: aborts every in-flight request (sign-out). An aborted request fails as `auth`. */
  signal?: () => AbortSignal | undefined;
}

/** Quote a value for a Drive `q` expression (Batch 8: one tested escaper, lib/security escapeDriveQuery). */
export const qs = (v: string) => driveQueryLiteral(v);

/**
 * Batch 8: nothing is ever created without an explicit parent (no implicit
 * "My Drive" root uploads). Easel's own top folder is created with the
 * explicit parent "root"; everything else lives inside it or in a folder
 * the user picked.
 */
function requireParents(parents: string[] | undefined): string[] {
  if (!parents?.length || parents.some((p) => typeof p !== "string" || !p)) throw new DriveError("invalid", "Refusing to create a Drive file without a parent folder.");
  return parents;
}

/** Human message per error kind (used by every Drive UI). */
export function describeDriveError(e: unknown): string {
  if (!(e instanceof DriveError)) return (e as Error)?.message || "Something went wrong with Google Drive.";
  switch (e.kind) {
    case "offline":
      return "You're offline. Changes are kept in this browser and saved to Drive when you reconnect.";
    case "auth":
      return "Your Google session has expired. Reconnect to keep saving to Drive.";
    case "permission":
      return "Kanvas doesn't have permission for this Drive file. Open it from Kanvas or ask the owner for access.";
    case "notFound":
      return "This file doesn't exist in your Drive any more, or it isn't shared with Kanvas.";
    case "rateLimit":
      return "Google Drive is busy. Kanvas will try again shortly.";
    case "server":
      return "Google Drive is having trouble right now. Kanvas will try again shortly.";
    default:
      return e.message || "Google Drive rejected the request.";
  }
}

type Query = Record<string, string | number | boolean | undefined>;

interface RequestOpts {
  query?: Query;
  body?: BodyInit;
  headers?: Record<string, string>;
  upload?: boolean;
  /** Return the raw Response (downloads). */
  raw?: boolean;
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

export class DriveClient {
  private opts: DriveClientOptions;
  constructor(opts: DriveClientOptions) {
    this.opts = opts;
  }

  private url(path: string, upload: boolean, query: Query = {}, withKey: boolean) {
    const u = new URL((upload ? DRIVE_UPLOAD_API : DRIVE_API) + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v));
    if (withKey && this.opts.apiKey) u.searchParams.set("key", this.opts.apiKey);
    return u.toString();
  }

  async request<T = unknown>(method: string, path: string, o: RequestOpts = {}): Promise<T> {
    if (path.includes(BAD_ID) || Object.values(o.query ?? {}).some((v) => v === BAD_ID)) throw new DriveError("invalid", "Invalid Google Drive id.", 400);
    const f = this.opts.fetch ?? fetch;
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const retries = this.opts.retries ?? 3;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) throw new DriveError("offline", "Offline");
      const token = this.opts.token();
      if (!token && !this.opts.apiKey) throw new DriveError("auth", "Not signed in to Google Drive.", 401);
      const headers: Record<string, string> = { ...o.headers };
      if (token) headers.Authorization = `Bearer ${token}`;
      let res: Response;
      const signal = this.opts.signal?.();
      if (signal?.aborted) throw new DriveError("auth", "Signed out of Google Drive.", 401);
      try {
        res = await f(this.url(path, !!o.upload, o.query, !token), signal ? { method, headers, body: o.body, signal } : { method, headers, body: o.body });
      } catch {
        if (signal?.aborted) throw new DriveError("auth", "Signed out of Google Drive.", 401);
        throw new DriveError("offline", "Could not reach Google Drive.");
      }
      if (res.ok) {
        if (o.raw) return res as T;
        if (res.status === 204) return undefined as T;
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }
      const info = await readError(res);
      if (res.status === 401 && token && !refreshed && this.opts.refresh) {
        refreshed = true;
        if (await this.opts.refresh()) continue;
      }
      const rateLimited = res.status === 403 && /rateLimit|userRateLimit/i.test(info.reason);
      if ((RETRY_STATUS.has(res.status) || rateLimited) && attempt < retries) {
        await sleep(Math.min(8000, 400 * 2 ** attempt) + Math.floor(Math.random() * 100));
        continue;
      }
      throw classify(res.status, info);
    }
  }

  // ------------------------------------------------------------- account / files

  about() {
    return this.request<{ user: DriveUser }>("GET", "/about", { query: { fields: "user(displayName,emailAddress,photoLink)" } }).then((r) => r.user);
  }

  get(id: string) {
    return this.request<DriveFile>("GET", `/files/${enc(id)}`, { query: { fields: FILE_FIELDS, supportsAllDrives: true } });
  }

  /** Batch 19: a file shared with this user: name plus what they may do with it (Can view / Can edit). */
  getShared(id: string) {
    return this.request<DriveFile & { capabilities?: { canEdit?: boolean; canCopy?: boolean } }>("GET", `/files/${enc(id)}`, {
      query: { fields: "id,name,mimeType,trashed,capabilities(canEdit,canCopy)", supportsAllDrives: true },
    });
  }

  /** One page of a `q` search. */
  list(q: string, o: { orderBy?: string; pageSize?: number; pageToken?: string } = {}) {
    return this.request<{ files: DriveFile[]; nextPageToken?: string }>("GET", "/files", {
      query: { q, fields: `nextPageToken,files(${FILE_FIELDS})`, orderBy: o.orderBy, pageSize: o.pageSize ?? 100, pageToken: o.pageToken, spaces: "drive" },
    });
  }

  /** Every page of a search, capped at `max` files. */
  async listAll(q: string, o: { orderBy?: string; max?: number } = {}): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const r = await this.list(q, { orderBy: o.orderBy, pageToken });
      out.push(...(r.files ?? []));
      pageToken = r.nextPageToken;
    } while (pageToken && out.length < (o.max ?? 1000));
    return out.slice(0, o.max ?? 1000);
  }

  /** Raw content (alt=media). */
  download(id: string): Promise<Response> {
    return this.request<Response>("GET", `/files/${enc(id)}`, { query: { alt: "media" }, raw: true });
  }

  async createFolder(name: string, parent: string, appProperties: Record<string, string>) {
    const parents = requireParents([parent]);
    return this.request<DriveFile>("POST", "/files", {
      query: { fields: FILE_FIELDS },
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents, appProperties }),
    });
  }

  /** Create a file with content (multipart upload). */
  async createFile(meta: Partial<DriveFile> & { contentHints?: unknown }, content: Blob | string, mime: string) {
    requireParents(meta.parents);
    const { body, type } = multipart(meta, content, mime);
    return this.request<DriveFile>("POST", "/files", { upload: true, query: { uploadType: "multipart", fields: FILE_FIELDS }, headers: { "Content-Type": type }, body });
  }

  /** Replace a file's content (and metadata) in one multipart request. */
  updateContent(id: string, meta: Partial<DriveFile> & { contentHints?: unknown }, content: Blob | string, mime: string) {
    const { body, type } = multipart(meta, content, mime);
    return this.request<DriveFile>("PATCH", `/files/${enc(id)}`, { upload: true, query: { uploadType: "multipart", fields: FILE_FIELDS }, headers: { "Content-Type": type }, body });
  }

  /** Metadata-only update: rename, trash / restore, move (addParents / removeParents). */
  update(id: string, meta: Partial<Pick<DriveFile, "name" | "trashed" | "appProperties" | "description">>, move?: { addParents?: string; removeParents?: string }) {
    return this.request<DriveFile>("PATCH", `/files/${enc(id)}`, {
      query: { fields: FILE_FIELDS, addParents: idList(move?.addParents), removeParents: idList(move?.removeParents) },
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(meta),
    });
  }

  copy(id: string, meta: Partial<Pick<DriveFile, "name" | "parents" | "appProperties">>) {
    return this.request<DriveFile>("POST", `/files/${enc(id)}/copy`, {
      query: { fields: FILE_FIELDS },
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(meta),
    });
  }

  remove(id: string) {
    return this.request<void>("DELETE", `/files/${enc(id)}`);
  }

  // ------------------------------------------------------------- permissions

  listPermissions(id: string) {
    return this.request<{ permissions: DrivePermission[] }>("GET", `/files/${enc(id)}/permissions`, { query: { fields: "permissions(id,type,role,emailAddress,displayName)" } }).then((r) => r.permissions ?? []);
  }

  /**
   * Batch 25: `notify` = Drive's own share email; `emailMessage` (plain text, ≤ 1000 chars) goes in it.
   * Both apply only to a person (type "user"); the message is sent only with notify.
   */
  createPermission(id: string, perm: { type: DrivePermission["type"]; role: DrivePermission["role"]; emailAddress?: string; domain?: string }, notify = false, emailMessage?: string) {
    // Batch 20: people can be added only by their @kahanievents.in address; a domain grant only for that domain.
    // Refused before any request (no permission is created, no email is sent by Google).
    const companyOnly =
      perm.type === "anyone" ? !perm.emailAddress && !perm.domain
      : perm.type === "domain" ? !perm.emailAddress && String(perm.domain ?? "").toLowerCase() === WORKSPACE_DOMAIN
      : (perm.type === "user" || perm.type === "group") && !perm.domain && isAllowedWorkspaceEmail(perm.emailAddress);
    if (!companyOnly) return Promise.reject(new DriveError("invalid", COMPANY_EMAIL_ONLY_MESSAGE, 400));
    return this.request<DrivePermission>("POST", `/files/${enc(id)}/permissions`, {
      query: {
        fields: "id,type,role,emailAddress,displayName",
        sendNotificationEmail: perm.type === "user" ? notify : undefined,
        emailMessage: perm.type === "user" && notify && emailMessage ? emailMessage.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").slice(0, 1000) : undefined,
      },
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(perm),
    });
  }

  deletePermission(id: string, permissionId: string) {
    return this.request<void>("DELETE", `/files/${enc(id)}/permissions/${enc(permissionId)}`);
  }
}

/**
 * Batch 16: every file / folder / permission id that reaches a Drive REST path
 * or a parents parameter must be a plain Drive id. Anything else ("..",
 * "id?alt=media#", "../../about" from a crafted link or stored preference) is
 * replaced by a marker that makes request() reject before any network call,
 * so a crafted id can never re-target an authenticated request.
 */
export const DRIVE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const isSafeDriveId = (id: unknown): id is string => typeof id === "string" && DRIVE_ID_RE.test(id);
const BAD_ID = "\u0000";
const enc = (id: string) => (isSafeDriveId(id) ? id : BAD_ID);
const idList = (v: string | undefined) => (v === undefined ? undefined : v.split(",").every(isSafeDriveId) ? v : BAD_ID);

async function readError(res: Response): Promise<{ message: string; reason: string }> {
  try {
    const j = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } };
    return { message: j.error?.message ?? res.statusText, reason: j.error?.errors?.map((e) => e.reason).join(",") ?? "" };
  } catch {
    return { message: res.statusText, reason: "" };
  }
}

function classify(status: number, info: { message: string; reason: string }): DriveError {
  if (status === 401) return new DriveError("auth", info.message, status);
  if (status === 404) return new DriveError("notFound", info.message, status);
  if (status === 403 && /rateLimit/i.test(info.reason)) return new DriveError("rateLimit", info.message, status);
  if (status === 403) return new DriveError("permission", info.message, status);
  if (status === 429) return new DriveError("rateLimit", info.message, status);
  if (status >= 500) return new DriveError("server", info.message, status);
  return new DriveError("invalid", info.message, status);
}

/** multipart/related body: JSON metadata, then the content. */
export function multipart(meta: object, content: Blob | string, mime: string): { body: Blob; type: string } {
  // Batch 16: an unguessable boundary (CSPRNG), so design content can never forge a part.
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const boundary = `easel${rnd}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
    content,
    `\r\n--${boundary}--`,
  ]);
  return { body, type: `multipart/related; boundary=${boundary}` };
}
