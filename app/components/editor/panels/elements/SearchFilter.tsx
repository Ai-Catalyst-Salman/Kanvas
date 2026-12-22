"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import {
  FILTER_SWATCHES,
  KEYWORD_SUGGESTIONS,
  MOTIONS,
  ORIENTATIONS,
  STYLES,
  STYLE_LABELS,
  activeFilterCount,
  normalizeHex,
  type ElementFilters,
} from "@/lib/elements";
import { useElements } from "@/store/elements";
import { useDismiss } from "../../drive/AccountPopover";
import { cx } from "../../ui";
import { RecentStrip, StarredStrip } from "./Strips";

/**
 * Batch 6A: the Elements search bar (rounded, full width) with an inline
 * filter trigger. On the landing view, focusing the empty field shows the
 * Recently used and Starred rows (Batch 6R), recent searches (stored per
 * browser) and keyword suggestions. Both popovers are absolutely positioned
 * overlays: opening them never moves the panel.
 */

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A query that stays put for this long is remembered as a recent search. */
export const RECENT_SEARCH_COMMIT_MS = 1200;

export function ElementsSearchBar({ label, value, onChange, suggestions = false }: { label: string; value: string; onChange: (v: string) => void; suggestions?: boolean }) {
  const [menu, setMenu] = useState<"none" | "suggest" | "filters">("none");
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const recent = useElements((s) => s.recentSearches);
  const count = useElements((s) => activeFilterCount(s.filters));
  const close = useCallback(() => setMenu("none"), []);
  useDismiss(menu !== "none", wrap, close);

  // Remember a search once the user pauses on it (never an undo step).
  useEffect(() => {
    if (value.trim().length < 2) return;
    const t = setTimeout(() => useElements.getState().pushSearch(value), RECENT_SEARCH_COMMIT_MS);
    return () => clearTimeout(t);
  }, [value]);

  const pick = (q: string) => {
    onChange(q);
    useElements.getState().pushSearch(q);
    setMenu("none");
    input.current?.focus();
  };

  return (
    <div ref={wrap} role="search" className="relative">
      <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={input}
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        autoComplete="off"
        onFocus={() => suggestions && !value && setMenu("suggest")}
        onChange={(e) => {
          onChange(e.target.value);
          if (menu === "suggest") setMenu("none");
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            useElements.getState().pushSearch(value);
            setMenu("none");
          } else if (e.key === "Escape" && menu !== "none") setMenu("none");
        }}
        className="h-10 w-full rounded-xl border border-neutral-300 bg-white pl-9 pr-[4.5rem] text-sm outline-none focus:border-violet-500 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" aria-label="Clear" onClick={() => onChange("")} className="absolute right-10 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100">
          ×
        </button>
      )}
      <span aria-hidden className="absolute right-9 top-1/2 h-5 w-px -translate-y-1/2 bg-neutral-200" />
      <button
        type="button"
        aria-label={count ? `Filters, ${count} active` : "Filters"}
        aria-haspopup="dialog"
        aria-expanded={menu === "filters"}
        title="Filters"
        onClick={() => setMenu((m) => (m === "filters" ? "none" : "filters"))}
        className={cx(
          "absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg hover:bg-neutral-100",
          count || menu === "filters" ? "text-violet-700" : "text-neutral-600",
        )}
      >
        <SlidersHorizontal size={16} aria-hidden />
        {count > 0 && (
          <span data-filter-count={count} className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-violet-600 px-1 text-[10px] font-semibold leading-none text-white">
            {count}
          </span>
        )}
      </button>
      {menu === "suggest" && !value && <Suggestions recent={recent} onPick={pick} />}
      {menu === "filters" && <FilterPopover />}
    </div>
  );
}

function Suggestions({ recent, onPick }: { recent: string[]; onPick: (q: string) => void }) {
  const st = useElements.getState();
  return (
    <div
      id="element-search-suggestions"
      role="dialog"
      aria-label="Search suggestions"
      // Keep focus in the field while picking.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute left-0 right-0 top-full z-20 mt-1 max-h-[min(70vh,520px)] space-y-3 overflow-y-auto rounded-xl border border-neutral-200 bg-white p-3 shadow-lg [scrollbar-width:thin]"
    >
      {/* Batch 6R: recents and stars live here (and in each parent's drill-down), not on the landing view. */}
      <RecentStrip />
      <StarredStrip />
      {recent.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-700">Recent searches</span>
            <button type="button" aria-label="Clear recent searches" onClick={() => st.clearSearches()} className="rounded px-1 text-xs font-medium text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900">
              Clear
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Recent searches">
            {recent.map((q) => (
              <span key={q} className="inline-flex h-7 items-center rounded-full border border-neutral-200 bg-neutral-50 text-xs text-neutral-800">
                <button type="button" data-recent-search={q} onClick={() => onPick(q)} className="h-full rounded-l-full pl-2.5 pr-1 hover:text-violet-700">
                  {q}
                </button>
                <button type="button" aria-label={`Remove ${q} from recent searches`} onClick={() => st.removeSearch(q)} className="mr-1 flex h-5 w-5 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-200 hover:text-neutral-800">
                  <X size={11} aria-hidden />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
      <div>
        <div className="mb-1.5 text-xs font-semibold text-neutral-700">Try</div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested searches">
          {KEYWORD_SUGGESTIONS.map((q) => (
            <button key={q} type="button" onClick={() => onPick(q)} className="h-7 rounded-full bg-violet-50 px-2.5 text-xs text-violet-800 hover:bg-violet-100">
              {q}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Segmented<T extends string>({ label, options, value, onChange, labelOf = cap }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; labelOf?: (v: T) => string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-semibold text-neutral-700">{label}</legend>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={value === o}
            onClick={() => onChange(o)}
            className={cx(
              "h-7 rounded-full border px-2.5 text-xs transition-colors",
              value === o ? "border-violet-600 bg-violet-600 text-white" : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100",
            )}
          >
            {labelOf(o)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Colour, orientation, style and motion: one shared typed filter state (store/elements). */
export function FilterPopover() {
  const f = useElements((s) => s.filters);
  const set = (patch: Partial<ElementFilters>) => useElements.getState().setFilters(patch);
  const count = activeFilterCount(f);
  const [hex, setHex] = useState(f.color && !FILTER_SWATCHES.some((s) => s.hex === f.color) ? f.color : "");
  const valid = normalizeHex(hex);
  return (
    <div
      role="dialog"
      aria-label="Element filters"
      onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
      className="absolute left-0 right-0 top-full z-20 mt-1 space-y-3 rounded-xl border border-neutral-200 bg-white p-3 shadow-lg"
    >
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold text-neutral-700">Colour</legend>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Colour swatches">
          {FILTER_SWATCHES.map((s) => (
            <button
              key={s.hex}
              type="button"
              aria-label={s.name}
              aria-pressed={f.color === s.hex}
              title={s.name}
              onClick={() => set({ color: f.color === s.hex ? null : s.hex })}
              className={cx("h-6 w-6 rounded-full border", f.color === s.hex ? "ring-2 ring-violet-600 ring-offset-1" : "border-black/15")}
              style={{ background: s.hex }}
            />
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span aria-hidden className="h-6 w-6 shrink-0 rounded-md border border-black/15" style={{ background: valid ?? "transparent" }} />
          <input
            type="text"
            aria-label="Custom colour (hex)"
            placeholder="#7c3aed"
            value={hex}
            maxLength={7}
            onChange={(e) => {
              setHex(e.target.value);
              const h = normalizeHex(e.target.value);
              if (h) set({ color: h });
              else if (!e.target.value.trim() && f.color && !FILTER_SWATCHES.some((s) => s.hex === f.color)) set({ color: null });
            }}
            className={cx("h-7 w-24 rounded-md border px-2 font-mono text-xs outline-none focus:border-violet-500", hex && !valid ? "border-red-400" : "border-neutral-300")}
          />
          {f.color && (
            <span className="text-xs text-neutral-500" data-active-color={f.color}>
              {f.color}
            </span>
          )}
        </div>
      </fieldset>
      <Segmented label="Orientation" options={ORIENTATIONS} value={f.orientation} onChange={(orientation) => set({ orientation })} />
      <Segmented label="Style" options={STYLES} value={f.style} onChange={(style) => set({ style })} labelOf={(s) => STYLE_LABELS[s]} />
      <Segmented label="Motion" options={MOTIONS} value={f.motion} onChange={(motion) => set({ motion })} />
      <div className="flex items-center justify-between border-t border-neutral-100 pt-2">
        <span className="text-xs text-neutral-500">{count ? `${count} active` : "No filters"}</span>
        <button
          type="button"
          disabled={!count}
          onClick={() => {
            setHex("");
            useElements.getState().clearFilters();
          }}
          className="h-7 rounded-lg px-2.5 text-xs font-medium text-violet-700 hover:bg-violet-50 disabled:cursor-not-allowed disabled:text-neutral-400 disabled:hover:bg-transparent"
        >
          Clear all
        </button>
      </div>
    </div>
  );
}
