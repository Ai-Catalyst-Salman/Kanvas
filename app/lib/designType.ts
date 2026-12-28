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

export interface DesignType {
  key: DesignTypeKey;
  /** Shown on the cards ("Presentation (PPT)", "Document" …). */
  label: string;
  /** The native file Drive previews and opens. */
  nativeExt: ".pptx" | ".pdf";
  nativeMime: typeof PPTX_MIME | typeof PDF_MIME;
}

const T = (key: DesignTypeKey, label: string): DesignType =>
  key === "presentation" ? { key, label, nativeExt: ".pptx", nativeMime: PPTX_MIME } : { key, label, nativeExt: ".pdf", nativeMime: PDF_MIME };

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
 * - 16:9 (1920×1080, 1280×720, 960×540 …) → Presentation (PPT), .pptx;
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
  if (near(r, 16 / 9)) return DESIGN_TYPES.presentation;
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
