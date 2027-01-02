/**
 * Batch 35 (lazy, browser only): PDF → editable Kanvas slides with pdf.js. Loaded only when the Upload & Import
 * dialog opens a PDF, so none of it is in startup JS. The worker, wasm decoders, standard fonts, CMaps and ICC
 * profiles are self-hosted under /pdfjs/ (scripts/copy-pdfjs-assets.mjs): no CDN, nothing leaves this origin.
 *
 * Each selected page (<= 30 per import) is rendered once at ~2000 px on its long edge to a JPEG and becomes one
 * slide at the page's aspect (long edge 1920 px) holding one full-bleed image layer, ready for text on top, Magic
 * Eraser or Grab Text. Pages render one at a time and every canvas is released at once, so a 77-page, several
 * hundred MB deck never sits in memory as bitmaps.
 */
import { pdfRenderScale, pdfSlideSize } from "./uploadImport";
import { useEditor } from "@/store/editor";
import { reportActivity } from "./activity";

export const PDFJS_BASE = "/pdfjs/";
export const PDF_JPEG_QUALITY = 0.86;

type PdfJs = typeof import("pdfjs-dist");
type PdfDoc = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;

let lib: Promise<PdfJs> | null = null;
function pdfjs(): Promise<PdfJs> {
  lib ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}pdf.worker.min.mjs`;
    return m;
  });
  lib.catch(() => (lib = null));
  return lib;
}

export interface PdfHandle {
  pageCount: number;
  /** Page size in PDF points (1-based page number). */
  pageSize(n: number): Promise<{ width: number; height: number }>;
  /** A small preview (JPEG data URL, long edge `px`). */
  thumbnail(n: number, px?: number): Promise<string>;
  /** The page as a crisp JPEG data URL plus its slide size. */
  renderSlide(n: number): Promise<{ src: string; width: number; height: number; slide: { width: number; height: number } }>;
  destroy(): void;
}

async function drawPage(doc: PdfDoc, n: number, scaleFor: (w: number, h: number) => number, quality: number) {
  const page = await doc.getPage(n);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: scaleFor(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    try {
      await page.render({ canvas, viewport, background: "#ffffff" }).promise;
      const src = canvas.toDataURL("image/jpeg", quality);
      return { src, width: canvas.width, height: canvas.height, pt: { width: base.width, height: base.height } };
    } finally {
      canvas.width = 0; // release the bitmap now, not at GC
      canvas.height = 0;
    }
  } finally {
    page.cleanup();
  }
}

/** Open a PDF from its bytes (a copy is handed to the worker). */
export async function openPdf(bytes: Uint8Array): Promise<PdfHandle> {
  const m = await pdfjs();
  const task = m.getDocument({
    data: bytes.slice(),
    wasmUrl: `${PDFJS_BASE}wasm/`,
    standardFontDataUrl: `${PDFJS_BASE}standard_fonts/`,
    cMapUrl: `${PDFJS_BASE}cmaps/`,
    cMapPacked: true,
    iccUrl: `${PDFJS_BASE}iccs/`,
    enableXfa: false,
    disableAutoFetch: true,
    maxImageSize: 64_000_000,
  });
  const doc = await task.promise;
  let reported = false;
  return {
    pageCount: doc.numPages,
    async pageSize(n) {
      const p = await doc.getPage(n);
      const v = p.getViewport({ scale: 1 });
      return { width: v.width, height: v.height };
    },
    async thumbnail(n, px = 160) {
      return (await drawPage(doc, n, (w, h) => px / Math.max(w, h), 0.7)).src;
    },
    async renderSlide(n) {
      const r = await drawPage(doc, n, (w, h) => pdfRenderScale(w, h), PDF_JPEG_QUALITY);
      // Batch 37: slides are rendered only by an import (previews use `thumbnail`): one activity line per opened PDF.
      if (!reported) reportActivity("pdf_imported", useEditor.getState().doc.title);
      reported = true;
      return { src: r.src, width: r.width, height: r.height, slide: pdfSlideSize(r.pt.width, r.pt.height) };
    },
    destroy() {
      void task.destroy();
    },
  };
}
