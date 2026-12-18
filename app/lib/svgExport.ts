"use client";

import type { EditorElement, ImageElement, Page } from "./schema";
import { croppedImageRect, isFullCrop } from "./imageFilters";
import { embeddedFontCss, mountPage, renderBackgroundToCanvas, renderElementToCanvas, toDataUrl } from "./render";
import { cssColorToHex, rasterPad } from "./exportFormats";
import { sanitizeExportSvg } from "./sanitize";

/**
 * Vector SVG export (batch 4D §4). The page is rendered off-screen by the
 * editor's own PageView (every element unrotated, for measurement), then
 * converted to plain SVG:
 *
 * - SVG-drawn elements (shapes, lines, icons, drawings, frames, photo grids,
 *   charts, table borders) are copied as nested <svg> elements.
 * - Text (text elements and table cells) becomes real <text> with one
 *   positioned <tspan> per word, measured from the browser's line layout,
 *   and the Google Fonts it uses are embedded as @font-face data URLs.
 * - Plain images become <image> with an embedded data URL, cropped and
 *   rounded with nested viewports / clip paths.
 * - Anything SVG cannot express faithfully (shadows, text effects, curved
 *   text, lists, colour adjustments, borders) is embedded as a 2× PNG of
 *   that element only, so the file still looks like the editor.
 *
 * Element rotation and opacity become a group transform / opacity. The
 * result is DOMPurify-sanitized (no scripts, no foreignObject, no remote URLs).
 */

const NS = "http://www.w3.org/2000/svg";

export interface SvgExportStats {
  vector: number;
  raster: number;
  texts: number;
}

type Ctx = { origin: DOMRect; doc: Document; stats: SvgExportStats; measure: CanvasRenderingContext2D };

const r2 = (n: number) => String(Math.round(n * 100) / 100);

function svgEl<K extends keyof SVGElementTagNameMap>(ctx: Ctx, tag: K, attrs: Record<string, string | number | undefined> = {}): SVGElementTagNameMap[K] {
  const e = ctx.doc.createElementNS(NS, tag) as SVGElementTagNameMap[K];
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) e.setAttribute(k, typeof v === "number" ? r2(v) : v);
  return e;
}

const isDefaultAdjust = (a: ImageElement["adjust"]) => Object.values(a).every((v) => v === 0);

/** Elements that are embedded as a PNG instead of converted to vectors. */
export function needsRaster(el: EditorElement): boolean {
  if (el.shadow && el.shadow.kind !== "none") return true;
  switch (el.type) {
    case "text":
      return el.effect.kind !== "none" || el.curve !== 0 || el.listType !== "none" || /<(ul|ol|li)\b/i.test(el.html);
    case "image":
      return !isDefaultAdjust(el.adjust) || el.filter !== "none" || el.borderWidth > 0;
    case "frame":
      return !!el.image && (!isDefaultAdjust(el.image.adjust) || el.image.filter !== "none");
    case "grid":
      return el.slots.some((s) => s && (!isDefaultAdjust(s.adjust) || s.filter !== "none"));
    default:
      return false;
  }
}

const transparent = (c: string) => !c || c === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(c.replace(/\s+/g, " ").replace(/, /g, ","));

// ---------------------------------------------------------------- text

function fontMetrics(ctx: Ctx, cs: CSSStyleDeclaration): { ascent: number; descent: number } {
  ctx.measure.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const m = ctx.measure.measureText("Hg");
  const size = parseFloat(cs.fontSize) || 16;
  const ascent = m.fontBoundingBoxAscent || size * 0.8;
  const descent = m.fontBoundingBoxDescent || size * 0.2;
  return { ascent, descent };
}

/** One <text> per visual line of a text node, one <tspan> per word, positioned from the live layout. */
function textNodeToSvg(ctx: Ctx, t: Text, out: SVGElement[]) {
  const parent = t.parentElement;
  if (!parent) return;
  const cs = getComputedStyle(parent);
  if (cs.visibility === "hidden" || cs.display === "none" || transparent(cs.color)) return;
  const data = t.data;
  const words = [...data.matchAll(/\S+/g)];
  if (!words.length) return;
  const { ascent, descent } = fontMetrics(ctx, cs);
  const upper = cs.textTransform === "uppercase";
  const lines: { y: number; spans: { x: number; text: string }[] }[] = [];
  for (const w of words) {
    const range = ctx.doc.createRange();
    range.setStart(t, w.index!);
    range.setEnd(t, w.index! + w[0].length);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
    if (!rects.length) continue;
    // A word the browser broke across lines: place each fragment where it is.
    let offset = 0;
    for (const rect of rects) {
      const x = rect.left - ctx.origin.left;
      const top = rect.top - ctx.origin.top;
      const baseline = top + (rect.height - (ascent + descent)) / 2 + ascent;
      const share = rects.length === 1 ? w[0].length : Math.max(1, Math.round((rect.width / rects.reduce((s, r) => s + r.width, 0)) * w[0].length));
      const text = w[0].slice(offset, rects.length === 1 ? undefined : offset + share);
      offset += share;
      const line = lines.find((l) => Math.abs(l.y - baseline) < 1);
      const span = { x, text: upper ? text.toUpperCase() : text };
      if (line) line.spans.push(span);
      else lines.push({ y: baseline, spans: [span] });
    }
  }
  const deco = [cs.textDecorationLine].filter((d) => d && d !== "none").join(" ");
  const ls = parseFloat(cs.letterSpacing);
  for (const line of lines) {
    const text = svgEl(ctx, "text", {
      y: line.y,
      "font-family": cs.fontFamily,
      "font-size": cs.fontSize,
      "font-weight": cs.fontWeight,
      "font-style": cs.fontStyle === "normal" ? undefined : cs.fontStyle,
      "letter-spacing": ls ? r2(ls) : undefined,
      "text-decoration": deco || undefined,
      fill: cs.color,
      "xml:space": "preserve",
    });
    for (const s of line.spans) {
      const span = svgEl(ctx, "tspan", { x: s.x });
      span.textContent = s.text;
      text.appendChild(span);
    }
    out.push(text);
    ctx.stats.texts++;
  }
}

// ---------------------------------------------------------------- generic DOM walk

/** Copy a rendered <svg> into the output at its on-page box. */
function cloneSvg(ctx: Ctx, src: SVGSVGElement): SVGSVGElement {
  const rect = src.getBoundingClientRect();
  const clone = src.cloneNode(true) as SVGSVGElement;
  const cs = getComputedStyle(src);
  clone.removeAttribute("class");
  clone.removeAttribute("role");
  clone.removeAttribute("aria-label");
  clone.removeAttribute("aria-hidden");
  clone.setAttribute("x", r2(rect.left - ctx.origin.left));
  clone.setAttribute("y", r2(rect.top - ctx.origin.top));
  clone.setAttribute("width", r2(rect.width));
  clone.setAttribute("height", r2(rect.height));
  if (cs.overflow === "visible") clone.setAttribute("overflow", "visible");
  // currentColor (icons) and the CSS stroke-width override for line icons.
  const style = [`color:${cs.color}`];
  if (src.parentElement?.hasAttribute("data-stroke")) clone.setAttribute("stroke-width", cs.strokeWidth.replace("px", ""));
  if (cs.fontFamily) style.push(`font-family:${cs.fontFamily}`);
  if (cs.mixBlendMode && cs.mixBlendMode !== "normal") style.push(`mix-blend-mode:${cs.mixBlendMode}`);
  clone.setAttribute("style", style.join(";"));
  return clone;
}

function walk(ctx: Ctx, node: Node, out: SVGElement[]) {
  if (node.nodeType === 3) return textNodeToSvg(ctx, node as Text, out);
  if (node.nodeType !== 1) return;
  const el = node as HTMLElement;
  if (el instanceof SVGSVGElement) {
    out.push(cloneSvg(ctx, el));
    ctx.stats.vector++;
    return;
  }
  const cs = getComputedStyle(el);
  if (cs.display === "none" || cs.visibility === "hidden") return;
  if (!transparent(cs.backgroundColor)) {
    const r = el.getBoundingClientRect();
    out.push(
      svgEl(ctx, "rect", {
        x: r.left - ctx.origin.left,
        y: r.top - ctx.origin.top,
        width: r.width,
        height: r.height,
        rx: parseFloat(cs.borderTopLeftRadius) || undefined,
        fill: cs.backgroundColor,
      }),
    );
  }
  el.childNodes.forEach((c) => walk(ctx, c, out));
}

// ---------------------------------------------------------------- images

async function imageToSvg(ctx: Ctx, el: ImageElement, idBase: string): Promise<SVGElement | null> {
  const href = await toDataUrl(new URL(el.src, location.href).href);
  if (!href) return null;
  const w = el.width;
  const h = el.height;
  const box = svgEl(ctx, "svg", { x: el.x, y: el.y, width: w, height: h, viewBox: `0 0 ${r2(w)} ${r2(h)}`, overflow: "hidden" });
  let host: SVGElement = box;
  if (el.cornerRadius > 0) {
    const defs = svgEl(ctx, "defs");
    const clip = svgEl(ctx, "clipPath", { id: `${idBase}-clip` });
    clip.appendChild(svgEl(ctx, "rect", { width: w, height: h, rx: Math.min(el.cornerRadius, Math.min(w, h) / 2) }));
    defs.appendChild(clip);
    box.appendChild(defs);
    host = svgEl(ctx, "g", { "clip-path": `url(#${idBase}-clip)` });
    box.appendChild(host);
  }
  if (el.flipX || el.flipY) {
    const g = svgEl(ctx, "g", { transform: `translate(${el.flipX ? r2(w) : 0} ${el.flipY ? r2(h) : 0}) scale(${el.flipX ? -1 : 1} ${el.flipY ? -1 : 1})` });
    host.appendChild(g);
    host = g;
  }
  const cropped = !isFullCrop(el.crop);
  const r = cropped ? croppedImageRect(el.crop, w, h) : { x: 0, y: 0, width: w, height: h };
  host.appendChild(
    svgEl(ctx, "image", {
      href,
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      preserveAspectRatio: cropped || el.fit === "fill" ? "none" : el.fit === "contain" ? "xMidYMid meet" : "xMidYMid slice",
    }),
  );
  ctx.stats.vector++;
  return box;
}

async function rasterToSvg(ctx: Ctx, el: EditorElement): Promise<SVGElement> {
  const pad = rasterPad(el);
  const canvas = await renderElementToCanvas(el, pad, 2);
  ctx.stats.raster++;
  return svgEl(ctx, "image", { href: canvas.toDataURL("image/png"), x: el.x - pad, y: el.y - pad, width: el.width + pad * 2, height: el.height + pad * 2, preserveAspectRatio: "none" });
}

// ---------------------------------------------------------------- page

export interface VectorSvgOptions {
  /** Leave out the page background. */
  transparent?: boolean;
  /** Output size multiplier (the viewBox stays in page units). */
  scale?: number;
}

export async function pageToVectorSvg(page: Page, width: number, height: number, opts: VectorSvgOptions = {}): Promise<{ svg: string; stats: SvgExportStats }> {
  const stats: SvgExportStats = { vector: 0, raster: 0, texts: 0 };
  // Measure an unrotated copy: the SVG applies rotation as a group transform.
  const flat: Page = { ...page, background: "transparent", elements: page.elements.map((e) => ({ ...e, rotation: 0, opacity: 1 }) as EditorElement) };
  const m = await mountPage(flat, width, height, { animTargets: true });
  const scale = opts.scale ?? 1;
  try {
    const ctx: Ctx = { origin: m.node.getBoundingClientRect(), doc: document, stats, measure: document.createElement("canvas").getContext("2d")! };
    const root = svgEl(ctx, "svg", { width: Math.round(width * scale), height: Math.round(height * scale), viewBox: `0 0 ${width} ${height}` });
    if (page.title) {
      const title = svgEl(ctx, "title");
      title.textContent = page.title;
      root.appendChild(title);
    }
    if (!opts.transparent && !transparent(page.background)) {
      if (cssColorToHex(page.background)) root.appendChild(svgEl(ctx, "rect", { width, height, fill: page.background }));
      else {
        // Gradients and other CSS backgrounds: embed the rendered background.
        const bg = await renderBackgroundToCanvas(page, width, height, 1);
        root.appendChild(svgEl(ctx, "image", { href: bg.toDataURL("image/png"), width, height, preserveAspectRatio: "none" }));
        stats.raster++;
      }
    }

    for (const [i, el] of page.elements.entries()) {
      const node = m.host.querySelector<HTMLElement>(`[data-anim-id="${CSS.escape(el.id)}"]`);
      const cx = el.x + el.width / 2;
      const cy = el.y + el.height / 2;
      const group = svgEl(ctx, "g", {
        "data-element": el.type,
        transform: el.rotation ? `rotate(${r2(el.rotation)} ${r2(cx)} ${r2(cy)})` : undefined,
      });
      const raster = needsRaster(el);
      // A PNG already carries the element's opacity (rendered with it).
      if (!raster && el.opacity < 1) group.setAttribute("opacity", r2(el.opacity));
      if (raster) group.appendChild(await rasterToSvg(ctx, el));
      else if (el.type === "image") {
        const img = await imageToSvg(ctx, el, `img${i}`);
        if (img) group.appendChild(img);
      } else if (node) {
        const parts: SVGElement[] = [];
        node.childNodes.forEach((c) => walk(ctx, c, parts));
        for (const p of parts) group.appendChild(p);
      }
      if (group.childNodes.length) root.appendChild(group);
    }

    // Embedded images inside copied SVG (frames, grids): inline remote sources.
    await Promise.all(
      Array.from(root.querySelectorAll("image")).map(async (im) => {
        const href = im.getAttribute("href") ?? im.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (!href || href.startsWith("data:")) return;
        const d = await toDataUrl(new URL(href, location.href).href);
        if (d) im.setAttribute("href", d);
        else im.remove();
      }),
    );
    // SVG data URLs (curated stock art, uploaded SVGs) are rasterized: the sanitizer keeps raster data only.
    await Promise.all(
      Array.from(root.querySelectorAll("image")).map(async (im) => {
        const href = im.getAttribute("href") ?? "";
        if (!href.startsWith("data:image/svg")) return;
        im.setAttribute("href", await svgDataToPng(href, Number(im.getAttribute("width")) || 512, Number(im.getAttribute("height")) || 512));
      }),
    );

    const fontCss = await embeddedFontCss([page]);
    const svg = sanitizeExportSvg(new XMLSerializer().serializeToString(root), fontCss);
    if (!svg) throw new Error("The page could not be converted to SVG.");
    return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`, stats };
  } finally {
    m.dispose();
  }
}

async function svgDataToPng(href: string, w: number, h: number): Promise<string> {
  const img = new Image();
  img.src = href;
  await img.decode().catch(() => undefined);
  const k = Math.min(2, Math.max(1, 1600 / Math.max(w, h)));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
