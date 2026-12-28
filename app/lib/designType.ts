/**
 * Batch 25: what a Kanvas design *is* (Presentation, Document, Social Post …),
 * from its page size alone, so Kanvas and Google Drive can label it and pick
 * the native file Drive previews (a .pptx for presentations, a .pdf otherwise).
 * Pure and dependency-free: used by the Drive save (appProperties /
 * description), the companion sync and the Home / Projects / Shared cards.
 */

export type DesignTypeKey = "presentation" | "document" | "social" | "story" | "poster" | "flyer" | "custom";

export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const PDF_MIME = "application/pdf";
export const PNG_MIME = "image/png";

export type NativeExt = ".pptx" | ".pdf" | ".png";
export type NativeMime = typeof PPTX_MIME | typeof PDF_MIME | typeof PNG_MIME;

export interface DesignType {
  key: DesignTypeKey;
  /** Shown on the cards ("Presentation (PPT)", "Document" …). */
  label: string;
  /** The native file Drive previews and opens (Batch 26: .png for a single-page Social Post / Story). */
  nativeExt: NativeExt;
  nativeMime: NativeMime;
}

/** Batch 26: the real file Kanvas keeps next to the design in Drive, and the exporter that makes it. */
export interface NativeFile {
  ext: NativeExt;
  mime: NativeMime;
  format: "pptx" | "pdf" | "png";
}

const T = (key: DesignTypeKey, label: string): DesignType =>
  key === "presentation"
    ? { key, label, nativeExt: ".pptx", nativeMime: PPTX_MIME }
    : key === "social" || key === "story"
      ? { key, label, nativeExt: ".png", nativeMime: PNG_MIME }
      : { key, label, nativeExt: ".pdf", nativeMime: PDF_MIME };

export const DESIGN_TYPES: Record<DesignTypeKey, DesignType> = {
  presentation: T("presentation", "Presentation (PPT)"),
  document: T("document", "Document"),
  social: T("social", "Social Post"),
  story: T("story", "Story / Reel"),
  poster: T("poster", "Poster"),
  flyer: T("flyer", "Flyer"),
  custom: T("custom", "Custom"),
};

/** Exact Kanvas presets first (Home quick create, templates); they win over the ratio rules. */
const EXACT: { w: number; h: number; key: DesignTypeKey }[] = [
  { w: 1414, h: 2000, key: "poster" },
  { w: 1275, h: 1650, key: "flyer" },
  { w: 816, h: 1056, key: "document" }, // US Letter
  { w: 1056, h: 816, key: "document" },
  { w: 794, h: 1123, key: "document" }, // A4
  { w: 1123, h: 794, key: "document" },
  { w: 1080, h: 1350, key: "social" }, // portrait post
  { w: 500, h: 500, key: "custom" }, // logo
];

const near = (a: number, b: number, tol = 0.012) => Math.abs(a - b) <= tol * b;

/**
 * Classify by page size (and nothing else stored in the file, so old
 * schemaVersion 1 designs classify the same way):
 * - 16:9 (1920×1080, 1280×720, 960×540 …, any ratio within ±0.05 of 16/9) and the
 *   4:3 slide (1024×768 …, ±0.02) → Presentation (PPT), .pptx, whatever the page count;
 * - A-series / Letter portrait or landscape → Document, .pdf;
 * - 1:1 → Social Post; 9:16 → Story / Reel;
 * - Poster / Flyer presets; anything else → Custom (.pdf).
 * Unknown or invalid sizes are Custom.
 */
export function classifyDesignType(size: { width?: unknown; height?: unknown } | null | undefined): DesignType {
  const w = Math.round(Number(size?.width));
  const h = Math.round(Number(size?.height));
  if (!(w > 0 && h > 0)) return DESIGN_TYPES.custom;
  const exact = EXACT.find((e) => e.w === w && e.h === h);
  if (exact) return DESIGN_TYPES[exact.key];
  const r = w / h;
  // Batch 26: every slide format is a presentation (A4 / Letter landscape are exact presets above).
  if (Math.abs(r - 16 / 9) <= 0.05 || Math.abs(r - 4 / 3) <= 0.02) return DESIGN_TYPES.presentation;
  if (near(r, 9 / 16)) return DESIGN_TYPES.story;
  if (w === h) return DESIGN_TYPES.social;
  if (near(r, 1 / Math.SQRT2) || near(r, Math.SQRT2) || near(r, 8.5 / 11) || near(r, 11 / 8.5)) return DESIGN_TYPES.document;
  return DESIGN_TYPES.custom;
}

/** The type stored on a Drive file by Batch 25 (`appProperties.kanvasType`), else from its stored size (`w` / `h`). */
export function designTypeOfFile(f: { appProperties?: Record<string, string> } | null | undefined): DesignType {
  const k = f?.appProperties?.kanvasType;
  if (k && Object.prototype.hasOwnProperty.call(DESIGN_TYPES, k)) return DESIGN_TYPES[k as DesignTypeKey];
  return classifyDesignType({ width: f?.appProperties?.w, height: f?.appProperties?.h });
}

/**
 * Batch 26: the native file for a design of this type: .pptx (presentations), .png
 * (a single-page Social Post / Story), .pdf otherwise (documents, posters, flyers,
 * custom, and multi-page social / story designs).
 */
export function nativeFileFor(type: DesignType, pageCount: number): NativeFile {
  if (type.key === "presentation") return { ext: ".pptx", mime: PPTX_MIME, format: "pptx" };
  if ((type.key === "social" || type.key === "story") && pageCount <= 1) return { ext: ".png", mime: PNG_MIME, format: "png" };
  return { ext: ".pdf", mime: PDF_MIME, format: "pdf" };
}

const NATIVE_EXT_RE = /(\.(pptx|pdf|png))+$/i;

/** `"Trial"` → `"Trial.pptx"`; a title that already ends in a native extension isn't doubled. */
export function nativeFileName(title: string, ext: NativeExt, fallback = "Untitled design"): string {
  const base = title.replace(NATIVE_EXT_RE, "").trim() || fallback;
  return `${base}${ext}`;
}

const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);

/**
 * Batch 26: is this really a .pptx (ZIP `PK\x03\x04`), .pdf (`%PDF-`) or .png (`\x89PNG\r\n\x1a\n`)?
 * Checked before every upload: an empty or wrong export is never sent to Drive as a native file.
 */
export function hasNativeMagic(bytes: Uint8Array, ext: NativeExt): boolean {
  if (ext === ".pptx") return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  if (ext === ".pdf") return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
}
