import type { EditorElement, ImageElement, Page } from "./schema";
import { safeLinkUrl } from "./security";
import { isLineLike } from "./shapes";

/**
 * Batch 5B: canvas right-click menu. Pure model + placement + the page
 * transforms behind the image actions (each one becomes a single store update,
 * so a single undo step). Unit-tested; the React menu only renders this.
 */

export type CtxActionId =
  | "copy"
  | "copyStyle"
  | "paste"
  | "duplicate"
  | "delete"
  | "forward"
  | "backward"
  | "front"
  | "back"
  | "lock"
  | "link"
  | "comment"
  | "alt"
  | "timing"
  | "asBackground"
  | "applyColours"
  | "download"
  | "info"
  // Batch 32: a filled frame's picture
  | "detachImage"
  | "deleteImage";

export interface CtxItem {
  id: CtxActionId;
  label: string;
  /** Display hint ("Ctrl+C"); only shortcuts the editor really handles. */
  shortcut?: string;
  /** aria-keyshortcuts value. */
  keys?: string;
  disabled?: boolean;
  danger?: boolean;
}

export interface CtxGroup {
  id: "edit" | "layer" | "element" | "image" | "shape" | "graphic" | "frame";
  label: string;
  items: CtxItem[];
}

export function contextMenuModel(selection: EditorElement[], o: { canPaste: boolean; mac?: boolean }): CtxGroup[] {
  const mod = o.mac ? "⌘" : "Ctrl+";
  const alt = o.mac ? "⌥" : "Alt+";
  const shift = o.mac ? "⇧" : "Shift+";
  const allLocked = selection.length > 0 && selection.every((e) => e.locked);
  const single = selection.length === 1 ? selection[0] : null;
  // Batch 32: a filled, unlocked frame offers Detach image / Delete image, and Delete removes the frame.
  const filledFrame = single?.type === "frame" && !!single.image && !single.locked;
  const groups: CtxGroup[] = [
    {
      id: "edit",
      label: "Clipboard and edit",
      items: [
        { id: "copy", label: "Copy", shortcut: `${mod}C`, keys: "Control+C" },
        { id: "copyStyle", label: "Copy style", shortcut: `${mod}${alt}C`, keys: "Control+Alt+C", disabled: !single },
        { id: "paste", label: "Paste", shortcut: `${mod}V`, keys: "Control+V", disabled: !o.canPaste },
        { id: "duplicate", label: "Duplicate", shortcut: `${mod}D`, keys: "Control+D" },
        { id: "delete", label: filledFrame ? "Delete frame" : "Delete", shortcut: filledFrame ? undefined : "Delete", keys: filledFrame ? undefined : "Delete", danger: true, disabled: allLocked },
      ],
    },
    {
      id: "layer",
      label: "Layer",
      items: [
        { id: "forward", label: "Bring forward", shortcut: `${mod}]`, keys: "Control+]" },
        { id: "backward", label: "Send backward", shortcut: `${mod}[`, keys: "Control+[" },
        { id: "front", label: "Bring to front", shortcut: `${mod}${shift}]`, keys: "Control+Shift+]" },
        { id: "back", label: "Send to back", shortcut: `${mod}${shift}[`, keys: "Control+Shift+[" },
      ],
    },
    {
      id: "element",
      label: "Element",
      items: [
        { id: "lock", label: allLocked ? "Unlock" : "Lock" },
        { id: "link", label: single?.link ? "Edit link" : "Link", disabled: !single },
        { id: "comment", label: "Comment", shortcut: `${mod}${alt}N`, keys: "Control+Alt+N", disabled: !single },
        { id: "alt", label: "Alternative text", disabled: !single },
        { id: "timing", label: "Show element timing", disabled: !single },
        // Batch 8: several elements download together, tightly cropped to their joint bounds.
        ...(selection.length > 1 ? [{ id: "download" as const, label: "Download selection" }] : []),
      ],
    },
  ];
  if (single?.type === "image") {
    groups.push({
      id: "image",
      label: "Image",
      items: [
        { id: "asBackground", label: "Set image as background", disabled: single.locked },
        { id: "applyColours", label: "Apply colours to page" },
        { id: "download", label: "Download selection" },
        { id: "info", label: "Info" },
      ],
    });
  }
  if (filledFrame) {
    groups.push({
      id: "frame",
      label: "Frame",
      items: [
        { id: "detachImage", label: "Detach image" },
        { id: "deleteImage", label: "Delete image", shortcut: "Delete", keys: "Delete", danger: true },
      ],
    });
  }
  // Batch 6S: a single shape or line downloads exactly as drawn (fill, border, rounding, text, ends, line type).
  if (single?.type === "shape") {
    groups.push({ id: "shape", label: isLineLike(single.shape) ? "Line" : "Shape", items: [{ id: "download", label: "Download selection" }] });
  }
  // Batch 6B: a graphic downloads as drawn (recoloured, flipped).
  if (single?.type === "svg") {
    groups.push({ id: "graphic", label: "Graphic", items: [{ id: "download", label: "Download selection" }] });
  }
  return groups;
}

/**
 * Place a menu of size w×h near the pointer: right/below by default, flipped
 * left/up when it would overflow, then clamped inside the viewport margin.
 * Batch 32: `minTop` keeps it below the top bar (its bottom edge + margin): a
 * menu never covers the purple navbar or leaves the screen.
 */
export function placeMenu(x: number, y: number, w: number, h: number, vw: number, vh: number, margin = 8, minTop = margin) {
  const flipX = x + w + margin > vw;
  const flipY = y + h + margin > vh;
  let left = flipX ? x - w : x;
  let top = flipY ? y - h : y;
  const lo = Math.max(margin, minTop);
  left = Math.max(margin, Math.min(left, vw - w - margin));
  top = Math.max(lo, Math.min(top, vh - h - margin));
  return { left: Math.round(left), top: Math.round(top), flipX, flipY };
}

// ---------------------------------------------------------------- Batch 32: page (empty canvas / pasteboard) menu

export type PageCtxActionId = "paste" | "selectAll" | "addPage" | "duplicatePage" | "deletePage" | "pageColour" | "detachBg" | "toggleRulers";

export interface PageCtxItem {
  id: PageCtxActionId;
  label: string;
  shortcut?: string;
  keys?: string;
  disabled?: boolean;
  danger?: boolean;
  /** A toggle (menuitemcheckbox) and its state. */
  checked?: boolean;
}

export interface PageCtxGroup {
  id: "edit" | "pages" | "page";
  label: string;
  items: PageCtxItem[];
}

/** Right-click on the empty page or the grey pasteboard around it. */
export function pageContextMenuModel(o: { canPaste: boolean; pageCount: number; hasBackgroundImage: boolean; rulers: boolean; mac?: boolean }): PageCtxGroup[] {
  const mod = o.mac ? "⌘" : "Ctrl+";
  const shift = o.mac ? "⇧" : "Shift+";
  return [
    {
      id: "edit",
      label: "Clipboard",
      items: [
        { id: "paste", label: "Paste", shortcut: `${mod}V`, keys: "Control+V", disabled: !o.canPaste },
        { id: "selectAll", label: "Select all", shortcut: `${mod}A`, keys: "Control+A" },
      ],
    },
    {
      id: "pages",
      label: "Pages",
      items: [
        { id: "addPage", label: "Add page" },
        { id: "duplicatePage", label: "Duplicate page" },
        { id: "deletePage", label: "Delete page", danger: true, disabled: o.pageCount <= 1 },
      ],
    },
    {
      id: "page",
      label: "Page",
      items: [
        { id: "pageColour", label: "Page colour" },
        ...(o.hasBackgroundImage ? [{ id: "detachBg" as const, label: "Detach background image" }] : []),
        { id: "toggleRulers", label: "Show rulers & guides", shortcut: `${shift}R`, keys: "Shift+R", checked: o.rulers },
      ],
    },
  ];
}

/** The page's background image (Set image as background): the bottom, locked image covering the page. */
export function backgroundImageOf(page: Page, size: { width: number; height: number }): ImageElement | null {
  const e = page.elements[0];
  if (!e || e.type !== "image" || !e.locked) return null;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  return near(e.x, 0) && near(e.y, 0) && near(e.width, size.width) && near(e.height, size.height) && !e.rotation ? e : null;
}

/**
 * Link dialog input → stored link. "" removes the link (null). Bare domains
 * get https://. Only http(s), mailto: and tel: are accepted (never javascript:).
 */
export function normalizeLink(input: string): string | null | undefined {
  const v = input.trim();
  if (!v) return null;
  const out = normalizeLinkInner(v);
  // Batch 8: the final gate is lib/security safeLinkUrl (same rules as rendering).
  return out === null || out === undefined ? out : (safeLinkUrl(out) ?? undefined);
}

function normalizeLinkInner(v: string): string | null | undefined {
  if (/^(https?:\/\/|mailto:|tel:)/i.test(v)) {
    if (/^https?:\/\//i.test(v)) {
      try {
        const u = new URL(v);
        return u.hostname.includes(".") || u.hostname === "localhost" ? u.href : undefined;
      } catch {
        return undefined;
      }
    }
    return v.length > 7 && !/\s/.test(v) ? v : undefined;
  }
  if (/^[a-z][\w+.-]*:/i.test(v)) return undefined; // any other scheme (javascript:, data:, …)
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(v)) return normalizeLinkInner(`https://${v}`);
  return undefined;
}

// ---------------------------------------------------------------- colours

const hex2 = (n: number) => n.toString(16).padStart(2, "0");
export const toHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

export function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(hex: string): number {
  const c = hexRgb(hex);
  if (!c) return 1;
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Dominant colours of RGBA pixels: 4-bit-per-channel buckets ranked by
 * pixel count (transparent pixels skipped), averaged per bucket, then
 * de-duplicated so the palette has visibly distinct colours.
 */
export function extractPalette(data: Uint8ClampedArray | number[], count = 5): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    k.n++;
    k.r += r;
    k.g += g;
    k.b += b;
    buckets.set(key, k);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.n - a.n).map((k) => [Math.round(k.r / k.n), Math.round(k.g / k.n), Math.round(k.b / k.n)] as const);
  const out: (readonly [number, number, number])[] = [];
  for (const c of ranked) {
    if (out.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) > 48)) out.push(c);
    if (out.length === count) break;
  }
  return out.map(([r, g, b]) => toHex(r, g, b));
}

/**
 * "Apply colours to page": the image's dominant colour becomes the page
 * background; text takes the palette colour with the best contrast on it (or
 * near-black / white if none reads well); shapes cycle through the remaining
 * colours. Images, graphics and the source image keep their own colours.
 */
export function applyPaletteToPage(page: Page, palette: string[], sourceId: string): Page {
  if (!palette.length) return page;
  const bg = palette[0];
  const others = palette.slice(1);
  const best = [...others].sort((a, b) => contrast(b, bg) - contrast(a, bg))[0];
  const text = best && contrast(best, bg) >= 4.5 ? best : contrast("#111827", bg) >= contrast("#ffffff", bg) ? "#111827" : "#ffffff";
  const accents = others.filter((c) => c !== best).length ? others.filter((c) => c !== best) : others.length ? others : [text];
  let n = 0;
  return {
    ...page,
    background: bg,
    elements: page.elements.map((e): EditorElement => {
      if (e.id === sourceId || e.locked) return e;
      if (e.type === "text") return { ...e, color: text };
      if (e.type === "shape") return { ...e, fill: accents[n++ % accents.length] };
      return e;
    }),
  };
}

/**
 * "Set image as background": the image covers the whole page, unrotated, at
 * the bottom of the stack, and is locked so clicks reach the content above.
 */
export function imageAsBackground(page: Page, imageId: string, size: { width: number; height: number }): Page {
  const img = page.elements.find((e): e is ImageElement => e.id === imageId && e.type === "image");
  if (!img) return page;
  const bgEl: ImageElement = { ...img, x: 0, y: 0, width: size.width, height: size.height, rotation: 0, fit: "cover", locked: true, name: img.name ?? "Background image" };
  return { ...page, elements: [bgEl, ...page.elements.filter((e) => e.id !== imageId)] };
}

/** Human-readable source of an image for the Info dialog. */
export function imageSource(src: string): string {
  if (src.startsWith("data:")) return "Uploaded to this design";
  try {
    return new URL(src).hostname;
  } catch {
    return "Unknown";
  }
}
