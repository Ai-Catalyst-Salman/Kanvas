/**
 * Batch 21: Canva-style roles for a Drive design, fail-closed.
 *
 * - "owner": `ownedByMe === true`, or the verified session email is one of the
 *   file's `owners[].emailAddress` (case-insensitive), or a brand-new local
 *   draft that has no Drive file yet. Edits, saves, shares, removes people,
 *   changes General access, deletes.
 * - "editor": not the owner and `capabilities.canEdit === true`. Edits and
 *   autosaves to the shared file; can't manage sharing or delete it.
 * - "viewer": everything else, including missing / malformed metadata and a
 *   design whose metadata is still loading. Never edits or saves in `/`.
 */

import { isAllowedWorkspaceEmail, normalizeEmail } from "./config";

export type FileRole = "owner" | "editor" | "viewer";

export const OWNER_ONLY_MESSAGE = "Only the design owner can manage sharing or delete this file.";
export const OWNER_ONLY_SHARE_NOTE = "Only the design owner can manage sharing and remove people.";
export const VIEW_ONLY_SAVE_MESSAGE = "You can view this design but not edit it, so nothing was saved to Drive.";

/** The Drive fields the role is computed from (added to every file request). */
export const ACCESS_FIELDS = "ownedByMe,owners(emailAddress,displayName),capabilities(canEdit,canCopy,canShare,canDelete)";

export interface FileAccessMeta {
  ownedByMe?: unknown;
  owners?: unknown;
  capabilities?: unknown;
}

/** Owner / editor / viewer from Drive metadata and the verified session email; anything unclear is "viewer". */
export function resolveFileAccessRole(meta: FileAccessMeta | null | undefined, sessionEmail: string | null | undefined): FileRole {
  if (!meta || typeof meta !== "object") return "viewer";
  if (meta.ownedByMe === true) return "owner";
  const me = isAllowedWorkspaceEmail(sessionEmail) ? normalizeEmail(sessionEmail) : null;
  if (me && Array.isArray(meta.owners) && meta.owners.some((o) => !!o && typeof o === "object" && normalizeEmail((o as { emailAddress?: unknown }).emailAddress) === me)) return "owner";
  const caps = meta.capabilities;
  if (caps && typeof caps === "object" && (caps as { canEdit?: unknown }).canEdit === true) return "editor";
  return "viewer";
}

/** What the Drive store knows about the open design's access. */
export interface AccessState {
  /** Drive file the open design is bound to (null = a local draft, not on Drive yet). */
  fileId: string | null;
  /** The resolved role, for `access.fileId` only. */
  access: { fileId: string; role: FileRole } | null;
  /** A Drive design being opened (metadata not confirmed yet). */
  opening: string | null;
}

/**
 * The role for the open design right now. A local draft is the signed-in
 * user's own ("owner"); while a design is being opened, or for a bound Drive
 * file whose role isn't known yet, the answer is "viewer" (fail-closed).
 */
export function activeRoleOf(s: AccessState): FileRole {
  if (s.opening) return "viewer";
  if (!s.fileId) return "owner";
  return s.access?.fileId === s.fileId ? s.access.role : "viewer";
}

/** May this listing entry (Home / Projects) be deleted? Only files the user owns. */
export const canDeleteListed = (f: { ownedByMe?: unknown }) => f.ownedByMe === true;
