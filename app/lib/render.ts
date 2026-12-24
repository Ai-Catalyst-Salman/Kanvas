"use client";

import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { PageView } from "@/components/editor/PageView";
import type { EditorElement, Page } from "./schema";
import { cssUrl, ensureFontsKnown, findFont, loadDocumentFonts, textFacesOf } from "./fonts";
import { codePointsOf, inlineFaceUrls, parseFontFaces, selectFaces, type FaceUse } from "./fontEmbed";
import { customFontCss, customFonts, findCustomFont } from "./customFonts";
import { htmlToPlainText } from "./sanitize";

/**
 * Client-side render-to-canvas pipeline (parity spec batch 4 §5.3).
 *
 * A page is rendered by the very same React tree the editor uses (PageView),
 * mounted off-screen, then serialized into an SVG <foreignObject> together
 * with the app stylesheet, the Google Font faces the page needs (as data
 * URLs) and every image source (as data URLs). Drawing that SVG to a canvas
 * reproduces text effects/curves, clipPath frames, crops, flips, CSS filters,
 * gradients and draw paths exactly as they look in the editor.
 */

// Canvas limits and safeScale live in imageQuality.ts (the Download dialog needs them without loading the renderer).
export { MAX_CANVAS_PIXELS, safeScale } from "./imageQuality";
import { safeScale } from "./imageQuality";

export interface RenderOptions {
  /** Output pixels per page unit. */
  scale?: number;
  /** Drop the page background (PNG transparency). */
  transparent?: boolean;
  /** Paint this colour under everything (JPEG has no alpha). */
  matte?: string;
}

// ---------------------------------------------------------------- resources

const dataUrlCache = new Map<string, Promise<string | null>>();

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Fetch any same-origin / CORS-enabled URL as a data URL (cached). Null if it cannot be read. */
export function toDataUrl(url: string): Promise<string | null> {
  if (url.startsWith("data:")) return Promise.resolve(url);
  let p = dataUrlCache.get(url);
  if (!p) {
    p = fetch(url, { mode: "cors", credentials: "same-origin" })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? blobToDataUrl(b) : null))
      .catch(() => null);
    dataUrlCache.set(url, p);
  }
  return p;
}

let appCssCache: string | null = null;

/** The app's own stylesheet text (cross-origin sheets such as Google Fonts are skipped). */
function appCss(): string {
  if (appCssCache !== null) return appCssCache;
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.href && !sheet.href.startsWith(location.origin)) continue;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const r of Array.from(rules)) if (!(r instanceof CSSFontFaceRule)) parts.push(r.cssText);
  }
  appCssCache = parts.join("\n");
  return appCssCache;
}

const fontCssCache = new Map<string, Promise<string>>();

/** @font-face rules (with inlined font files) for the faces used by text on these pages. */
export async function embeddedFontCss(pages: Page[]): Promise<string> {
  // Batch 4E-3: families from the extended catalogue need the manifest to resolve.
  await ensureFontsKnown(pages);
  const byFamily = new Map<string, { uses: FaceUse[]; text: string }>();
  for (const p of pages)
    for (const e of p.elements)
      // Batch 6S: text typed inside shapes (and line labels) embeds its face too.
      for (const t of textFacesOf(e)) {
        const def = findFont(t.fontFamily);
        if (!def) continue;
        const entry = byFamily.get(def.family) ?? { uses: [], text: "" };
        entry.uses.push({ weight: t.fontWeight, italic: t.italic });
        // Rich text can carry bold spans: include the bold face too.
        if (/<(b|strong)\b|font-weight/i.test(t.html)) entry.uses.push({ weight: 700, italic: t.italic });
        const plain = htmlToPlainText(t.html);
        entry.text += t.uppercase ? plain + plain.toUpperCase() : plain;
        byFamily.set(def.family, entry);
      }
  const blocks: string[] = [];
  for (const [family, { uses, text }] of byFamily) {
    const def = findFont(family)!;
    const url = cssUrl(def);
    let cssP = fontCssCache.get(url);
    if (!cssP) {
      cssP = fetch(url)
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => "");
      fontCssCache.set(url, cssP);
      // Batch 7F: a failed fetch (offline, 5xx) is not remembered, so the next export retries instead of silently using a system font.
      const mine = cssP;
      void mine.then((css) => css || (fontCssCache.get(url) === mine && fontCssCache.delete(url)));
    }
    const faces = selectFaces(parseFontFaces(await cssP), uses, codePointsOf(text + " "));
    const urls = new Map<string, string>();
    await Promise.all(
      faces.flatMap((f) =>
        f.urls.map(async (u) => {
          const d = await toDataUrl(u);
          if (d) urls.set(u, d);
        }),
      ),
    );
    for (const f of faces) blocks.push(inlineFaceUrls(f, urls));
  }
  // Batch 4E-2: uploaded fonts are already data URLs; embed the ones in use.
  const custom = new Set<string>();
  for (const p of pages)
    for (const e of p.elements)
      for (const t of textFacesOf(e)) {
        const f = findFont(t.fontFamily) ? undefined : findCustomFont(t.fontFamily);
        if (f) custom.add(f.family.toLowerCase());
      }
  for (const f of customFonts()) if (custom.has(f.family.toLowerCase())) blocks.push(customFontCss(f));
  return blocks.filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- mount + serialize

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

async function waitForImages(root: HTMLElement) {
  await Promise.all(
    Array.from(root.querySelectorAll("img")).map((img) =>
      img.complete ? img.decode().catch(() => {}) : new Promise<void>((r) => ((img.onload = () => r()), (img.onerror = () => r()))),
    ),
  );
}

export async function inlineImages(root: Element) {
  const jobs: Promise<void>[] = [];
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const src = img.getAttribute("src");
    if (src && !src.startsWith("data:"))
      jobs.push(
        toDataUrl(new URL(src, location.href).href).then((d) => {
          if (d) img.setAttribute("src", d);
          else img.removeAttribute("src");
        }),
      );
    img.removeAttribute("srcset");
  }
  for (const im of Array.from(root.querySelectorAll("image"))) {
    const href = im.getAttribute("href") ?? im.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    if (href && !href.startsWith("data:"))
      jobs.push(
        toDataUrl(new URL(href, location.href).href).then((d) => {
          if (d) im.setAttribute("href", d);
          else im.removeAttribute("href");
        }),
      );
  }
  await Promise.all(jobs);
}

export interface MountedPage {
  host: HTMLDivElement;
  /** The rendered page node (PageView root). */
  node: HTMLElement;
  dispose: () => void;
}

/**
 * Render a page off-screen with the editor's own PageView and wait until
 * fonts and images are ready. `animTargets` tags element wrappers with
 * data-anim-id (GIF frames, vector SVG measurement).
 */
export async function mountPage(page: Page, width: number, height: number, opts: { animTargets?: boolean } = {}): Promise<MountedPage> {
  // Fonts first, so curved text measures with the real face on its first render.
  await loadDocumentFonts([page]);
  if ("fonts" in document) await document.fonts.ready;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:${-(width + 4000)}px;top:0;width:${width}px;height:${height}px;pointer-events:none;contain:layout paint;`;
  document.body.appendChild(host);
  const root = createRoot(host);
  const dispose = () => {
    root.unmount();
    host.remove();
  };
  try {
    flushSync(() => root.render(createElement(PageView, { page, width, height, animTargets: opts.animTargets })));
    await waitForImages(host);
    await nextFrame();
    await nextFrame();
  } catch (e) {
    dispose();
    throw e;
  }
  return { host, node: host.firstElementChild as HTMLElement, dispose };
}

/** Serialize an already-cloned, image-inlined page node into a foreignObject SVG. */
export function serializeClone(clone: HTMLElement, width: number, height: number, scale: number, fontCss: string): string {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  wrapper.setAttribute("style", `width:${width}px;height:${height}px;overflow:hidden;font-family:system-ui,sans-serif;line-height:1.5;-webkit-text-size-adjust:100%;`);
  const style = document.createElement("style");
  style.textContent = `${fontCss}\n${appCss()}`;
  wrapper.appendChild(style);
  wrapper.appendChild(clone);
  const body = new XMLSerializer().serializeToString(wrapper);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}" viewBox="0 0 ${width} ${height}">` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">${body}</foreignObject></svg>`
  );
}

/** Render a page off-screen and serialize it as a self-contained SVG string. */
export async function pageToSvg(page: Page, width: number, height: number, opts: RenderOptions = {}): Promise<string> {
  const scale = opts.scale ?? 1;
  const shown: Page = opts.transparent ? { ...page, background: "transparent" } : page;
  const m = await mountPage(shown, width, height);
  try {
    const clone = m.node.cloneNode(true) as HTMLElement;
    const [fontCss] = await Promise.all([embeddedFontCss([shown]), inlineImages(clone)]);
    return serializeClone(clone, width, height, scale, fontCss);
  } finally {
    m.dispose();
  }
}

export function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "sync";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The page could not be rasterized."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Render one page to a canvas at `scale` output pixels per page unit. */
export async function renderPageToCanvas(page: Page, width: number, height: number, opts: RenderOptions = {}): Promise<HTMLCanvasElement> {
  const scale = safeScale(width, height, opts.scale ?? 1);
  const svg = await pageToSvg(page, width, height, { ...opts, scale });
  const img = await loadSvgImage(svg);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d")!;
  if (opts.matte) {
    ctx.fillStyle = opts.matte;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function canvasToBytes(canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg", quality?: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject) : reject(new Error("Canvas encoding failed."))),
      type,
      quality,
    ),
  );
}

/** One element, unrotated, on a transparent canvas padded by `pad` units (PPTX pictures). */
export async function renderElementToCanvas(el: EditorElement, pad: number, scale = 2): Promise<HTMLCanvasElement> {
  const w = Math.ceil(el.width + pad * 2);
  const h = Math.ceil(el.height + pad * 2);
  const page: Page = { id: "export-element", title: "", background: "transparent", notes: "", guides: [], comments: [], elements: [{ ...el, x: pad, y: pad, rotation: 0, locked: false } as EditorElement] };
  return renderPageToCanvas(page, w, h, { scale });
}

/**
 * Batch 8: Download selection. A tight canvas around just the selected element(s), at `scale`
 * (never a small picture on a full-size blank page). One element is drawn unrotated at exactly
 * width × height × scale; several keep their rotation inside their joint bounds.
 */
export async function renderSelectionToCanvas(els: EditorElement[], scale = 2): Promise<HTMLCanvasElement> {
  const { selectionPage } = await import("./exportFormats");
  const sel = selectionPage(els);
  if (!sel) throw new Error("Nothing selected.");
  return renderPageToCanvas(sel.page, sel.width, sel.height, { scale });
}

/** A page's background alone (for slide backgrounds that are not a plain colour). */
export function renderBackgroundToCanvas(page: Page, width: number, height: number, scale = 1): Promise<HTMLCanvasElement> {
  return renderPageToCanvas({ ...page, elements: [] }, width, height, { scale });
}
