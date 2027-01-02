/**
 * Batch 32: the Kahani team library behind /api/team-drive/** (server-only: imported by the route handlers alone).
 *
 * ONE shared company Google Drive folder ("Kanvas") holds the team's universal uploads (`Kanvas/Uploads`) and its
 * team folders / designs (`*.kanvas.json`). Every verified @kahanievents.in employee reads the same library; only
 * the creator of an item (appProperties.kanvasUploaderEmail) or a team admin (KANVAS_TEAM_ADMIN_EMAILS) deletes it.
 *
 * Drivers (same interface, same security checks above them), chosen in this order:
 * 1. Local: KANVAS_TEAM_DRIVE_LOCAL_DIR, a flat directory store for tests and local runs (refused on Vercel).
 * 2. Google, OAuth refresh token (Batch 33, "oauth"): a Workspace Manager of the `Kanvas` Shared Drive mints a
 *    refresh token once (scripts/mint-team-drive-token.mjs); the server swaps it for access tokens at
 *    oauth2.googleapis.com (cached, refreshed 5 min early, one exchange in flight). No Service Account key is
 *    needed, so the `iam.managed.disableServiceAccountKeyCreation` org policy doesn't block it. Env:
 *    KANVAS_DRIVE_ROOT_FOLDER_ID, KANVAS_DRIVE_REFRESH_TOKEN, KANVAS_DRIVE_OAUTH_CLIENT_ID (else GOOGLE_CLIENT_ID,
 *    else NEXT_PUBLIC_GOOGLE_CLIENT_ID: a client id is public anyway), KANVAS_DRIVE_OAUTH_CLIENT_SECRET (else
 *    GOOGLE_CLIENT_SECRET; never a NEXT_PUBLIC_ value).
 * 3. Google, Service Account ("service-account"): signs its own RS256 JWT with node:crypto for the same token
 *    endpoint. Env: KANVAS_DRIVE_ROOT_FOLDER_ID, KANVAS_DRIVE_SA_EMAIL, KANVAS_DRIVE_SA_PRIVATE_KEY (PEM).
 * Both Google modes call Drive v3 with native fetch (supportsAllDrives, `redirect: "error"`, AbortSignal.timeout).
 *
 * Batch 33: `_kanvas_system/` (the admin audit log) is internal: hidden from every listing, and no team-drive
 * route reads, streams, overwrites or deletes it (403 FORBIDDEN); folder names starting `_kanvas_` are reserved.
 *
 * Every id / parentId is checked against /^[A-Za-z0-9_-]{8,128}$/ and then proven to live under the root by
 * walking its parents (depth <= 8, cycle-safe) before anything is read, streamed, created in, updated or deleted.
 * Errors leave as bare codes only: no Drive message, token, JWT, key or stack ever reaches a response.
 */
import { createHash, createPrivateKey, createSign, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DocumentSchema } from "../schema";
import { InFlightLimiter, RateLimiter, clientKey, driveQueryLiteral, sanitizeFilename, sniffImageMime } from "../security";
import { USERINFO_URL, isAllowedWorkspaceEmail, isAllowedWorkspaceIdentity, normalizeEmail } from "../drive/config";
import { SESSION_COOKIE, openSession, readCookie, sessionKey, type SessionEnv } from "./authSession";
import { googleJson, readCapped, type FetchLike } from "./shareEmail";
import { imageSize, notSameOrigin } from "./imageAi";
import { recordAuditEvent, type AuditCategory } from "./auditLog";

// ---------------------------------------------------------------- limits and codes

export const TEAM_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
export const TEAM_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const TEAM_DESIGN_MAX_BYTES = 5 * 1024 * 1024;
export const TEAM_JSON_MAX_BYTES = 4 * 1024;
export const TEAM_NAME_MAX = 80;
export const TEAM_MAX_DEPTH = 8;
export const TEAM_IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type TeamImageMime = (typeof TEAM_IMAGE_MIMES)[number];
export const UPLOADS_NAME = "Uploads";
/** Batch 35: PDFs (Canva backups dropped into `Kanvas` in Google Drive, or uploaded here) and paged listings. */
export const TEAM_PDF_MIME = "application/pdf";
export const TEAM_PDF_MAX_BYTES = 50 * 1024 * 1024;
export const TEAM_PAGE_SIZE = 100;
/** `Kanvas/Uploads/<sub>/<sub>/…`: image subfolders are browsable up to this many levels below Uploads. */
export const UPLOADS_MAX_DEPTH = 4;
/** An opaque listing cursor: Drive's own nextPageToken, or the local driver's `L<offset>`. Never parsed as a query. */
export const PAGE_TOKEN_RE = /^[A-Za-z0-9._~+/=-]{1,1024}$/;
export const isPageToken = (v: unknown): v is string => typeof v === "string" && PAGE_TOKEN_RE.test(v);
/** Manually uploaded files in Google Drive carry no Kanvas uploader: shown as this. */
export const KAHANI_DRIVE_LABEL = "Kahani Drive";
export const DESIGN_SUFFIX = ".kanvas.json";
export const DRIVE_SCOPE_FULL = "https://www.googleapis.com/auth/drive";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
export const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
export const DRIVE_TIMEOUT_MS = 10_000;
const FOLDER_MIME = "application/vnd.google-apps.folder";

export type TeamCode =
  | "TEAM_DRIVE_NOT_CONFIGURED"
  | "UPLOAD_TOO_LARGE"
  | "DESIGN_TOO_LARGE"
  | "INVALID_IMAGE"
  | "INVALID_FOLDER_NAME"
  | "INVALID_DESIGN"
  | "INVALID_ID"
  | "INVALID_PDF"
  | "PDF_TOO_LARGE"
  | "INVALID_PAGE_TOKEN"
  | "INVALID_JSON"
  | "OUTSIDE_ROOT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "FOLDER_NOT_EMPTY"
  | "STORAGE_ERROR"
  | "UNAUTHENTICATED"
  | "NOT_WORKSPACE"
  | "CROSS_SITE"
  | "RATE_LIMITED"
  | "BUSY"
  | "METHOD_NOT_ALLOWED"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UPSTREAM_ERROR"
  | "OAUTH_REFRESH_FAILED"
  | "INTERNAL";

export class TeamDriveError extends Error {
  constructor(
    public readonly code: TeamCode,
    public readonly status: number,
    /** Batch 37: Google's bare HTTP status (retry decisions and the audit health code); never part of a response. */
    public readonly upstream?: number,
  ) {
    super(code);
  }
}
const err = (code: TeamCode, status: number, upstream?: number) => new TeamDriveError(code, status, upstream);

export type TeamKind = "folder" | "upload" | "design" | "pdf" | "system";

export interface TeamItem {
  id: string;
  name: string;
  kind: TeamKind;
  mimeType: string;
  size: number;
  parentId: string | null;
  createdTime: string;
  modifiedTime: string;
  creatorEmail: string | null;
  creatorName: string | null;
  width?: number;
  height?: number;
}

export interface ItemProps {
  kind: TeamKind;
  creatorEmail: string;
  creatorName?: string | null;
  width?: number;
  height?: number;
}

/** What a storage backend must do; every security rule lives above it (TeamDriveService). */
export interface TeamDriveDriver {
  readonly kind: "google" | "local";
  rootId(): Promise<string>;
  /** Metadata, or null when it does not exist / is trashed. Never throws for "not found". */
  get(id: string): Promise<TeamItem | null>;
  list(parentId: string): Promise<TeamItem[]>;
  findChildFolder(parentId: string, name: string): Promise<TeamItem | null>;
  /**
   * Batch 37: every direct child with exactly this name, oldest first, in ONE query (never the whole folder: paging
   * a `Kanvas` root with hundreds of files outlasted the audit log's time budget on every cold start).
   */
  findChildren?(parentId: string, name: string): Promise<TeamItem[]>;
  createFolder(parentId: string, name: string, props: ItemProps): Promise<TeamItem>;
  createFile(parentId: string, name: string, mimeType: string, bytes: Uint8Array, props: ItemProps): Promise<TeamItem>;
  updateFile(id: string, name: string, bytes: Uint8Array): Promise<TeamItem>;
  read(id: string, max: number): Promise<{ bytes: Uint8Array; mimeType: string }>;
  remove(id: string): Promise<void>;
  /**
   * Batch 34: candidates whose name contains `term` (case-insensitive), anywhere the backend can see. NOT trusted:
   * the service re-checks every one against the root (ancestor walk) and the system filter before returning it.
   */
  searchName?(term: string, cap: number): Promise<TeamItem[]>;
  /**
   * Batch 35: one page of a folder's children (folders first, then newest), optionally only these MIME types, with
   * the cursor of the next page (null at the end). Lets 2,000+ item folders list 100 at a time, never all at once.
   */
  listPage?(parentId: string, o: { pageToken: string | null; pageSize: number; mimes?: readonly string[] }): Promise<{ items: TeamItem[]; nextPageToken: string | null }>;
}

// ---------------------------------------------------------------- validation helpers

export const isTeamId = (v: unknown): v is string => typeof v === "string" && TEAM_ID_RE.test(v);

/** A folder / design name: trimmed, no slash, backslash or control character, 1..80 characters; else null. */
export function cleanTeamName(v: unknown, max = TEAM_NAME_MAX): string | null {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFC").trim();
  if (!s || s.length > max || /[\\/\u0000-\u001f\u007f]/.test(s) || s === "." || s === "..") return null;
  return s;
}

/** Script / markup signatures that must never ride inside an "image" (polyglots). */
const MARKUP_RE = /<\s*(script|html|svg|iframe|body|object|embed)\b|<\?php|javascript:/i;

/** GIF logical screen size. */
function gifSize(b: Uint8Array): { width: number; height: number } | null {
  return b.length >= 10 ? { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) } : null;
}

/**
 * The upload must be a raster image whose magic bytes match its declared type (PNG / JPEG / WebP / GIF only),
 * with a readable size and no embedded markup. Returns the type and size, or null.
 */
export function checkTeamImage(bytes: Uint8Array, declared: string): { mime: TeamImageMime; width: number; height: number } | null {
  const mime = sniffImageMime(bytes);
  if (!mime || !(TEAM_IMAGE_MIMES as readonly string[]).includes(mime) || mime !== declared) return null;
  const size = mime === "image/gif" ? gifSize(bytes) : imageSize(bytes);
  if (!size || size.width < 1 || size.height < 1 || size.width > 20000 || size.height > 20000) return null;
  if (MARKUP_RE.test(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1"))) return null;
  return { mime: mime as TeamImageMime, ...size };
}

const EXT: Record<TeamImageMime, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

/** The stored file name of an upload: sanitized stem + the extension of its real type. */
export function uploadFileName(raw: unknown, mime: TeamImageMime): string {
  const stem = sanitizeFilename(String(raw ?? "").replace(/\.[A-Za-z0-9]{2,5}$/, ""), "image", 100);
  return `${stem}.${EXT[mime]}`;
}

/** Batch 35: a PDF is `%PDF-` within its first 1 KB (the spec allows leading junk), ends with `%%EOF` near the end, no bigger than 50 MB. */
export function checkTeamPdf(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16 || bytes.byteLength > TEAM_PDF_MAX_BYTES) return false;
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(1024, bytes.byteLength)).toString("latin1");
  if (!head.includes("%PDF-")) return false;
  const tail = Buffer.from(bytes.buffer, bytes.byteOffset + Math.max(0, bytes.byteLength - 2048), Math.min(2048, bytes.byteLength)).toString("latin1");
  return tail.includes("%%EOF");
}

/** The stored name of a PDF: sanitized stem + `.pdf`. */
export function pdfFileName(raw: unknown): string {
  return `${sanitizeFilename(String(raw ?? "").replace(/\.pdf$/i, ""), "document", 110)}.pdf`;
}

/** Comma-separated KANVAS_TEAM_ADMIN_EMAILS (exact company addresses only). */
export function teamAdmins(env: Env): Set<string> {
  return new Set(
    (env.KANVAS_TEAM_ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => normalizeEmail(e.trim()))
      .filter((e): e is string => !!e && isAllowedWorkspaceEmail(e)),
  );
}

// ---------------------------------------------------------------- Google Service Account (pure node:crypto)

export type Env = { readonly [k: string]: string | undefined };

/** The PEM from env: surrounding quotes dropped, escaped `\n` turned into real newlines. */
export function normalizePrivateKey(raw: string): string {
  let k = raw.trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) k = k.slice(1, -1);
  return k.replace(/\\r/g, "").replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");

/**
 * RS256 JWT assertion for the OAuth 2.0 JWT bearer grant (RFC 7523): header.claims.signature, signed with
 * `crypto.createSign("RSA-SHA256")`. Valid for one hour from `nowSec`.
 */
export function signGoogleServiceAccountJwt(clientEmail: string, privateKeyPem: string, nowSec: number, scope = DRIVE_SCOPE_FULL): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: clientEmail, scope, aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  signer.end();
  const sig = signer.sign(createPrivateKey(normalizePrivateKey(privateKeyPem))).toString("base64url");
  return `${header}.${claims}.${sig}`;
}

export interface GoogleTeamConfig {
  rootId: string;
  clientEmail: string;
  privateKey: string;
}

/** Batch 33: a Workspace user's OAuth refresh token (Manager of the `Kanvas` Shared Drive) instead of a key file. */
export interface OAuthTeamConfig {
  rootId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export type TeamDriveConfig =
  | { driver: "google"; auth: "service-account"; google: GoogleTeamConfig }
  | { driver: "google"; auth: "oauth"; oauth: OAuthTeamConfig }
  | { driver: "local"; dir: string }
  | null;

/** The public, secret-free name of the storage mode (admin health pill; never an email, id or key). */
export type TeamDriveMode = "oauth" | "service-account" | "local" | "none";

const CLIENT_ID_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{4,150}\.apps\.googleusercontent\.com$/;
const REFRESH_TOKEN_RE = /^[A-Za-z0-9._~+/-]{20,1024}$/;
const firstSet = (...v: (string | undefined)[]) => v.map((x) => (x ?? "").trim()).find((x) => x.length > 0) ?? "";

/** The OAuth refresh-token settings when all four are present and well-formed (secrets never from NEXT_PUBLIC_*). */
export function oauthTeamConfig(env: Env = process.env): OAuthTeamConfig | null {
  const rootId = (env.KANVAS_DRIVE_ROOT_FOLDER_ID ?? "").trim();
  const refreshToken = (env.KANVAS_DRIVE_REFRESH_TOKEN ?? "").trim();
  const clientId = firstSet(env.KANVAS_DRIVE_OAUTH_CLIENT_ID, env.GOOGLE_CLIENT_ID, env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
  const clientSecret = firstSet(env.KANVAS_DRIVE_OAUTH_CLIENT_SECRET, env.GOOGLE_CLIENT_SECRET);
  if (!TEAM_ID_RE.test(rootId) || !REFRESH_TOKEN_RE.test(refreshToken) || !CLIENT_ID_RE.test(clientId) || clientSecret.length < 8 || clientSecret.length > 256 || /\s/.test(clientSecret)) return null;
  return { rootId, clientId, clientSecret, refreshToken };
}

/**
 * Which driver this server runs. Order: the local dir (never on Vercel), then the OAuth refresh token, then the
 * Service Account (each only when all its values are valid), else null.
 */
export function teamDriveConfig(env: Env = process.env): TeamDriveConfig {
  const dir = (env.KANVAS_TEAM_DRIVE_LOCAL_DIR ?? "").trim();
  if (dir && env.VERCEL !== "1") return { driver: "local", dir };
  const oauth = oauthTeamConfig(env);
  if (oauth) return { driver: "google", auth: "oauth", oauth };
  const rootId = (env.KANVAS_DRIVE_ROOT_FOLDER_ID ?? "").trim();
  const clientEmail = (env.KANVAS_DRIVE_SA_EMAIL ?? "").trim();
  const privateKey = env.KANVAS_DRIVE_SA_PRIVATE_KEY ?? "";
  if (TEAM_ID_RE.test(rootId) && /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(clientEmail) && privateKey.includes("PRIVATE KEY")) return { driver: "google", auth: "service-account", google: { rootId, clientEmail, privateKey } };
  return null;
}

export function teamDriveMode(env: Env = process.env): TeamDriveMode {
  const c = teamDriveConfig(env);
  return !c ? "none" : c.driver === "local" ? "local" : c.auth;
}

/** Something that hands out a Drive access token (cached). */
export interface AccessTokenSource {
  get(): Promise<string>;
  /** Batch 37: forget a cached token Google just refused (401), so the next get() exchanges a new one. */
  invalidate?(token: string): void;
}

/**
 * Batch 33: access tokens from the OAuth refresh token (`grant_type=refresh_token`), cached in memory and refreshed
 * 5 minutes before they expire; concurrent callers share one exchange. A refused grant (revoked / expired token,
 * wrong client) becomes the bare code OAUTH_REFRESH_FAILED and is not retried for 30 s; Google's answer, the
 * refresh token and the client secret never leave this class.
 */
export class OAuthRefreshTokens implements AccessTokenSource {
  private cached: { token: string; exp: number } | null = null;
  private pending: Promise<string> | null = null;
  private failedUntil = 0;
  constructor(
    private readonly cfg: OAuthTeamConfig,
    private readonly fetchFn: FetchLike,
    private readonly now: () => number = Date.now,
  ) {}
  invalidate(token: string) {
    if (this.cached?.token === token) this.cached = null;
  }
  async get(): Promise<string> {
    if (this.cached && this.cached.exp - 5 * 60_000 > this.now()) return this.cached.token;
    if (this.failedUntil > this.now()) throw err("OAUTH_REFRESH_FAILED", 503);
    this.pending ??= this.exchange().finally(() => (this.pending = null));
    return this.pending;
  }
  private async exchange(): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchFn(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: this.cfg.refreshToken, client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret }).toString(),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(DRIVE_TIMEOUT_MS),
      });
    } catch {
      throw err("STORAGE_ERROR", 502);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        this.failedUntil = this.now() + 30_000; // invalid_grant / invalid_client: a new token is needed, don't hammer Google
        throw err("OAUTH_REFRESH_FAILED", 503);
      }
      throw err("STORAGE_ERROR", 502);
    }
    const j = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (!j || typeof j.access_token !== "string" || !j.access_token) throw err("STORAGE_ERROR", 502);
    const ttl = Number(j.expires_in);
    this.cached = { token: j.access_token, exp: this.now() + (Number.isFinite(ttl) && ttl > 0 ? ttl : 3600) * 1000 };
    return j.access_token;
  }
}

/** Service Account access token, cached in memory and refreshed 5 minutes before it expires. */
export class ServiceAccountTokens implements AccessTokenSource {
  private cached: { token: string; exp: number } | null = null;
  private pending: Promise<string> | null = null;
  constructor(
    private readonly cfg: GoogleTeamConfig,
    private readonly fetchFn: FetchLike,
    private readonly now: () => number = Date.now,
  ) {}
  invalidate(token: string) {
    if (this.cached?.token === token) this.cached = null;
  }
  async get(): Promise<string> {
    if (this.cached && this.cached.exp - 5 * 60_000 > this.now()) return this.cached.token;
    this.pending ??= this.exchange().finally(() => (this.pending = null));
    return this.pending;
  }
  private async exchange(): Promise<string> {
    let assertion: string;
    try {
      assertion = signGoogleServiceAccountJwt(this.cfg.clientEmail, this.cfg.privateKey, Math.floor(this.now() / 1000));
    } catch {
      throw err("TEAM_DRIVE_NOT_CONFIGURED", 503);
    }
    let res: Response;
    try {
      res = await this.fetchFn(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(DRIVE_TIMEOUT_MS),
      });
    } catch {
      throw err("STORAGE_ERROR", 502);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw err("STORAGE_ERROR", 502);
    }
    const j = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (!j || typeof j.access_token !== "string" || !j.access_token) throw err("STORAGE_ERROR", 502);
    const ttl = Number(j.expires_in);
    this.cached = { token: j.access_token, exp: this.now() + (Number.isFinite(ttl) && ttl > 0 ? ttl : 3600) * 1000 };
    return j.access_token;
  }
}

// ---------------------------------------------------------------- Google Drive v3 driver

const FIELDS = "id,name,mimeType,parents,size,createdTime,modifiedTime,trashed,appProperties,imageMediaMetadata(width,height)";

type DriveFileJson = {
  id?: unknown;
  name?: unknown;
  mimeType?: unknown;
  parents?: unknown;
  size?: unknown;
  createdTime?: unknown;
  modifiedTime?: unknown;
  trashed?: unknown;
  appProperties?: Record<string, unknown>;
  imageMediaMetadata?: { width?: unknown; height?: unknown };
};

function kindOf(mime: string, name: string, app: Record<string, unknown> | undefined): TeamKind {
  const k = app?.kanvasKind;
  if (k === "folder" || k === "upload" || k === "design" || k === "pdf" || k === "system") return k;
  if (mime === FOLDER_MIME) return "folder";
  if (name.endsWith(DESIGN_SUFFIX)) return "design";
  // Batch 35: a PDF put into `Kanvas` straight from Google Drive (no Kanvas appProperties).
  if (mime === TEAM_PDF_MIME || /\.pdf$/i.test(name)) return "pdf";
  return "upload";
}

export function itemFromDrive(f: DriveFileJson): TeamItem | null {
  if (typeof f.id !== "string" || typeof f.name !== "string" || f.trashed === true) return null;
  const mime = typeof f.mimeType === "string" ? f.mimeType : "application/octet-stream";
  const app = f.appProperties && typeof f.appProperties === "object" ? f.appProperties : undefined;
  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : undefined);
  const width = num(app?.kanvasWidth) ?? num(f.imageMediaMetadata?.width);
  const height = num(app?.kanvasHeight) ?? num(f.imageMediaMetadata?.height);
  const creator = normalizeEmail(app?.kanvasUploaderEmail);
  return {
    id: f.id,
    name: f.name,
    kind: kindOf(mime, f.name, app),
    mimeType: mime,
    size: num(f.size) ?? 0,
    parentId: Array.isArray(f.parents) && typeof f.parents[0] === "string" ? f.parents[0] : null,
    createdTime: typeof f.createdTime === "string" ? f.createdTime : "",
    modifiedTime: typeof f.modifiedTime === "string" ? f.modifiedTime : "",
    creatorEmail: creator,
    creatorName: typeof app?.kanvasUploaderName === "string" ? app.kanvasUploaderName.slice(0, 120) : null,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
  };
}

function appProps(p: ItemProps): Record<string, string> {
  return {
    kanvasKind: p.kind,
    kanvasUploaderEmail: p.creatorEmail,
    ...(p.creatorName ? { kanvasUploaderName: p.creatorName.slice(0, 100) } : {}),
    ...(p.width ? { kanvasWidth: String(p.width) } : {}),
    ...(p.height ? { kanvasHeight: String(p.height) } : {}),
  };
}

/** The `q=` for the children of a folder (literals escaped: a crafted id or name can't add clauses). */
export const childrenQuery = (parentId: string) => `${driveQueryLiteral(parentId)} in parents and trashed = false`;
/** Batch 35: children of one folder limited to these MIME types (each an escaped literal). */
export const childrenOfTypesQuery = (parentId: string, mimes: readonly string[]) => (mimes.length ? `${childrenQuery(parentId)} and (${mimes.map((m) => `mimeType = ${driveQueryLiteral(m)}`).join(" or ")})` : childrenQuery(parentId));
export const childrenByNameQuery = (parentId: string, name: string) => `${childrenQuery(parentId)} and name = ${driveQueryLiteral(name)}`;
export const childFolderQuery = (parentId: string, name: string) => `${childrenQuery(parentId)} and name = ${driveQueryLiteral(name)} and mimeType = ${driveQueryLiteral(FOLDER_MIME)}`;

// ---------------------------------------------------------------- Batch 34: name search

export const SEARCH_Q_MAX = 100;
export const SEARCH_LIMIT_DEFAULT = 50;
export const SEARCH_LIMIT_MAX = 100;
/** Candidates scanned per search and parent lookups per search: bounded work whatever the library holds. */
export const SEARCH_SCAN_CAP = 400;
export const SEARCH_LOOKUP_CAP = 400;

/** The `q` of a search: a string, control characters dropped, spaces collapsed, trimmed, at most 100 characters. */
export function cleanSearchQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, SEARCH_Q_MAX).trim();
}

/** The Drive `q=` of a name search: the term is ALWAYS a quoted, escaped literal (no clause can be injected). */
export const teamSearchQuery = (term: string) => `name contains ${driveQueryLiteral(term)} and trashed = false`;

export interface TeamSearchResult extends PublicItem {
  parentId: string | null;
  /** Folder names from the library root to the item's folder: ["Kanvas", "Client A", "Wedding"]. */
  path: string[];
  pathIds: string[];
}

async function readBody(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    n += r.value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      throw err("STORAGE_ERROR", 502);
    }
    parts.push(r.value);
  }
  return concat(parts, n);
}

function concat(parts: Uint8Array[], n = parts.reduce((a, p) => a + p.byteLength, 0)): Uint8Array {
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.byteLength;
  }
  return all;
}

export class GoogleTeamDriver implements TeamDriveDriver {
  readonly kind = "google" as const;
  /** Batch 33: how this driver authenticates (same Drive v3 calls either way). */
  readonly auth: "oauth" | "service-account";
  readonly tokens: AccessTokenSource;
  constructor(
    private readonly cfg: GoogleTeamConfig | OAuthTeamConfig,
    private readonly fetchFn: FetchLike = fetch as FetchLike,
    now: () => number = Date.now,
  ) {
    const oauth = "refreshToken" in cfg;
    this.auth = oauth ? "oauth" : "service-account";
    this.tokens = oauth ? new OAuthRefreshTokens(cfg, fetchFn, now) : new ServiceAccountTokens(cfg, fetchFn, now);
  }
  async rootId() {
    return this.cfg.rootId;
  }
  private async call(url: string, init: RequestInit = {}, retried = false): Promise<Response> {
    const token = await this.tokens.get();
    let res: Response;
    try {
      res = await this.fetchFn(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(DRIVE_TIMEOUT_MS) });
    } catch {
      throw err("STORAGE_ERROR", 502);
    }
    if (res.status === 401 && !retried && this.tokens.invalidate) {
      // Batch 37: a token revoked before its expiry: one fresh exchange, one retry.
      await res.body?.cancel().catch(() => undefined);
      this.tokens.invalidate(token);
      return this.call(url, init, true);
    }
    return res;
  }
  private async json(url: string, init?: RequestInit): Promise<DriveFileJson & { files?: DriveFileJson[]; nextPageToken?: unknown }> {
    const res = await this.call(url, init);
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw err("NOT_FOUND", 404, 404);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw err("STORAGE_ERROR", 502, res.status);
    }
    const bytes = await readBody(res, 4 * 1024 * 1024);
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw err("STORAGE_ERROR", 502);
    }
  }
  async get(id: string): Promise<TeamItem | null> {
    if (!isTeamId(id)) return null;
    try {
      const f = await this.json(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?${new URLSearchParams({ fields: FIELDS, supportsAllDrives: "true" })}`);
      return itemFromDrive(f);
    } catch (e) {
      if (e instanceof TeamDriveError && e.code === "NOT_FOUND") return null;
      throw e;
    }
  }
  private async query(q: string, cap = 2000, extra: Record<string, string> = {}): Promise<TeamItem[]> {
    const out: TeamItem[] = [];
    let pageToken = "";
    for (let page = 0; page < 10 && out.length < cap; page++) {
      const p = new URLSearchParams({ q, fields: `nextPageToken,files(${FIELDS})`, pageSize: "200", supportsAllDrives: "true", includeItemsFromAllDrives: "true", orderBy: "folder,modifiedTime desc", ...extra });
      if (pageToken) p.set("pageToken", pageToken);
      const j = await this.json(`${DRIVE_FILES_URL}?${p}`);
      for (const f of Array.isArray(j.files) ? j.files : []) {
        const it = itemFromDrive(f);
        if (it) out.push(it);
      }
      if (typeof j.nextPageToken !== "string" || !j.nextPageToken) break;
      pageToken = j.nextPageToken;
    }
    return out.slice(0, cap);
  }
  list(parentId: string) {
    return this.query(childrenQuery(parentId));
  }
  /** Batch 35: one Drive v3 page (`pageSize` <= 100, Drive's own `nextPageToken` as the cursor). */
  async listPage(parentId: string, o: { pageToken: string | null; pageSize: number; mimes?: readonly string[] }) {
    const p = new URLSearchParams({ q: childrenOfTypesQuery(parentId, o.mimes ?? []), fields: `nextPageToken,files(${FIELDS})`, pageSize: String(Math.max(1, Math.min(TEAM_PAGE_SIZE, o.pageSize))), supportsAllDrives: "true", includeItemsFromAllDrives: "true", orderBy: "folder,modifiedTime desc" });
    if (o.pageToken) p.set("pageToken", o.pageToken);
    const j = await this.json(`${DRIVE_FILES_URL}?${p}`);
    const items: TeamItem[] = [];
    for (const f of Array.isArray(j.files) ? j.files : []) {
      const it = itemFromDrive(f);
      if (it) items.push(it);
    }
    return { items, nextPageToken: isPageToken(j.nextPageToken) ? j.nextPageToken : null };
  }
  async findChildFolder(parentId: string, name: string) {
    return oldest(await this.query(childFolderQuery(parentId, name), 20));
  }
  async findChildren(parentId: string, name: string) {
    return this.query(childrenByNameQuery(parentId, name), 200, { orderBy: "createdTime" });
  }
  /** Batch 34: one escaped `name contains` query across the drives the token sees (contained by the service). */
  searchName(term: string, cap: number) {
    return this.query(teamSearchQuery(term), cap, { corpora: "allDrives" });
  }
  async createFolder(parentId: string, name: string, props: ItemProps) {
    const f = await this.json(`${DRIVE_FILES_URL}?${new URLSearchParams({ fields: FIELDS, supportsAllDrives: "true" })}`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId], appProperties: appProps(props) }),
    });
    const it = itemFromDrive(f);
    if (!it) throw err("STORAGE_ERROR", 502);
    return it;
  }
  private multipart(meta: Record<string, unknown>, mimeType: string, bytes: Uint8Array) {
    const boundary = `kanvas${randomBytes(12).toString("hex")}`;
    const enc = new TextEncoder();
    const body = concat([
      enc.encode(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`),
      bytes,
      enc.encode(`\r\n--${boundary}--`),
    ]);
    return { body, type: `multipart/related; boundary=${boundary}` };
  }
  async createFile(parentId: string, name: string, mimeType: string, bytes: Uint8Array, props: ItemProps) {
    const m = this.multipart({ name, mimeType, parents: [parentId], appProperties: appProps(props) }, mimeType, bytes);
    const f = await this.json(`${DRIVE_UPLOAD_URL}?${new URLSearchParams({ uploadType: "multipart", fields: FIELDS, supportsAllDrives: "true" })}`, { method: "POST", headers: { "content-type": m.type }, body: m.body as unknown as BodyInit });
    const it = itemFromDrive(f);
    if (!it) throw err("STORAGE_ERROR", 502);
    return it;
  }
  async updateFile(id: string, name: string, bytes: Uint8Array) {
    const m = this.multipart({ name }, "application/json", bytes);
    const f = await this.json(`${DRIVE_UPLOAD_URL}/${encodeURIComponent(id)}?${new URLSearchParams({ uploadType: "multipart", fields: FIELDS, supportsAllDrives: "true" })}`, { method: "PATCH", headers: { "content-type": m.type }, body: m.body as unknown as BodyInit });
    const it = itemFromDrive(f);
    if (!it) throw err("STORAGE_ERROR", 502);
    return it;
  }
  async read(id: string, max: number) {
    const res = await this.call(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?${new URLSearchParams({ alt: "media", supportsAllDrives: "true" })}`);
    if (res.status === 404) throw err("NOT_FOUND", 404, 404);
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw err("STORAGE_ERROR", 502, res.status);
    }
    return { bytes: await readBody(res, max), mimeType: (res.headers.get("content-type") ?? "").split(";")[0].trim() };
  }
  async remove(id: string) {
    // To the Drive trash (recoverable by the folder's owners for 30 days), never a permanent delete.
    await this.json(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?${new URLSearchParams({ fields: "id", supportsAllDrives: "true" })}`, {
      method: "PATCH",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ trashed: true }),
    });
  }
}

// ---------------------------------------------------------------- local directory driver (tests / local runs)

/**
 * Batch 37: write a temp file, then rename it over the target, so a concurrent reader (or a killed process) never
 * sees half a file. Windows refuses the rename for an instant while someone reads the target: retried briefly.
 */
async function atomicWrite(path: string, data: Uint8Array | string) {
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tmp, data);
  for (let i = 0; ; i++) {
    try {
      return await rename(tmp, path);
    } catch (e) {
      if (i >= 40 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) {
        await unlink(tmp).catch(() => undefined);
        throw e;
      }
      await new Promise((r) => setTimeout(r, 5 + i));
    }
  }
}

interface LocalMeta extends TeamItem {
  parentId: string | null;
}

export class LocalTeamDriver implements TeamDriveDriver {
  readonly kind = "local" as const;
  private root: Promise<string> | null = null;
  constructor(private readonly dir: string) {}
  private path(id: string, ext: "json" | "bin") {
    if (!isTeamId(id)) throw err("INVALID_ID", 400); // ids are the only thing ever joined into a path
    return join(this.dir, "items", `${id}.${ext}`);
  }
  rootId(): Promise<string> {
    this.root ??= (async () => {
      await mkdir(join(this.dir, "items"), { recursive: true });
      try {
        const j = JSON.parse(await readFile(join(this.dir, "root.json"), "utf8")) as { rootId?: unknown };
        if (isTeamId(j.rootId)) return j.rootId;
      } catch {
        /* first run */
      }
      const id = `kanvasroot${randomBytes(9).toString("base64url")}`;
      const now = new Date().toISOString();
      await writeFile(this.path(id, "json"), JSON.stringify({ id, name: "Kanvas", kind: "folder", mimeType: FOLDER_MIME, size: 0, parentId: null, createdTime: now, modifiedTime: now, creatorEmail: null, creatorName: null }));
      // Every route bundle (and process) has its own driver: root.json is created exclusively ("wx"), so concurrent
      // first requests agree on one root; a loser drops its candidate and reads the winner's.
      try {
        await writeFile(join(this.dir, "root.json"), JSON.stringify({ rootId: id }), { flag: "wx" });
        return id;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        await unlink(this.path(id, "json")).catch(() => undefined);
        for (let i = 0; i < 20; i++) {
          try {
            const j = JSON.parse(await readFile(join(this.dir, "root.json"), "utf8")) as { rootId?: unknown };
            if (isTeamId(j.rootId)) return j.rootId;
          } catch {
            /* the winner is still writing */
          }
          await new Promise((r) => setTimeout(r, 25));
        }
        throw err("STORAGE_ERROR", 502);
      }
    })().catch((e) => {
      this.root = null;
      throw e;
    });
    return this.root;
  }
  async get(id: string): Promise<TeamItem | null> {
    if (!isTeamId(id)) return null;
    await this.rootId();
    try {
      return JSON.parse(await readFile(this.path(id, "json"), "utf8")) as LocalMeta;
    } catch {
      return null;
    }
  }
  async list(parentId: string) {
    await this.rootId();
    const names = (await readdir(join(this.dir, "items"))).filter((n) => n.endsWith(".json"));
    const out: TeamItem[] = [];
    // Batch 37: 32 files at a time (the audit log lists on every read; one by one took seconds on a 200-item store).
    for (let i = 0; i < names.length; i += 32) {
      const metas = await Promise.all(names.slice(i, i + 32).map((n) => readFile(join(this.dir, "items", n), "utf8").then((t) => JSON.parse(t) as LocalMeta).catch(() => null))); // null: a half-written entry
      for (const m of metas) if (m?.parentId === parentId) out.push(m);
    }
    return out;
  }
  async findChildFolder(parentId: string, name: string) {
    return oldest((await this.list(parentId)).filter((i) => i.mimeType === FOLDER_MIME && i.name === name));
  }
  async findChildren(parentId: string, name: string) {
    return (await this.list(parentId)).filter((i) => i.name === name).sort((a, b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id));
  }
  /** Batch 35: the same order as Drive (folders, then newest, then id); the cursor is `L<offset>`. */
  async listPage(parentId: string, o: { pageToken: string | null; pageSize: number; mimes?: readonly string[] }) {
    const m = o.pageToken ? /^L(\d{1,7})$/.exec(o.pageToken) : null;
    if (o.pageToken && !m) throw err("INVALID_PAGE_TOKEN", 400);
    const start = m ? Number(m[1]) : 0;
    const size = Math.max(1, Math.min(TEAM_PAGE_SIZE, o.pageSize));
    const all = (await this.list(parentId))
      .filter((i) => !o.mimes?.length || o.mimes.includes(i.mimeType))
      .sort((a, b) => Number(b.mimeType === FOLDER_MIME) - Number(a.mimeType === FOLDER_MIME) || (b.modifiedTime || b.createdTime).localeCompare(a.modifiedTime || a.createdTime) || a.id.localeCompare(b.id));
    const items = all.slice(start, start + size);
    return { items, nextPageToken: start + size < all.length ? `L${start + size}` : null };
  }
  async searchName(term: string, cap: number) {
    await this.rootId();
    const needle = term.toLowerCase();
    const out: TeamItem[] = [];
    for (const n of (await readdir(join(this.dir, "items"))).filter((f) => f.endsWith(".json"))) {
      if (out.length >= cap) break;
      try {
        const m = JSON.parse(await readFile(join(this.dir, "items", n), "utf8")) as LocalMeta;
        if (typeof m.name === "string" && m.name.toLowerCase().includes(needle)) out.push(m);
      } catch {
        /* skip a half-written entry */
      }
    }
    return out;
  }
  private async write(meta: LocalMeta, bytes?: Uint8Array) {
    if (bytes) await atomicWrite(this.path(meta.id, "bin"), bytes);
    await atomicWrite(this.path(meta.id, "json"), JSON.stringify(meta));
    return meta;
  }
  private newMeta(parentId: string, name: string, mimeType: string, size: number, p: ItemProps): LocalMeta {
    const now = new Date().toISOString();
    return { id: randomBytes(18).toString("base64url"), name, kind: p.kind, mimeType, size, parentId, createdTime: now, modifiedTime: now, creatorEmail: p.creatorEmail, creatorName: p.creatorName ?? null, ...(p.width ? { width: p.width } : {}), ...(p.height ? { height: p.height } : {}) };
  }
  async createFolder(parentId: string, name: string, p: ItemProps) {
    await this.rootId();
    return this.write(this.newMeta(parentId, name, FOLDER_MIME, 0, p));
  }
  async createFile(parentId: string, name: string, mimeType: string, bytes: Uint8Array, p: ItemProps) {
    await this.rootId();
    return this.write(this.newMeta(parentId, name, mimeType, bytes.byteLength, p), bytes);
  }
  async updateFile(id: string, name: string, bytes: Uint8Array) {
    const m = (await this.get(id)) as LocalMeta | null;
    if (!m) throw err("NOT_FOUND", 404);
    return this.write({ ...m, name, size: bytes.byteLength, modifiedTime: new Date().toISOString() }, bytes);
  }
  async read(id: string, max: number) {
    const m = await this.get(id);
    if (!m) throw err("NOT_FOUND", 404);
    const bytes = new Uint8Array(await readFile(this.path(id, "bin")));
    if (bytes.byteLength > max) throw err("STORAGE_ERROR", 502);
    return { bytes, mimeType: m.mimeType };
  }
  async remove(id: string) {
    await this.rootId();
    for (const child of await this.list(id)) await this.remove(child.id);
    await rm(this.path(id, "bin"), { force: true });
    await rm(this.path(id, "json"), { force: true });
  }
}

// ---------------------------------------------------------------- the service (every security rule)

/** Batch 33: the internal system folder / audit file inside the `Kanvas` root (admin-only data). */
export const SYSTEM_FOLDER_NAME = "_kanvas_system";
export const AUDIT_FILE_NAME = "_kanvas_audit_log.json";
/** Batch 37: `_kanvas_audit_log.json`, its journal parts and its monthly archives. */
export const isAuditFileName = (name: string) => /^_kanvas_audit_log.*\.json$/i.test(name);
/** Internal items: never listed, read, streamed, overwritten or deleted through /api/team-drive/**. */
export const isSystemItem = (i: Pick<TeamItem, "kind" | "name">) => i.kind === "system" || i.name === SYSTEM_FOLDER_NAME || isAuditFileName(i.name);

export interface Caller {
  email: string;
  name: string;
  admin: boolean;
}

export interface FolderListing {
  folder: { id: string; name: string };
  breadcrumbs: { id: string; name: string }[];
  folders: PublicItem[];
  designs: PublicItem[];
  /** Batch 35: PDFs in this folder (Canva backups), imported on demand. */
  pdfs: PublicItem[];
  /** Batch 35: cursor of the next 100 children (null: this was the last page). */
  nextPageToken: string | null;
}

/** Batch 35: one page of `Kanvas/Uploads` (or an image subfolder of it, <= 4 levels down). */
export interface UploadsListing {
  folder: { id: string; name: string };
  breadcrumbs: { id: string; name: string }[];
  folders: PublicItem[];
  uploads: PublicItem[];
  nextPageToken: string | null;
}

export type PublicItem = {
  id: string;
  name: string;
  kind: TeamKind;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  createdTime: string;
  modifiedTime: string;
  creatorEmail: string | null;
  creatorName: string | null;
  canDelete: boolean;
  /** Batch 35: put into `Kanvas` straight from Google Drive (no Kanvas uploader): shown as "Kahani Drive", admin-only delete. */
  manual?: true;
};

/** The first-created of several same-named folders (ties broken by id), so every instance picks the same one. */
export const oldest = (items: TeamItem[]): TeamItem | null => items.reduce<TeamItem | null>((best, i) => (!best || i.createdTime < best.createdTime || (i.createdTime === best.createdTime && i.id < best.id) ? i : best), null);
const byNewest = (a: TeamItem, b: TeamItem) => (b.modifiedTime || b.createdTime).localeCompare(a.modifiedTime || a.createdTime);
export const designTitle = (name: string) => (name.endsWith(DESIGN_SUFFIX) ? name.slice(0, -DESIGN_SUFFIX.length) : name);

export class TeamDriveService {
  private uploads: Promise<string> | null = null;
  constructor(public readonly driver: TeamDriveDriver) {}

  canDelete(item: TeamItem, caller: Caller): boolean {
    return !isSystemItem(item) && (caller.admin || (!!item.creatorEmail && item.creatorEmail === caller.email));
  }

  toPublic(item: TeamItem, caller: Caller): PublicItem {
    return {
      id: item.id,
      name: item.kind === "design" ? designTitle(item.name) : item.name,
      kind: item.kind,
      mimeType: item.mimeType,
      size: item.size,
      ...(item.width ? { width: item.width } : {}),
      ...(item.height ? { height: item.height } : {}),
      createdTime: item.createdTime,
      modifiedTime: item.modifiedTime,
      creatorEmail: item.creatorEmail,
      creatorName: item.creatorName,
      canDelete: this.canDelete(item, caller),
      ...(item.creatorEmail ? {} : { manual: true as const }),
    };
  }

  /**
   * Batch 35: one page of a folder's children. Drivers without `listPage` (test fakes) are paged here, so the
   * contract (<= 100 per page, a cursor until the end) is the same everywhere.
   */
  async page(parentId: string, rawToken: unknown, mimes: readonly string[]): Promise<{ items: TeamItem[]; nextPageToken: string | null }> {
    if (rawToken !== null && rawToken !== undefined && rawToken !== "" && !isPageToken(rawToken)) throw err("INVALID_PAGE_TOKEN", 400);
    const token = isPageToken(rawToken) ? rawToken : null;
    if (this.driver.listPage) return this.driver.listPage(parentId, { pageToken: token, pageSize: TEAM_PAGE_SIZE, mimes });
    const m = token ? /^L(\d{1,7})$/.exec(token) : null;
    if (token && !m) throw err("INVALID_PAGE_TOKEN", 400);
    const start = m ? Number(m[1]) : 0;
    const all = (await this.driver.list(parentId)).filter((i) => !mimes.length || mimes.includes(i.mimeType));
    return { items: all.slice(start, start + TEAM_PAGE_SIZE), nextPageToken: start + TEAM_PAGE_SIZE < all.length ? `L${start + TEAM_PAGE_SIZE}` : null };
  }

  /**
   * Batch 35: an image folder of the uploads library: `Kanvas/Uploads` itself or a folder at most 4 levels below it
   * (parent walk, cycle-safe, inside the root, never a system item). Returns it with its path from Uploads.
   */
  private async uploadsFolderTarget(folderId: unknown): Promise<{ folder: TeamItem; chain: TeamItem[] }> {
    const uploads = await this.uploadsId();
    if (folderId === undefined || folderId === null || folderId === "" || folderId === uploads) return { folder: { id: uploads, name: UPLOADS_NAME, kind: "system", mimeType: FOLDER_MIME, size: 0, parentId: null, createdTime: "", modifiedTime: "", creatorEmail: null, creatorName: null }, chain: [] };
    const target = await this.verifyInsideRoot(folderId);
    if (isSystemItem(target) || target.kind !== "folder" || target.mimeType !== FOLDER_MIME) throw err("FORBIDDEN", 403);
    const chain: TeamItem[] = [target];
    const seen = new Set<string>([target.id]);
    let cur = target.parentId;
    for (let depth = 1; cur; depth++) {
      if (cur === uploads) return { folder: target, chain };
      if (depth >= UPLOADS_MAX_DEPTH || seen.has(cur) || !isTeamId(cur)) break;
      seen.add(cur);
      const p = await this.driver.get(cur);
      if (!p || isSystemItem(p) || p.mimeType !== FOLDER_MIME) break;
      chain.unshift(p);
      cur = p.parentId;
    }
    throw err("FORBIDDEN", 403); // not an image folder of Uploads (or deeper than 4 levels)
  }

  /** `Kanvas/Uploads`, found or created once (a failed attempt is retried on the next call). */
  uploadsId(): Promise<string> {
    this.uploads ??= (async () => {
      const root = await this.driver.rootId();
      const found = await this.driver.findChildFolder(root, UPLOADS_NAME);
      if (found) return found.id;
      // Serverless instances (and route bundles) don't share memory: two may create Uploads at once. Everyone
      // converges on the oldest one; a losing, still-empty copy is trashed.
      const made = await this.driver.createFolder(root, UPLOADS_NAME, { kind: "system", creatorEmail: "system@kahanievents.in" });
      const winner = (await this.driver.findChildFolder(root, UPLOADS_NAME)) ?? made;
      if (winner.id !== made.id) await this.driver.remove(made.id).catch(() => undefined);
      return winner.id;
    })().catch((e) => {
      this.uploads = null;
      throw e;
    });
    return this.uploads;
  }

  /**
   * Anti-IDOR: the item exists and its parent chain reaches the company root within 8 hops without a cycle.
   * Anything else (another Drive's file, a trashed or unknown id, a loop) is OUTSIDE_ROOT / NOT_FOUND.
   */
  async verifyInsideRoot(id: unknown): Promise<TeamItem> {
    if (!isTeamId(id)) throw err("INVALID_ID", 400);
    const root = await this.driver.rootId();
    if (id === root) return { id: root, name: "Kanvas", kind: "folder", mimeType: FOLDER_MIME, size: 0, parentId: null, createdTime: "", modifiedTime: "", creatorEmail: null, creatorName: null };
    const item = await this.driver.get(id);
    if (!item) throw err("NOT_FOUND", 404);
    const seen = new Set<string>([id]);
    let cur = item.parentId;
    for (let depth = 0; cur; depth++) {
      if (cur === root) return item;
      if (depth >= TEAM_MAX_DEPTH || seen.has(cur) || !isTeamId(cur)) break;
      seen.add(cur);
      const parent = await this.driver.get(cur);
      if (!parent) break;
      // Batch 35: anything stored under `_kanvas_system` (or the audit log) is internal too, whatever its own name.
      if (parent.name === SYSTEM_FOLDER_NAME || parent.name === AUDIT_FILE_NAME || (parent.kind === "system" && parent.name !== UPLOADS_NAME)) throw err("FORBIDDEN", 403);
      cur = parent.parentId;
    }
    throw err("OUTSIDE_ROOT", 403);
  }

  /** A folder inside the tree that may hold team folders / designs (the root, or a team folder; never Uploads). */
  private async folderTarget(parentId: unknown): Promise<TeamItem> {
    const root = await this.driver.rootId();
    const target = await this.verifyInsideRoot(parentId === undefined || parentId === null || parentId === "" ? root : parentId);
    if (target.id !== root && (target.kind !== "folder" || target.mimeType !== FOLDER_MIME || isSystemItem(target))) throw err("FORBIDDEN", 403);
    return target;
  }

  /**
   * Batch 35: one page (100) of the uploads library: image subfolders first (organised straight in Google Drive),
   * then images, newest first, with the cursor of the next page. Never the whole tree at once.
   */
  async listUploads(caller: Caller, o: { folderId?: unknown; pageToken?: unknown } = {}): Promise<UploadsListing> {
    const { folder, chain } = await this.uploadsFolderTarget(o.folderId);
    const { items, nextPageToken } = await this.page(folder.id, o.pageToken, [FOLDER_MIME, ...TEAM_IMAGE_MIMES]);
    const uploads = await this.uploadsId();
    return {
      folder: { id: folder.id, name: folder.id === uploads ? UPLOADS_NAME : folder.name },
      breadcrumbs: [{ id: uploads, name: UPLOADS_NAME }, ...chain.map((c) => ({ id: c.id, name: c.name }))],
      // A subfolder at the depth limit is not offered (it could not be opened).
      folders: chain.length + 1 < UPLOADS_MAX_DEPTH + 1 ? items.filter((i) => i.mimeType === FOLDER_MIME && !isSystemItem(i) && i.kind !== "design").sort((a, b) => a.name.localeCompare(b.name)).map((i) => this.toPublic({ ...i, kind: "folder" }, caller)) : [],
      uploads: items
        .filter((i) => (i.kind === "upload" || i.kind === "pdf") && !isSystemItem(i) && (TEAM_IMAGE_MIMES as readonly string[]).includes(i.mimeType))
        .sort(byNewest)
        .map((i) => this.toPublic({ ...i, kind: "upload" }, caller)),
      nextPageToken,
    };
  }

  async uploadImage(bytes: Uint8Array, declaredMime: string, rawName: unknown, caller: Caller): Promise<PublicItem> {
    if (bytes.byteLength > TEAM_UPLOAD_MAX_BYTES) throw err("UPLOAD_TOO_LARGE", 413);
    const img = checkTeamImage(bytes, declaredMime);
    if (!img) throw err("INVALID_IMAGE", 400);
    const item = await this.driver.createFile(await this.uploadsId(), uploadFileName(rawName, img.mime), img.mime, bytes, { kind: "upload", creatorEmail: caller.email, creatorName: caller.name, width: img.width, height: img.height });
    return this.toPublic(item, caller);
  }

  /** Batch 35: store one PDF (magic bytes + `%%EOF`, <= 50 MB) in a team folder (default `Kanvas`). */
  async uploadPdf(bytes: Uint8Array, rawName: unknown, parentId: unknown, caller: Caller): Promise<PublicItem> {
    if (bytes.byteLength > TEAM_PDF_MAX_BYTES) throw err("PDF_TOO_LARGE", 413);
    if (!checkTeamPdf(bytes)) throw err("INVALID_PDF", 400);
    const parent = await this.folderTarget(parentId);
    const item = await this.driver.createFile(parent.id, pdfFileName(rawName), TEAM_PDF_MIME, bytes, { kind: "pdf", creatorEmail: caller.email, creatorName: caller.name });
    return this.toPublic(item, caller);
  }

  /** Batch 35: the bytes of a team PDF (inside the root, never a system item, re-checked as a PDF). */
  async readPdf(id: unknown): Promise<{ bytes: Uint8Array; name: string; item: TeamItem }> {
    const item = await this.verifyInsideRoot(id);
    if (isSystemItem(item)) throw err("FORBIDDEN", 403);
    if (item.kind !== "pdf") throw err("NOT_FOUND", 404);
    const { bytes } = await this.driver.read(item.id, TEAM_PDF_MAX_BYTES);
    if (!checkTeamPdf(bytes)) throw err("INVALID_PDF", 400);
    return { bytes, name: item.name, item };
  }

  /** Raw bytes of a team upload (re-sniffed: only a real raster image ever leaves). */
  async readUpload(id: unknown): Promise<{ bytes: Uint8Array; mime: TeamImageMime; name: string }> {
    const item = await this.verifyInsideRoot(id);
    if (isSystemItem(item)) throw err("FORBIDDEN", 403);
    if (item.kind !== "upload") throw err("NOT_FOUND", 404);
    const { bytes } = await this.driver.read(item.id, TEAM_UPLOAD_MAX_BYTES);
    const mime = sniffImageMime(bytes);
    if (!mime || !(TEAM_IMAGE_MIMES as readonly string[]).includes(mime)) throw err("INVALID_IMAGE", 400);
    return { bytes, mime: mime as TeamImageMime, name: item.name };
  }

  /**
   * Batch 34: recursive name search over the whole library (folders, designs, uploads). Every candidate is proven
   * to live under the root (ancestor walk, depth <= 8, cycle-safe, shared lookup cache); the `_kanvas_system`
   * subtree, the audit log and Kanvas's own system folders never appear. Ranked exact, prefix, word, contains; newest
   * first within a rank.
   */
  async search(rawQ: unknown, caller: Caller, rawLimit: unknown = SEARCH_LIMIT_DEFAULT): Promise<{ items: TeamSearchResult[]; total: number }> {
    const q = cleanSearchQuery(rawQ);
    if (!q) return { items: [], total: 0 };
    const n = Number(rawLimit);
    const limit = Number.isFinite(n) && n >= 1 ? Math.min(SEARCH_LIMIT_MAX, Math.floor(n)) : SEARCH_LIMIT_DEFAULT;
    const root = await this.driver.rootId();
    const candidates = this.driver.searchName ? await this.driver.searchName(q, SEARCH_SCAN_CAP) : [];
    const cache = new Map<string, TeamItem | null>();
    let lookups = 0;
    const getCached = async (id: string): Promise<TeamItem | null> => {
      if (cache.has(id)) return cache.get(id)!;
      if (lookups++ >= SEARCH_LOOKUP_CAP) return null;
      const v = await this.driver.get(id);
      cache.set(id, v);
      return v;
    };
    const needle = q.toLowerCase();
    const found: (TeamSearchResult & { rank: number })[] = [];
    const seenIds = new Set<string>();
    for (const c of candidates.slice(0, SEARCH_SCAN_CAP)) {
      if (seenIds.has(c.id) || c.id === root || isSystemItem(c)) continue;
      seenIds.add(c.id);
      const isFolder = c.kind === "folder" && c.mimeType === FOLDER_MIME;
      const isUpload = c.kind === "upload" && (TEAM_IMAGE_MIMES as readonly string[]).includes(c.mimeType);
      const isPdf = c.kind === "pdf" && c.mimeType === TEAM_PDF_MIME; // Batch 35: Canva PDF backups
      if (!isFolder && !isUpload && !isPdf && c.kind !== "design") continue;
      const display = c.kind === "design" ? designTitle(c.name) : c.name;
      const lower = display.toLowerCase();
      if (!lower.includes(needle) || lower.startsWith("_kanvas_")) continue; // `_kanvas_*` names are reserved for system data
      // Anti-IDOR: the parent chain must reach the root, never pass through a hidden system item.
      const chain: TeamItem[] = [];
      const seen = new Set<string>([c.id]);
      let cur = c.parentId;
      let inside = false;
      for (let depth = 0; cur; depth++) {
        if (cur === root) {
          inside = true;
          break;
        }
        if (depth >= TEAM_MAX_DEPTH || seen.has(cur) || !isTeamId(cur)) break;
        seen.add(cur);
        const p = await getCached(cur);
        if (!p || p.name === SYSTEM_FOLDER_NAME || p.name === AUDIT_FILE_NAME || (p.kind === "system" && p.name !== UPLOADS_NAME) || p.mimeType !== FOLDER_MIME) break;
        chain.unshift(p);
        cur = p.parentId;
      }
      if (!inside) continue;
      const rank = lower === needle ? 0 : lower.startsWith(needle) ? 1 : lower.split(/[\s._-]+/).some((w) => w.startsWith(needle)) ? 2 : 3;
      found.push({ ...this.toPublic(c, caller), parentId: c.parentId, path: ["Kanvas", ...chain.map((p) => p.name)], pathIds: [root, ...chain.map((p) => p.id)], rank });
    }
    found.sort((a, b) => a.rank - b.rank || (b.modifiedTime || b.createdTime).localeCompare(a.modifiedTime || a.createdTime) || a.name.localeCompare(b.name));
    const items = found.slice(0, limit).map((r) => {
      const out: TeamSearchResult & { rank?: number } = { ...r };
      delete out.rank;
      return out as TeamSearchResult;
    });
    return { items, total: found.length };
  }

  /** Batch 35: one page (100) of a team folder: subfolders, designs and PDFs, with the cursor of the next page. */
  async listFolder(folderId: unknown, caller: Caller, pageToken: unknown = null): Promise<FolderListing> {
    const folder = await this.folderTarget(folderId);
    const root = await this.driver.rootId();
    const uploads = await this.uploadsId();
    const paged = await this.page(folder.id, pageToken, []);
    const children = paged.items.filter((c) => c.id !== uploads && !isSystemItem(c));
    const breadcrumbs: { id: string; name: string }[] = [];
    let cur: TeamItem | null = folder;
    for (let i = 0; cur && i <= TEAM_MAX_DEPTH + 1; i++) {
      if (cur.id === root) {
        breadcrumbs.unshift({ id: root, name: "Kanvas" });
        break;
      }
      breadcrumbs.unshift({ id: cur.id, name: cur.name });
      cur = cur.parentId ? (cur.parentId === root ? { ...folder, id: root } : await this.driver.get(cur.parentId)) : null;
    }
    return {
      folder: { id: folder.id, name: folder.id === root ? "Kanvas" : folder.name },
      breadcrumbs,
      folders: children.filter((c) => c.kind === "folder" && c.mimeType === FOLDER_MIME).sort((a, b) => a.name.localeCompare(b.name)).map((c) => this.toPublic(c, caller)),
      designs: children.filter((c) => c.kind === "design").sort(byNewest).map((c) => this.toPublic(c, caller)),
      pdfs: children.filter((c) => c.kind === "pdf" && c.mimeType === TEAM_PDF_MIME).sort(byNewest).map((c) => this.toPublic(c, caller)),
      nextPageToken: paged.nextPageToken,
    };
  }

  async createFolder(parentId: unknown, rawName: unknown, caller: Caller): Promise<PublicItem> {
    const name = cleanTeamName(rawName);
    if (!name || name.toLowerCase().startsWith("_kanvas_")) throw err("INVALID_FOLDER_NAME", 400); // reserved for the system folder
    const parent = await this.folderTarget(parentId);
    return this.toPublic(await this.driver.createFolder(parent.id, name, { kind: "folder", creatorEmail: caller.email, creatorName: caller.name }), caller);
  }

  /** A Kanvas document (schema-validated) as UTF-8 JSON bytes, ≤ 5 MB. */
  static designBytes(doc: unknown): Uint8Array {
    const parsed = DocumentSchema.safeParse(doc);
    if (!parsed.success) throw err("INVALID_DESIGN", 400);
    const bytes = new TextEncoder().encode(JSON.stringify(parsed.data));
    if (bytes.byteLength > TEAM_DESIGN_MAX_BYTES) throw err("DESIGN_TOO_LARGE", 413);
    return bytes;
  }

  async saveDesign(parentId: unknown, rawTitle: unknown, doc: unknown, caller: Caller): Promise<PublicItem> {
    const title = cleanTeamName(rawTitle, 120) ?? "Untitled design";
    const bytes = TeamDriveService.designBytes(doc);
    const parent = await this.folderTarget(parentId);
    return this.toPublic(await this.driver.createFile(parent.id, `${title}${DESIGN_SUFFIX}`, "application/json", bytes, { kind: "design", creatorEmail: caller.email, creatorName: caller.name }), caller);
  }

  async updateDesign(id: unknown, rawTitle: unknown, doc: unknown, caller: Caller): Promise<PublicItem> {
    const item = await this.verifyInsideRoot(id);
    if (isSystemItem(item)) throw err("FORBIDDEN", 403);
    if (item.kind !== "design") throw err("NOT_FOUND", 404);
    if (!this.canDelete(item, caller)) throw err("FORBIDDEN", 403); // only its creator (or an admin) overwrites a team design
    const bytes = TeamDriveService.designBytes(doc);
    const title = cleanTeamName(rawTitle, 120) ?? designTitle(item.name);
    return this.toPublic(await this.driver.updateFile(item.id, `${title}${DESIGN_SUFFIX}`, bytes), caller);
  }

  async readDesign(id: unknown, caller: Caller): Promise<{ item: PublicItem; doc: unknown; canEdit: boolean }> {
    const item = await this.verifyInsideRoot(id);
    if (isSystemItem(item)) throw err("FORBIDDEN", 403);
    if (item.kind !== "design") throw err("NOT_FOUND", 404);
    const { bytes } = await this.driver.read(item.id, TEAM_DESIGN_MAX_BYTES);
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw err("INVALID_DESIGN", 400);
    }
    const parsed = DocumentSchema.safeParse(json);
    if (!parsed.success) throw err("INVALID_DESIGN", 400);
    return { item: this.toPublic(item, caller), doc: parsed.data, canEdit: this.canDelete(item, caller) };
  }

  /** Creator / admin only; never the root, Uploads or a system item; a non-empty folder only by an admin. Returns what went. */
  async deleteItem(id: unknown, caller: Caller): Promise<TeamItem> {
    if (!isTeamId(id)) throw err("INVALID_ID", 400);
    const root = await this.driver.rootId();
    if (id === root || id === (await this.uploadsId())) throw err("FORBIDDEN", 403);
    const item = await this.verifyInsideRoot(id);
    if (isSystemItem(item) || !this.canDelete(item, caller)) throw err("FORBIDDEN", 403);
    if (item.kind === "folder" && !caller.admin && (await this.driver.list(item.id)).length > 0) throw err("FOLDER_NOT_EMPTY", 409);
    await this.driver.remove(item.id);
    return item;
  }
}

// ---------------------------------------------------------------- drivers per configuration (cached)

const services = new Map<string, TeamDriveService>();

const fp = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 16);

export function teamDriveService(env: Env = process.env, fetchFn?: FetchLike): TeamDriveService | null {
  const cfg = teamDriveConfig(env);
  if (!cfg) return null;
  const key = cfg.driver === "local" ? `local:${cfg.dir}` : cfg.auth === "oauth" ? `oauth:${cfg.oauth.rootId}:${cfg.oauth.clientId}:${fp(cfg.oauth.refreshToken)}` : `google:${cfg.google.rootId}:${cfg.google.clientEmail}:${fp(cfg.google.privateKey)}`;
  const make = (f?: FetchLike) => new TeamDriveService(cfg.driver === "local" ? new LocalTeamDriver(cfg.dir) : new GoogleTeamDriver(cfg.auth === "oauth" ? cfg.oauth : cfg.google, f));
  if (fetchFn) return make(fetchFn);
  let s = services.get(key);
  if (!s) {
    s = make();
    services.set(key, s);
  }
  return s;
}

/** Batch 33: an access token from the configured OAuth refresh token (cached; same instance the Drive calls use). */
export async function getOAuthRefreshAccessToken(env: Env = process.env, fetchFn?: FetchLike): Promise<string> {
  const d = teamDriveService(env, fetchFn)?.driver;
  if (!(d instanceof GoogleTeamDriver) || d.auth !== "oauth") throw err("TEAM_DRIVE_NOT_CONFIGURED", 503);
  return d.tokens.get();
}

// ---------------------------------------------------------------- identity

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{8,4096}=*)$/;
const IDENTITY_TTL_MS = 5 * 60_000;

/** userinfo answers, keyed by SHA-256 of the token (the token itself is never kept), 5 minutes, bounded. */
export class IdentityCache {
  private map = new Map<string, { caller: Omit<Caller, "admin">; exp: number }>();
  get(token: string, now: number) {
    const k = createHash("sha256").update(token).digest("hex");
    const e = this.map.get(k);
    if (e && e.exp > now) return e.caller;
    if (e) this.map.delete(k);
    return null;
  }
  set(token: string, caller: Omit<Caller, "admin">, now: number) {
    const k = createHash("sha256").update(token).digest("hex");
    this.map.set(k, { caller, exp: now + IDENTITY_TTL_MS });
    while (this.map.size > 1000) this.map.delete(this.map.keys().next().value!);
  }
  clear() {
    this.map.clear();
  }
}
export const identityCache = new IdentityCache();

type Who = { ok: true; caller: Caller } | { ok: false; status: number; code: TeamCode };

/**
 * The caller: `Authorization: Bearer <Google token>` verified with Google's userinfo (email_verified, hd,
 * exact @kahanievents.in), or, where `allowCookie`, the sealed HttpOnly `kanvas_session` cookie (its identity
 * was verified the same way when it was sealed). Never a token in the URL.
 */
export async function resolveCaller(request: Request, deps: TeamDeps, allowCookie: boolean): Promise<Who> {
  const env = deps.env ?? process.env;
  const now = (deps.now ?? Date.now)();
  const admins = teamAdmins(env);
  const withAdmin = (c: Omit<Caller, "admin">): Who => ({ ok: true, caller: { ...c, admin: admins.has(c.email) } });
  const auth = request.headers.get("authorization");
  if (auth) {
    const m = BEARER.exec(auth);
    if (!m) return { ok: false, status: 401, code: "UNAUTHENTICATED" };
    const cache = deps.identityCache ?? identityCache;
    const hit = cache.get(m[1], now);
    if (hit) return withAdmin(hit);
    const who = await googleJson(deps.fetch ?? (fetch as FetchLike), USERINFO_URL, m[1], 8000);
    if (who.status === 401 || who.status === 403) return { ok: false, status: 401, code: "UNAUTHENTICATED" };
    if (!who.json) return { ok: false, status: 502, code: "UPSTREAM_ERROR" };
    const id = isAllowedWorkspaceIdentity({ email: who.json.email, emailVerified: who.json.email_verified, hd: who.json.hd, driveEmail: who.json.email });
    if (!id.ok) return { ok: false, status: 403, code: "NOT_WORKSPACE" };
    const caller = { email: id.email, name: typeof who.json.name === "string" ? who.json.name.slice(0, 100) : "" };
    cache.set(m[1], caller, now);
    return withAdmin(caller);
  }
  if (allowCookie) {
    const value = readCookie(request.headers.get("cookie"), SESSION_COOKIE);
    const key = value ? sessionKey(env as SessionEnv) : null;
    const s = value && key ? openSession(value, key) : null;
    if (s && s.expiresAt > now && isAllowedWorkspaceEmail(s.email)) return withAdmin({ email: s.email, name: s.name });
  }
  return { ok: false, status: 401, code: "UNAUTHENTICATED" };
}

// ---------------------------------------------------------------- HTTP handling

export type TeamRoute = "uploads" | "folders" | "designs" | "design" | "file" | "item" | "search";
export type TeamResult = { status: number; body: string | Uint8Array; headers: Record<string, string> };

export interface TeamDeps {
  env?: Env;
  fetch?: FetchLike;
  now?: () => number;
  service?: TeamDriveService | null;
  ipLimiter?: RateLimiter;
  fileLimiter?: RateLimiter;
  writeLimiter?: RateLimiter;
  searchLimiter?: RateLimiter;
  inFlight?: InFlightLimiter;
  identityCache?: IdentityCache;
}

/** Per client before identity (protects userinfo + storage); per user for writes; bounded concurrency. */
export const teamIpLimiter = new RateLimiter(120, 60_000);
export const teamFileLimiter = new RateLimiter(900, 60_000);
export const teamWriteLimiter = new RateLimiter(40, 10 * 60_000);
/** Batch 34: name searches per verified user (60 / 10 min). */
export const teamSearchLimiter = new RateLimiter(60, 10 * 60_000);
export const teamInFlight = new InFlightLimiter(16);

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "cross-origin-resource-policy": "same-origin", vary: "Authorization, Cookie" };
export const teamReply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): TeamResult => ({ status, body: JSON.stringify(body), headers: { ...JSON_HEADERS, ...extra } });
export const teamFail = (status: number, code: TeamCode, extra: Record<string, string> = {}) => teamReply(status, { ok: false, code }, extra);

/** Streamed, byte-counted body read (a lying Content-Length changes nothing); null when over `max`. */
export async function readBytesCapped(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  return concat(parts, n);
}

const ALLOWED: Record<TeamRoute, string[]> = { uploads: ["GET", "POST"], folders: ["GET", "POST"], designs: ["POST"], design: ["GET", "PUT"], file: ["GET"], item: ["DELETE"], search: ["GET"] };

async function readJson(request: Request, max: number): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; result: TeamResult }> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { ok: false, result: teamFail(415, "UNSUPPORTED_MEDIA_TYPE") };
  const text = await readCapped(request, max);
  if (text === null) return { ok: false, result: teamFail(413, max >= TEAM_DESIGN_MAX_BYTES ? "DESIGN_TOO_LARGE" : "INVALID_JSON") };
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, result: teamFail(400, "INVALID_JSON") };
    return { ok: true, value: v as Record<string, unknown> };
  } catch {
    return { ok: false, result: teamFail(400, "INVALID_JSON") };
  }
}

/** One /api/team-drive/** request. Gate order: method, site, burst, configured, id, identity, quota, in-flight, body, storage. */
export async function handleTeamDrive(request: Request, route: TeamRoute, id: string | null = null, deps: TeamDeps = {}): Promise<TeamResult> {
  try {
    const method = request.method.toUpperCase();
    if (!ALLOWED[route].includes(method)) return teamFail(405, "METHOD_NOT_ALLOWED", { allow: ALLOWED[route].join(", ") });
    if (notSameOrigin(request)) return teamFail(403, "CROSS_SITE");
    const ck = clientKey(request.headers, deps.env ?? process.env);
    const burst = (route === "file" ? (deps.fileLimiter ?? teamFileLimiter) : (deps.ipLimiter ?? teamIpLimiter)).check(`${route === "file" ? "f" : "a"}:${ck}`);
    if (!burst.ok) return teamFail(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    const env = deps.env ?? process.env;
    const svc = deps.service !== undefined ? deps.service : teamDriveService(env);
    if (!svc) return route === "uploads" && method === "GET" ? teamReply(200, { configured: false, uploads: [] }) : teamFail(503, "TEAM_DRIVE_NOT_CONFIGURED");
    if (id !== null && !isTeamId(id)) return teamFail(400, "INVALID_ID");

    const who = await resolveCaller(request, deps, route === "file");
    if (!who.ok) return teamFail(who.status, who.code, who.status === 401 ? { "www-authenticate": "Bearer" } : {});
    const caller = who.caller;
    const writing = method !== "GET";
    if (writing) {
      const q = (deps.writeLimiter ?? teamWriteLimiter).check(`tw:${caller.email}`);
      if (!q.ok) return teamFail(429, "RATE_LIMITED", { "retry-after": String(q.retryAfter) });
    }
    if (route === "search") {
      const q = (deps.searchLimiter ?? teamSearchLimiter).check(`ts:${caller.email}`);
      if (!q.ok) return teamFail(429, "RATE_LIMITED", { "retry-after": String(q.retryAfter) });
    }
    const release = (deps.inFlight ?? teamInFlight).acquire();
    if (!release) return teamFail(503, "BUSY", { "retry-after": "2" });
    try {
      return await dispatch(request, route, method, id, svc, caller);
    } catch (e) {
      // Batch 33: a refused attempt (someone else's item, the system folder, outside the library) is audited.
      if (e instanceof TeamDriveError && (e.code === "FORBIDDEN" || e.code === "OUTSIDE_ROOT")) auditBlocked(caller, route, method, id);
      throw e;
    } finally {
      release();
    }
  } catch (e) {
    if (e instanceof TeamDriveError) return teamFail(e.status, e.code);
    return teamFail(502, "STORAGE_ERROR");
  }
}

// ---------------------------------------------------------------- Batch 33: audit events (never blocking, never secret)

const KIND_WORD: Record<TeamKind, string> = { upload: "upload", folder: "folder", design: "design", pdf: "PDF", system: "item" };
const KIND_CATEGORY: Record<TeamKind, AuditCategory> = { upload: "upload", folder: "folder", design: "design", pdf: "upload", system: "security" };
const BLOCKED_WHAT: Record<TeamRoute, string> = { uploads: "uploading to the team library", folders: "creating a team folder there", designs: "saving a design there", design: "opening or changing that team design", file: "opening that file", item: "deleting an item they don't own", search: "searching the team library" };

function audit(caller: Caller, category: AuditCategory, action: Parameters<typeof recordAuditEvent>[0]["action"], summary: string, item?: { id: string; name: string }, meta?: Record<string, string | number>) {
  recordAuditEvent({ actorEmail: caller.email, actorName: caller.name, category, action, summary, ...(item ? { targetName: item.name, targetId: item.id } : {}), ...(meta ? { meta } : {}) });
}

function auditBlocked(caller: Caller, route: TeamRoute, method: string, id: string | null) {
  recordAuditEvent({ actorEmail: caller.email, actorName: caller.name, category: "security", action: "blocked_access", status: "blocked", summary: `Was blocked from ${BLOCKED_WHAT[route]}`, ...(id ? { targetId: id } : {}), meta: { kind: `${method} ${route}` } });
}

async function dispatch(request: Request, route: TeamRoute, method: string, id: string | null, svc: TeamDriveService, caller: Caller): Promise<TeamResult> {
  const me = { email: caller.email, admin: caller.admin };
  switch (route) {
    case "uploads": {
      if (method === "GET") {
        const u = new URL(request.url, "http://local").searchParams;
        const l = await svc.listUploads(caller, { folderId: u.get("folderId") || null, pageToken: u.get("pageToken") || null });
        return teamReply(200, { configured: true, driver: svc.driver.kind, me, ...l });
      }
      const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (type === TEAM_PDF_MIME) {
        // Batch 35: a PDF into a team folder (`x-kanvas-parent`, default `Kanvas`), <= 50 MB, magic bytes checked.
        const parent = request.headers.get("x-kanvas-parent");
        if (parent !== null && parent !== "" && !isTeamId(parent)) return teamFail(400, "INVALID_ID");
        const pdfBytes = await readBytesCapped(request, TEAM_PDF_MAX_BYTES);
        if (pdfBytes === null) return teamFail(413, "PDF_TOO_LARGE");
        let pdfName: string;
        try {
          pdfName = decodeURIComponent(request.headers.get("x-kanvas-filename") ?? "document.pdf");
        } catch {
          pdfName = "document.pdf";
        }
        const pdf = await svc.uploadPdf(pdfBytes, pdfName, parent || null, caller);
        audit(caller, "upload", "upload_file", `Uploaded PDF "${pdf.name}" to Kahani Team`, pdf, { sizeKb: Math.max(1, Math.round(pdf.size / 1024)), format: "PDF" });
        return teamReply(200, { ok: true, upload: pdf });
      }
      if (!(TEAM_IMAGE_MIMES as readonly string[]).includes(type)) return teamFail(400, "INVALID_IMAGE");
      const bytes = await readBytesCapped(request, TEAM_UPLOAD_MAX_BYTES);
      if (bytes === null) return teamFail(413, "UPLOAD_TOO_LARGE");
      let name: string;
      try {
        name = decodeURIComponent(request.headers.get("x-kanvas-filename") ?? "image");
      } catch {
        name = "image";
      }
      const upload = await svc.uploadImage(bytes, type, name, caller);
      audit(caller, "upload", "upload_image", `Uploaded "${upload.name}" to Kahani Team`, upload, { sizeKb: Math.max(1, Math.round(upload.size / 1024)), format: upload.mimeType.replace("image/", "").toUpperCase(), ...(upload.width ? { width: upload.width } : {}), ...(upload.height ? { height: upload.height } : {}) });
      return teamReply(200, { ok: true, upload });
    }
    case "folders": {
      if (method === "GET") {
        const u = new URL(request.url, "http://local").searchParams;
        return teamReply(200, { configured: true, driver: svc.driver.kind, me, ...(await svc.listFolder(u.get("parentId") || null, caller, u.get("pageToken") || null)) });
      }
      const body = await readJson(request, TEAM_JSON_MAX_BYTES);
      if (!body.ok) return body.result;
      const folder = await svc.createFolder(body.value.parentId, body.value.name, caller);
      audit(caller, "folder", "create_folder", `Created team folder "${folder.name}"`, folder);
      return teamReply(200, { ok: true, folder });
    }
    case "designs": {
      const body = await readJson(request, TEAM_DESIGN_MAX_BYTES);
      if (!body.ok) return body.result;
      const design = await svc.saveDesign(body.value.parentId, body.value.title, body.value.doc, caller);
      audit(caller, "design", "save_design", `Saved design "${design.name}" to Kahani Team`, design);
      return teamReply(200, { ok: true, design });
    }
    case "design": {
      if (method === "GET") {
        const d = await svc.readDesign(id, caller);
        audit(caller, "design", "open_design", `Opened team design "${d.item.name}"`, d.item);
        return teamReply(200, { ok: true, design: d.item, doc: d.doc, canEdit: d.canEdit });
      }
      const body = await readJson(request, TEAM_DESIGN_MAX_BYTES);
      if (!body.ok) return body.result;
      const design = await svc.updateDesign(id, body.value.title, body.value.doc, caller);
      audit(caller, "design", "save_design", `Updated team design "${design.name}"`, design);
      return teamReply(200, { ok: true, design });
    }
    case "file": {
      const target = await svc.verifyInsideRoot(id);
      if (isSystemItem(target)) throw err("FORBIDDEN", 403);
      if (target.kind === "pdf") {
        // Batch 35: a team PDF for the page-range importer: never cached, never sniffed as anything else.
        const p = await svc.readPdf(id);
        audit(caller, "design", "import_pdf", `Opened PDF "${p.name}" for import`, { id: p.item.id, name: p.name }, { sizeKb: Math.max(1, Math.round(p.bytes.byteLength / 1024)) });
        return {
          status: 200,
          body: p.bytes,
          headers: {
            "content-type": TEAM_PDF_MIME,
            "content-length": String(p.bytes.byteLength),
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
            "content-disposition": `attachment; filename="${pdfFileName(p.name).replace(/"/g, "")}"`,
            "cross-origin-resource-policy": "same-origin",
            "x-robots-tag": "noindex, nofollow",
            vary: "Authorization, Cookie",
          },
        };
      }
      const f = await svc.readUpload(id);
      return {
        status: 200,
        body: f.bytes,
        headers: {
          "content-type": f.mime,
          "content-length": String(f.bytes.byteLength),
          "cache-control": "private, max-age=3600",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
          "content-disposition": `inline; filename="${uploadFileName(f.name, f.mime).replace(/"/g, "")}"`,
          "cross-origin-resource-policy": "same-origin",
          "x-robots-tag": "noindex, nofollow",
          vary: "Authorization, Cookie",
        },
      };
    }
    case "search": {
      const u = new URL(request.url, "http://local").searchParams;
      const r = await svc.search(u.get("q") ?? "", caller, u.get("limit") ?? SEARCH_LIMIT_DEFAULT);
      return teamReply(200, { configured: true, me, ...r });
    }
    case "item": {
      const gone = await svc.deleteItem(id, caller);
      const goneName = gone.kind === "design" ? designTitle(gone.name) : gone.name;
      audit(caller, KIND_CATEGORY[gone.kind], "delete_item", `Deleted ${KIND_WORD[gone.kind]} "${goneName}"`, { id: gone.id, name: goneName }, { kind: gone.kind });
      return teamReply(200, { ok: true, deleted: id });
    }
  }
}

/** Route glue: a TeamResult as a Response. */
export const teamResponse = (r: TeamResult) => new Response(r.body as BodyInit, { status: r.status, headers: r.headers });
