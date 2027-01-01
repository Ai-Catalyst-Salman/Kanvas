/**
 * Batch 5: Google Drive configuration (client-only: no backend, no third-party database).
 *
 * The OAuth client id and the (optional) browser API key are public values:
 * - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: OAuth 2.0 Web client (Google Identity Services token model).
 * - `NEXT_PUBLIC_GOOGLE_API_KEY`: optional; lets signed-out visitors open designs shared
 *   as "Anyone with the link" on /view/<fileId>.
 * - `NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN`: ignored since Batch 20. The Workspace domain is the
 *   compile-time constant `WORKSPACE_DOMAIN` (`kahanievents.in`): no env value, runtime config,
 *   empty string, `*`, `any` or other domain can widen or disable the domain lock.
 * The OAuth client *secret* is never used: the token model runs entirely in the browser.
 *
 * A deployment (or the smoke test) may provide the values at runtime instead through
 * `window.__EASEL_GOOGLE__ = { clientId, apiKey, domain }`, set before the app loads.
 * When present it replaces the build-time values as a whole (`{}` = not configured).
 */

/** Only `drive.file`: Easel sees the files it created or that were opened with it, nothing else. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Batch 19: extra Drive scopes.
 * - `drive.readonly`: reads a design someone shared with you (Can view / Can
 *   edit) with *your* token. Batch 25: part of every sign-in (below), so Home
 *   and Projects can list "Shared with me" right after /login. Read-only: it
 *   can't change or delete anything.
 * - `drive`: asked only on the click that opens a design shared with you as
 *   Can edit ("Edit in Kanvas", a Can edit card in Shared with me), because
 *   `drive.file` can't write a file Kanvas didn't create.
 * Both are restricted Google scopes listed on the Google Cloud OAuth consent
 * screen (Data Access). An Internal (Workspace) app needs no Google
 * verification; users see a one-time consent prompt.
 */
export const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
export const DRIVE_FULL_SCOPE = "https://www.googleapis.com/auth/drive";

/**
 * Batch 17: `openid email` add no data access; they let Kanvas read the
 * signed-in identity from Google's userinfo endpoint (`email_verified`, `hd`)
 * instead of trusting the Drive profile email alone.
 *
 * Batch 26: `drive` is part of every sign-in. Kanvas is an Internal
 * @kahanievents.in Workspace app with `drive` enabled on its consent screen, and
 * asking for it later meant a second Google popup on the click that opens a Can
 * edit design. Desktop Chrome blocks that popup, which surfaced as "Kanvas doesn't
 * have permission for this Drive file". `drive` covers `drive.readonly` (Shared with
 * me). `drive.file` stays listed: the same-tab return requires it. Write access to a
 * file is still governed by the Batch 21 roles from Drive's own metadata (owner /
 * editor / viewer), never by the scope.
 */
export const OAUTH_SCOPES = `${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE} openid email`;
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

/**
 * Batch 25: the production Kanvas origin. Every link Kanvas writes into Drive
 * (a file description, Drive's own share email) points here, never at the
 * origin of the page that wrote it.
 */
export const KANVAS_APP_ORIGIN = "https://kanvas-kahani.vercel.app";
/** Batch 25: `${KANVAS_APP_ORIGIN}/view/<id>` (a Drive id is URL-safe; encoded anyway). */
export const kanvasViewLink = (fileId: string) => `${KANVAS_APP_ORIGIN}/view/${encodeURIComponent(fileId)}`;

/**
 * Batch 20: Kanvas is for this Google Workspace only. A compile-time constant,
 * fail-closed: nothing at build or run time can change it.
 */
export const WORKSPACE_DOMAIN = "kahanievents.in";
/** Batch 17 name, kept for existing imports. */
export const DEFAULT_WORKSPACE_DOMAIN = WORKSPACE_DOMAIN;
/** Batch 20: shown on /login (and /view) whenever an account is refused. */
export const ACCESS_DENIED_MESSAGE = `Access denied: Only verified @${WORKSPACE_DOMAIN} company accounts can sign in to Kanvas.`;
/** Batch 20: shown by Share when a non-company address is entered. */
export const COMPANY_EMAIL_ONLY_MESSAGE = `Only @${WORKSPACE_DOMAIN} company emails can be added.`;

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
export const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";

/** Batch 36: the folder Kanvas creates in My Drive. */
export const ROOT_FOLDER_NAME = "Kanvas";
/** Its name before Batch 36. Lookup / one-time rename only: never created. */
export const LEGACY_DRIVE_FOLDER_NAME = "Easel Designs";
/** Batch 34: what the UI calls that folder everywhere. */
export const ROOT_FOLDER_LABEL = "Kanvas";
export const UPLOADS_FOLDER_NAME = "Uploads";
/** Batch 36: the internal settings / templates / sources folder. */
export const SYSTEM_FOLDER_NAME = ".kanvas";
/** Its name before Batch 36. Lookup / one-time rename only: never created. */
export const LEGACY_META_FOLDER_NAME = ".easel";

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const DESIGN_MIME = "application/vnd.easel.design+json";
export const SETTINGS_MIME = "application/json";

/** appProperties.easel values: how Easel finds its own files without broader scopes. */
/**
 * Batch 26: new editable Kanvas sources (the `application/vnd.easel.design+json` file Drive
 * can only show as "Type: Unknown") live in this internal sub-folder of the folder the user
 * saved into; the folder itself shows the real native file (`<Title>.pptx` / `.pdf` / `.png`).
 * Designs saved before Batch 26 stay where they are and keep working.
 */
export const SOURCE_FOLDER_NAME = SYSTEM_FOLDER_NAME;

export type EaselRole = "root" | "uploads" | "system" | "folder" | "design" | "media" | "settings" | "templates" | "template" | "export" | "companion" | "source";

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

/** Batch 7T: saved / brand templates live in `Kanvas/.kanvas/templates/` (created on first save). */
export const TEMPLATES_FOLDER_NAME = "templates";

/** User-level settings files kept in `Kanvas/.kanvas/`. */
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
  /** Google Workspace domain the editor is for. Batch 20: always WORKSPACE_DOMAIN. */
  domain: string;
}

declare global {
  interface Window {
    __EASEL_GOOGLE__?: { clientId?: string; apiKey?: string; domain?: string };
  }
}

const CLIENT_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/;
const API_KEY = /^[\w-]{20,60}$/;

export function googleConfig(): GoogleConfig {
  const rt = typeof window !== "undefined" ? window.__EASEL_GOOGLE__ : undefined;
  // NEXT_PUBLIC_* must be read with literal property names so Next.js inlines them at build time.
  const src = rt ?? {
    clientId: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
    apiKey: process.env.NEXT_PUBLIC_GOOGLE_API_KEY,
  };
  const clientId = cleanEnv(src.clientId);
  const apiKey = cleanEnv(src.apiKey);
  return {
    clientId: CLIENT_ID.test(clientId) ? clientId : null,
    apiKey: API_KEY.test(apiKey) ? apiKey : null,
    // Batch 20: never configurable. A `domain` in the env or in window.__EASEL_GOOGLE__ is ignored.
    domain: WORKSPACE_DOMAIN,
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

export type IdentityReason = "no_email" | "unverified" | "domain" | "hd" | "mismatch";
export type IdentityCheck = { ok: true; email: string } | { ok: false; reason: IdentityReason };

const BAD_EMAIL_CHARS = /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;

/**
 * Batch 20: the lower-cased address if `v` is one plain email (one "@", a
 * non-empty local part, no whitespace / control / invisible characters,
 * at most 254 characters), else null. Nothing is trimmed: " a@b" is refused.
 */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== "string" || !v || v.length > 254 || BAD_EMAIL_CHARS.test(v)) return null;
  const e = v.toLowerCase();
  const at = e.indexOf("@");
  return at > 0 && at === e.lastIndexOf("@") && at < e.length - 1 ? e : null;
}

/**
 * Batch 20: is `email` a company address? The domain after the single "@"
 * must be exactly `kahanievents.in` (so `gmail.com`, `evil-kahanievents.in`,
 * `kahanievents.in.evil.com`, `sub.kahanievents.in` and "" are all refused).
 */
export function isAllowedWorkspaceEmail(email: unknown): boolean {
  const e = normalizeEmail(email);
  return !!e && e.slice(e.indexOf("@") + 1) === WORKSPACE_DOMAIN;
}

/**
 * Batch 20: the one identity rule for every sign-in path (GIS popup, same-tab
 * redirect, /view sign-in, "Edit in Kanvas" scope upgrade, "Use another
 * account"). All four must hold, fail-closed:
 * 1. Google userinfo `email_verified === true` (the boolean, nothing else);
 * 2. the userinfo email is an exact `@kahanievents.in` address;
 * 3. Google's `hd` claim is present and equals `kahanievents.in` (case-insensitive).
 *    Personal accounts (`@gmail.com`, or a consumer Google account registered
 *    with a company address) carry no `hd` and are refused;
 * 4. the Drive account (`about.user.emailAddress`) is that same address.
 */
export function isAllowedWorkspaceIdentity(i: { email: unknown; emailVerified: unknown; hd: unknown; driveEmail: unknown }): IdentityCheck {
  const email = normalizeEmail(i.email);
  if (!email) return { ok: false, reason: "no_email" };
  if (i.emailVerified !== true) return { ok: false, reason: "unverified" };
  if (!isAllowedWorkspaceEmail(email)) return { ok: false, reason: "domain" };
  if (typeof i.hd !== "string" || i.hd.toLowerCase() !== WORKSPACE_DOMAIN) return { ok: false, reason: "hd" };
  if (normalizeEmail(i.driveEmail) !== email) return { ok: false, reason: "mismatch" };
  return { ok: true, email };
}

/**
 * Batch 17 entry point, Batch 20 rule: Google's userinfo answer plus the Drive
 * profile email, checked by `isAllowedWorkspaceIdentity`. `_domain` is ignored
 * (the domain is the constant `WORKSPACE_DOMAIN`); a missing Drive email fails.
 */
export function verifyIdentity(info: UserInfo | null | undefined, _domain?: string, driveEmail?: string | null): IdentityCheck {
  return isAllowedWorkspaceIdentity({ email: info?.email, emailVerified: info?.email_verified, hd: info?.hd, driveEmail });
}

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

/**
 * True when `email` is a company address. Batch 20: always `@kahanievents.in`;
 * a `domain` argument can only narrow it (null, or any other domain, is false).
 */
export function inAllowedDomain(email: string | undefined | null, domain: string | null = WORKSPACE_DOMAIN): boolean {
  return typeof domain === "string" && domain.toLowerCase() === WORKSPACE_DOMAIN && isAllowedWorkspaceEmail(email);
}

/** Shareable view-only URL for a Drive design. */
export const viewUrl = (fileId: string, origin = typeof location === "undefined" ? "" : location.origin) => `${origin}/view/${encodeURIComponent(fileId)}`;

/** Drive file ids are URL-safe base64-ish tokens. */
export const isDriveId = (id: string) => /^[\w-]{6,128}$/.test(id);
