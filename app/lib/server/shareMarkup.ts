/**
 * Batch 19: server-side markup scrub for the public share proxy.
 *
 * lib/sanitize (DOMPurify) needs a DOM, which the server doesn't have (there it
 * flattens rich text and drops SVG). The proxy keeps the design's formatting,
 * so it uses these strict allow-list tokenizers instead: unknown tags are
 * dropped (their text kept), script-like containers are dropped with their
 * content, attributes are allow-listed, and any value that could carry script
 * (`javascript:`, `data:`, entities, `url(` other than `url(#id)`, event
 * handlers, external `href`) is removed. The browser runs DOMPurify again
 * (lib/io parseDocument) before anything is rendered: two independent layers.
 */

const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|template|noscript|textarea|title|xmp|noembed|noframes|plaintext|math|foreignobject|svg)\b[\s\S]*?<\/\1\s*>/gi;
const DROP_WITH_CONTENT_SVG = /<(script|style|iframe|object|embed|template|noscript|foreignobject|math|audio|video|canvas|animate|animatemotion|animatetransform|set|discard|handler|listener)\b[\s\S]*?<\/\1\s*>/gi;
/** Comments, CDATA, processing instructions and doctypes. */
const META = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<![^>]*>/g;
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9:-]*)((?:\s+[^\s<>"'=/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`=]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s<>"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+)))?/g;

const HTML_TAGS = new Set(["b", "strong", "i", "em", "u", "s", "br", "div", "p", "span", "ul", "ol", "li"]);
const HTML_STYLES = new Set(["font-weight", "font-style", "text-decoration", "color"]);
const SVG_TAGS = new Set(
  [
    "svg", "g", "path", "circle", "ellipse", "line", "polyline", "polygon", "rect", "text", "tspan", "textpath", "defs", "lineargradient", "radialgradient",
    "stop", "clippath", "mask", "pattern", "use", "symbol", "desc", "marker", "filter", "fegaussianblur", "feoffset", "feblend", "fecolormatrix",
    "fecomposite", "feflood", "femerge", "femergenode", "fedropshadow", "femorphology", "image",
  ],
);
const SVG_STYLES = new Set(["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity", "stop-color", "stop-opacity", "display"]);

const escText = (s: string) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => s.replace(/&(?![a-zA-Z]{2,8};|#\d{1,7};|#x[0-9a-fA-F]{1,6};)/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A value that could smuggle script or an external fetch (compared without whitespace / control characters). */
export function dangerousValue(v: string): boolean {
  const flat = v.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, "").toLowerCase();
  if (/javascript:|vbscript:|data:|expression\(|@import|behavior:|-moz-binding|<|>|\\|&/.test(flat)) return true;
  // url(...) is only allowed as a same-document reference: url(#id)
  return /url\((?!['"]?#)/.test(flat);
}

function cleanStyle(value: string, allowed: Set<string>): string {
  return value
    .split(";")
    .map((d) => d.trim())
    .filter((d) => {
      const i = d.indexOf(":");
      if (i <= 0) return false;
      const prop = d.slice(0, i).trim().toLowerCase();
      return allowed.has(prop) && !dangerousValue(d.slice(i + 1));
    })
    .join("; ");
}

function scrub(markup: string, opts: { tags: Set<string>; svg: boolean }): string {
  let s = String(markup ?? "").replace(META, "");
  // Repeat: nested / overlapping containers.
  for (let i = 0; i < 4; i++) {
    const t = s.replace(opts.svg ? DROP_WITH_CONTENT_SVG : DROP_WITH_CONTENT, "");
    if (t === s) break;
    s = t;
  }
  let out = "";
  let at = 0;
  for (const m of s.matchAll(TAG)) {
    out += escText(s.slice(at, m.index));
    at = m.index! + m[0].length;
    const closing = m[1] === "/";
    // Allow-list checks are case-insensitive; SVG output keeps the original case (viewBox, linearGradient…).
    const name = opts.svg ? m[2] : m[2].toLowerCase();
    if (!opts.tags.has(m[2].toLowerCase())) continue;
    if (closing) {
      out += `</${name}>`;
      continue;
    }
    let attrs = "";
    for (const a of (m[3] ?? "").matchAll(ATTR)) {
      const an = a[1].toLowerCase();
      const raw = a[1];
      const av = a[2] ?? a[3] ?? a[4] ?? "";
      if (an.startsWith("on") || (an.includes(":") && !an.startsWith("xlink:") && an !== "xml:space" && !an.startsWith("xmlns"))) continue;
      if (!opts.svg) {
        if (an !== "style") continue;
        const kept = cleanStyle(av, HTML_STYLES);
        if (kept) attrs += ` style="${escAttr(kept)}"`;
        continue;
      }
      if (an === "style") {
        const kept = cleanStyle(av, SVG_STYLES);
        if (kept) attrs += ` style="${escAttr(kept)}"`;
        continue;
      }
      if (an === "href" || an === "xlink:href") {
        if (av.trim().startsWith("#") && /^#[\w.:-]{1,200}$/.test(av.trim())) attrs += ` ${an}="${escAttr(av.trim())}"`;
        continue;
      }
      if (an.startsWith("xmlns")) {
        if (/^https?:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink|XML\/1998\/namespace)$/.test(av)) attrs += ` ${an}="${av}"`;
        continue;
      }
      if (!/^[a-z][a-z0-9:-]{0,40}$/.test(an) || dangerousValue(av)) continue;
      attrs += ` ${raw}="${escAttr(av)}"`;
    }
    out += `<${name}${attrs}${m[4] === "/" ? " /" : ""}>`;
  }
  out += escText(s.slice(at));
  return out;
}

/** Rich text of a text element / shape label: the editor's tag and style allow-list. */
export const scrubRichText = (html: string) => scrub(html, { tags: HTML_TAGS, svg: false });

/** Inline SVG: allow-listed elements and attributes; null when no <svg> root survives. */
export function scrubSvg(markup: string): string | null {
  const out = scrub(markup, { tags: SVG_TAGS, svg: true }).trim();
  return /^<svg[\s>]/.test(out) && /<\/svg>$/.test(out) ? out : null;
}
