"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useActivePageSize, useEditor } from "@/store/editor";
import { MAX_PAGE, MIN_PAGE, NEW_PAGE_PRESETS } from "@/lib/resize";
import type { Unit } from "@/lib/units";
import { SizeFields } from "@/components/ui/DimensionInput";
import { cx } from "./ui";

const MENU_W = 300;
const GAP = 8;

/**
 * Batch 27: the ▾ half of the page strip's split "+ | ▾" button. Opens an
 * upward menu (fixed position, clamped inside the viewport) to add a page that
 * is the same size as the current page, one of 6 presets, or a custom size.
 * The new page is added after the active page and selected (one undo step).
 * Its label avoids the words "Add page" so the "+" button keeps that name alone.
 */
export function NewPageMenuButton({ height }: { height: number }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label="Custom size for a new page"
        title="Add page with custom size"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-new-page-menu=""
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "flex w-6 shrink-0 items-center justify-center rounded-r-md border-2 border-l-0 border-dashed text-neutral-500 hover:border-violet-500 hover:text-violet-600",
          open ? "border-violet-500 bg-violet-50 text-violet-700" : "border-neutral-300",
        )}
        style={{ height }}
      >
        <ChevronDown size={14} />
      </button>
      {open && <NewPageMenu anchor={btnRef} onClose={() => setOpen(false)} />}
    </>
  );
}

function NewPageMenu({ anchor, onClose }: { anchor: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const current = useActivePageSize();
  const [pos, setPos] = useState<{ left: number; bottom: number; maxHeight: number } | null>(null);
  const [custom, setCustom] = useState(false);
  const [size, setSize] = useState({ width: current.width, height: current.height });
  const [unit, setUnit] = useState<Unit>("px");

  // Fixed position above the ▾ button, clamped inside the viewport (phones included).
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const vw = document.documentElement.clientWidth;
      const w = Math.min(MENU_W, vw - GAP * 2);
      const left = Math.max(GAP, Math.min(r.right - w, vw - w - GAP));
      setPos({ left, bottom: window.innerHeight - r.top + GAP, maxHeight: Math.max(160, r.top - GAP * 2) });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);

  const add = (width: number, height: number) => {
    useEditor.getState().addPageWithSize(width, height);
    onClose();
  };
  const row = "flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100";

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="New page size"
      data-new-page-popover=""
      className="fixed z-[90] overflow-y-auto rounded-xl border border-neutral-200 bg-white p-2 text-neutral-900 shadow-2xl"
      style={pos ? { left: pos.left, bottom: pos.bottom, width: Math.min(MENU_W, document.documentElement.clientWidth - GAP * 2), maxHeight: pos.maxHeight } : { visibility: "hidden" }}
    >
      {custom ? (
        <form
          aria-label="Custom page size"
          className="space-y-3 p-1"
          onSubmit={(e) => {
            e.preventDefault();
            add(size.width, size.height);
          }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Custom size</h3>
            <button type="button" onClick={() => setCustom(false)} className="rounded px-1.5 py-0.5 text-xs text-neutral-600 hover:bg-neutral-100">
              Back
            </button>
          </div>
          <SizeFields width={size.width} height={size.height} onChange={setSize} unit={unit} onUnit={setUnit} min={MIN_PAGE} max={MAX_PAGE} widthLabel="New page width" heightLabel="New page height" />
          <button type="submit" className="h-9 w-full rounded-lg bg-violet-600 text-sm font-medium text-white hover:bg-violet-700">
            Add custom page
          </button>
        </form>
      ) : (
        <ul aria-label="New page sizes" className="space-y-0.5">
          <li>
            <button type="button" className={row} onClick={() => add(current.width, current.height)}>
              <span>Same as current page</span>
              <span className="text-xs text-neutral-500">
                {current.width} × {current.height} px
              </span>
            </button>
          </li>
          <li className="px-2 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Quick presets</li>
          {NEW_PAGE_PRESETS.map((p) => (
            <li key={p.id}>
              <button type="button" data-new-page-preset={p.id} className={row} onClick={() => add(p.width, p.height)}>
                <span>{p.label}</span>
                <span className="text-xs text-neutral-500">
                  {p.width} × {p.height}
                </span>
              </button>
            </li>
          ))}
          <li className="border-t border-neutral-100 pt-1">
            <button type="button" className={row} onClick={() => setCustom(true)}>
              <span className="font-medium">Custom size…</span>
              <span className="text-xs text-neutral-500">W × H</span>
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}
