/**
 * Batch 32: browser client for the Kahani team library (/api/team-drive/**). Loaded only with the lazy team
 * views. The signed-in Google token goes solely in an Authorization header to this origin (never a URL, storage
 * or log); thumbnails come from the same-origin file proxy, so a canvas that draws them is never tainted.
 */
import { aiToken } from "@/lib/image/aiToken";

export type TeamKind = "folder" | "upload" | "design" | "pdf" | "system";

export interface TeamItem {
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
  /** Batch 35: added straight in Google Drive (no Kanvas uploader): "Kahani Drive", admin-only delete. */
  manual?: true;
}

export interface TeamMe {
  email: string;
  admin: boolean;
}

export interface TeamUploadsResult {
  configured: boolean;
  driver?: "google" | "local";
  me?: TeamMe;
  uploads: TeamItem[];
  /** Batch 35: the image folder shown (Uploads or a subfolder), its path, its subfolders and the next-page cursor. */
  folder?: { id: string; name: string };
  breadcrumbs?: { id: string; name: string }[];
  folders?: TeamItem[];
  nextPageToken?: string | null;
}

export interface TeamFolderListing {
  configured: true;
  driver: "google" | "local";
  me: TeamMe;
  folder: { id: string; name: string };
  breadcrumbs: { id: string; name: string }[];
  folders: TeamItem[];
  designs: TeamItem[];
  /** Batch 35: PDFs in this folder (imported on demand) and the next-page cursor. */
  pdfs: TeamItem[];
  nextPageToken: string | null;
}

/** Batch 34: one name-search hit anywhere in the library, with its folder path from `Kanvas`. */
export interface TeamSearchItem extends TeamItem {
  parentId: string | null;
  path: string[];
  pathIds: string[];
}

export interface TeamSearchResult {
  items: TeamSearchItem[];
  total: number;
}

export const TEAM_SEARCH_MAX = 100;

export const TEAM_UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const TEAM_UPLOAD_MAX = 10 * 1024 * 1024;
export const TEAM_PDF_MAX = 50 * 1024 * 1024;
export const KAHANI_DRIVE_LABEL = "Kahani Drive";

const pageQs = (p: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
};

const MESSAGES: Record<string, string> = {
  TEAM_DRIVE_NOT_CONFIGURED: "The Kahani team library isn't set up on this server yet.",
  UPLOAD_TOO_LARGE: "That image is over 10 MB.",
  DESIGN_TOO_LARGE: "This design is over 5 MB, too large for the team library.",
  INVALID_IMAGE: "Only PNG, JPEG, WebP or GIF images can be shared with the team.",
  INVALID_FOLDER_NAME: "Folder names need 1–80 characters and can't contain / or \\.",
  INVALID_DESIGN: "This design couldn't be read.",
  FORBIDDEN: "Only the person who added this (or a team admin) can do that.",
  FOLDER_NOT_EMPTY: "Empty the folder first (or ask a team admin).",
  NOT_FOUND: "That item no longer exists.",
  OUTSIDE_ROOT: "That item isn't in the Kahani team library.",
  INVALID_PDF: "That file isn't a readable PDF.",
  PDF_TOO_LARGE: "That PDF is over 50 MB.",
  INVALID_PAGE_TOKEN: "The list changed. Refresh and try again.",
  UNAUTHENTICATED: "Sign in with your @kahanievents.in Google account to use the team library.",
  NOT_WORKSPACE: "Only verified @kahanievents.in accounts can use the team library.",
  RATE_LIMITED: "Too many changes in a short time. Try again in a few minutes.",
  BUSY: "The team library is busy. Try again in a moment.",
};

export class TeamDriveError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
  ) {
    super(MESSAGES[code] ?? "The team library couldn't be reached. Try again.");
  }
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const t = aiToken();
  return t ? { ...extra, authorization: `Bearer ${t}` } : extra;
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: authHeaders(init.headers as Record<string, string>), credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new TeamDriveError("NETWORK", 0);
  }
  const j = (await res.json().catch(() => null)) as (T & { code?: string }) | null;
  if (!res.ok || !j) throw new TeamDriveError(j?.code ?? "STORAGE_ERROR", res.status);
  return j;
}

const json = (body: unknown): RequestInit => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const teamDrive = {
  /** Batch 35: one page (100) of Uploads or one of its image subfolders. */
  listUploads: (o: { folderId?: string | null; pageToken?: string | null } = {}) => call<TeamUploadsResult>(`/api/team-drive/uploads${pageQs({ folderId: o.folderId, pageToken: o.pageToken })}`),
  /** Batch 35: a PDF into a team folder (default `Kanvas`). */
  async uploadPdf(file: File, parentId: string | null): Promise<TeamItem> {
    if (file.size > TEAM_PDF_MAX) throw new TeamDriveError("PDF_TOO_LARGE", 413);
    const headers: Record<string, string> = { "content-type": "application/pdf", "x-kanvas-filename": encodeURIComponent(file.name.slice(0, 120)) };
    if (parentId) headers["x-kanvas-parent"] = parentId;
    const r = await call<{ upload: TeamItem }>("/api/team-drive/uploads", { method: "POST", headers, body: file }, 120_000);
    return r.upload;
  },
  async upload(file: File): Promise<TeamItem> {
    if (!(TEAM_UPLOAD_TYPES as readonly string[]).includes(file.type)) throw new TeamDriveError("INVALID_IMAGE", 400);
    if (file.size > TEAM_UPLOAD_MAX) throw new TeamDriveError("UPLOAD_TOO_LARGE", 413);
    const r = await call<{ upload: TeamItem }>("/api/team-drive/uploads", { method: "POST", headers: { "content-type": file.type, "x-kanvas-filename": encodeURIComponent(file.name.slice(0, 120)) }, body: file }, 60_000);
    return r.upload;
  },
  listFolder: (parentId?: string | null, pageToken?: string | null) => call<TeamFolderListing>(`/api/team-drive/folders${pageQs({ parentId, pageToken })}`),
  createFolder: (parentId: string | null, name: string) => call<{ folder: TeamItem }>("/api/team-drive/folders", { method: "POST", ...json({ parentId, name }) }).then((r) => r.folder),
  saveDesign: (parentId: string | null, title: string, doc: unknown) => call<{ design: TeamItem }>("/api/team-drive/designs", { method: "POST", ...json({ parentId, title, doc }) }, 60_000).then((r) => r.design),
  updateDesign: (id: string, title: string, doc: unknown) => call<{ design: TeamItem }>(`/api/team-drive/designs/${encodeURIComponent(id)}`, { method: "PUT", ...json({ title, doc }) }, 60_000).then((r) => r.design),
  readDesign: (id: string) => call<{ design: TeamItem; doc: unknown; canEdit: boolean }>(`/api/team-drive/designs/${encodeURIComponent(id)}`),
  /** Batch 34: recursive name search (an empty query never reaches the server). */
  search: (q: string): Promise<TeamSearchResult> => {
    const term = q.trim().slice(0, TEAM_SEARCH_MAX);
    if (!term) return Promise.resolve({ items: [], total: 0 });
    return call<TeamSearchResult>(`/api/team-drive/search?q=${encodeURIComponent(term)}`);
  },
  deleteItem: (id: string) => call<{ ok: true }>(`/api/team-drive/item/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

/** The same-origin proxy URL of a team upload. */
export const teamFileUrl = (id: string) => `/api/team-drive/file/${encodeURIComponent(id)}`;

/** The upload's bytes as a data URL (validated as a raster image), ready to place on the canvas. */
export async function loadTeamImage(item: Pick<TeamItem, "id" | "name">): Promise<{ src: string; width: number; height: number; name: string }> {
  let res: Response;
  try {
    res = await fetch(teamFileUrl(item.id), { headers: authHeaders(), credentials: "same-origin", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new TeamDriveError("NETWORK", 0);
  }
  if (!res.ok) throw new TeamDriveError(((await res.json().catch(() => null)) as { code?: string } | null)?.code ?? "STORAGE_ERROR", res.status);
  const blob = await res.blob();
  if (!(TEAM_UPLOAD_TYPES as readonly string[]).includes(blob.type)) throw new TeamDriveError("INVALID_IMAGE", 400);
  const src = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new TeamDriveError("INVALID_IMAGE", 400));
    r.readAsDataURL(blob);
  });
  const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 400, height: img.naturalHeight || 300 });
    img.onerror = () => reject(new TeamDriveError("INVALID_IMAGE", 400));
    img.src = src;
  });
  return { src, ...size, name: item.name };
}

/** Batch 35: a team PDF's bytes (same-origin, private, no-store on the server), checked for the `%PDF-` header. */
export async function loadTeamPdf(id: string): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(teamFileUrl(id), { headers: authHeaders(), credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new TeamDriveError("NETWORK", 0);
  }
  if (!res.ok) throw new TeamDriveError(((await res.json().catch(() => null)) as { code?: string } | null)?.code ?? "STORAGE_ERROR", res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > TEAM_PDF_MAX) throw new TeamDriveError("PDF_TOO_LARGE", 413);
  if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) throw new TeamDriveError("INVALID_PDF", 400);
  return bytes;
}

/**
 * "Added by Asha · 2 h ago"-style creator label (the local part when no name). Batch 35: a file put into `Kanvas`
 * straight from Google Drive has no Kanvas uploader: "Kahani Drive".
 */
export const creatorLabel = (i: Pick<TeamItem, "creatorName" | "creatorEmail">) => i.creatorName || (i.creatorEmail ? i.creatorEmail.split("@")[0] : KAHANI_DRIVE_LABEL);
