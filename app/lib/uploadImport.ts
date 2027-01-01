/**
 * Batch 35: what File › Upload files, Projects › Upload and Uploads › Upload files accept, checked from the file's
 * own bytes before anything is decoded. Pure (no DOM, no PDF library): the modal, the importers and the tests use it.
 *
 * A file is accepted only when its extension, its declared MIME type (or none) and its magic bytes agree:
 * - images  PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF....WEBP`, GIF `GIF8`, SVG (text with `<svg`, sanitized
 *           later by DOMPurify), <= 20 MB;
 * - PDF     `%PDF-` in the first 1 KB, <= 50 MB; imported <= 30 pages per batch (page-range picker);
 * - PPTX    `PK\x03\x04` (an OOXML zip), <= 50 MB;
 * - Kanvas  `*.kanvas.json` / `*.json` starting with `{`, <= 20 MB, then schemaVersion 1 + the document schema.
 */

export const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const PDF_MAX_BYTES = 50 * 1024 * 1024;
export const PPTX_MAX_BYTES = 50 * 1024 * 1024;
export const KANVAS_JSON_MAX_BYTES = 20 * 1024 * 1024;
/** Pages rendered per import (a 77-page deck is imported in batches, never all at once). */
export const PDF_IMPORT_MAX_PAGES = 30;
/** Pages pre-selected for a long deck, and the size of the quick batch buttons (1–20, 21–40, …). */
export const PDF_DEFAULT_PAGES = 20;
/** Bytes of a file's head that `classifyUpload` needs. */
export const SNIFF_BYTES = 1024;

export const UPLOAD_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.pptx,.json,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/json";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export type UploadKind = "image" | "svg" | "pdf" | "pptx" | "kanvas";
export type Classified = { ok: true; kind: UploadKind; mime: string } | { ok: false; code: "UNSUPPORTED" | "MISMATCH" | "TOO_LARGE" | "EMPTY"; message: string };

const ext = (name: string) => {
  const n = name.toLowerCase();
  if (n.endsWith(".kanvas.json")) return "kanvas.json";
  const i = n.lastIndexOf(".");
  return i < 0 ? "" : n.slice(i + 1);
};
const starts = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, n = b.length) => {
  let s = "";
  for (let i = 0; i < Math.min(n, b.length); i++) s += String.fromCharCode(b[i]);
  return s;
};

/** The raster type the bytes really are (or null). */
export function sniffRaster(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | "image/gif" | null {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (starts(b, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  return null;
}
export const isPdfHead = (b: Uint8Array) => ascii(b, SNIFF_BYTES).includes("%PDF-");
export const isZipHead = (b: Uint8Array) => starts(b, [0x50, 0x4b, 0x03, 0x04]);

const RASTER_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/**
 * Classify an upload from its name, declared type, size and first bytes. A disguised file (a PDF renamed `.png`,
 * an HTML page called `.pdf`, an executable called `.pptx`) is refused with MISMATCH.
 */
export function classifyUpload(f: { name: string; type: string; size: number }, head: Uint8Array): Classified {
  if (!f.size || !head.length) return { ok: false, code: "EMPTY", message: `${f.name} is empty.` };
  const e = ext(f.name);
  const type = (f.type || "").toLowerCase();
  const bad = (): Classified => ({ ok: false, code: "MISMATCH", message: `${f.name} doesn't look like a real ${e.toUpperCase()} file.` });
  const big = (max: number): Classified => ({ ok: false, code: "TOO_LARGE", message: `${f.name} is over ${mb(max)}.` });
  if (RASTER_EXT[e]) {
    const real = sniffRaster(head);
    if (!real || real !== RASTER_EXT[e] || (type && type !== real)) return bad();
    if (f.size > IMAGE_MAX_BYTES) return big(IMAGE_MAX_BYTES);
    return { ok: true, kind: "image", mime: real };
  }
  if (e === "svg") {
    const text = ascii(head).replace(/^\uFEFF/, "").trimStart().toLowerCase();
    if ((type && type !== "image/svg+xml") || !(text.startsWith("<svg") || text.startsWith("<?xml")) || !ascii(head).toLowerCase().includes("<svg")) return bad();
    if (f.size > IMAGE_MAX_BYTES) return big(IMAGE_MAX_BYTES);
    return { ok: true, kind: "svg", mime: "image/svg+xml" };
  }
  if (e === "pdf") {
    if ((type && type !== "application/pdf" && type !== "application/x-pdf") || !isPdfHead(head)) return bad();
    if (f.size > PDF_MAX_BYTES) return big(PDF_MAX_BYTES);
    return { ok: true, kind: "pdf", mime: "application/pdf" };
  }
  if (e === "pptx") {
    if ((type && type !== PPTX_MIME && type !== "application/zip" && type !== "application/octet-stream") || !isZipHead(head)) return bad();
    if (f.size > PPTX_MAX_BYTES) return big(PPTX_MAX_BYTES);
    return { ok: true, kind: "pptx", mime: PPTX_MIME };
  }
  if (e === "kanvas.json" || e === "json") {
    if ((type && type !== "application/json" && type !== "text/plain") || ascii(head).replace(/^\uFEFF/, "").trimStart()[0] !== "{") return bad();
    if (f.size > KANVAS_JSON_MAX_BYTES) return big(KANVAS_JSON_MAX_BYTES);
    return { ok: true, kind: "kanvas", mime: "application/json" };
  }
  return { ok: false, code: "UNSUPPORTED", message: `${f.name}: use PNG, JPEG, WebP, GIF, SVG, PDF, PPTX or a .kanvas.json design.` };
}

/** Read the first bytes of a File / Blob. */
export async function readHead(f: Blob, n = SNIFF_BYTES): Promise<Uint8Array> {
  return new Uint8Array(await f.slice(0, n).arrayBuffer());
}

// ---------------------------------------------------------------- PDF page ranges

export type PageRange = { ok: true; pages: number[]; label: string } | { ok: false; message: string };

/** "1–20" (en dash) for a sorted run, "1–3, 7" for several. */
export function formatPages(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(i === j ? String(pages[i]) : `${pages[i]}–${pages[j]}`);
    i = j + 1;
  }
  return out.join(", ");
}

/** The pages pre-selected for a deck: all of a short one, 1–20 of a long one. */
export function defaultPageRange(count: number): string {
  const n = Math.max(0, Math.floor(count));
  if (n <= 0) return "";
  return n === 1 ? "1" : `1–${Math.min(n, PDF_DEFAULT_PAGES)}`;
}

/** Quick batches for a long deck: 1–20, 21–40, … (each <= 30 pages, the import cap). */
export function pageBatches(count: number, size = PDF_DEFAULT_PAGES): string[] {
  const n = Math.max(0, Math.floor(count));
  const out: string[] = [];
  for (let a = 1; a <= n; a += size) {
    const b = Math.min(n, a + size - 1);
    out.push(a === b ? String(a) : `${a}–${b}`);
  }
  return out;
}

/**
 * Parse "1-20", "1–20", "3, 5, 8-10" or "all" against a deck of `count` pages. Pages are 1-based, de-duplicated and
 * sorted; out-of-range numbers, reversed or malformed parts are refused, as is more than 30 pages at once.
 */
export function parsePageRange(input: string, count: number, max = PDF_IMPORT_MAX_PAGES): PageRange {
  const n = Math.floor(count);
  if (!Number.isFinite(n) || n < 1) return { ok: false, message: "This PDF has no pages." };
  const text = String(input ?? "").trim().toLowerCase();
  if (text.length > 200) return { ok: false, message: "That page list is too long." };
  const set = new Set<number>();
  if (text === "all" || text === "") {
    for (let i = 1; i <= n; i++) set.add(i);
  } else {
    for (const part of text.split(",")) {
      const p = part.trim();
      if (!p) continue;
      const m = /^(\d{1,5})(?:\s*[-–—]\s*(\d{1,5}))?$/.exec(p);
      if (!m) return { ok: false, message: `“${part.trim()}” isn't a page or a range like 1–20.` };
      const a = Number(m[1]);
      const b = m[2] === undefined ? a : Number(m[2]);
      if (a < 1 || b < 1 || a > n || b > n) return { ok: false, message: `This PDF has ${n} page${n === 1 ? "" : "s"}: pick pages between 1 and ${n}.` };
      if (b < a) return { ok: false, message: `“${part.trim()}” runs backwards.` };
      if (b - a + 1 > max) return { ok: false, message: `Pick at most ${max} pages per import (for example 1–${Math.min(n, PDF_DEFAULT_PAGES)}).` };
      for (let i = a; i <= b; i++) set.add(i);
      if (set.size > max) break;
    }
  }
  if (!set.size) return { ok: false, message: "Pick at least one page." };
  if (set.size > max) return { ok: false, message: `Pick at most ${max} pages per import (this PDF has ${n}: import it in batches like 1–20, 21–40).` };
  const pages = [...set].sort((x, y) => x - y);
  return { ok: true, pages, label: formatPages(pages) };
}

// ---------------------------------------------------------------- PDF page → slide sizing

/** Slide size (px) for a PDF page of w × h points: the long edge at 1920 px, aspect kept, each side 50..8000. */
export function pdfSlideSize(wPt: number, hPt: number, longEdge = 1920): { width: number; height: number } {
  const w = Number.isFinite(wPt) && wPt > 0 ? wPt : 612;
  const h = Number.isFinite(hPt) && hPt > 0 ? hPt : 792;
  const s = longEdge / Math.max(w, h);
  const c = (v: number) => Math.min(8000, Math.max(50, Math.round(v * s)));
  return { width: c(w), height: c(h) };
}

/** Render scale for a page: about 2000 px on the long edge (crisp on a 1920 px slide), never above ~8 MP. */
export function pdfRenderScale(wPt: number, hPt: number, target = 2000, maxPixels = 8_000_000): number {
  const w = Number.isFinite(wPt) && wPt > 0 ? wPt : 612;
  const h = Number.isFinite(hPt) && hPt > 0 ? hPt : 792;
  let s = target / Math.max(w, h);
  if (w * s * h * s > maxPixels) s = Math.sqrt(maxPixels / (w * h));
  return Math.min(8, Math.max(0.25, s));
}
