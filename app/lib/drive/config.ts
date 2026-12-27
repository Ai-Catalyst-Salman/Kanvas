/**
 * Batch 5: Google Drive configuration (client-only: no backend, no third-party database).
 *
 * The OAuth client id and the (optional) browser API key are public values:
 * - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: OAuth 2.0 Web client (Google Identity Services token model).
 * - `NEXT_PUBLIC_GOOGLE_API_KEY`: optional; lets signed-out visitors open designs shared
 *   as "Anyone with the link" on /view/<fileId>.
 * - `NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN`: optional (e.g. `kahanievents.in`). Sent to Google
 *   as the `hd` hint and checked after sign-in, so other accounts get a clear message.
 *   This is UX only: the real gate is the OAuth consent screen's "Internal" user type in
 *   Google Cloud, which lets only accounts of that Workspace organisation sign in.
 * The OAuth client *secret* is never used: the token model runs entirely in the browser.
 *
 * A deployment (or the smoke test) may provide the values at runtime instead through
 * `window.__EASEL_GOOGLE__ = { clientId, apiKey, domain }`, set before the app loads.
 * When present it replaces the build-time values as a whole (`{}` = not configured).
 */

/** Only `drive.file`: Easel sees the files it created or that were opened with it, nothing else. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Batch 17: `openid email` add no data access; they let Kanvas read the
 * signed-in identity from Google's userinfo endpoint (`email_verified`, `hd`)
 * instead of trusting the Drive profile email alone.
 */
export const OAUTH_SCOPES = `${DRIVE_SCOPE} openid email`;

/**
 * Batch 19: incremental scopes, requested only where they are needed (never by
 * /login for the editor):
 * - `drive.readonly`: asked by the /view/<id> sign-in, so a design someone
 *   shared with you (Can view / Can edit) can be read with *your* token;
 * - `drive`: asked on the click of "Edit in Kanvas" for a design shared with
 *   you as Can edit, because `drive.file` can't write a file Kanvas didn't create.
 * Both are restricted Google scopes: list them on the Google Cloud OAuth
 * consent screen (Data Access). An Internal (Workspace) app needs no Google
 * verification; users see a one-time consent prompt when first asked.
 */
export const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const DRIVE_FULL_SCOPE = "https://www.googleapis.com/auth/drive";
export type ExtraScope = typeof DRIVE_READONLY_SCOPE | typeof DRIVE_FULL_SCOPE;

/** The scope string for a token request: the base scopes plus any extra ones (deduplicated). */
export const oauthScopes = (extra: readonly string[] = []) => [...new Set([...OAUTH_SCOPES.split(" "), ...extra])].join(" ");

/** Does a granted scope string cover `want`? (`drive` covers `drive.readonly`.) */
export function scopeCovers(granted: string | null | undefined, want: string): boolean {
  const g = String(granted ?? "").split(/\s+/);
  if (g.includes(want)) return true;
  return want === DRIVE_READONLY_SCOPE && g.includes(DRIVE_FULL_SCOPE);
}
export const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

/** Batch 17: Kanvas is for this Workspace only; used whenever no (valid) domain is configured. */
export const DEFAULT_WORKSPACE_DOMAIN = "kahanievents.in";

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
export const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";

export const ROOT_FOLDER_NAME = "Easel Designs";
export const UPLOADS_FOLDER_NAME = "Uploads";
export const SYSTEM_FOLDER_NAME = ".easel";

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const DESIGN_MIME = "application/vnd.easel.design+json";
export const SETTINGS_MIME = "application/json";

/** appProperties.easel values: how Easel finds its own files without broader scopes. */
export type EaselRole = "root" | "uploads" | "system" | "folder" | "design" | "media" | "settings" | "templates" | "template" | "export";

/** Batch 7E: exported files saved to Drive keep their real type, so Drive / Slides / PowerPoint open them natively. */
export const EXPORT_MIME = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  zip: "application/zip",
} as const;
export type DriveExportKind = keyof typeof EXPORT_MIME;
/** Drive's own page for a file (opens the PPTX in Slides / the PDF in the viewer). */
export const driveFileUrl = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
/** Batch 8: Drive's page for a folder ("Open folder" after a save / export). "root" = My Drive. */
export const driveFolderUrl = (id: string) => (id === "root" ? "https://drive.google.com/drive/my-drive" : `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`);

/** Batch 7T: saved / brand templates live in `Easel Designs/.easel/templates/` (created on first save). */
export const TEMPLATES_FOLDER_NAME = "templates";

/** User-level settings files kept in `Easel Designs/.easel/`. */
export const SETTINGS_FILES = {
  brand: "brand-kits.json",
  recents: "recents.json",
  fontRecents: "font-recents.json",
  /** Batch 6A: starred Elements (written once there is something to store). */
  starred: "starred-elements.json",
} as const;
export type SettingsKey = keyof typeof SETTINGS_FILES;

export interface GoogleConfig {
  clientId: string | null;
  apiKey: string | null;
  /** Google Workspace domain the editor is for (lower case). Batch 17: always set (DEFAULT_WORKSPACE_DOMAIN). */
  domain: string;
}

declare global {
  interface Window {
    __EASEL_GOOGLE__?: { clientId?: string; apiKey?: string; domain?: string };
  }
}

const CLIENT_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/;
const API_KEY = /^[\w-]{20,60}$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function googleConfig(): GoogleConfig {
  const rt = typeof window !== "undefined" ? window.__EASEL_GOOGLE__ : undefined;
  // NEXT_PUBLIC_* must be read with literal property names so Next.js inlines them at build time.
  const src = rt ?? {
    clientId: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
    apiKey: process.env.NEXT_PUBLIC_GOOGLE_API_KEY,
    domain: process.env.NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN,
  };
  const clientId = cleanEnv(src.clientId);
  const apiKey = cleanEnv(src.apiKey);
  const domain = cleanEnv(src.domain).toLowerCase().replace(/^@/, "");
  return {
    clientId: CLIENT_ID.test(clientId) ? clientId : null,
    apiKey: API_KEY.test(apiKey) ? apiKey : null,
    // Batch 17: never "any Google account": an unset or malformed domain means the default Workspace.
    domain: DOMAIN.test(domain) ? domain : DEFAULT_WORKSPACE_DOMAIN,
  };
}

/** Batch 17: env values pasted with whitespace, a trailing newline or surrounding quotes still work. */
export function cleanEnv(v: unknown): string {
  return typeof v === "string" ? v.trim().replace(/^(["'`])([\s\S]*)\1$/, "$2").trim() : "";
}

export interface UserInfo {
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  name?: unknown;
  picture?: unknown;
}

export type IdentityCheck = { ok: true; email: string } | { ok: false; reason: "no_email" | "unverified" | "domain" | "hd" | "mismatch" };

/**
 * Batch 17: the account check after sign-in. The `hd` sign-in parameter is a
 * chooser hint only (a crafted request drops it), so the identity Google
 * returns is checked: a verified email whose domain is exactly `domain`
 * (case-insensitive, one "@", no whitespace / controls), Google's `hd` claim
 * (when present) equal to it, and the same address as the Drive profile.
 */
export function verifyIdentity(info: UserInfo | null | undefined, domain: string, driveEmail?: string | null): IdentityCheck {
  const raw = typeof info?.email === "string" ? info.email : "";
  if (!raw || raw.length > 254 || /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(raw)) return { ok: false, reason: "no_email" };
  const email = raw.toLowerCase();
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@")) return { ok: false, reason: "no_email" };
  if (info?.email_verified !== true && info?.email_verified !== "true") return { ok: false, reason: "unverified" };
  if (email.slice(at + 1) !== domain.toLowerCase()) return { ok: false, reason: "domain" };
  if (info?.hd !== undefined && (typeof info.hd !== "string" || info.hd.toLowerCase() !== domain.toLowerCase())) return { ok: false, reason: "hd" };
  if (driveEmail != null && driveEmail.toLowerCase() !== email) return { ok: false, reason: "mismatch" };
  return { ok: true, email };
}

/** True when `email` belongs to the configured Workspace domain (or no domain is configured). */
/** Batch 17: a profile picture is shown only from Google's own https image hosts. */
export function safeAvatarUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && /(^|\.)googleusercontent\.com$/i.test(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

export function inAllowedDomain(email: string | undefined | null, domain: string | null = googleConfig().domain): boolean {
  if (!domain || typeof email !== "string") return false;
  const e = email.toLowerCase();
  const at = e.indexOf("@");
  return at > 0 && at === e.lastIndexOf("@") && e.slice(at + 1) === domain.toLowerCase();
}

/** Shareable view-only URL for a Drive design. */
export const viewUrl = (fileId: string, origin = typeof location === "undefined" ? "" : location.origin) => `${origin}/view/${encodeURIComponent(fileId)}`;

/** Drive file ids are URL-safe base64-ish tokens. */
export const isDriveId = (id: string) => /^[\w-]{6,128}$/.test(id);
