import type { ImageElement, TextElement } from "../schema";
import type { Rgba } from "../imageTools/core";
import { localToPage, sanitizeOcrText, sourceRect, sourceToLocal, toHex, type OcrBox, type OcrLine } from "../imageTools/geometry";
import { createText } from "../factory";
import { escapeText } from "../sanitize";
import { lanczosResize } from "./upscaler";
import { isLowConfidence } from "../ocr";

/**
 * Batch 29: Grab Text, pure part.
 * - prepareOcrImage: contrast normalisation (1st / 99th luma percentiles → full range) and a clean 2×
 *   Lanczos upsample when the long edge is < 1000 px; boxes are mapped back by `scale`.
 * - mergeOcrBlocks: drops noise (confidence < 35, empty), joins fragments on the
 *   same baseline (vertical overlap ≥ 50 %, gap ≤ 1.5 × height) into reading-order lines, and tags each
 *   line's alignment from its paragraph neighbours (shared left / centre / right edge).
 * - sampleTextStyle: Otsu split of the box's luma; the class farther from the surrounding ring is the
 *   ink. Colour = mean of the most confident 60 % of ink pixels (anti-aliased edges excluded); weight
 *   from stroke thickness (mean horizontal ink run ÷ x-height-ish box height).
 * - buildTextRemovalMask: glyph-aware: only ink pixels inside each padded box, dilated 3 px.
 * - planGrabTextLayers: editable text layers at the exact mapped box (rotation kept), named
 *   "Grabbed text", with calibrated font size = clamp(boxH · (page units per source px) · 0.82, 8, 240).
 */

export type TextAlign = "left" | "center" | "right";

export interface GrabLine extends OcrLine {
  align?: TextAlign;
}

const lumaOf = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

export function prepareOcrImage(img: Rgba): { img: Rgba; scale: number } {
  const n = img.width * img.height;
  const hist = new Uint32Array(256);
  for (let p = 0; p < n; p++) hist[Math.round(lumaOf(img.data, p * 4))]++;
  const pick = (q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= q * n) return v;
    }
    return 255;
  };
  const lo = pick(0.01);
  const hi = pick(0.99);
  const span = Math.max(1, hi - lo);
  const out = new Uint8ClampedArray(img.data.length);
  const stretch = span < 200;
  for (let i = 0; i < img.data.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = stretch ? ((img.data[i + c] - lo) * 255) / span : img.data[i + c];
    out[i + 3] = 255;
  }
  let res: Rgba = { width: img.width, height: img.height, data: out };
  let scale = 1;
  if (Math.max(img.width, img.height) < 1000) {
    scale = 2;
    res = lanczosResize(res, img.width * 2, img.height * 2);
  }
  return { img: res, scale };
}

export function mergeOcrBlocks(items: OcrLine[], opts: { minConfidence?: number } = {}): GrabLine[] {
  const min = opts.minConfidence ?? 35;
  const pieces = items
    .map((l) => ({ ...l, text: sanitizeOcrText(l.text) }))
    .filter((l) => l.text && l.confidence >= min && l.bbox.x1 > l.bbox.x0 && l.bbox.y1 > l.bbox.y0)
    .sort((a, b) => (a.bbox.y0 + a.bbox.y1) / 2 - (b.bbox.y0 + b.bbox.y1) / 2 || a.bbox.x0 - b.bbox.x0);
  // Batch 10 safety: a low-confidence fragment (e.g. "® |") is never merged into a readable line (or vice versa),
  // so it stays listed on its own, unticked, and is never converted.
  const lines: { parts: OcrLine[]; box: OcrBox; low: boolean }[] = [];
  for (const p of pieces) {
    const ph = p.bbox.y1 - p.bbox.y0;
    const low = isLowConfidence(p);
    const host = lines.find((l) => {
      if (l.low !== low) return false;
      const lh = l.box.y1 - l.box.y0;
      const ov = Math.min(l.box.y1, p.bbox.y1) - Math.max(l.box.y0, p.bbox.y0);
      const gap = Math.max(p.bbox.x0 - l.box.x1, l.box.x0 - p.bbox.x1);
      return ov >= 0.5 * Math.min(lh, ph) && gap <= 1.5 * Math.max(lh, ph);
    });
    if (host) {
      host.parts.push(p);
      host.box = { x0: Math.min(host.box.x0, p.bbox.x0), y0: Math.min(host.box.y0, p.bbox.y0), x1: Math.max(host.box.x1, p.bbox.x1), y1: Math.max(host.box.y1, p.bbox.y1) };
    } else lines.push({ parts: [p], box: { ...p.bbox }, low });
  }
  const merged: GrabLine[] = lines.map((l) => {
    const parts = [...l.parts].sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const area = parts.reduce((s, q) => s + (q.bbox.x1 - q.bbox.x0), 0) || 1;
    return {
      text: parts.map((q) => q.text).join(" "),
      confidence: parts.reduce((s, q) => s + q.confidence * (q.bbox.x1 - q.bbox.x0), 0) / area,
      bbox: l.box,
    };
  });
  merged.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  // Alignment from paragraph neighbours (vertical gap < 1.2 × line height).
  for (let i = 0; i < merged.length; i++) {
    const a = merged[i];
    const h = a.bbox.y1 - a.bbox.y0;
    const nb = merged.filter((b, j) => j !== i && Math.min(Math.abs(b.bbox.y0 - a.bbox.y1), Math.abs(a.bbox.y0 - b.bbox.y1)) < 1.2 * h);
    if (!nb.length) {
      a.align = "left";
      continue;
    }
    const tol = Math.max(2, h * 0.25);
    const same = (f: (b: OcrBox) => number) => nb.every((b) => Math.abs(f(b.bbox) - f(a.bbox)) <= tol);
    a.align = same((b) => b.x0) ? "left" : same((b) => (b.x0 + b.x1) / 2) ? "center" : same((b) => b.x1) ? "right" : "left";
  }
  return merged;
}

/**
 * Batch 30: drop OCR "text" that is really artwork (a dove, a handshake, a border read as junk glyphs), so Grab
 * Text never offers it and never erases it:
 * - any box over 45 % of the image with fewer than 8 letters / digits;
 * - symbol-heavy text (no letters / digits, or under 40 % of its characters) whose box is graphic-sized:
 *   taller than 2.2 × the median readable line, or over 6 % of the image;
 * - a low-confidence (< 50 %) fragment of ≤ 2 letters / digits covering over 3 % of the image.
 * Small low-confidence fragments (Batch 10's "® |") stay listed, unticked.
 */
export function dropGraphicFalsePositives<T extends OcrLine>(lines: T[], imgW: number, imgH: number): T[] {
  const area = Math.max(1, imgW * imgH);
  const stats = lines.map((l) => {
    const chars = l.text.replace(/\s+/g, "");
    const alnum = (l.text.match(/[\p{L}\p{N}]/gu) ?? []).length;
    const w = Math.max(0, l.bbox.x1 - l.bbox.x0);
    const h = Math.max(0, l.bbox.y1 - l.bbox.y0);
    return { l, alnum, ratio: alnum / Math.max(1, chars.length), h, share: (w * h) / area };
  });
  const readable = stats.filter((s) => s.alnum >= 2 && s.l.confidence >= 60).map((s) => s.h).sort((a, b) => a - b);
  const medianH = readable.length ? readable[readable.length >> 1] : 0;
  return stats
    .filter((s) => {
      if (s.share > 0.45 && s.alnum < 8) return false;
      if ((s.alnum === 0 || s.ratio < 0.4) && ((medianH > 0 && s.h > 2.2 * medianH) || s.share > 0.06)) return false;
      if (s.l.confidence < 50 && s.alnum <= 2 && s.share > 0.03) return false;
      return true;
    })
    .map((s) => s.l);
}

/** Batch 30: cloud text blocks (pixels of the uploaded copy) → Grab Text lines in source pixels (× k). */
export function cloudBlocksToLines(blocks: readonly { text: string; x: number; y: number; w: number; h: number; align?: "left" | "center" | "right"; confidence: number }[], k: number): GrabLine[] {
  return blocks
    .filter((b) => typeof b.text === "string" && b.text.trim() && [b.x, b.y, b.w, b.h].every((n) => Number.isFinite(n)) && b.w > 0 && b.h > 0)
    .map((b) => ({
      text: sanitizeOcrText(b.text),
      confidence: Number.isFinite(b.confidence) ? b.confidence : 90,
      bbox: { x0: b.x * k, y0: b.y * k, x1: (b.x + b.w) * k, y1: (b.y + b.h) * k },
      align: b.align ?? "left",
    }))
    .filter((l) => l.text)
    .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
}

/**
 * Batch 30: the convert plan of Grab Text from the reviewed list: ONLY ticked blocks become text layers and only
 * their glyphs go into the removal mask (an unticked box, e.g. one drawn around artwork, is never erased).
 * `k` maps the OCR image's pixels to `full`'s.
 */
export function planCheckedGrabText(el: ImageElement, full: Rgba, lines: readonly (OcrLine & { on: boolean; align?: "left" | "center" | "right" })[], k: number, fontFamily?: string) {
  const chosen = lines.filter((l) => l.on);
  const scaled = chosen.map((l) => ({ ...l, bbox: { x0: l.bbox.x0 * k, y0: l.bbox.y0 * k, x1: l.bbox.x1 * k, y1: l.bbox.y1 * k } }));
  const plan = planGrabTextLayers(el, full, scaled, fontFamily);
  return { ...plan, mask: buildTextRemovalMask(full, plan.boxes, 3) };
}

/** Otsu threshold of a luma histogram. */
export function otsu(values: number[]): number {
  const hist = new Float64Array(256);
  for (const v of values) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  const total = values.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr + 0.5;
}

export interface TextStyle {
  color: string;
  background: string;
  /** Ink pixel share of the box. */
  ink: number;
  /** Mean horizontal stroke run ÷ box height. */
  stroke: number;
  bold: boolean;
  fontWeight: 400 | 700;
  /** Ink is darker than the background. */
  darkOnLight: boolean;
  threshold: number;
}

const clampBox = (b: OcrBox, w: number, h: number) => ({
  x0: Math.max(0, Math.floor(b.x0)),
  y0: Math.max(0, Math.floor(b.y0)),
  x1: Math.min(w - 1, Math.ceil(b.x1) - 1),
  y1: Math.min(h - 1, Math.ceil(b.y1) - 1),
});

export function sampleTextStyle(img: Rgba, box: OcrBox): TextStyle {
  const { width: w, height: h, data } = img;
  const b = clampBox(box, w, h);
  const bh = Math.max(1, b.y1 - b.y0 + 1);
  // Ring just outside the box: the local background.
  const pad = Math.max(2, Math.round(bh * 0.2));
  let rr = 0;
  let rg = 0;
  let rb = 0;
  let rn = 0;
  for (let y = Math.max(0, b.y0 - pad); y <= Math.min(h - 1, b.y1 + pad); y++)
    for (let x = Math.max(0, b.x0 - pad); x <= Math.min(w - 1, b.x1 + pad); x++) {
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) continue;
      const i = (y * w + x) * 4;
      rr += data[i];
      rg += data[i + 1];
      rb += data[i + 2];
      rn++;
    }
  const lums: number[] = [];
  for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) lums.push(lumaOf(data, (y * w + x) * 4));
  const thr = otsu(lums);
  let lo = 0;
  let loN = 0;
  let hi = 0;
  let hiN = 0;
  for (const v of lums)
    if (v < thr) {
      lo += v;
      loN++;
    } else {
      hi += v;
      hiN++;
    }
  const ringL = rn ? 0.299 * (rr / rn) + 0.587 * (rg / rn) + 0.114 * (rb / rn) : loN > hiN ? lo / Math.max(1, loN) : hi / Math.max(1, hiN);
  const loM = loN ? lo / loN : 0;
  const hiM = hiN ? hi / hiN : 255;
  // Ink = the class farther from the surrounding background.
  const darkOnLight = Math.abs(loM - ringL) > Math.abs(hiM - ringL);
  const ink: { i: number; strength: number }[] = [];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgN = 0;
  let runs = 0;
  let runPx = 0;
  for (let y = b.y0; y <= b.y1; y++) {
    let run = 0;
    for (let x = b.x0; x <= b.x1 + 1; x++) {
      const inside = x <= b.x1;
      const i = (y * w + x) * 4;
      const v = inside ? lumaOf(data, i) : NaN;
      const isInk = inside && (darkOnLight ? v < thr : v >= thr);
      if (isInk) {
        ink.push({ i, strength: Math.abs(v - thr) });
        run++;
      } else {
        if (run) {
          runs++;
          runPx += run;
          run = 0;
        }
        if (inside) {
          bgR += data[i];
          bgG += data[i + 1];
          bgB += data[i + 2];
          bgN++;
        }
      }
    }
  }
  ink.sort((a, c) => c.strength - a.strength);
  const core = ink.slice(0, Math.max(1, Math.round(ink.length * 0.6)));
  let r = 0;
  let g = 0;
  let bl = 0;
  for (const p of core) {
    r += data[p.i];
    g += data[p.i + 1];
    bl += data[p.i + 2];
  }
  const cn = Math.max(1, core.length);
  const area = (b.x1 - b.x0 + 1) * bh;
  const stroke = runs ? runPx / runs / bh : 0;
  const bold = stroke > 0.13;
  const bgN1 = Math.max(1, bgN);
  return {
    color: ink.length ? toHex(r / cn, g / cn, bl / cn) : toHex(rr / Math.max(1, rn), rg / Math.max(1, rn), rb / Math.max(1, rn)),
    background: rn ? toHex(rr / rn, rg / rn, rb / rn) : toHex(bgR / bgN1, bgG / bgN1, bgB / bgN1),
    ink: ink.length / area,
    stroke,
    bold,
    fontWeight: bold ? 700 : 400,
    darkOnLight,
    threshold: thr,
  };
}

/** Glyph-aware removal mask: ink pixels inside each (padded) box, dilated `dilate` px and clipped to the padded box. */
export function buildTextRemovalMask(img: Rgba, boxes: OcrBox[], dilate = 3): Uint8Array {
  const { width: w, height: h, data } = img;
  const m = new Uint8Array(w * h);
  for (const box0 of boxes) {
    const bh = box0.y1 - box0.y0;
    const padB = Math.max(2, bh * 0.15);
    const box = clampBox({ x0: box0.x0 - padB, y0: box0.y0 - padB, x1: box0.x1 + padB, y1: box0.y1 + padB }, w, h);
    const st = sampleTextStyle(img, box0);
    const glyph = new Uint8Array(w * h);
    for (let y = box.y0; y <= box.y1; y++)
      for (let x = box.x0; x <= box.x1; x++) {
        const v = lumaOf(data, (y * w + x) * 4);
        // Anti-aliased edge pixels sit between the classes: a 35 % margin toward the background catches them.
        const edge = st.darkOnLight ? v < st.threshold + 0.35 * (255 - st.threshold) : v > st.threshold * 0.65;
        if (edge) glyph[y * w + x] = 1;
      }
    const r = Math.max(0, Math.round(dilate));
    for (let y = box.y0; y <= box.y1; y++)
      for (let x = box.x0; x <= box.x1; x++) {
        if (!glyph[y * w + x]) continue;
        for (let dy = -r; dy <= r; dy++)
          for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (dx * dx + dy * dy > r * r || xx < box.x0 || xx > box.x1 || yy < box.y0 || yy > box.y1) continue;
            m[yy * w + xx] = 1;
          }
      }
  }
  return m;
}

/** Calibrated font size (page px) for a line `boxH` source px tall. */
export function fontSizeFor(boxH: number, pagePerSource: number): number {
  return Math.min(240, Math.max(8, Math.round(boxH * pagePerSource * 0.82 * 10) / 10));
}

/**
 * Text layers for the chosen lines (source px of `img`, which is the natW × natH source), each at its
 * exact mapped box, rotated with the image, styled from the pixels.
 */
export function planGrabTextLayers(el: ImageElement, img: Rgba, lines: GrabLine[], fontFamily?: string): { texts: TextElement[]; boxes: OcrBox[] } {
  const natW = img.width;
  const natH = img.height;
  const pagePerSource = sourceRect(el, natW, natH).height / natH;
  const texts: TextElement[] = [];
  const boxes: OcrBox[] = [];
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
    const st = sampleTextStyle(img, line.bbox);
    const fontSize = fontSizeFor(line.bbox.y1 - line.bbox.y0, pagePerSource);
    const base = createText("textbox", 0, 0, text, fontFamily);
    // A little slack so the same words never wrap in the web font; the box centre stays exact.
    const width = Math.max(lw * 1.12, fontSize * 1.2);
    const height = Math.max(lh, Math.round(fontSize * base.lineHeight));
    const c = localToPage(el, lx + lw / 2, ly + lh / 2);
    const align = line.align ?? "left";
    // Keep the aligned edge where the pixels were (left: box left, right: box right).
    const shift = align === "left" ? (width - lw) / 2 : align === "right" ? -(width - lw) / 2 : 0;
    const rad = ((el.rotation || 0) * Math.PI) / 180;
    texts.push({
      ...base,
      name: "Grabbed text",
      html: escapeText(text),
      fontSize,
      fontWeight: st.fontWeight,
      color: st.color,
      align,
      width,
      height,
      x: c.x + shift * Math.cos(rad) - width / 2,
      y: c.y + shift * Math.sin(rad) - height / 2,
      rotation: el.rotation || 0,
    });
    boxes.push(line.bbox);
  }
  return { texts, boxes };
}
