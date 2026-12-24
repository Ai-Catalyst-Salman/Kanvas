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
  /** Google Workspace domain the editor is meant for (lower case), or null for any account. */
  domain: string | null;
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
  const clientId = (src.clientId ?? "").trim();
  const apiKey = (src.apiKey ?? "").trim();
  const domain = (src.domain ?? "").trim().toLowerCase().replace(/^@/, "");
  return {
    clientId: CLIENT_ID.test(clientId) ? clientId : null,
    apiKey: API_KEY.test(apiKey) ? apiKey : null,
    domain: DOMAIN.test(domain) ? domain : null,
  };
}

/** True when `email` belongs to the configured Workspace domain (or no domain is configured). */
export function inAllowedDomain(email: string | undefined | null, domain = googleConfig().domain): boolean {
  if (!domain) return true;
  return typeof email === "string" && email.toLowerCase().endsWith(`@${domain}`);
}

/** Shareable view-only URL for a Drive design. */
export const viewUrl = (fileId: string, origin = typeof location === "undefined" ? "" : location.origin) => `${origin}/view/${encodeURIComponent(fileId)}`;

/** Drive file ids are URL-safe base64-ish tokens. */
export const isDriveId = (id: string) => /^[\w-]{6,128}$/.test(id);
