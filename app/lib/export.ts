"use client";

import { getPageSize, type EditorDocument } from "./schema";
import { fitPageToDocument, withoutHiddenLayers } from "./resize";
import { reduceColors, type PngQuality } from "./imageQuality";
import { safeFilename, serializeDocument } from "./io";
import { base64FromBytes, buildPdf, buildPptx, buildZip, type EncodedPage } from "./exportFormats";
import { canvasToBytes, embeddedFontCss, inlineImages, loadSvgImage, mountPage, renderBackgroundToCanvas, renderElementToCanvas, renderPageToCanvas, serializeClone } from "./render";
import { DEFAULT_GIF, GIF_MAX_BYTES, planGif, type GifSettings } from "./gifExport";
import type { Page } from "./schema";

/**
 * Export engine (parity spec batch 4 §5.2–5.4): PNG / JPG (single file or a
 * .zip of pages), compressed or print-quality PDF, editable PPTX and the JSON
 * project backup. Every format renders through lib/render.ts, so exports
 * look like the editor.
 */

export type ExportFormat = "pdf" | "pptx" | "png" | "jpg" | "svg" | "gif" | "json";
export type PdfPreset = "compressed" | "print";

export interface ExportOptions {
  format: ExportFormat;
  /** 0-based page indexes, in document order. */
  pages: number[];
  /** PNG/JPG output multiplier (1–3). */
  scale?: number;
  /** JPG quality 0.1–1. */
  quality?: number;
  /** PNG only. */
  transparent?: boolean;
  /** Batch 4F, PNG only: lossless ("best", default) or reduced to 256 colours ("smaller"). */
  pngQuality?: PngQuality;
  pdfPreset?: PdfPreset;
  /** Batch 4D: GIF output settings. */
  gif?: Partial<GifSettings>;
}

export interface ExportProgress {
  done: number;
  total: number;
  label: string;
}

export interface ExportResult {
  filename: string;
  blob: Blob;
}

export const PDF_PRESETS: Record<PdfPreset, { scale: number; quality: number; label: string; hint: string }> = {
  compressed: { scale: 1, quality: 0.72, label: "Compressed", hint: "Smaller file for email and WhatsApp" },
  print: { scale: 2, quality: 0.92, label: "High quality", hint: "Sharper pages for print" },
};

const MIME: Record<ExportFormat, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  gif: "image/gif",
  json: "application/json",
};

function abortIf(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Export cancelled.", "AbortError");
}

const pad2 = (n: number, total: number) => String(n).padStart(Math.max(2, String(total).length), "0");

export async function exportDesign(
  source: EditorDocument,
  opts: ExportOptions,
  { onProgress, signal }: { onProgress?: (p: ExportProgress) => void; signal?: AbortSignal } = {},
): Promise<ExportResult> {
  // Batch 27: hidden layers never export; JSON keeps them (it is the editable document).
  const doc = opts.format === "json" ? source : withoutHiddenLayers(source);
  const base = safeFilename(doc.title);
  const pages = [...new Set(opts.pages)].filter((i) => i >= 0 && i < doc.pages.length).sort((a, b) => a - b);
  if (opts.format === "json") return { filename: `${base}.json`, blob: new Blob([serializeDocument(doc)], { type: MIME.json }) };
  if (!pages.length) throw new Error("Select at least one page.");
  const total = pages.length;
  // Batch 27: each page renders at its own size (getPageSize); PPTX / GIF have one frame size, so
  // pages with their own size are fitted into the document size there.
  const sizeOf = (idx: number) => getPageSize(doc, doc.pages[idx]);
  const fitted: EditorDocument = { ...doc, pages: doc.pages.map((p) => fitPageToDocument(doc, p)) };
  const { width, height } = doc.size;
  const progress = (done: number, label: string) => onProgress?.({ done, total, label });

  if (opts.format === "png" || opts.format === "jpg") {
    const png = opts.format === "png";
    const files: { name: string; bytes: Uint8Array }[] = [];
    for (const [i, idx] of pages.entries()) {
      abortIf(signal);
      progress(i, `Rendering page ${i + 1} of ${total}…`);
      const ps = sizeOf(idx);
      const canvas = await renderPageToCanvas(doc.pages[idx], ps.width, ps.height, {
        scale: opts.scale ?? 1,
        transparent: png && !!opts.transparent,
        matte: png ? undefined : "#ffffff",
      });
      if (png && opts.pngQuality === "smaller") {
        // Batch 4F: smaller PNG: at most 256 colours (alpha kept), then the normal lossless encoder.
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        await reduceColors(img.data, 256);
        ctx.putImageData(img, 0, 0);
      }
      const bytes = await canvasToBytes(canvas, png ? "image/png" : "image/jpeg", png ? undefined : (opts.quality ?? 0.85));
      files.push({ name: `${base}-${pad2(idx + 1, doc.pages.length)}.${opts.format}`, bytes });
    }
    abortIf(signal);
    if (files.length === 1) {
      const name = doc.pages.length === 1 ? `${base}.${opts.format}` : files[0].name;
      progress(total, "Done");
      return { filename: name, blob: new Blob([files[0].bytes as BlobPart], { type: MIME[opts.format] }) };
    }
    progress(total, "Zipping pages…");
    const zip = await buildZip(files);
    return { filename: `${base}-${opts.format}.zip`, blob: new Blob([zip as BlobPart], { type: "application/zip" }) };
  }

  if (opts.format === "svg") {
    const { pageToVectorSvg } = await import("./svgExport");
    const files: { name: string; bytes: Uint8Array }[] = [];
    for (const [i, idx] of pages.entries()) {
      abortIf(signal);
      progress(i, `Converting page ${i + 1} of ${total} to SVG…`);
      const ps = sizeOf(idx);
      const { svg } = await pageToVectorSvg(doc.pages[idx], ps.width, ps.height, { transparent: !!opts.transparent, scale: opts.scale ?? 1 });
      files.push({ name: `${base}-${pad2(idx + 1, doc.pages.length)}.svg`, bytes: new TextEncoder().encode(svg) });
    }
    abortIf(signal);
    if (files.length === 1) {
      progress(total, "Done");
      return { filename: doc.pages.length === 1 ? `${base}.svg` : files[0].name, blob: new Blob([files[0].bytes as BlobPart], { type: MIME.svg }) };
    }
    progress(total, "Zipping pages…");
    return { filename: `${base}-svg.zip`, blob: new Blob([(await buildZip(files)) as BlobPart], { type: "application/zip" }) };
  }

  if (opts.format === "gif") {
    const bytes = await renderGif(
      pages.map((i) => fitted.pages[i]),
      doc.size,
      { ...DEFAULT_GIF, ...opts.gif },
      (done, all, label) => onProgress?.({ done, total: all, label }),
      signal,
    );
    return { filename: `${base}.gif`, blob: new Blob([bytes as BlobPart], { type: MIME.gif }) };
  }

  if (opts.format === "pdf") {
    const preset = PDF_PRESETS[opts.pdfPreset ?? "compressed"];
    const encoded: EncodedPage[] = [];
    for (const [i, idx] of pages.entries()) {
      abortIf(signal);
      progress(i, `Rendering page ${i + 1} of ${total}…`);
      const ps = sizeOf(idx);
      const canvas = await renderPageToCanvas(doc.pages[idx], ps.width, ps.height, { scale: preset.scale, matte: "#ffffff" });
      encoded.push({ bytes: await canvasToBytes(canvas, "image/jpeg", preset.quality), kind: "jpg", width: ps.width, height: ps.height });
    }
    abortIf(signal);
    progress(total, "Building PDF…");
    const pdf = await buildPdf(encoded, { title: doc.title });
    return { filename: `${base}.pdf`, blob: new Blob([pdf as BlobPart], { type: MIME.pdf }) };
  }

  // PPTX: editable text and native shapes; everything else as 2x pictures.
  let done = 0;
  progress(0, `Building slide 1 of ${total}…`);
  const bytes = await buildPptx(
    fitted,
    pages,
    {
      element: async (el, pad) => {
        abortIf(signal);
        return base64FromBytes(await canvasToBytes(await renderElementToCanvas(el, pad, 2), "image/png"));
      },
      background: async (page) => base64FromBytes(await canvasToBytes(await renderBackgroundToCanvas(page, width, height, 1), "image/png")),
    },
    () => {
      done++;
      progress(done, done < total ? `Building slide ${done + 1} of ${total}…` : "Packaging deck…");
    },
  );
  abortIf(signal);
  return { filename: `${base}.pptx`, blob: new Blob([bytes as BlobPart], { type: MIME.pptx }) };
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---------------------------------------------------------------- GIF (batch 4D §4)

/** Computed animation styles copied from the live (paused) node onto its clone for each frame. */
const ANIMATED_PROPS = ["opacity", "transform", "clip-path", "filter", "translate", "scale", "rotate"] as const;

/**
 * Render pages to an animated GIF. One page is mounted at a time; its enter
 * animations are created paused and scrubbed to each sample time, the
 * computed styles are copied onto a clone, and the clone is rasterized with
 * the same foreignObject path as PNG export. Each frame is quantized and
 * written straight into the GIF stream.
 */
export async function renderGif(
  pages: Page[],
  size: { width: number; height: number },
  settings: GifSettings,
  onProgress?: (done: number, total: number, label: string) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
  const { layerFinder, playPhase, cancelAll } = await import("@/components/editor/animationPlayer");
  const plan = planGif(pages, size, settings);
  const { width: W, height: H } = plan;
  const gif = GIFEncoder({ initialCapacity: 1 << 20 });
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  let done = 0;
  let first = true;
  for (const [pi, page] of pages.entries()) {
    abortIf(signal);
    const p = plan.pages[pi];
    const m = await mountPage(page, size.width, size.height, { animTargets: true });
    let anims: Animation[] = [];
    try {
      await inlineImages(m.node);
      const fontCss = await embeddedFontCss([page]);
      anims = p.times.length > 1 ? playPhase(page, "enter", layerFinder(m.host)) : [];
      for (const a of anims) a.pause();
      const targets = Array.from(m.host.querySelectorAll<HTMLElement>("[data-anim-id]"));
      for (const [fi, t] of p.times.entries()) {
        abortIf(signal);
        onProgress?.(done, plan.frames, `Rendering frame ${done + 1} of ${plan.frames}…`);
        for (const a of anims) a.currentTime = t;
        const clone = m.node.cloneNode(true) as HTMLElement;
        if (anims.length) {
          const copies = clone.querySelectorAll<HTMLElement>("[data-anim-id]");
          targets.forEach((node, k) => {
            const cs = getComputedStyle(node);
            for (const prop of ANIMATED_PROPS) {
              const v = cs.getPropertyValue(prop);
              if (v && v !== "none" && !(prop === "opacity" && v === "1")) copies[k]?.style.setProperty(prop, v);
            }
          });
        }
        const img = await loadSvgImage(serializeClone(clone, size.width, size.height, W / size.width, fontCss));
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(img, 0, 0, W, H);
        const { data } = ctx.getImageData(0, 0, W, H);
        const palette = quantize(data, 256);
        const index = applyPalette(data, palette);
        gif.writeFrame(index, W, H, { palette, delay: p.delays[fi], ...(first ? { repeat: settings.loop ? 0 : -1 } : {}) });
        first = false;
        done++;
        if (gif.bytesView().length > GIF_MAX_BYTES) throw new Error("This GIF would be larger than 40 MB. Choose a smaller width, a lower frame rate or fewer pages.");
      }
    } finally {
      cancelAll(anims);
      m.dispose();
    }
  }
  onProgress?.(plan.frames, plan.frames, "Encoding GIF…");
  gif.finish();
  return gif.bytes();
}
