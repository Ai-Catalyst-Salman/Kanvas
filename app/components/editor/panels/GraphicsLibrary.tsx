"use client";

import { memo, useMemo, useState } from "react";
import { GRAPHIC_CATEGORIES, GRAPHICS, STICKERS, type Graphic, type GraphicCategory, type Sticker } from "@/lib/graphics";
import { artworkMarkup, graphicPayload, stickerPayload } from "./elements/payloads";
import { InfoTile } from "./elements/InfoTile";
import { SectionTitle, cx } from "../ui";
import { dragProps, insertAtCenter } from "./insert";

/**
 * Elements › Graphics and Stickers (batch 4E-1). Original multi-colour vector
 * artwork: click adds at the visible centre, drag drops onto the page (or onto
 * a frame / grid slot, which it fills). Each insert is one undo step.
 */

export { artworkMarkup, graphicPayload, stickerPayload };

/** Fixed-size thumbnail: the box never depends on the artwork, so lists never reflow. */
const Art = memo(function Art({ markup, pad = "p-2" }: { markup: string; pad?: string }) {
  return <span aria-hidden className={cx("block h-full w-full [&>svg]:h-full [&>svg]:w-full", pad)} dangerouslySetInnerHTML={{ __html: markup }} />;
});

const tileClass =
  "group relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-neutral-100 transition-colors hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600";

export function GraphicTile({ g }: { g: Graphic }) {
  const payload = useMemo(() => graphicPayload(g), [g]);
  const recent = { key: `graphic:${g.id}`, label: g.name };
  return (
    <InfoTile itemKey={recent.key}>
      <button
        type="button"
        title={`${g.name}: click to add or drag onto the page or a frame`}
        aria-label={`Add ${g.name} graphic to the canvas`}
        data-graphic={g.id}
        onClick={() => void insertAtCenter(payload, recent)}
        {...dragProps(payload, recent)}
        className={tileClass}
      >
        <Art markup={artworkMarkup(g)} pad={g.w / g.h > 2 ? "px-1.5 py-4" : "p-2"} />
      </button>
    </InfoTile>
  );
}

export function StickerTile({ s }: { s: Sticker }) {
  const payload = useMemo(() => stickerPayload(s), [s]);
  const recent = { key: `sticker:${s.id}`, label: `${s.name} sticker` };
  return (
    <InfoTile itemKey={recent.key}>
    <button
      type="button"
      title={`${s.name} (animated): click to add or drag onto the page`}
      aria-label={`Add ${s.name} sticker to the canvas`}
      data-sticker={s.id}
      onClick={() => void insertAtCenter(payload, recent)}
      {...dragProps(payload, recent)}
      className={tileClass}
    >
      {/* Static preview; the hover hint plays only on hover (no mount-time animation). */}
      <span className="block h-full w-full transition-transform duration-200 group-hover:scale-110 motion-reduce:transition-none">
        <Art markup={artworkMarkup(s)} />
      </span>
      <span aria-hidden className="absolute bottom-1 right-1 rounded bg-white/90 px-1 text-[9px] font-semibold uppercase tracking-wide text-violet-700">
        {s.animation}
      </span>
    </button>
    </InfoTile>
  );
}

export function GraphicGrid({ items, limit }: { items: Graphic[]; limit?: number }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {(limit ? items.slice(0, limit) : items).map((g) => (
        <GraphicTile key={g.id} g={g} />
      ))}
    </div>
  );
}

export function StickerGrid({ items, limit }: { items: Sticker[]; limit?: number }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {(limit ? items.slice(0, limit) : items).map((s) => (
        <StickerTile key={s.id} s={s} />
      ))}
    </div>
  );
}

export function SeeAll({ onClick, expanded, label }: { onClick: () => void; expanded?: boolean; label?: string }) {
  return (
    <button type="button" aria-expanded={expanded} aria-label={label} className="rounded-md px-1.5 py-0.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900" onClick={onClick}>
      {expanded ? "Show less" : "See all"}
    </button>
  );
}

/** One graphics category: a row of four, See all expands in place. */
export function GraphicCategorySection({ id, label, items, expanded }: { id: GraphicCategory; label: string; items?: Graphic[]; expanded?: boolean }) {
  const [open, setAll] = useState(false);
  const all = expanded || open;
  const list = items ?? GRAPHICS.filter((g) => g.category === id);
  if (!list.length) return null;
  return (
    <section aria-label={label} data-graphic-category={id}>
      <SectionTitle action={list.length > 4 && !expanded ? <SeeAll expanded={all} onClick={() => setAll((a) => !a)} label={`${all ? "Show fewer" : "See all"} ${label.toLowerCase()}`} /> : undefined}>{label}</SectionTitle>
      <GraphicGrid items={list} limit={all ? undefined : 4} />
    </section>
  );
}

/** All categories; with `items` (search hits) every match is shown, grouped by category. */
export function GraphicCategories({ items }: { items?: Graphic[] }) {
  return (
    <>
      {GRAPHIC_CATEGORIES.map((c) => (
        <GraphicCategorySection key={c.id} id={c.id} label={c.label} items={items?.filter((g) => g.category === c.id)} expanded={!!items} />
      ))}
    </>
  );
}


export { STICKERS };
