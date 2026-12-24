"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { FrameMaskKind } from "@/lib/schema";
import { FRAME_MASKS } from "@/lib/frames";
import { FrameGraphic } from "../../ElementView";
import { ShapeThumb } from "../../ShapeGraphic";
import { type ShapePreset } from "@/lib/shapes";
import { createFrame } from "@/lib/factory";
import { chartPreset } from "@/lib/chartCatalog";
import { chartPresetsPack, framePacks } from "@/lib/lazyPacks";
import { PackFrameThumb } from "./PackTiles";
import { sanitizeSvg } from "@/lib/sanitize";
import type { InsertPayload } from "../../Stage";
import { SectionTitle, cx } from "../../ui";
import { ChartThumb } from "../ChartLibrary";
import { SeeAll } from "../GraphicsLibrary";
import { dragProps, insertAtCenter } from "../insert";
import { InfoTile } from "./InfoTile";
import { presetPayload } from "./payloads";

/** Elements tiles shared by the landing view, search results and drill-downs (moved out of ElementsPanel in Batch 6A). */
/** Mini rendering of an empty frame with the real frame geometry. */
export function FrameThumb({ mask, box = 64 }: { mask: FrameMaskKind; box?: number }) {
  const def = FRAME_MASKS.find((m) => m.mask === mask)!;
  const s = box / Math.max(def.width, def.height);
  const el = useMemo(() => createFrame(mask, 0, 0), [mask]);
  return (
    <span className="block" style={{ width: def.width * s, height: def.height * s }}>
      <FrameGraphic el={el} />
    </span>
  );
}

export function FrameTile({ mask, label, large }: { mask: FrameMaskKind; label: string; large?: boolean }) {
  const payload: InsertPayload = { kind: "frame", mask };
  const recent = { key: `frame:${mask}`, label: `${label} frame` };
  return (
    <InfoTile itemKey={recent.key}>
      <button
        type="button"
        title={`${label} frame: click to add, then drop an image into it`}
        aria-label={`Add ${label} frame to the canvas`}
        data-frame-tile={mask}
        onClick={() => void insertAtCenter(payload, recent)}
        {...dragProps(payload, recent)}
        className={cx("flex w-full items-center justify-center rounded-lg bg-neutral-100 hover:bg-neutral-200", large ? "aspect-square" : "h-20")}
      >
        <FrameThumb mask={mask} box={large ? 72 : 56} />
      </button>
    </InfoTile>
  );
}

export function FramesGrid({ items, cols = 4 }: { items: typeof FRAME_MASKS; cols?: 3 | 4 }) {
  return (
    <div className={cx("grid gap-2", cols === 3 ? "grid-cols-3" : "grid-cols-4")}>
      {items.map((f) => (
        <FrameTile key={f.mask} mask={f.mask} label={f.label} large={cols === 3} />
      ))}
    </div>
  );
}

export const searchFrames = (q: string) => {
  const s = q.trim().toLowerCase();
  if (!s) return FRAME_MASKS;
  return FRAME_MASKS.filter((f) => `${f.label} ${f.mask} frame mask photo`.toLowerCase().includes(s));
};


/** Small original preview of a shape preset (Batch 6S: the canvas renderer itself, see ShapeGraphic). */
export { ShapeThumb };

export function PresetTile({ preset, large, compact }: { preset: ShapePreset; large?: boolean; compact?: boolean }) {
  const payload = presetPayload(preset);
  const recent = { key: `shape:${preset.id}`, label: preset.name };
  return (
    <InfoTile itemKey={recent.key}>
      <button
        type="button"
        title={`${preset.name}: click to add or drag onto the page`}
        aria-label={`Add ${preset.name} graphic to the canvas`}
        data-shape-preset={preset.id}
        onClick={() => void insertAtCenter(payload, recent)}
        {...dragProps(payload, recent)}
        className={cx(
          "flex w-full items-center justify-center rounded-lg bg-neutral-100 text-neutral-800 hover:bg-neutral-200",
          large ? "aspect-square" : compact ? "h-[72px]" : "h-16",
        )}
      >
        <ShapeThumb shape={preset.shape} props={preset.props} size={large ? 64 : compact ? 50 : 44} thumbId={preset.id} />
      </button>
    </InfoTile>
  );
}

export function Section({ title, items, limit = 5, onSeeAll }: { title: string; items: ShapePreset[]; limit?: number; onSeeAll?: () => void }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, limit);
  return (
    <section aria-label={title}>
      <SectionTitle
        action={
          items.length > limit || onSeeAll ? (
            <button type="button" className="text-xs font-medium text-neutral-600 hover:text-neutral-900" onClick={() => (onSeeAll ? onSeeAll() : setAll((a) => !a))}>
              {all ? "Show less" : "See all"}
            </button>
          ) : undefined
        }
      >
        {title}
      </SectionTitle>
      <div className="grid grid-cols-4 gap-2">
        {shown.map((p) => (
          <PresetTile key={p.id} preset={p} />
        ))}
      </div>
    </section>
  );
}

/** Sanitized thumbnail for a recent SVG (recents are read back from storage). */
function RecentSvg({ markup }: { markup: string }) {
  const clean = useMemo(() => sanitizeSvg(markup) ?? "", [markup]);
  return <span className="h-9 w-9 text-neutral-800 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: clean }} />;
}

export function RecentThumb({ payload, label }: { payload: InsertPayload; label: string }) {
  switch (payload.kind) {
    case "shape":
      return <ShapeThumb shape={payload.shape} props={payload.props} size={36} />;
    case "frame": {
      // Batch 11: pack frames / mockups (thumbnail once the pack is in memory, else the label).
      if (payload.mask === "custom") {
        const fr = payload.shapeId ? framePacks.get()?.byId.get(payload.shapeId) : undefined;
        return fr ? <PackFrameThumb fr={fr} box={38} /> : <span className="line-clamp-2 px-1 text-center text-[10px] leading-tight text-neutral-600">{label}</span>;
      }
      return <FrameThumb mask={payload.mask} box={38} />;
    }
    case "svg":
      return <RecentSvg markup={payload.markup} />;
    case "chart": {
      const preset = payload.preset ? (chartPreset(payload.preset) ?? chartPresetsPack.get()?.packChartPreset(payload.preset)) : undefined;
      return preset ? <ChartThumb preset={preset} theme={payload.theme} w={48} h={34} /> : <span className="text-[10px]">{label}</span>;
    }
    default:
      return <span className="line-clamp-2 px-1 text-center text-[10px] leading-tight text-neutral-600">{label}</span>;
  }
}

/** Pills / chips: a single-row, sideways-scrolling tab list (fixed height, no reflow). */
export function PillBar<T extends string>({ items, value, onChange, label }: { items: readonly { id: T; label: string }[]; value: T; onChange: (p: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Mouse wheels scroll the row sideways (only the row: never the drawer).
  useEffect(() => {
    const n = ref.current;
    if (!n) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || n.scrollWidth <= n.clientWidth) return;
      e.preventDefault();
      n.scrollLeft += e.deltaY;
    };
    n.addEventListener("wheel", onWheel, { passive: false });
    return () => n.removeEventListener("wheel", onWheel);
  }, []);
  // Keep the selected pill visible by moving the row's own scrollLeft (no scrollIntoView: it could scroll the drawer).
  useLayoutEffect(() => {
    const n = ref.current;
    const pill = n?.querySelector<HTMLElement>(`[data-pill="${value}"]`);
    if (!n || !pill) return;
    const left = pill.offsetLeft; // the row is the pills' offsetParent (relative)
    if (left < n.scrollLeft) n.scrollLeft = Math.max(0, left - 8);
    else if (left + pill.offsetWidth > n.scrollLeft + n.clientWidth) n.scrollLeft = left + pill.offsetWidth - n.clientWidth + 8;
  }, [value]);
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    e.stopPropagation();
    const i = items.findIndex((p) => p.id === value);
    const next = items[(i + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length];
    onChange(next.id);
    (e.currentTarget.querySelector(`[data-pill="${next.id}"]`) as HTMLElement | null)?.focus();
  }
  return (
    <div ref={ref} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="relative -mx-1 flex h-9 items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((p) => (
        <button
          key={p.id}
          role="tab"
          type="button"
          data-pill={p.id}
          aria-selected={value === p.id}
          tabIndex={value === p.id ? 0 : -1}
          onClick={() => onChange(p.id)}
          className={cx(
            "h-8 shrink-0 rounded-full border px-3 text-[13px] font-medium transition-colors",
            value === p.id ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100",
          )}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function SubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <button type="button" aria-label="Go back" onClick={onBack} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
        <ArrowLeft size={18} />
      </button>
      <h3 className="text-sm font-semibold">{title}</h3>
    </div>
  );
}

export function Titled({ title, onSeeAll, children, seeAllLabel }: { title: string; onSeeAll?: () => void; children: React.ReactNode; seeAllLabel?: string }) {
  return (
    <section aria-label={title}>
      <SectionTitle action={onSeeAll ? <SeeAll onClick={onSeeAll} label={seeAllLabel} /> : undefined}>{title}</SectionTitle>
      {children}
    </section>
  );
}

export function LinesGrid({ items }: { items: ShapePreset[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((p) => (
        <PresetTile key={p.id} preset={p} />
      ))}
    </div>
  );
}

export function ShapesGrid({ items, limit }: { items: ShapePreset[]; limit?: number }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {(limit ? items.slice(0, limit) : items).map((p) => (
        <PresetTile key={p.id} preset={p} large />
      ))}
    </div>
  );
}

export const NoMatch = ({ what, query }: { what: string; query: string }) => <p className="text-sm text-neutral-500">No {what} match “{query}”.</p>;
