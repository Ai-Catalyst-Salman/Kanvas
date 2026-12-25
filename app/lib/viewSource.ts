import type { EditorDocument } from "./schema";
import { parseDocument, serializeDocument } from "./io";
import { DriveClient, DriveError, describeDriveError } from "./drive/client";
import { googleConfig, isDriveId } from "./drive/config";
import { readSession } from "./drive/auth";

/**
 * Where the client view-only mode (/view) gets its design from (parity spec
 * batch 4 §5.6). Today: the editor's local autosave, or a snapshot written by
 * Share → "Copy view-only link" (`/view?preview=1`). Batch 5 adds
 * `/view/[driveFileId]` by implementing `driveViewSource` against the
 * Drive API. Every source re-validates with zod + DOMPurify (parseDocument).
 */

export const DOC_STORAGE_KEY = "easel:document:v1";
export const PREVIEW_STORAGE_KEY = "easel:preview:v1";

export interface ViewSource {
  /** Stable id for logs/analytics. */
  id: string;
  /** Human description shown when loading fails. */
  label: string;
  load(): Promise<EditorDocument>;
}

function fromStorage(key: string, label: string): ViewSource {
  return {
    id: `local:${key}`,
    label,
    async load() {
      const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(key);
      if (!raw) throw new Error(`No ${label} was found in this browser.`);
      const r = parseDocument(raw);
      if (!r.ok) throw new Error(`The ${label} could not be read: ${r.error}`);
      return r.doc;
    },
  };
}

export const localViewSource = (): ViewSource => fromStorage(DOC_STORAGE_KEY, "saved design");
export const previewViewSource = (): ViewSource => fromStorage(PREVIEW_STORAGE_KEY, "shared preview");

/**
 * Batch 5: a design stored in Google Drive (`/view/<fileId>`). Uses this tab's
 * Drive session if there is one (signed-in owner or collaborator). Otherwise
 * it uses the public API key, which can read files shared as "Anyone with the
 * link". The download is validated like every other source.
 */
export function driveViewSource(fileId: string, deps: { fetch?: typeof fetch } = {}): ViewSource {
  return {
    id: `drive:${fileId}`,
    label: "shared design",
    async load() {
      if (!isDriveId(fileId)) throw new Error("This view link isn't valid.");
      const session = readSession();
      const { apiKey } = googleConfig();
      if (!session && !apiKey) throw new Error("Sign in to Kanvas with the Google account this design was shared with, then open the link again.");
      const viaToken = new DriveClient({ token: () => session?.accessToken ?? null, apiKey: session ? null : apiKey, fetch: deps.fetch, retries: 2 });
      let res: Response;
      try {
        res = await viaToken.download(fileId);
      } catch (e) {
        // Signed in with an account that can't see it (drive.file): try the public link.
        const retryPublic = session && apiKey && e instanceof DriveError && (e.kind === "notFound" || e.kind === "permission");
        if (!retryPublic) throw new Error(viewError(e));
        try {
          res = await new DriveClient({ token: () => null, apiKey, fetch: deps.fetch, retries: 2 }).download(fileId);
        } catch (e2) {
          throw new Error(viewError(e2));
        }
      }
      const r = parseDocument(await res.text());
      if (!r.ok) throw new Error(`This file isn't a valid Kanvas design: ${r.error}`);
      return r.doc;
    },
  };
}

function viewError(e: unknown): string {
  if (!(e instanceof DriveError)) return "The shared design could not be loaded.";
  if (e.kind === "notFound" || e.kind === "permission") return "This design isn't shared with you, or the link is wrong. Ask the owner to turn on “Anyone with the link can view”.";
  if (e.kind === "auth") return "Sign in to Kanvas with the Google account this design was shared with, then open the link again.";
  return describeDriveError(e);
}

/** Pick the source for a /view URL. */
export function viewSourceFor(search: string, driveFileId?: string): ViewSource {
  if (driveFileId) return driveViewSource(driveFileId);
  const q = new URLSearchParams(search);
  return q.get("preview") === "1" ? previewViewSource() : localViewSource();
}

/** Snapshot the current design for /view?preview=1 and return that URL. */
export function writePreviewSnapshot(doc: EditorDocument, origin = typeof location === "undefined" ? "" : location.origin): string {
  localStorage.setItem(PREVIEW_STORAGE_KEY, serializeDocument(doc));
  return `${origin}/view?preview=1`;
}
