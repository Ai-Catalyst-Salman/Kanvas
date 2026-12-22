"use client";

import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Sparkles, Star } from "lucide-react";
import { catalogItem, categoryById, isStarred } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { useDismiss } from "../../drive/AccountPopover";
import { cx } from "../../ui";
import { starEntry } from "./payloads";

/**
 * Batch 6A: every catalogue tile gets a hover / focus "…" (More / Info)
 * button. It is `invisible` until the tile is hovered or focused, so it is
 * out of the accessibility tree (and the tab order) until then and never
 * changes the tile's layout.
 */
export function InfoTile({ itemKey, children, className }: { itemKey: string; children?: React.ReactNode; className?: string }) {
  const item = catalogItem(itemKey);
  const open = useElements((s) => s.info?.key === itemKey);
  return (
    <div className={cx("group/tile relative", className)} data-tile={itemKey}>
      {children}
      {item && (
        <button
          type="button"
          aria-label={`Show details for ${item.title}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          title="More"
          data-more={itemKey}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const st = useElements.getState();
            if (open) return st.closeInfo();
            const r = e.currentTarget.getBoundingClientRect();
            st.openInfo({ key: itemKey, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
          }}
          className={cx(
            "absolute right-1 top-1 z-[1] flex h-6 w-6 items-center justify-center rounded-md bg-white/95 text-neutral-700 shadow-sm ring-1 ring-black/10 hover:bg-white hover:text-neutral-950",
            open ? "visible" : "invisible group-hover/tile:visible group-focus-within/tile:visible",
          )}
        >
          <MoreHorizontal size={15} aria-hidden />
        </button>
      )}
    </div>
  );
}

const POP_W = 264;
const MARGIN = 8;

/** Clamp a popover box into the viewport: below the anchor, else above; never off-screen. */
export function clampPopover(anchor: { left: number; top: number; right: number; bottom: number }, size: { width: number; height: number }, viewport: { width: number; height: number }) {
  let left = anchor.right - size.width;
  if (left < MARGIN) left = MARGIN;
  if (left + size.width > viewport.width - MARGIN) left = Math.max(MARGIN, viewport.width - MARGIN - size.width);
  let top = anchor.bottom + 4;
  if (top + size.height > viewport.height - MARGIN) top = anchor.top - 4 - size.height;
  if (top < MARGIN) top = Math.max(MARGIN, Math.min(viewport.height - MARGIN - size.height, anchor.bottom + 4));
  return { left: Math.round(left), top: Math.round(top) };
}

/** The single "…" popover: title, category / collection, tags, Star / Unstar, See more like this. */
export function ElementInfoPopover() {
  const info = useElements((s) => s.info);
  const starred = useElements((s) => s.starred);
  const ref = useRef<HTMLDivElement>(null);
  const close = useElements.getState().closeInfo;
  useDismiss(!!info, ref, close);

  // Measure once mounted (hidden), then place it: no visible jump.
  useLayoutEffect(() => {
    const n = ref.current;
    if (!info || !n) return;
    const p = clampPopover(info.rect, { width: n.offsetWidth, height: n.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    n.style.left = `${p.left}px`;
    n.style.top = `${p.top}px`;
    n.style.visibility = "visible";
    n.dataset.placed = "";
    n.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
  }, [info]);

  if (!info) return null;
  const item = catalogItem(info.key);
  if (!item) return null;
  const cat = categoryById(item.category)!;
  const on = isStarred(starred, item.key);
  const st = useElements.getState();
  // Portalled: the drawer's slide-in transform must not become the fixed box's containing block.
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`${item.title} details`}
      key={item.key}
      data-info-popover={item.key}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") close();
      }}
      style={{ position: "fixed", left: 0, top: 0, width: POP_W, visibility: "hidden" }}
      className="z-50 rounded-xl border border-neutral-200 bg-white p-3 text-sm shadow-xl"
    >
      <div className="mb-0.5 font-semibold text-neutral-900">{item.title}</div>
      <div className="mb-2 text-xs text-neutral-500">
        {cat.label} · {item.collection}
      </div>
      {item.tags.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Tags">
          {item.tags.slice(0, 8).map((t) => (
            <button key={t} type="button" onClick={() => st.searchTag(item.key, t)} className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700 hover:bg-violet-100 hover:text-violet-800">
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <button
          type="button"
          data-autofocus
          aria-pressed={on}
          onClick={() => {
            const entry = starEntry(item);
            if (entry) st.toggleStar(entry);
          }}
          className="flex h-8 items-center gap-2 rounded-lg px-2 text-left hover:bg-neutral-100"
        >
          <Star size={15} aria-hidden className={on ? "fill-amber-400 text-amber-500" : "text-neutral-600"} />
          {on ? "Unstar" : "Star"}
        </button>
        <button type="button" onClick={() => st.seeMoreLike(item.key)} className="flex h-8 items-center gap-2 rounded-lg px-2 text-left hover:bg-neutral-100">
          <Sparkles size={15} aria-hidden className="text-violet-600" />
          See more like this
        </button>
      </div>
    </div>,
    document.body,
  );
}
