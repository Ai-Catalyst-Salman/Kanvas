"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import {
  FEATURED_SECTION,
  GRAPHIC_SECTIONS,
  graphicsManifest,
  loadGraphicsPack,
  loadPacksFor,
  type GraphicSectionId,
} from "@/lib/graphicsLibrary";
import { STYLE_LABELS, searchCatalog, type ElementFilters, type ElementItem, type ElementStyle } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { SectionTitle, cx } from "../../ui";
import { SeeAll } from "../GraphicsLibrary";
import { CatalogGrid, CatalogTile } from "./CatalogGrid";
import { useGraphicsLibrary } from "./LibGraphicTile";
import { ElementsSearchBar } from "./SearchFilter";
import { PillBar } from "./tiles";

/**
 * Batch 6B: Elements › Graphics (parity capture elements-capture-6B-graphics).
 * One carousel per library section (4 tiles a page, Previous / Next arrows
 * overlaid so paging never moves anything) with "See all" opening the
 * section's own view: sticky "← Back to Graphics", scoped search, section and
 * style chips, the 24-at-a-time grid. The library itself is static JSON
 * (lib/graphicsLibrary): the manifest loads when Graphics opens, a section's
 * pack when its carousel scrolls into view or one of its tiles mounts.
 * Browsing is never an undo step.
 */

const PAGE = 4;

/** Carousel items of a section: built-in artwork and library graphics (Featured: illustrations, then the curated picks). */
function sectionItems(id: string, query = "", filters?: ElementFilters): ElementItem[] {
  const items = searchCatalog({ category: "graphics", chip: id, query, filters });
  if (id !== FEATURED_SECTION) return items;
  const order = new Map((graphicsManifest()?.featured ?? []).map((g, i) => [g, i]));
  // Easel's original illustrations lead, then the curated library picks in manifest order.
  return [...items].sort((a, b) => (a.kind === "libgraphic" ? (order.get(a.ref) ?? 1e6) : -1) - (b.kind === "libgraphic" ? (order.get(b.ref) ?? 1e6) : -1));
}

/** True once the node has come near the viewport (at once without IntersectionObserver). */
export function useNearViewport<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const n = ref.current;
    if (!n || near) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "200px 0px" });
    io.observe(n);
    return () => io.disconnect();
  }, [near]);
  return [ref, near];
}

function GraphicCarousel({ id, label, version }: { id: string; label: string; version: number }) {
  const items = useMemo(() => {
    void version;
    return sectionItems(id);
  }, [id, version]);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = items.slice(at * PAGE, at * PAGE + PAGE);
  // The section's pack(s) load when the carousel is about to be seen (and the manifest is in).
  const [ref, near] = useNearViewport<HTMLElement>();
  useEffect(() => {
    if (!near || !graphicsManifest()) return;
    if (id === FEATURED_SECTION) void loadPacksFor(items.filter((i) => i.kind === "libgraphic").map((i) => i.ref)).catch(() => undefined);
    else if (id !== "stickers") void loadGraphicsPack(id).catch(() => undefined);
  }, [near, id, items]);
  const arrow = "absolute top-1/2 z-[1] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white text-neutral-800 shadow-md ring-1 ring-black/10 hover:bg-neutral-50";
  return (
    <section ref={ref} aria-label={label} data-graphic-section={id} data-page={at} data-pages={pages}>
      <SectionTitle action={<SeeAll onClick={() => useElements.getState().setChip(id)} label={`See all ${label}`} />}>
        <span className="block max-w-[220px] truncate">{label}</span>
      </SectionTitle>
      <div className="relative">
        <div className="grid h-[76px] grid-cols-4 gap-2" role="list" aria-label={`${label} page ${at + 1} of ${pages}`}>
          {shown.length
            ? shown.map((i) => (
                <div role="listitem" key={i.key} className="h-[76px] overflow-hidden [&>div>button:first-child]:aspect-auto [&>div>button:first-child]:h-[76px]">
                  <CatalogTile item={i} />
                </div>
              ))
            : Array.from({ length: PAGE }, (_, n) => <div key={n} aria-hidden className="h-[76px] animate-pulse rounded-lg bg-neutral-100 motion-reduce:animate-none" />)}
        </div>
        {at > 0 && (
          <button type="button" aria-label={`Previous page of ${label}`} title="Previous page" onClick={() => setPage(Math.max(0, at - 1))} className={cx(arrow, "-left-2")}>
            <ChevronLeft size={16} aria-hidden />
          </button>
        )}
        {at < pages - 1 && (
          <button type="button" aria-label={`Next page of ${label}`} title="Next page" onClick={() => setPage(Math.min(pages - 1, at + 1))} className={cx(arrow, "-right-2")}>
            <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </div>
    </section>
  );
}

/** Graphics browse view: the 12 section carousels, then Stickers. */
export function GraphicsHome() {
  const { version, failed } = useGraphicsLibrary();
  return (
    <>
      {failed && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          The graphics library could not be loaded (offline?). Built-in graphics, stickers and icons still work.
        </p>
      )}
      {GRAPHIC_SECTIONS.map((s) => (
        <GraphicCarousel key={s.id} id={s.id} label={s.label} version={version} />
      ))}
      <GraphicCarousel id="stickers" label="Stickers" version={version} />
    </>
  );
}

const STYLE_CHIPS = (["all", "flat", "outline", "duotone", "hand-drawn", "gradient", "minimal"] as const).map((id) => ({ id, label: id === "all" ? "All" : STYLE_LABELS[id] }));
type StyleChip = (typeof STYLE_CHIPS)[number]["id"];

/** A section's "See all": sticky header, scoped search, section + style chips, chunked grid. */
export function GraphicsSeeAll({ id }: { id: GraphicSectionId }) {
  const { version } = useGraphicsLibrary();
  const section = GRAPHIC_SECTIONS.find((s) => s.id === id)!;
  const query = useElements((s) => s.nav.query);
  const filters = useElements((s) => s.filters);
  const [style, setStyle] = useState<StyleChip>("all");
  const st = useElements.getState();
  const items = useMemo(() => {
    void version;
    return sectionItems(id, query, filters).filter((i) => style === "all" || i.styles.includes(style as Exclude<ElementStyle, "all">));
  }, [id, query, filters, style, version]);
  const sig = `${id}|${query}|${style}|${JSON.stringify(filters)}|${items.length}`;
  return (
    <div className="space-y-4" data-drilldown="graphics" data-see-all={id}>
      <div className="sticky top-0 z-[1] -mx-4 space-y-2 bg-white px-4 pb-2 pt-0.5">
        <div className="flex h-8 items-center gap-1">
          <button type="button" aria-label="Back to Graphics" title="Back" onClick={() => st.openCategory("graphics")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-neutral-100">
            <ArrowLeft size={18} aria-hidden />
          </button>
          <h3 className="truncate text-sm font-semibold text-neutral-900" title={section.label}>
            {section.label}
          </h3>
        </div>
        <ElementsSearchBar label={`Search ${section.label.toLowerCase()}`} value={query} onChange={(q) => st.setScopedQuery(q)} />
        <PillBar items={GRAPHIC_SECTIONS.map((s) => ({ id: s.id, label: s.label }))} value={id} onChange={(c) => st.setChip(c)} label="Graphics sections" />
        <PillBar items={STYLE_CHIPS} value={style} onChange={setStyle} label={`${section.label} styles`} />
      </div>
      <div id="elements-results" role="group" aria-label={`${section.label} elements`}>
        {items.length ? (
          <section aria-label={`All ${section.label}`}>
            <SectionTitle>
              {query.trim() ? "Results" : STYLE_CHIPS.find((v) => v.id === style)!.label} <span className="font-normal text-neutral-500">· {items.length}</span>
            </SectionTitle>
            <CatalogGrid key={sig} items={items} label={`${section.label} results`} />
          </section>
        ) : graphicsManifest() ? (
          <div className="rounded-xl border border-dashed border-neutral-300 p-4 text-sm text-neutral-600" data-empty-results>
            No {style === "all" ? "graphics" : STYLE_LABELS[style].toLowerCase() + " graphics"} in {section.label}
            {query.trim() ? ` match “${query.trim()}”` : ""}.
          </div>
        ) : (
          <div aria-hidden className="grid grid-cols-3 gap-2">
            {Array.from({ length: 6 }, (_, n) => (
              <div key={n} className="aspect-square animate-pulse rounded-lg bg-neutral-100 motion-reduce:animate-none" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export const isGraphicSection = (chip: string): chip is GraphicSectionId => GRAPHIC_SECTIONS.some((s) => s.id === chip);
