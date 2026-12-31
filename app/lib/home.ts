import { classifyDesignType, designTypeOfFile } from "./designType";

/**
 * Batch 5B: pure model for the Home dashboard (quick create, design cards,
 * search, Drive/browser fallback) and the account popover status line.
 * No React, no I/O: everything here is unit-tested.
 */

export interface QuickCreate {
  id: string;
  label: string;
  /** Short line under the tile. */
  hint: string;
  width: number;
  height: number;
}

/** Quick-create strip, in display order (Custom size and Upload are actions, not sizes). */
export const QUICK_CREATE: QuickCreate[] = [
  { id: "presentation", label: "Presentation", hint: "16:9 · 1920 × 1080", width: 1920, height: 1080 },
  { id: "instagram-post", label: "Instagram Post", hint: "1:1 · 1080 × 1080", width: 1080, height: 1080 },
  { id: "instagram-story", label: "Instagram Story", hint: "9:16 · 1080 × 1920", width: 1080, height: 1920 },
  { id: "mobile-video", label: "Reel / Mobile Video", hint: "9:16 · 1080 × 1920", width: 1080, height: 1920 },
  { id: "a4", label: "Document A4", hint: "794 × 1123 px", width: 794, height: 1123 },
  { id: "logo", label: "Logo", hint: "500 × 500", width: 500, height: 500 },
  { id: "youtube-thumbnail", label: "YouTube Thumbnail", hint: "16:9 · 1280 × 720", width: 1280, height: 720 },
];

export const CUSTOM_MIN = 16;
export const CUSTOM_MAX = 10000;

/** Validate a custom size from the Create popover (whole px, 16–10000). */
export function parseCustomSize(w: string | number, h: string | number): { width: number; height: number } | null {
  const width = Math.round(Number(w));
  const height = Math.round(Number(h));
  const ok = (n: number) => Number.isFinite(n) && n >= CUSTOM_MIN && n <= CUSTOM_MAX;
  return ok(width) && ok(height) ? { width, height } : null;
}

const KNOWN: { w: number; h: number; label: string }[] = [
  { w: 1920, h: 1080, label: "Presentation" },
  { w: 1080, h: 1080, label: "Instagram Post" },
  { w: 1080, h: 1350, label: "Portrait post" },
  { w: 1080, h: 1920, label: "Story / Reel" },
  { w: 794, h: 1123, label: "A4 Document" },
  { w: 1123, h: 794, label: "A4 Landscape" },
  { w: 500, h: 500, label: "Logo" },
  { w: 1280, h: 720, label: "YouTube Thumbnail" },
  { w: 1414, h: 2000, label: "Poster" },
  { w: 1275, h: 1650, label: "Flyer" },
  { w: 1640, h: 624, label: "Facebook cover" },
];

/** "Presentation", "Instagram Post", … or "1200 × 628 px"; "Design" when the size is unknown. */
export function designTypeLabel(width?: number | string | null, height?: number | string | null): string {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!(w > 0 && h > 0)) return "Design";
  return KNOWN.find((k) => k.w === w && k.h === h)?.label ?? `${w} × ${h} px`;
}

/** Case-insensitive, every word must match somewhere in the haystack. */
export function matchesQuery(haystack: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = haystack.toLowerCase();
  return words.every((w) => hay.includes(w));
}

// ---------------------------------------------------------------- Continue designing

export type DriveStatusLike = "unconfigured" | "signedOut" | "connecting" | "signedIn" | "expired";
export type SyncLike = "local" | "saving" | "saved" | "offline" | "error";

export interface DesignCard {
  /** Drive file id, or "local" for the design kept in this browser. */
  id: string;
  title: string;
  type: string;
  /** ISO timestamp of the last edit, when known. */
  editedAt: string | null;
  source: "drive" | "browser";
  thumbnailLink?: string;
  /** Batch 21: Drive says this account owns the file (only owners can delete it). */
  owned?: boolean;
  /** Batch 25: "Presentation (PPT)", "Document" … (lib/designType). */
  kind?: string;
}

export interface HomeDesignsInput {
  status: DriveStatusLike;
  sync: SyncLike;
  /** Drive listing (null = not loaded yet / not signed in). */
  driveFiles: { id: string; name: string; modifiedTime?: string; thumbnailLink?: string; appProperties?: Record<string, string>; ownedByMe?: boolean }[] | null;
  /** Error kind of the last Drive listing, if it failed. */
  driveError: string | null;
  /** The design open in this browser. */
  local: { title: string; updatedAt: string; width: number; height: number; hasContent: boolean };
  /** Drive file the open design is bound to. */
  openFileId: string | null;
  query: string;
}

export interface HomeDesigns {
  source: "drive" | "browser" | "loading";
  /** Why browser designs are shown instead of Drive (null when on Drive). */
  notice: string | null;
  cards: DesignCard[];
}

const localCard = (l: HomeDesignsInput["local"]): DesignCard => ({
  id: "local",
  title: l.title || "Untitled design",
  type: designTypeLabel(l.width, l.height),
  editedAt: l.updatedAt,
  source: "browser",
  kind: classifyDesignType(l).label,
});

/**
 * Where "Continue designing" comes from: Google Drive (`Easel Designs/`) when
 * signed in and reachable, otherwise the design saved in this browser, with a
 * notice saying why.
 */
export function homeDesigns(i: HomeDesignsInput): HomeDesigns {
  const filter = (cards: DesignCard[]) => (i.query.trim() ? cards.filter((c) => matchesQuery(`${c.title} ${c.type}`, i.query)) : cards);
  const browser = (notice: string): HomeDesigns => ({ source: "browser", notice, cards: filter([localCard(i.local)]) });

  if (i.status === "signedIn") {
    if (i.sync === "offline" || i.driveError === "offline") return browser("You're offline. Showing the design saved in this browser; Drive catches up when you're back online.");
    if (i.driveError) return browser(`Couldn't load your Drive designs (${i.driveError}). Showing the design saved in this browser.`);
    if (!i.driveFiles) return { source: "loading", notice: null, cards: [] };
    const cards: DesignCard[] = i.driveFiles.map((f) => ({
      id: f.id,
      title: f.name || "Untitled design",
      type: designTypeLabel(f.appProperties?.w, f.appProperties?.h),
      editedAt: f.modifiedTime ?? null,
      source: "drive",
      thumbnailLink: f.thumbnailLink,
      owned: f.ownedByMe === true,
      kind: designTypeOfFile(f).label,
    }));
    // The open design isn't on Drive yet (blank / just trashed): still offer to continue it.
    if (!i.openFileId && i.local.hasContent) cards.unshift(localCard(i.local));
    return { source: "drive", notice: null, cards: filter(cards) };
  }
  if (i.status === "expired") return browser("Your Google session ended. Reconnect to see your Drive designs; this browser's design is below.");
  if (i.status === "connecting") return browser("Connecting to Google Drive…");
  if (i.status === "unconfigured") return browser("Google Drive isn't set up for this site, so designs are saved in this browser only.");
  return browser("Sign in with Google to keep every design in your Drive. Until then, this browser keeps your current design.");
}

// ---------------------------------------------------------------- account popover

export interface AccountStatus {
  tone: "ok" | "warn" | "off";
  text: string;
}

export function accountStatus(status: DriveStatusLike, sync: SyncLike, label = "Kanvas Drive ready"): AccountStatus {
  if (status === "signedIn") {
    if (sync === "offline") return { tone: "warn", text: "Offline · changes are kept in this browser" };
    if (sync === "error") return { tone: "warn", text: "Not saved to Drive · Kanvas will retry" };
    // Batch 34: the visible name is Kanvas; the Drive folder keeps its legacy name (found by appProperties).
    return { tone: "ok", text: label };
  }
  if (status === "connecting") return { tone: "warn", text: "Connecting to Google Drive…" };
  if (status === "expired") return { tone: "warn", text: "Session expired · reconnect to sync" };
  if (status === "unconfigured") return { tone: "off", text: "Google Drive isn't set up · saving in this browser" };
  return { tone: "off", text: "Signed out · designs are saved in this browser" };
}

/** Initials for an avatar: "Ada Lovelace" → "AL", "ada@x.io" → "AX". */
export function initials(name: string): string {
  return (
    name
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}
