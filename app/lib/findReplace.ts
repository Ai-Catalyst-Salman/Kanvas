import type { EditorDocument, Page, TableElement, TextElement } from "./schema";
import { sanitizeHtml } from "./sanitize";
import { isCovered } from "./table";

/**
 * Find & Replace (batch 4D §1). Pure document functions: search text
 * elements (rich text, formatting kept), table cells and page notes on the
 * active page or on every page; replace one occurrence or all of them. The
 * store wraps each replace in one `editPages` call, i.e. one undo step.
 */

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
  /** "page" = the active page only. */
  scope: "page" | "all";
  /** Search page notes too. */
  notes: boolean;
}

export const DEFAULT_FIND: FindOptions = { matchCase: false, wholeWord: false, scope: "all", notes: true };

export type MatchTarget =
  | { kind: "text"; pageId: string; elementId: string }
  | { kind: "cell"; pageId: string; elementId: string; r: number; c: number }
  | { kind: "notes"; pageId: string };

export interface FindMatch {
  /** Stable while the document is unchanged: field key + occurrence. */
  key: string;
  target: MatchTarget;
  pageIndex: number;
  /** Occurrence index inside its field (0-based). */
  occurrence: number;
  start: number;
  end: number;
  /** Short context for the result list. */
  before: string;
  text: string;
  after: string;
  locked: boolean;
}

export const MAX_MATCHES = 2000;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Build the search pattern; null when the query is empty. */
export function findPattern(query: string, opts: Pick<FindOptions, "matchCase" | "wholeWord">): RegExp | null {
  if (!query) return null;
  const body = escapeRegex(query);
  const src = opts.wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body;
  return new RegExp(src, `gu${opts.matchCase ? "" : "i"}`);
}

// ---------------------------------------------------------------- rich text <-> flat text

const BLOCKS = new Set(["DIV", "P", "LI", "UL", "OL"]);

interface Segment {
  node: Text | null;
  /** Offset of this segment in the flat string. */
  at: number;
  length: number;
}

/** Flatten an HTML fragment into text; <br> and block boundaries become "\n" (not matchable as text). */
function flatten(root: Node): { text: string; segs: Segment[] } {
  let text = "";
  const segs: Segment[] = [];
  const brk = () => {
    if (text && !text.endsWith("\n")) {
      segs.push({ node: null, at: text.length, length: 1 });
      text += "\n";
    }
  };
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = (n as Text).data;
      if (t) {
        segs.push({ node: n as Text, at: text.length, length: t.length });
        text += t;
      }
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = (n as Element).tagName;
    if (tag === "BR") return brk();
    const block = BLOCKS.has(tag);
    if (block) brk();
    n.childNodes.forEach(walk);
    if (block) brk();
  };
  root.childNodes.forEach(walk);
  return { text, segs };
}

function parseFragment(html: string): HTMLTemplateElement {
  const tpl = document.createElement("template");
  tpl.innerHTML = sanitizeHtml(html);
  return tpl;
}

/** Plain searchable text of a text element (line breaks as "\n"). */
export function richTextOf(html: string): string {
  if (typeof document === "undefined") return html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "");
  return flatten(parseFragment(html).content).text;
}

function rangesOf(text: string, re: RegExp): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    // Never match across a line break that is markup (<br>, blocks).
    if (!m[0].includes("\n")) out.push({ start: m.index, end: m.index + m[0].length });
    if (out.length >= MAX_MATCHES) break;
  }
  return out;
}

/**
 * Replace matches inside rich-text HTML, keeping the formatting of the text
 * where each match starts. `only` limits the edit to one occurrence.
 */
export function replaceInHtml(html: string, re: RegExp, replacement: string, only?: number): { html: string; count: number } {
  const tpl = parseFragment(html);
  const { text, segs } = flatten(tpl.content);
  let hits = rangesOf(text, re);
  if (only !== undefined) hits = hits[only] ? [hits[only]] : [];
  if (!hits.length) return { html, count: 0 };
  const textSegs = segs.filter((s): s is Segment & { node: Text } => s.node !== null);
  // Work from the end so earlier offsets stay valid.
  for (const h of [...hits].reverse()) {
    let first = true;
    for (const s of textSegs) {
      const a = Math.max(h.start, s.at);
      const b = Math.min(h.end, s.at + s.length);
      if (a >= b) continue;
      const local = a - s.at;
      const data = s.node.data;
      s.node.data = data.slice(0, local) + (first ? replacement : "") + data.slice(b - s.at);
      first = false;
    }
    // Keep segment offsets consistent for the next (earlier) hit: rebuild lengths.
    let at = 0;
    for (const s of segs) {
      s.at = at;
      s.length = s.node ? s.node.data.length : 1;
      at += s.length;
    }
  }
  return { html: sanitizeHtml(tpl.innerHTML), count: hits.length };
}

function replaceInPlain(text: string, re: RegExp, replacement: string, only?: number): { text: string; count: number } {
  let hits = rangesOf(text, re);
  if (only !== undefined) hits = hits[only] ? [hits[only]] : [];
  let out = text;
  for (const h of [...hits].reverse()) out = out.slice(0, h.start) + replacement + out.slice(h.end);
  return { text: out, count: hits.length };
}

// ---------------------------------------------------------------- search

function context(text: string, start: number, end: number) {
  const before = text.slice(Math.max(0, start - 24), start).replace(/\s+/g, " ");
  const after = text.slice(end, end + 24).replace(/\s+/g, " ");
  return { before: (start > 24 ? "…" : "") + before, text: text.slice(start, end), after: after + (end + 24 < text.length ? "…" : "") };
}

function pagesInScope(doc: EditorDocument, opts: Pick<FindOptions, "scope">, activePageId: string): { page: Page; index: number }[] {
  const all = doc.pages.map((page, index) => ({ page, index }));
  return opts.scope === "all" ? all : all.filter((p) => p.page.id === activePageId);
}

/** Every match in document order: page by page, elements in layer order, then that page's notes. */
export function findMatches(doc: EditorDocument, query: string, opts: FindOptions, activePageId: string): FindMatch[] {
  const re = findPattern(query, opts);
  if (!re) return [];
  const out: FindMatch[] = [];
  const push = (target: MatchTarget, pageIndex: number, field: string, text: string, locked: boolean) => {
    rangesOf(text, re).forEach((h, occurrence) => {
      if (out.length < MAX_MATCHES) out.push({ key: `${field}#${occurrence}`, target, pageIndex, occurrence, ...h, ...context(text, h.start, h.end), locked });
    });
  };
  for (const { page, index } of pagesInScope(doc, opts, activePageId)) {
    for (const el of page.elements) {
      if (el.type === "text") push({ kind: "text", pageId: page.id, elementId: el.id }, index, `t:${el.id}`, richTextOf(el.html), el.locked);
      else if (el.type === "table")
        el.cells.forEach((row, r) =>
          row.forEach((cell, c) => {
            if (cell.text && !isCovered(el, r, c)) push({ kind: "cell", pageId: page.id, elementId: el.id, r, c }, index, `c:${el.id}:${r}:${c}`, cell.text, el.locked);
          }),
        );
    }
    if (opts.notes && page.notes) push({ kind: "notes", pageId: page.id }, index, `n:${page.id}`, page.notes, false);
  }
  return out;
}

// ---------------------------------------------------------------- replace

function replaceInPage(page: Page, re: RegExp, replacement: string, only?: { target: MatchTarget; occurrence: number }): { page: Page; count: number; skipped: number } {
  let count = 0;
  let skipped = 0;
  const wants = (t: MatchTarget) => {
    if (!only) return true;
    const o = only.target;
    if (o.kind !== t.kind) return false;
    if (o.kind === "notes") return true;
    if (o.kind === "text" && t.kind === "text") return o.elementId === t.elementId;
    return o.kind === "cell" && t.kind === "cell" && o.elementId === t.elementId && o.r === t.r && o.c === t.c;
  };
  const occ = only?.occurrence;
  const elements = page.elements.map((el) => {
    if (el.type === "text") {
      if (!wants({ kind: "text", pageId: page.id, elementId: el.id })) return el;
      const r = replaceInHtml(el.html, re, replacement, occ);
      if (!r.count) return el;
      if (el.locked) {
        skipped += r.count;
        return el;
      }
      count += r.count;
      return { ...el, html: r.html } as TextElement;
    }
    if (el.type === "table") {
      let changed = false;
      let local = 0;
      const cells = el.cells.map((row, r) =>
        row.map((cell, c) => {
          if (!cell.text || isCovered(el, r, c) || !wants({ kind: "cell", pageId: page.id, elementId: el.id, r, c })) return cell;
          const res = replaceInPlain(cell.text, re, replacement, occ);
          if (!res.count) return cell;
          local += res.count;
          if (el.locked) return cell;
          changed = true;
          return { ...cell, text: res.text.slice(0, 5000) };
        }),
      );
      if (el.locked) skipped += local;
      else count += local;
      return changed ? ({ ...el, cells } as TableElement) : el;
    }
    return el;
  });
  let notes = page.notes;
  if (wants({ kind: "notes", pageId: page.id }) && notes) {
    const res = replaceInPlain(notes, re, replacement, occ);
    notes = res.text;
    count += res.count;
  }
  if (!count) return { page, count, skipped };
  return { page: { ...page, elements, notes }, count, skipped };
}

export interface ReplaceResult {
  /** New pages array, or null when nothing changed. */
  pages: Page[] | null;
  count: number;
  /** Matches left alone because their element is locked. */
  skipped: number;
}

/** Replace every match in scope. */
export function replaceAll(doc: EditorDocument, query: string, replacement: string, opts: FindOptions, activePageId: string): ReplaceResult {
  const re = findPattern(query, opts);
  if (!re) return { pages: null, count: 0, skipped: 0 };
  let count = 0;
  let skipped = 0;
  const inScope = new Set(pagesInScope(doc, opts, activePageId).map((p) => p.page.id));
  const pages = doc.pages.map((p) => {
    if (!inScope.has(p.id)) return p;
    const r = replaceInPage(opts.notes ? p : { ...p, notes: "" }, re, replacement);
    count += r.count;
    skipped += r.skipped;
    return r.count ? (opts.notes ? r.page : { ...r.page, notes: p.notes }) : p;
  });
  return { pages: count ? pages : null, count, skipped };
}

/** Replace one match (as returned by findMatches on the same document). */
export function replaceMatch(doc: EditorDocument, match: FindMatch, query: string, replacement: string, opts: FindOptions): ReplaceResult {
  const re = findPattern(query, opts);
  if (!re || match.locked) return { pages: null, count: 0, skipped: match.locked ? 1 : 0 };
  let count = 0;
  const pages = doc.pages.map((p) => {
    if (p.id !== match.target.pageId) return p;
    const r = replaceInPage(p, re, replacement, { target: match.target, occurrence: match.occurrence });
    count += r.count;
    return r.page;
  });
  return { pages: count ? pages : null, count, skipped: 0 };
}

/** DOM ranges for flat-text offsets inside a rendered rich-text node (on-canvas highlights). */
export function rangesInNode(root: Node, hits: { start: number; end: number }[]): Range[] {
  const { segs } = flatten(root);
  const textSegs = segs.filter((s): s is Segment & { node: Text } => s.node !== null);
  const locate = (pos: number, end: boolean): [Text, number] | null => {
    for (const s of textSegs) if (end ? pos > s.at && pos <= s.at + s.length : pos >= s.at && pos < s.at + s.length) return [s.node, pos - s.at];
    return null;
  };
  const out: Range[] = [];
  for (const h of hits) {
    const a = locate(h.start, false);
    const b = locate(h.end, true);
    if (!a || !b) continue;
    const r = document.createRange();
    r.setStart(a[0], a[1]);
    r.setEnd(b[0], b[1]);
    out.push(r);
  }
  return out;
}
