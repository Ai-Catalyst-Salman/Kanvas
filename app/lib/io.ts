import { z } from "./zod";
import { DocumentSchema, ElementSchema, type EditorDocument, type EditorElement } from "./schema";
import { sanitizeHtml, sanitizeSvg } from "./sanitize";
import { safeJsonParse } from "./security";

export const CLIPBOARD_MIME = "application/x-easel-elements+json";
export const CLIPBOARD_TEXT_PREFIX = "easel-elements:";

export function serializeDocument(doc: EditorDocument): string {
  return JSON.stringify(doc, null, 2);
}

export type ParseResult = { ok: true; doc: EditorDocument } | { ok: false; error: string };

/** Image sources the document accepts (kept in sync with lib/media.ts). */
const IMAGE_SRC = /^(data:image\/|blob:|https?:)/i;
const DRIVE_SRC = /^\/api\/drive\/media\/[A-Za-z0-9%_.~-]+$/;
/**
 * Batch 7T: Easel's own static assets (imported Figma templates, the 3D pack):
 * same-origin, so they work offline and never taint an export canvas.
 * Plain path segments and an image extension only (no "..", no query).
 */
const STATIC_ASSET_SRC = /^\/(templates|3d)\/assets\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_-]*\.(png|jpe?g|webp)$/;
export const isImageSrcAllowed = (src: string) => IMAGE_SRC.test(src) || DRIVE_SRC.test(src) || (STATIC_ASSET_SRC.test(src) && !src.includes(".."));

/** Every image source an element carries (images, filled frames and grid slots). */
export function elementImageSrcs(e: EditorElement): string[] {
  if (e.type === "image") return [e.src];
  if (e.type === "frame" && e.image) return [e.image.src];
  if (e.type === "grid") return e.slots.flatMap((s) => (s ? [s.src] : []));
  return [];
}

/** The first image source an element carries, if any. */
export const elementImageSrc = (e: EditorElement): string | null => elementImageSrcs(e)[0] ?? null;

const srcsAllowed = (e: EditorElement) => elementImageSrcs(e).every(isImageSrcAllowed);

/** DOMPurify every markup-bearing element; SVG elements that sanitize to nothing are dropped. */
export function sanitizeElements(els: EditorElement[]): EditorElement[] {
  const out: EditorElement[] = [];
  for (const e of els) {
    if (e.type === "text") out.push({ ...e, html: sanitizeHtml(e.html) });
    // Batch 6S: text typed inside a shape (or a line label) is rich text too.
    else if (e.type === "shape" && e.text) out.push({ ...e, text: { ...e.text, html: sanitizeHtml(e.text.html) } });
    else if (e.type === "svg") {
      const markup = sanitizeSvg(e.markup);
      if (markup) out.push({ ...e, markup });
    } else out.push(e);
  }
  return out;
}

export function parseDocument(json: string): ParseResult {
  // Batch 8: size-capped, and `__proto__` / `constructor` / `prototype` keys dropped at every depth before validation.
  const parsed = safeJsonParse(json);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const raw = parsed.value;
  if (!raw || typeof raw !== "object" || (raw as { schemaVersion?: unknown }).schemaVersion !== 1) return { ok: false, error: "Unsupported design file (schemaVersion must be 1)." };
  const result = DocumentSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: z.prettifyError(result.error) };
  const doc = result.data;
  // Image sources must be data:, blob:, http(s): URLs or the Drive media route.
  for (const p of doc.pages)
    for (const e of p.elements) {
      if (!srcsAllowed(e)) return { ok: false, error: `Unsupported image source in element ${e.id}.` };
    }
  return { ok: true, doc: { ...doc, pages: doc.pages.map((p) => ({ ...p, elements: sanitizeElements(p.elements) })) } };
}

export function parseClipboardElements(text: string): EditorElement[] | null {
  const body = text.startsWith(CLIPBOARD_TEXT_PREFIX) ? text.slice(CLIPBOARD_TEXT_PREFIX.length) : text;
  try {
    const json = safeJsonParse(body, 32 * 1024 * 1024);
    if (!json.ok) return null;
    const parsed = z.array(ElementSchema).safeParse(json.value);
    if (!parsed.success) return null;
    return sanitizeElements(parsed.data.filter(srcsAllowed));
  } catch {
    return null;
  }
}

export function downloadText(filename: string, text: string, mime = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFilename(name: string) {
  return (name.trim() || "design").replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-").toLowerCase();
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

export interface LoadedImage {
  src: string;
  width: number;
  height: number;
  name: string;
}

/**
 * Read an SVG file, sanitize it with DOMPurify and return it as a data URL
 * plus its intrinsic size (from the view box).
 */
export async function readSvgFile(file: File): Promise<LoadedImage & { markup: string }> {
  const text = await file.text();
  const markup = sanitizeSvg(text);
  if (!markup) throw new Error("The SVG has no drawable content.");
  const vb = /viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/i.exec(markup);
  const width = vb ? Math.max(1, parseFloat(vb[1])) : 300;
  const height = vb ? Math.max(1, parseFloat(vb[2])) : 300;
  return { src: svgDataUrl(markup), width, height, name: file.name, markup };
}

export function svgDataUrl(markup: string): string {
  const bytes = new TextEncoder().encode(markup);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

/** Read a local image file as a data URL (local preview; R2 upload arrives in M2). */
/** Batch 16: largest raster Kanvas decodes (browser texture edge 16384 px; 120 MP covers any camera photo). */
export const MAX_IMAGE_EDGE = 16384;
export const MAX_IMAGE_PIXELS = 120_000_000;
export const imageDimsAllowed = (w: number, h: number) => !(w > MAX_IMAGE_EDGE || h > MAX_IMAGE_EDGE || w * h > MAX_IMAGE_PIXELS);

export function readImageFile(file: File): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Not an image file."));
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const src = String(reader.result);
      const img = new Image();
      img.onload = () => {
        // Batch 16: refuse decompression bombs (a tiny 65535 x 65535 PNG) from the header size, before any full decode.
        if (!imageDimsAllowed(img.naturalWidth, img.naturalHeight)) return reject(new Error("Image dimensions are too large."));
        resolve({ src, width: img.naturalWidth || 400, height: img.naturalHeight || 300, name: file.name });
      };
      img.onerror = () => reject(new Error("Could not decode image."));
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
