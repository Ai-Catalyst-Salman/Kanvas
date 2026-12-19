/**
 * Batch 5: Google Drive configuration (client-only: no backend, no third-party database).
 *
 * The OAuth client id and the (optional) browser API key are public values:
 * - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: OAuth 2.0 Web client (Google Identity Services token model).
 * - `NEXT_PUBLIC_GOOGLE_API_KEY`: optional; lets signed-out visitors open designs shared
 *   as "Anyone with the link" on /view/<fileId>.
 * A deployment (or the smoke test) may also provide them at runtime through
 * `window.__EASEL_GOOGLE__ = { clientId, apiKey }`, set before the app loads.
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
export type EaselRole = "root" | "uploads" | "system" | "folder" | "design" | "media" | "settings";

/** User-level settings files kept in `Easel Designs/.easel/`. */
export const SETTINGS_FILES = {
  brand: "brand-kits.json",
  recents: "recents.json",
  fontRecents: "font-recents.json",
} as const;
export type SettingsKey = keyof typeof SETTINGS_FILES;

export interface GoogleConfig {
  clientId: string | null;
  apiKey: string | null;
}

declare global {
  interface Window {
    __EASEL_GOOGLE__?: { clientId?: string; apiKey?: string };
  }
}

const CLIENT_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/;
const API_KEY = /^[\w-]{20,60}$/;

export function googleConfig(): GoogleConfig {
  const rt = typeof window !== "undefined" ? window.__EASEL_GOOGLE__ : undefined;
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || rt?.clientId || "";
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY || rt?.apiKey || "";
  return { clientId: CLIENT_ID.test(clientId) ? clientId : null, apiKey: API_KEY.test(apiKey) ? apiKey : null };
}

/** Shareable view-only URL for a Drive design. */
export const viewUrl = (fileId: string, origin = typeof location === "undefined" ? "" : location.origin) => `${origin}/view/${encodeURIComponent(fileId)}`;

/** Drive file ids are URL-safe base64-ish tokens. */
export const isDriveId = (id: string) => /^[\w-]{6,128}$/.test(id);
