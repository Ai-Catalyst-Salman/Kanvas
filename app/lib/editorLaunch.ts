/**
 * Batch 35: Canva-style "open in a new tab" launches from Home, and the strictly validated launch URLs the editor
 * reads on load. Tiny and dependency-free: Home, the editor and the tests share it.
 *
 * Launch URLs (all on `/`, one parameter each, everything else ignored):
 * - `/?file=<driveFileId>`          a personal / shared Drive design (Batch 19 / 26, kept in the URL on refresh)
 * - `/?teamFile=<teamDesignId>`     a Kahani Team `.kanvas.json` design
 * - `/?importTeamPdf=<teamPdfId>`   the PDF page-range importer for a Kahani Team PDF
 * - `/?new=<preset>`                a blank design of a preset size; `/?new=custom&w=1200&h=800` (50..8000 px)
 * - `/?template=<templateId>`       a new design from a built-in template
 * - `/?panel=ai` | `/?panel=uploads` the editor with that drawer open
 * Ids must match /^[A-Za-z0-9_-]{8,128}$/ (Drive / team ids); anything else is no launch at all (never a guess).
 * One-shot launches (`new`, `template`, `panel`, `importTeamPdf`, `teamFile`) are scrubbed from the address bar
 * with `history.replaceState` once read, so a refresh never repeats them.
 */

export const LAUNCH_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
export const TEMPLATE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
export const LAUNCH_DIM_MIN = 50;
export const LAUNCH_DIM_MAX = 8000;

/** Preset sizes for `?new=` (the Home squircles and the Create flyout). `mobile-video` is Home's id for Reel. */
export const LAUNCH_PRESETS = {
  presentation: { width: 1920, height: 1080 },
  "instagram-post": { width: 1080, height: 1080 },
  "instagram-story": { width: 1080, height: 1920 },
  reel: { width: 1080, height: 1920 },
  "mobile-video": { width: 1080, height: 1920 },
  poster: { width: 1414, height: 2000 },
  "business-card": { width: 1050, height: 600 },
  a4: { width: 794, height: 1123 },
  logo: { width: 500, height: 500 },
  whiteboard: { width: 2400, height: 1600 },
  "youtube-thumbnail": { width: 1280, height: 720 },
} as const;
export type LaunchPreset = keyof typeof LAUNCH_PRESETS;
export const LAUNCH_PANELS = ["ai", "uploads"] as const;
export type LaunchPanel = (typeof LAUNCH_PANELS)[number];

export type LaunchIntent =
  | { kind: "file"; id: string }
  | { kind: "teamFile"; id: string }
  | { kind: "importTeamPdf"; id: string }
  | { kind: "new"; preset: LaunchPreset | "custom"; width: number; height: number }
  | { kind: "template"; id: string }
  | { kind: "panel"; panel: LaunchPanel };

const isPreset = (v: string): v is LaunchPreset => Object.prototype.hasOwnProperty.call(LAUNCH_PRESETS, v);

/** A custom dimension: whole px clamped to 50..8000; not a finite number → null. */
export function clampLaunchDim(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "string" && !/^\s*\d{1,6}(\.\d+)?\s*$/.test(raw)) return null;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return null;
  return Math.min(LAUNCH_DIM_MAX, Math.max(LAUNCH_DIM_MIN, n));
}

/** The launch a `location.search` asks for, or null (no / invalid / ambiguous launch). */
export function parseLaunch(search: string | URLSearchParams): LaunchIntent | null {
  const q = typeof search === "string" ? new URLSearchParams(search.startsWith("?") ? search.slice(1) : search) : search;
  const keys = ["file", "teamFile", "importTeamPdf", "new", "template", "panel"].filter((k) => q.has(k));
  if (keys.length !== 1) return null; // none, or two launches at once: never guess which one was meant
  const k = keys[0];
  const v = q.get(k) ?? "";
  if (q.getAll(k).length !== 1) return null;
  switch (k) {
    case "file":
    case "teamFile":
    case "importTeamPdf":
      return LAUNCH_ID_RE.test(v) ? { kind: k, id: v } : null;
    case "template":
      return TEMPLATE_ID_RE.test(v) ? { kind: "template", id: v } : null;
    case "panel":
      return (LAUNCH_PANELS as readonly string[]).includes(v) ? { kind: "panel", panel: v as LaunchPanel } : null;
    case "new": {
      if (v === "custom") {
        const width = clampLaunchDim(q.get("w"));
        const height = clampLaunchDim(q.get("h"));
        return width && height ? { kind: "new", preset: "custom", width, height } : null;
      }
      if (!isPreset(v)) return null;
      return { kind: "new", preset: v, ...LAUNCH_PRESETS[v] };
    }
  }
  return null;
}

/** The URL of a launch (always a same-origin `/?…` path, values encoded). */
export function launchUrl(i: LaunchIntent): string {
  switch (i.kind) {
    case "file":
    case "teamFile":
    case "importTeamPdf":
      return `/?${i.kind}=${encodeURIComponent(i.id)}`;
    case "template":
      return `/?template=${encodeURIComponent(i.id)}`;
    case "panel":
      return `/?panel=${i.panel}`;
    case "new":
      return i.preset === "custom" ? `/?new=custom&w=${clampLaunchDim(i.width) ?? LAUNCH_DIM_MIN}&h=${clampLaunchDim(i.height) ?? LAUNCH_DIM_MIN}` : `/?new=${i.preset}`;
  }
}

/** A preset size as a launch (the `custom` launch when it isn't one of the presets). */
export function newDesignLaunch(o: { id?: string; width: number; height: number }): LaunchIntent {
  if (o.id && isPreset(o.id) && LAUNCH_PRESETS[o.id].width === o.width && LAUNCH_PRESETS[o.id].height === o.height) return { kind: "new", preset: o.id, width: o.width, height: o.height };
  return { kind: "new", preset: "custom", width: clampLaunchDim(o.width) ?? LAUNCH_DIM_MIN, height: clampLaunchDim(o.height) ?? LAUNCH_DIM_MIN };
}

/** Launches that are done once read: scrubbed from the URL so a refresh doesn't repeat them. `file` stays (F5 reopens it). */
export const isOneShot = (i: LaunchIntent) => i.kind !== "file";

type OpenWin = Pick<Window, "open" | "location">;

/**
 * Open the editor at `url` in a new tab, Canva-style, with no opener (reverse-tabnabbing safe): the tab is opened
 * blank, its `opener` cut, then sent to the URL. A blocked pop-up (`window.open` → null) falls back to this tab, so
 * a click never does nothing. Only a valid launch URL is ever opened. Returns where it went.
 */
export function openEditorInNewTab(url: string, win: OpenWin = window): "new-tab" | "same-tab" | "refused" {
  const qs = url.startsWith("/?") ? url.slice(1) : null;
  if (!qs || !parseLaunch(qs)) return "refused";
  const href = new URL(url, win.location.origin).href;
  let w: Window | null = null;
  try {
    w = win.open("about:blank", "_blank");
  } catch {
    w = null;
  }
  if (!w) {
    win.location.assign(href);
    return "same-tab";
  }
  try {
    w.opener = null;
  } catch {
    /* already cut */
  }
  w.location.replace(href);
  return "new-tab";
}

/** `openEditorInNewTab(launchUrl(i))`. */
export const launchInNewTab = (i: LaunchIntent, win?: OpenWin) => openEditorInNewTab(launchUrl(i), win);
