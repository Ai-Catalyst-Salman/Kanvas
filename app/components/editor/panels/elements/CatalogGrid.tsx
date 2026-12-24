"use client";

import { useEffect, useRef, useState } from "react";
import type { ElementItem } from "@/lib/elements";
import { GRAPHICS, STICKERS } from "@/lib/graphics";
import { SHAPE_PRESETS } from "@/lib/shapes";
import { FRAME_MASKS } from "@/lib/frames";
import { TABLE_PRESETS } from "@/lib/table";
import { GRID_LAYOUTS } from "@/lib/grid";
import { chartPreset } from "@/lib/chartCatalog";
import { GraphicTile, StickerTile } from "../GraphicsLibrary";
import { GridTile, TableTile } from "../DataElements";
import { ChartTile } from "../ChartLibrary";
import { FrameTile, PresetTile } from "./tiles";
import { LibGraphicTile } from "./LibGraphicTile";
import { ThreeDTile } from "./ThreeDTile";
import { FormTile, RichTableTile, SheetTile } from "./ModuleTiles";
import { PackFrameTile, Svg3DTile } from "./PackTiles";
import { AnimationCatalogTile } from "./AnimationsBrowser";
import { chartPresetsPack, gridLayoutsPack } from "@/lib/lazyPacks";

/** One catalogue item rendered with its existing tile (click to add, drag onto the page, "…" info). */
export function CatalogTile({ item }: { item: ElementItem }) {
  switch (item.kind) {
    case "shape": {
      const p = SHAPE_PRESETS.find((x) => x.id === item.ref);
      return p ? <PresetTile preset={p} large /> : null;
    }
    case "graphic": {
      const g = GRAPHICS.find((x) => x.id === item.ref);
      return g ? <GraphicTile g={g} /> : null;
    }
    case "sticker": {
      const s = STICKERS.find((x) => x.id === item.ref);
      return s ? <StickerTile s={s} /> : null;
    }
    case "libgraphic":
      return <LibGraphicTile id={item.ref} />;
    case "model3d":
      return <ThreeDTile id={item.ref} />;
    case "frame": {
      const f = FRAME_MASKS.find((x) => x.mask === item.ref);
      // Batch 11: frame / mockup packs.
      return f ? <FrameTile mask={f.mask} label={f.label} large /> : <PackFrameTile id={item.ref} />;
    }
    case "svg3d":
      return <Svg3DTile id={item.ref} />;
    case "animation":
      return <AnimationCatalogTile itemKey={item.key} />;
    case "table": {
      const t = TABLE_PRESETS.find((x) => x.id === item.ref);
      // Batch 10: the rich catalogue (Corporate, Schedules, Menus, Invoices).
      return t ? <TableTile p={t} fill /> : <RichTableTile id={item.ref} />;
    }
    case "sheet":
      return <SheetTile id={item.ref} />;
    case "form":
      return <FormTile id={item.ref} />;
    case "grid": {
      const l = GRID_LAYOUTS.find((x) => x.id === item.ref) ?? gridLayoutsPack.get()?.packGridLayout(item.ref);
      return l ? <GridTile l={l} fill /> : null;
    }
    case "chart": {
      const p = chartPreset(item.ref) ?? chartPresetsPack.get()?.packChartPreset(item.ref);
      return p ? <ChartTile preset={p} theme="classic" label={p.label} fill /> : null;
    }
  }
}

export const INCREMENT = 24;

/**
 * Incremental rendering: the first `step` items render at once, the rest as
 * same-size empty cells; when the first empty cell nears the drawer's
 * viewport the next batch fills in. The grid's height is fixed by the item
 * count up front, so rendering more never moves anything (layout shift 0).
 * Remount (key) to start over for a new result set.
 */
export function useIncremental(total: number, step = INCREMENT) {
  const [shown, setShown] = useState(Math.min(step, total));
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const n = sentinel.current;
    if (!n || shown >= total || typeof IntersectionObserver === "undefined") return; // same guard as FontPanel
    const root = n.closest<HTMLElement>("[data-rail-body]");
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setShown((s) => Math.min(total, s + step)), { root, rootMargin: "400px 0px" });
    io.observe(n);
    return () => io.disconnect();
  }, [shown, total, step]);
  return { shown: Math.min(shown, total), sentinel };
}

export function CatalogGrid({ items, label, aspect = "aspect-square" }: { items: ElementItem[]; label: string; aspect?: string }) {
  const { shown, sentinel } = useIncremental(items.length);
  return (
    <div role="list" aria-label={label} data-catalog-grid={items.length} data-rendered={shown} className="grid grid-cols-3 gap-2">
      {items.map((it, i) =>
        i < shown ? (
          <div role="listitem" key={it.key} className={aspect} data-catalog-item={it.key}>
            <CatalogTile item={it} />
          </div>
        ) : (
          <div key={it.key} ref={i === shown ? sentinel : undefined} aria-hidden className={`${aspect} rounded-lg bg-neutral-50`} data-pending />
        ),
      )}
    </div>
  );
}

/** Batch 11: tiles rendered up front; "Load more" adds this many. */
export const CHUNK = 36;

/**
 * Batch 11: chunked grid for the large lazy catalogues (3D, Frames, Mockups,
 * Grids, Charts, Animations): the first 36 tiles render, then a fixed-height
 * "Load more (N remaining)" button appends the next 36. Nothing above the
 * button ever moves (layout shift 0), and a 200-item pack never puts 200
 * live tiles in the drawer at once. Remount (key) to start over.
 */
export function ChunkedCatalogGrid({ items, label, aspect = "aspect-square", step = CHUNK }: { items: ElementItem[]; label: string; aspect?: string; step?: number }) {
  const [shown, setShown] = useState(Math.min(step, items.length));
  const n = Math.min(shown, items.length);
  const remaining = items.length - n;
  return (
    <div className="space-y-2">
      <div role="list" aria-label={label} data-catalog-grid={items.length} data-rendered={n} data-chunked className="grid grid-cols-3 gap-2">
        {items.slice(0, n).map((it) => (
          <div role="listitem" key={it.key} className={aspect} data-catalog-item={it.key}>
            <CatalogTile item={it} />
          </div>
        ))}
      </div>
      {remaining > 0 && (
        <button
          type="button"
          data-load-more={remaining}
          onClick={() => setShown((s) => Math.min(items.length, s + step))}
          className="h-9 w-full rounded-md border border-neutral-300 text-sm font-medium text-neutral-800 hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"
        >
          Load more ({remaining} remaining)
        </button>
      )}
    </div>
  );
}
