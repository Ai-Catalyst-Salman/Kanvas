"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ChevronRight, Replace, Search, X } from "lucide-react";
import { useEditor } from "@/store/editor";
import { DEFAULT_FIND, findMatches, rangesInNode, type FindMatch, type FindOptions } from "@/lib/findReplace";
import { replaceAllInDocument, replaceOneMatch, revealMatch } from "./findActions";
import { cx } from "./ui";

/**
 * Find & Replace bar (batch 4D §1). A compact card pinned to the top-right of
 * the canvas area: it never covers the left panel or the page strip and
 * leaves the canvas interactive. Ctrl+F focuses Find, Ctrl+H opens Replace.
 * Enter / Shift+Enter step through matches; Esc closes. Matches in text
 * elements on the visible page are painted with the CSS Custom Highlight API.
 */

const HL_ALL = "easel-find";
const HL_CURRENT = "easel-find-current";

type HighlightRegistry = { set(name: string, h: unknown): void; delete(name: string): void };
const highlights = (): HighlightRegistry | null =>
  typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined" ? (CSS as unknown as { highlights: HighlightRegistry }).highlights : null;

function clearHighlights() {
  const reg = highlights();
  reg?.delete(HL_ALL);
  reg?.delete(HL_CURRENT);
}

function Toggle({ label, short, pressed, onClick }: { label: string; short: string; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={cx("h-7 min-w-7 rounded px-1.5 text-xs font-semibold", pressed ? "bg-violet-100 text-violet-800 ring-1 ring-violet-300" : "text-neutral-600 hover:bg-neutral-100")}
    >
      {short}
    </button>
  );
}

export function FindReplaceBar() {
  const ui = useEditor((s) => s.find);
  if (!ui.open) return null;
  return <FindReplaceCard mode={ui.mode} focus={ui.focus} field={ui.field} />;
}

function FindReplaceCard({ mode, focus, field }: { mode: "find" | "replace"; focus: number; field: "find" | "replace" }) {
  const doc = useEditor((s) => s.doc);
  const activePageId = useEditor((s) => s.activePageId);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [opts, setOpts] = useState<FindOptions>(DEFAULT_FIND);
  // The replace row follows the user's toggle, but Ctrl+H (a newer focus request in replace mode) always shows it.
  const [replaceToggle, setReplaceToggle] = useState({ open: mode === "replace", at: focus });
  const showReplace = mode === "replace" && focus > replaceToggle.at ? true : replaceToggle.open;
  const setShowReplace = (fn: (v: boolean) => boolean) => setReplaceToggle({ open: fn(showReplace), at: focus });
  const [current, setCurrent] = useState(0);
  /** Whether the current match has been shown yet (the first Enter reveals it, later ones step). */
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => findMatches(doc, query, opts, activePageId), [doc, query, opts, activePageId]);
  const idx = matches.length ? Math.min(current, matches.length - 1) : -1;
  const match: FindMatch | null = idx >= 0 ? matches[idx] : null;

  // Ctrl+F / Ctrl+H (re)focus: Replace mode focuses the replace field once there is a query.
  useEffect(() => {
    const target = field === "replace" && findRef.current?.value ? replaceRef.current : findRef.current;
    target?.focus();
    target?.select();
  }, [field, focus]);

  // Paint every match in text elements of the visible page; the current one stronger.
  useEffect(() => {
    const reg = highlights();
    if (!reg) return;
    const all: Range[] = [];
    let cur: Range[] = [];
    const byElement = new Map<string, FindMatch[]>();
    for (const m of matches) if (m.target.kind === "text" && m.target.pageId === activePageId) byElement.set(m.target.elementId, [...(byElement.get(m.target.elementId) ?? []), m]);
    for (const [id, list] of byElement) {
      const node = document.querySelector(`main [data-element-id="${CSS.escape(id)}"] .easel-text`);
      if (!node) continue;
      const ranges = rangesInNode(node, list);
      ranges.forEach((r, i) => (list[i] === match ? (cur = [r]) : all.push(r)));
    }
    const H = Highlight as unknown as new (...r: Range[]) => unknown;
    reg.set(HL_ALL, new H(...all));
    reg.set(HL_CURRENT, new H(...cur));
  }, [matches, match, activePageId]);
  useEffect(() => clearHighlights, []);

  const go = (delta: number) => {
    if (!matches.length) return;
    const n = shown ? (idx + delta + matches.length) % matches.length : Math.max(0, idx);
    setShown(true);
    setCurrent(n);
    revealMatch(matches[n]);
  };

  const close = () => {
    clearHighlights();
    useEditor.getState().closeFind();
  };

  const replaceCurrent = () => {
    if (!match) return;
    if (match.locked) {
      setStatus("That element is locked. Unlock it to replace.");
      return;
    }
    const r = replaceOneMatch(match, query, replacement, opts);
    setStatus(r.count ? "Replaced 1 match." : null);
    // Stay on the same position: the next match slides into this index.
    revealMatch(match);
  };

  const replaceEvery = () => {
    const r = replaceAllInDocument(query, replacement, opts);
    setCurrent(0);
    setStatus(
      r.count
        ? `Replaced ${r.count} match${r.count === 1 ? "" : "es"}${r.skipped ? ` · ${r.skipped} in locked elements skipped` : ""}. Undo with Ctrl+Z.`
        : r.skipped
          ? `${r.skipped} match${r.skipped === 1 ? " is" : "es are"} in locked elements.`
          : "Nothing to replace.",
    );
  };

  const where = (m: FindMatch) => (m.target.kind === "notes" ? "Notes" : m.target.kind === "cell" ? `Table cell ${m.target.r + 1},${m.target.c + 1}` : "Text");

  return (
    <div
      role="dialog"
      aria-label="Find and replace"
      onKeyDown={(e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        }
        if (mod && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "h")) {
          e.preventDefault();
          e.stopPropagation();
          useEditor.getState().openFind(e.key.toLowerCase() === "h" ? "replace" : "find");
          return;
        }
        // Keep editor shortcuts (Delete, arrows, Ctrl+A…) out of the inputs, but let undo/redo through.
        if (!(mod && ["z", "y"].includes(e.key.toLowerCase()))) e.stopPropagation();
      }}
      className="absolute right-4 top-14 z-40 w-[372px] rounded-xl border border-neutral-200 bg-white p-2.5 text-neutral-900 shadow-xl"
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={showReplace ? "Hide replace" : "Show replace"}
          aria-expanded={showReplace}
          onClick={() => setShowReplace((v) => !v)}
          className="flex h-8 w-6 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100"
        >
          <ChevronRight size={16} className={cx("transition", showReplace && "rotate-90")} />
        </button>
        <label className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-neutral-300 px-2 focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-100">
          <Search size={14} className="shrink-0 text-neutral-400" />
          <input
            ref={findRef}
            aria-label="Find"
            placeholder="Find"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCurrent(0);
              setShown(false);
              setStatus(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                go(e.shiftKey ? -1 : 1);
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
          <span aria-label="Match count" aria-live="polite" className="shrink-0 text-xs tabular-nums text-neutral-500">
            {query ? (matches.length ? `${idx + 1} of ${matches.length}` : "No results") : ""}
          </span>
        </label>
        <button type="button" aria-label="Previous match" disabled={!matches.length} onClick={() => go(-1)} className="flex h-8 w-7 items-center justify-center rounded hover:bg-neutral-100 disabled:opacity-40">
          <ChevronUp size={16} />
        </button>
        <button type="button" aria-label="Next match" disabled={!matches.length} onClick={() => go(1)} className="flex h-8 w-7 items-center justify-center rounded hover:bg-neutral-100 disabled:opacity-40">
          <ChevronDown size={16} />
        </button>
        <button type="button" aria-label="Close find and replace" onClick={close} className="flex h-8 w-7 items-center justify-center rounded hover:bg-neutral-100">
          <X size={16} />
        </button>
      </div>

      {showReplace && (
        <div className="mt-1.5 flex items-center gap-1 pl-7">
          <label className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-neutral-300 px-2 focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-100">
            <Replace size={14} className="shrink-0 text-neutral-400" />
            <input
              ref={replaceRef}
              aria-label="Replace with"
              placeholder="Replace with"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (e.ctrlKey || e.metaKey) replaceEvery();
                  else replaceCurrent();
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <button type="button" disabled={!match} onClick={replaceCurrent} className="h-8 rounded-md border border-neutral-300 px-2.5 text-xs font-medium hover:bg-neutral-50 disabled:opacity-40">
            Replace
          </button>
          <button type="button" disabled={!matches.length} onClick={replaceEvery} className="h-8 rounded-md bg-violet-600 px-2.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
            Replace all
          </button>
        </div>
      )}

      <div className="mt-2 flex items-center gap-1 pl-7">
        <Toggle label="Match case" short="Aa" pressed={opts.matchCase} onClick={() => setOpts((o) => ({ ...o, matchCase: !o.matchCase }))} />
        <Toggle label="Whole words" short="ab|" pressed={opts.wholeWord} onClick={() => setOpts((o) => ({ ...o, wholeWord: !o.wholeWord }))} />
        <Toggle label="Include notes" short="Notes" pressed={opts.notes} onClick={() => setOpts((o) => ({ ...o, notes: !o.notes }))} />
        <div role="radiogroup" aria-label="Search in" className="ml-auto flex rounded-md bg-neutral-100 p-0.5 text-xs">
          {(["page", "all"] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              role="radio"
              aria-checked={opts.scope === sc}
              onClick={() => {
                setOpts((o) => ({ ...o, scope: sc }));
                setCurrent(0);
              }}
              className={cx("rounded px-2 py-1", opts.scope === sc ? "bg-white font-semibold shadow-sm" : "text-neutral-600")}
            >
              {sc === "page" ? "This page" : "All pages"}
            </button>
          ))}
        </div>
      </div>

      {match && (
        <p className="mt-2 truncate pl-7 text-xs text-neutral-500" aria-label="Current match">
          <span className="font-medium text-neutral-700">
            Page {match.pageIndex + 1} · {where(match)}
            {match.locked ? " (locked)" : ""}:
          </span>{" "}
          {match.before}
          <mark className="rounded bg-amber-200 px-0.5 text-neutral-900">{match.text}</mark>
          {match.after}
        </p>
      )}
      {status && (
        <p role="status" className="mt-1 pl-7 text-xs text-emerald-700">
          {status}
        </p>
      )}
    </div>
  );
}
