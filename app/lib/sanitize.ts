/**
 * DOMPurify-based sanitizers for everything that enters the document as
 * markup: rich-text HTML in text elements and inline SVG (icons, logos).
 *
 * Two separate DOMPurify instances keep their hooks apart. On the server
 * (no DOM) HTML is reduced to text and SVG is rejected; the editor only
 * stores markup produced in the browser.
 */
import createDOMPurify, { type DOMPurify } from "dompurify";
import { stripXmlIllegal } from "./security";

const HTML_TAGS = ["b", "strong", "i", "em", "u", "s", "br", "div", "p", "span", "ul", "ol", "li"];
const HTML_STYLES = new Set(["font-weight", "font-style", "text-decoration", "color"]);
const SVG_STYLES = new Set([
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "opacity",
  "stop-color",
  "stop-opacity",
  "display",
]);

function filterStyle(value: string, allowed: Set<string>): string {
  return value
    .split(";")
    .map((d) => d.trim())
    .filter((d) => {
      const [prop, ...rest] = d.split(":");
      const v = rest.join(":").toLowerCase();
      return allowed.has(prop?.trim().toLowerCase() ?? "") && !/url\(|expression|javascript:|@import/.test(v);
    })
    .join("; ");
}

let htmlPurifier: DOMPurify | null = null;
let svgPurifier: DOMPurify | null = null;

function hasDom() {
  return typeof window !== "undefined" && typeof window.document !== "undefined";
}

function getHtmlPurifier(): DOMPurify {
  if (htmlPurifier) return htmlPurifier;
  const p = createDOMPurify(window);
  p.addHook("uponSanitizeAttribute", (_node, data) => {
    if (data.attrName === "style") {
      const kept = filterStyle(data.attrValue, HTML_STYLES);
      if (kept) data.attrValue = kept;
      else data.keepAttr = false;
    }
  });
  htmlPurifier = p;
  return p;
}

function getSvgPurifier(): DOMPurify {
  if (svgPurifier) return svgPurifier;
  const p = createDOMPurify(window);
  p.addHook("uponSanitizeAttribute", (_node, data) => {
    const name = data.attrName.toLowerCase();
    if (name === "style") {
      const kept = filterStyle(data.attrValue, SVG_STYLES);
      if (kept) data.attrValue = kept;
      else data.keepAttr = false;
    }
    // Only same-document references (gradients, <use href="#id">).
    if ((name === "href" || name === "xlink:href") && !data.attrValue.trim().startsWith("#")) data.keepAttr = false;
    if (/^on/.test(name)) data.keepAttr = false;
  });
  svgPurifier = p;
  return p;
}

/** Sanitize rich-text HTML: inline formatting, line blocks and lists only. */
export function sanitizeHtml(html: string): string {
  if (!hasDom()) return html.replace(/<[^>]*>/g, "");
  return getHtmlPurifier().sanitize(html, {
    ALLOWED_TAGS: HTML_TAGS,
    ALLOWED_ATTR: ["style"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

const renderCache = new Map<string, string>();

/**
 * Batch 16: rich text as it is put into the DOM (dangerouslySetInnerHTML /
 * contentEditable). Every ingress path already sanitizes; this re-check at the
 * sink means a path that forgets cannot become stored XSS. Cached, so renders
 * of unchanged text cost a map lookup. On the server (no DOM, built-in content
 * only) the markup is returned as is so hydration matches.
 */
export function renderSafeHtml(html: string): string {
  if (typeof html !== "string") return "";
  if (!hasDom()) return html;
  let out = renderCache.get(html);
  if (out === undefined) {
    out = sanitizeHtml(html);
    if (renderCache.size >= 1000) renderCache.delete(renderCache.keys().next().value!);
    renderCache.set(html, out);
  }
  return out;
}

/**
 * Sanitize an SVG document fragment. Returns the markup of a single root
 * <svg> or null when nothing usable remains.
 */
export function sanitizeSvg(markup: string): string | null {
  if (!hasDom() || !markup.trim()) return null;
  const clean = getSvgPurifier().sanitize(markup, {
    USE_PROFILES: { svg: true, svgFilters: false },
    FORBID_TAGS: ["foreignObject", "script", "style", "image", "a", "animate", "set", "animateMotion", "animateTransform"],
    FORBID_ATTR: ["class"],
    ALLOW_DATA_ATTR: false,
  });
  const tpl = document.createElement("template");
  tpl.innerHTML = clean;
  const svg = Array.from(tpl.content.childNodes).find((n) => n.nodeName.toLowerCase() === "svg") as Element | undefined;
  if (!svg) return null;
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return svg.outerHTML;
}

export function escapeText(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Plain text of a sanitized HTML fragment (lines joined by spaces). */
export function htmlToPlainText(html: string): string {
  if (!hasDom()) return html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "");
  const tpl = document.createElement("template");
  tpl.innerHTML = sanitizeHtml(html.replace(/<br\s*\/?>/gi, " ").replace(/<\/(div|p|li)>/gi, " </$1>"));
  return (tpl.content.textContent ?? "").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- exported SVG files (batch 4D)

const EXPORT_STYLES = new Set([
  ...SVG_STYLES,
  "color",
  "overflow",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "mix-blend-mode",
  "letter-spacing",
  "text-decoration",
  "white-space",
]);

let exportPurifier: DOMPurify | null = null;

function getExportPurifier(): DOMPurify {
  if (exportPurifier) return exportPurifier;
  const p = createDOMPurify(window);
  p.addHook("uponSanitizeAttribute", (_node, data) => {
    const name = data.attrName.toLowerCase();
    if (name === "style") {
      const kept = filterStyle(data.attrValue, EXPORT_STYLES);
      if (kept) data.attrValue = kept;
      else data.keepAttr = false;
    }
    // Same-document references and embedded raster images only: never remote URLs.
    if (name === "href" || name === "xlink:href") {
      const v = data.attrValue.trim();
      if (!(v.startsWith("#") || /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v))) data.keepAttr = false;
      else data.forceKeepAttr = true;
    }
    if (/^on/.test(name)) data.keepAttr = false;
  });
  exportPurifier = p;
  return p;
}

/**
 * Sanitize a generated SVG file (vector export): SVG elements, embedded
 * data:image rasters and internal references only. `fontCss` is inserted
 * afterwards as a <style> holding @font-face rules only.
 */
export function sanitizeExportSvg(markup: string, fontCss = ""): string | null {
  if (!hasDom()) return null;
  const frag = getExportPurifier().sanitize(markup, {
    USE_PROFILES: { svg: true, svgFilters: false },
    ADD_TAGS: ["image"],
    ADD_ATTR: ["xml:space", "preserveAspectRatio", "clipPathUnits", "href", "data-element"],
    FORBID_TAGS: ["foreignObject", "script", "style", "a", "animate", "set", "animateMotion", "animateTransform", "iframe"],
    FORBID_ATTR: ["class"],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  }) as unknown as DocumentFragment;
  const svg = Array.from(frag.childNodes).find((n) => n.nodeName.toLowerCase() === "svg") as SVGSVGElement | undefined;
  if (!svg) return null;
  // Only @font-face blocks with inlined data: fonts (built by lib/render from parsed faces).
  // (The quote is inside the lookahead: an optional quote before it would let `url("https:…` slip
  // through by backtracking, and wrongly rejected every quoted data URL.)
  const faces = (fontCss.match(/@font-face\s*\{[^{}]*\}/g) ?? []).filter(
    (f) => !/url\(\s*(?!["']?(?:data:font\/|data:application\/font|data:application\/octet-stream))/i.test(f) && !f.includes("<"),
  );
  if (faces.length) {
    const NS = "http://www.w3.org/2000/svg";
    const defs = svg.querySelector("defs") ?? svg.insertBefore(document.createElementNS(NS, "defs"), svg.firstChild);
    const style = document.createElementNS(NS, "style");
    style.textContent = faces.join("\n");
    defs.insertBefore(style, defs.firstChild);
  }
  // Batch 16: XMLSerializer keeps C0 control characters from text, which makes the .svg unparseable.
  let xml = stripXmlIllegal(new XMLSerializer().serializeToString(svg));
  if (!/^<svg[^>]*\sxmlns=/.test(xml)) xml = xml.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
  return xml;
}
