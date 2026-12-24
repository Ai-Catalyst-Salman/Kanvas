import type { EditorElement, ImageElement, TextElement } from "../schema";
import { croppedImageRect, isFullCrop, type Rect } from "../imageFilters";
import { createText, newId } from "../factory";
import { escapeText } from "../sanitize";
import { maskCoverage, type Rgba } from "./core";

/**
 * Batch 9: pure geometry for the image tools. Maps between the element's
 * local box (page units, unrotated, as displayed: crop / fit / flips applied)
 * and the source image's pixels, and plans the element edits that Magic Grab
 * and Grab Text commit as one undo step.
 */

type ImgGeom = Pick<ImageElement, "x" | "y" | "width" | "height" | "rotation" | "crop" | "fit" | "flipX" | "flipY">;

/** Where the whole source image sits inside the element's local box. */
export function sourceRect(el: ImgGeom, natW: number, natH: number): Rect {
  const { width: w, height: h } = el;
  if (!isFullCrop(el.crop)) return croppedImageRect(el.crop, w, h);
  if (el.fit === "fill") return { x: 0, y: 0, width: w, height: h };
  const s = el.fit === "contain" ? Math.min(w / natW, h / natH) : Math.max(w / natW, h / natH);
  const rw = natW * s;
  const rh = natH * s;
  return { x: (w - rw) / 2, y: (h - rh) / 2, width: rw, height: rh };
}

/** Element-local point (displayed) -> source pixel. */
export function localToSource(el: ImgGeom, natW: number, natH: number, lx: number, ly: number): { x: number; y: number } {
  const r = sourceRect(el, natW, natH);
  const ux = el.flipX ? el.width - lx : lx;
  const uy = el.flipY ? el.height - ly : ly;
  return { x: ((ux - r.x) / r.width) * natW, y: ((uy - r.y) / r.height) * natH };
}

/** Source pixel -> element-local point (displayed). */
export function sourceToLocal(el: ImgGeom, natW: number, natH: number, sx: number, sy: number): { x: number; y: number } {
  const r = sourceRect(el, natW, natH);
  const ux = r.x + (sx / natW) * r.width;
  const uy = r.y + (sy / natH) * r.height;
  return { x: el.flipX ? el.width - ux : ux, y: el.flipY ? el.height - uy : uy };
}

/** Element-local point -> page point (rotation about the element centre). */
export function localToPage(el: ImgGeom, lx: number, ly: number): { x: number; y: number } {
  const a = ((el.rotation || 0) * Math.PI) / 180;
  const cx = el.width / 2;
  const cy = el.height / 2;
  const dx = lx - cx;
  const dy = ly - cy;
  return { x: el.x + cx + dx * Math.cos(a) - dy * Math.sin(a), y: el.y + cy + dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Screen delta from the element centre (already divided by zoom) -> element-local point. */
export function pageDeltaToLocal(el: ImgGeom, dx: number, dy: number): { x: number; y: number } {
  const a = ((el.rotation || 0) * Math.PI) / 180;
  return { x: el.width / 2 + dx * Math.cos(a) + dy * Math.sin(a), y: el.height / 2 - dx * Math.sin(a) + dy * Math.cos(a) };
}

// ---------------------------------------------------------------- brush strokes -> source mask

export interface BrushStroke {
  /** Erase (add to the mask) or restore (remove from it). */
  mode: "erase" | "restore";
  /** Brush diameter in page units (element-local). */
  size: number;
  /** Points in element-local page units. */
  points: { x: number; y: number }[];
}

/**
 * Rasterize brush strokes (element-local page units) into a binary mask at
 * source resolution. Strokes are applied in order, so Restore removes earlier
 * Erase paint. Only the visible part of the source can be painted.
 */
export function strokesToMask(el: ImgGeom, natW: number, natH: number, strokes: BrushStroke[]): Uint8Array {
  const mask = new Uint8Array(natW * natH);
  const r = sourceRect(el, natW, natH);
  const k = natW / r.width; // source px per page unit
  for (const s of strokes) {
    const rad = Math.max(0.5, (s.size / 2) * k);
    const pts = s.points.map((p) => localToSource(el, natW, natH, p.x, p.y));
    const val = s.mode === "erase" ? 1 : 0;
    const stamp = (cx: number, cy: number) => {
      const x0 = Math.max(0, Math.floor(cx - rad));
      const x1 = Math.min(natW - 1, Math.ceil(cx + rad));
      const y0 = Math.max(0, Math.floor(cy - rad));
      const y1 = Math.min(natH - 1, Math.ceil(cy + rad));
      const r2 = rad * rad;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r2) mask[y * natW + x] = val;
    };
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1] ?? a;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, rad * 0.5)));
      for (let t = 0; t <= steps; t++) stamp(a.x + ((b.x - a.x) * t) / steps, a.y + ((b.y - a.y) * t) / steps);
    }
  }
  return mask;
}

// ---------------------------------------------------------------- Magic Grab

/** A usable subject mask covers more than 1 % and less than 99 % of the image. */
export function subjectMaskProblem(mask: Float32Array): string | null {
  const c = maskCoverage(mask);
  if (c < 0.01) return "No clear subject was found in this image. Try Magic Eraser or BG Remover instead.";
  if (c > 0.99) return "The whole image looks like the subject, so there is no background to separate.";
  return null;
}

/**
 * Magic Grab: the original image becomes two aligned layers in the same box:
 * the patched background (keeps the element's id, look and frame) and the
 * subject cut-out on top (new id, no border). Geometry is copied exactly.
 */
export function splitLayers(el: ImageElement, bg: { src: string; width: number; height: number }, subject: { src: string; width: number; height: number }): [ImageElement, ImageElement] {
  const bgEl: ImageElement = { ...el, src: bg.src, naturalWidth: bg.width, naturalHeight: bg.height, originalSrc: undefined, bgRemoved: undefined };
  const subjectEl: ImageElement = {
    ...el,
    id: newId("el"),
    name: el.name ? `${el.name} (subject)` : "Subject",
    src: subject.src,
    naturalWidth: subject.width,
    naturalHeight: subject.height,
    borderWidth: 0,
    originalSrc: undefined,
    bgRemoved: true,
  };
  return [bgEl, subjectEl];
}

/** Replace one element of a list by several, in place (z-order kept). */
export function replaceInList(els: EditorElement[], id: string, by: EditorElement[]): EditorElement[] {
  const i = els.findIndex((e) => e.id === id);
  if (i < 0) return els;
  return [...els.slice(0, i), ...by, ...els.slice(i + 1)];
}

// ---------------------------------------------------------------- Grab Text

export interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrLine {
  text: string;
  confidence: number;
  /** Batch 10: confidence < 60 or no letters / digits (OCR noise such as "® |"): shown, but unticked by default. */
  lowConfidence?: boolean;
  /** Source pixels. */
  bbox: OcrBox;
}

/** Plain text only: control characters removed, whitespace collapsed, length bounded. Never HTML. */
export function sanitizeOcrText(raw: string, max = 500): string {
  return String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
export const toHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/**
 * Dominant text colour inside a box: the local background is the mean of a
 * ring of pixels just outside the box; text pixels are the 25 % of the box
 * that differ most from it.
 */
export function sampleTextColor(img: Rgba, box: OcrBox): { color: string; background: string; ink: number } {
  const { width: w, height: h, data } = img;
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(w - 1, Math.ceil(box.x1));
  const y1 = Math.min(h - 1, Math.ceil(box.y1));
  const pad = Math.max(2, Math.round((y1 - y0) * 0.15));
  let br = 0;
  let bg = 0;
  let bb = 0;
  let bn = 0;
  for (let y = Math.max(0, y0 - pad); y <= Math.min(h - 1, y1 + pad); y++)
    for (let x = Math.max(0, x0 - pad); x <= Math.min(w - 1, x1 + pad); x++) {
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
      const i = (y * w + x) * 4;
      br += data[i];
      bg += data[i + 1];
      bb += data[i + 2];
      bn++;
    }
  if (!bn) bn = 1;
  br /= bn;
  bg /= bn;
  bb /= bn;
  const px: { d: number; i: number }[] = [];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * w + x) * 4;
      px.push({ d: Math.abs(data[i] - br) + Math.abs(data[i + 1] - bg) + Math.abs(data[i + 2] - bb), i });
    }
  px.sort((a, b) => b.d - a.d);
  const take = px.slice(0, Math.max(1, Math.round(px.length * 0.25)));
  let r = 0;
  let g = 0;
  let b = 0;
  for (const p of take) {
    r += data[p.i];
    g += data[p.i + 1];
    b += data[p.i + 2];
  }
  const inkPx = px.filter((p) => p.d > 60).length;
  return { color: toHex(r / take.length, g / take.length, b / take.length), background: toHex(br, bg, bb), ink: px.length ? inkPx / px.length : 0 };
}

export interface GrabTextPlan {
  texts: TextElement[];
  /** Source-pixel boxes to inpaint (padded line boxes). */
  holes: OcrBox[];
}

/**
 * Turn selected OCR lines into editable text elements placed over the image
 * (page units, the image's rotation), plus the source boxes to inpaint so the
 * old raster text does not ghost underneath.
 */
export function planGrabText(el: ImageElement, natW: number, natH: number, img: Rgba, lines: OcrLine[], fontFamily?: string): GrabTextPlan {
  const texts: TextElement[] = [];
  const holes: OcrBox[] = [];
  const sx = img.width / natW;
  const sy = img.height / natH;
  for (const line of lines) {
    const text = sanitizeOcrText(line.text);
    if (!text) continue;
    const a = sourceToLocal(el, natW, natH, line.bbox.x0, line.bbox.y0);
    const b = sourceToLocal(el, natW, natH, line.bbox.x1, line.bbox.y1);
    const lx = Math.min(a.x, b.x);
    const ly = Math.min(a.y, b.y);
    const lw = Math.abs(b.x - a.x);
    const lh = Math.abs(b.y - a.y);
    if (lw < 2 || lh < 2) continue;
    const c = localToPage(el, lx + lw / 2, ly + lh / 2);
    const sample = sampleTextColor(img, { x0: line.bbox.x0 * sx, y0: line.bbox.y0 * sy, x1: line.bbox.x1 * sx, y1: line.bbox.y1 * sy });
    // A line box spans ascenders to descenders: about 1.15 × the font size.
    const fontSize = Math.max(6, Math.round((lh / 1.15) * 10) / 10);
    const base = createText("textbox", 0, 0, text, fontFamily);
    const width = Math.max(lw * 1.08, fontSize);
    const height = Math.round(fontSize * base.lineHeight);
    texts.push({
      ...base,
      html: escapeText(text),
      fontSize,
      fontWeight: sample.ink > 0.42 ? 700 : 400,
      color: sample.color,
      align: "left",
      width,
      height,
      x: c.x - width / 2,
      y: c.y - height / 2,
      rotation: el.rotation || 0,
    });
    const padX = (line.bbox.y1 - line.bbox.y0) * 0.12;
    const padY = (line.bbox.y1 - line.bbox.y0) * 0.12;
    holes.push({ x0: line.bbox.x0 - padX, y0: line.bbox.y0 - padY, x1: line.bbox.x1 + padX, y1: line.bbox.y1 + padY });
  }
  return { texts, holes };
}

/** Binary hole mask (source resolution) from boxes. */
export function boxesToMask(w: number, h: number, boxes: OcrBox[]): Uint8Array {
  const m = new Uint8Array(w * h);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x0));
    const y0 = Math.max(0, Math.floor(b.y0));
    const x1 = Math.min(w - 1, Math.ceil(b.x1));
    const y1 = Math.min(h - 1, Math.ceil(b.y1));
    for (let y = y0; y <= y1; y++) m.fill(1, y * w + x0, y * w + x1 + 1);
  }
  return m;
}
