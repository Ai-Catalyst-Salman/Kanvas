"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useActivePageSize, useEditor } from "@/store/editor";
import { MAX_PAGE, MIN_PAGE, RESIZE_PRESETS, orientationOf, withOrientation, type Orientation } from "@/lib/resize";
import type { Unit } from "@/lib/units";
import { SizeFields } from "@/components/ui/DimensionInput";
import { cx } from "./ui";

/**
 * Resize popover (batch 4A parity §2): search, presets, custom size with
 * units, aspect lock and orientation, "Scale content to fit". Applying is one
 * undo step (store.resizeDesign).
 */
export function ResizePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} data-kv-resize="" className="relative">
      <button
        type="button"
        role="menuitem"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-sm hover:bg-white/15"
      >
        Resize <ChevronDown size={14} />
      </button>
      {open && <ResizePanel onDone={() => setOpen(false)} />}
    </div>
  );
}

function ResizePanel({ onDone }: { onDone: () => void }) {
  const docSize = useEditor((s) => s.doc.size);
  const pageCount = useEditor((s) => s.doc.pages.length);
  const pageSize = useActivePageSize();
  const [query, setQuery] = useState("");
  const [custom, setCustom] = useState(false);
  // Batch 27: resize every page (the document size) or the current page only.
  const [scope, setScope] = useState<"all" | "page">("all");
  const size = scope === "page" ? pageSize : docSize;
  const [w, setW] = useState<number>(pageSize.width);
  const [h, setH] = useState<number>(pageSize.height);
  const [unit, setUnit] = useState<Unit>("px");
  const [scale, setScale] = useState(true);
  const q = query.trim().toLowerCase();
  const presets = RESIZE_PRESETS.filter((p) => !q || p.label.toLowerCase().includes(q) || `${p.width}x${p.height}`.includes(q.replace("×", "x")));
  const orientation = orientationOf(w, h);

  const apply = (width: number, height: number) => {
    const st = useEditor.getState();
    if (scope === "page") st.resizePage(st.activePageId, width, height, scale);
    else st.resizeDesign(width, height, scale);
    onDone();
  };
  // Batch 27: values are committed by DimensionInput on blur / Enter only (never clamped while typing).
  const fields = (
    <SizeFields
      width={w}
      height={h}
      onChange={(n) => {
        setW(n.width);
        setH(n.height);
      }}
      unit={unit}
      onUnit={setUnit}
      min={MIN_PAGE}
      max={MAX_PAGE}
      role="spinbutton"
    />
  );

  return (
    <div role="region" aria-label="Resize options" className="absolute left-0 top-full z-50 mt-2 w-[320px] rounded-xl border border-neutral-200 bg-white p-3 text-neutral-900 shadow-2xl">
      <input
        type="search"
        aria-label="Search resize options"
        placeholder="Search resize options"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setCustom(false);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className="mb-3 h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-violet-500"
      />
      {custom ? (
        <div className="space-y-3">
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Back" onClick={() => setCustom(false)} className="-ml-1 flex h-7 w-7 items-center justify-center rounded hover:bg-neutral-100">
              <ArrowLeft size={16} />
            </button>
            <h3 className="text-sm font-semibold">Custom size</h3>
          </div>
          {fields}
          <div role="group" aria-label="Orientation" className="flex gap-1.5 rounded-lg bg-neutral-100 p-1">
            {(["square", "portrait", "landscape"] as Orientation[]).map((o) => (
              <button
                key={o}
                type="button"
                disabled={orientation === o}
                aria-pressed={orientation === o}
                onClick={() => {
                  const r = withOrientation(w, h, o);
                  setW(r.width);
                  setH(r.height);
                }}
                className={cx("flex-1 rounded-md py-1.5 text-xs capitalize", orientation === o ? "bg-violet-200 text-violet-800" : "hover:bg-white")}
              >
                {o}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul aria-label="Resize presets" className="max-h-72 space-y-0.5 overflow-y-auto">
          <li>
            <button type="button" onClick={() => setCustom(true)} className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100">
              Custom size <span className="text-xs text-neutral-500">{size.width} × {size.height} px</span>
            </button>
          </li>
          {presets.map((p) => {
            const current = p.width === size.width && p.height === size.height;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-current={current ? "true" : undefined}
                  onClick={() => apply(p.width, p.height)}
                  className={cx("flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100", current && "bg-violet-50 text-violet-800")}
                >
                  <span>{p.label}</span>
                  <span className="text-xs text-neutral-500">
                    {p.width} × {p.height} px{current ? " ✓" : ""}
                  </span>
                </button>
              </li>
            );
          })}
          {!presets.length && <li className="px-2 py-2 text-sm text-neutral-500">No sizes match “{query}”.</li>}
        </ul>
      )}
      <div className="mt-3 space-y-2 border-t border-neutral-200 pt-3">
        {pageCount > 1 && (
          <div role="radiogroup" aria-label="Apply resize to" className="flex gap-1.5 rounded-lg bg-neutral-100 p-1">
            {(
              [
                ["all", "All pages"],
                ["page", "Current page only"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={scope === id}
                onClick={() => setScope(id)}
                className={cx("flex-1 rounded-md py-1.5 text-xs", scope === id ? "bg-white font-medium text-violet-800 shadow-sm" : "text-neutral-600 hover:bg-white/70")}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={scale} onChange={(e) => setScale(e.target.checked)} className="accent-violet-600" />
          Scale content to fit
        </label>
        {custom && (
          <button
            type="button"
            onClick={() => apply(w, h)}
            className="h-9 w-full rounded-lg bg-violet-600 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40"
          >
            Resize
          </button>
        )}
      </div>
    </div>
  );
}
