"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FRAME_MASKS } from "@/lib/frames";
import { SHAPE_PRESETS, isLinePreset, type ShapePreset } from "@/lib/shapes";
import { GRAPHICS, STICKERS } from "@/lib/graphics";
import { activeFilterCount, catalogItem, categoryById, categoryPath, isNested, matchesFilters, matchingCategories, parentOf, searchCatalog } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { probePixabay } from "@/lib/pixabay";
import { SearchBox, SectionTitle, cx } from "../ui";
import { GridsSection, TablesSection, gridHits, tableHits } from "./DataElements";
import { ChartLibraryBody, ChartResults, chartHitCount } from "./ChartLibrary";
import { GraphicCategories, StickerGrid } from "./GraphicsLibrary";
import { CatalogGrid, CatalogTile } from "./elements/CatalogGrid";
import { useThreeDLibrary } from "./elements/ThreeDTile";
import { useModulePresets } from "./elements/ModuleTiles";
import { useGraphicsLibrary } from "./elements/LibGraphicTile";
import { IconGrid, useIconSearch } from "./IconPicker";
import { PhotoGrid, StockIconResults, usePhotoSearch } from "./StockMedia";
import { CategoryGrid } from "./elements/CategoryGrid";
import { CategoryIcon } from "./elements/CategoryIcons";
import { CategoryDrillDown } from "./elements/DrillDown";
import { ElementInfoPopover } from "./elements/InfoTile";
import { ElementsSearchBar } from "./elements/SearchFilter";
import { EMPTY_SUGGESTIONS, SECTION_PREVIEW, sectionOf, singular, unifiedSearch } from "@/lib/elementsSearch";
import { FramesGrid, LinesGrid, NoMatch, PillBar, Section, ShapesGrid, SubHeader, Titled } from "./elements/tiles";

export { ShapeThumb } from "./elements/tiles";

/**
 * Elements drawer (Batch 6R layout). Landing view: a rounded search bar with
 * filters and the 3 × 3 "Browse categories" grid of 9 parent icons, nothing
 * else. Focusing the empty search shows Recently used, Starred and recent
 * searches. Each icon opens a drill-down (elements/DrillDown) with its own
 * recents / stars and its nested categories. Searching (or filtering) shows
 * cross-category results with "Result type" tabs and jump chips for all 14
 * categories. Graphics › See all icons opens as a sub-view with a back button.
 */
export const ELEMENT_PILLS = [
  { id: "all", label: "All" },
  { id: "graphics", label: "Graphics" },
  { id: "photos", label: "Photos" },
  { id: "shapes", label: "Shapes" },
  { id: "lines", label: "Lines" },
  { id: "frames", label: "Frames" },
  { id: "grids", label: "Grids" },
  { id: "charts", label: "Charts" },
  { id: "stickers", label: "Stickers" },
] as const;

/** Batch 27: unified search adds a pill per further category that has matches (after the 9 fixed pills). */
export const EXTRA_PILLS = [
  { id: "3d", label: "3D" },
  { id: "animations", label: "Animations" },
  { id: "tables", label: "Tables" },
  { id: "sheets", label: "Sheets" },
  { id: "forms", label: "Forms" },
] as const;

type Pill = (typeof ELEMENT_PILLS)[number]["id"] | (typeof EXTRA_PILLS)[number]["id"];
const PREVIEW = SECTION_PREVIEW;
type View = { kind: "root" } | { kind: "icons" };

const byRef = <T extends { id: string }>(list: T[], refs: string[]) => {
  const want = new Set(refs);
  return list.filter((x) => want.has(x.id));
};

export function ElementsPanel() {
  const [view, setView] = useState<View>({ kind: "root" });
  const [query, setQuery] = useState("");
  const [pillState, setPillState] = useState<Pill>("all");
  const rootRef = useRef<HTMLDivElement>(null);
  const nav = useElements((s) => s.nav);
  const filters = useElements((s) => s.filters);
  const filterCount = activeFilterCount(filters);
  const searching = query.trim().length > 0 || filterCount > 0;

  // The drawer opens on the landing view each time (drill-downs do not outlive it).
  useEffect(() => () => useElements.getState().home(), []);
  // Batch 6P: ask our server (locally, no upstream call) whether Pixabay is configured, so Graphics / Photos
  // open with their final layout.
  useEffect(() => void probePixabay(), []);

  // Switching pills starts the list at the top (the sticky header stays put).
  const setPill = (p: Pill) => {
    setPillState(p);
    const body = rootRef.current?.closest("[data-rail-body]");
    if (body) body.scrollTop = 0;
  };
  // Opening / leaving a drill-down also starts at the top.
  useEffect(() => {
    const body = rootRef.current?.closest("[data-rail-body]");
    if (body) body.scrollTop = 0;
  }, [nav.category]);

  // Filters (shared state) narrow every catalogue list; null = no filter.
  const keep = useMemo(() => (filterCount ? (key: string) => { const it = catalogItem(key); return !!it && matchesFilters(it, filters); } : undefined), [filterCount, filters]);

  // Cross-category catalogue search: titles, tags, categories and collections (+ filters).
  // Batch 6B: a search also needs the graphics library manifest (fetched once, lazily).
  const lib = useGraphicsLibrary(searching).version;
  // Batch 7T: a landing search also covers the 3D pack.
  const lib3d = useThreeDLibrary(searching).version;
  // Batch 10: and the Tables / Sheets / Forms catalogues.
  const libMods = useModulePresets(searching).version;
  const unified = useMemo(() => {
    void lib;
    void lib3d;
    void libMods;
    // Batch 27: one unified search over every local catalogue (exact words first, synonyms only when nothing matches).
    // Batch 30: then plurals folded ("circles"), then items with the most of the words ("wedding card").
    return searching && query.trim() ? unifiedSearch(query, { filters }) : null;
  }, [searching, query, filters, lib, lib3d, libMods]);
  const hits = useMemo(() => (!searching ? [] : unified ? unified.groups.flatMap((g) => g.items) : searchCatalog({ query, filters })), [searching, unified, query, filters]);
  // Batch 30: the local sub-sections (charts, grids, tables, category chips) search with the words as typed when they
  // matched exactly (Batch 27 results unchanged), otherwise with the normalized singular words.
  const localQuery = !unified || unified.tier === "exact" || unified.tier === "none" ? query : unified.terms.map(singular).join(" ");
  const animationHits = useMemo(() => hits.filter((h) => h.kind === "animation"), [hits]);
  const sectionHits = useCallback((id: string) => hits.filter((h) => sectionOf(h) === id), [hits]);
  const moduleHits = useMemo(() => (["tables", "sheets", "forms"] as const).map((c) => ({ c, items: hits.filter((h) => h.category === c && (h.kind === "sheet" || h.kind === "form" || (h.kind === "table" && h.chip !== "basic"))) })).filter((g) => g.items.length), [hits]);
  const threeDHits = useMemo(() => hits.filter((h) => h.kind === "model3d"), [hits]);
  const allGraphicHits = useMemo(() => hits.filter((h) => h.kind === "graphic" || h.kind === "libgraphic"), [hits]);
  const libHits = useMemo(() => hits.filter((h) => h.kind === "libgraphic"), [hits]);
  const refsOf = useCallback((kind: string) => hits.filter((h) => h.kind === kind).map((h) => h.ref), [hits]);
  const graphicHits = useMemo(() => byRef(GRAPHICS, refsOf("graphic")), [refsOf]);
  const stickerHits = useMemo(() => byRef(STICKERS, refsOf("sticker")), [refsOf]);
  const shapeHits = useMemo(() => byRef<ShapePreset>(SHAPE_PRESETS.filter((p) => !isLinePreset(p)), refsOf("shape")), [refsOf]);
  const lineHits = useMemo(() => byRef<ShapePreset>(SHAPE_PRESETS.filter(isLinePreset), refsOf("shape")), [refsOf]);
  const frameHits = useMemo(() => {
    const want = new Set(refsOf("frame"));
    return FRAME_MASKS.filter((f) => want.has(f.mask));
  }, [refsOf]);
  const categoryJumps = useMemo(() => matchingCategories(localQuery), [localQuery]);
  const pills = useMemo(() => {
    const has: Record<(typeof EXTRA_PILLS)[number]["id"], boolean> = {
      "3d": threeDHits.length > 0,
      animations: animationHits.length > 0,
      tables: hits.some((h) => sectionOf(h) === "tables"),
      sheets: hits.some((h) => sectionOf(h) === "sheets"),
      forms: hits.some((h) => sectionOf(h) === "forms"),
    };
    return [...ELEMENT_PILLS, ...EXTRA_PILLS.filter((p) => has[p.id])];
  }, [hits, threeDHits, animationHits]);
  // A category pill whose matches vanished with the new words falls back to All.
  const pill: Pill = pills.some((p) => p.id === pillState) ? pillState : "all";

  // Network sources (icons, photos) load lazily, only where shown; filters do not apply to them yet.
  const inDrill = nav.category !== null && view.kind === "root";
  const wantIcons = view.kind === "icons" || (!inDrill && view.kind === "root" && searching && !filterCount && (pill === "graphics" || pill === "all"));
  const iconSearch = useIconSearch(wantIcons ? query : null);
  // Batch 6R: no photos on the landing view any more, so Openverse is only asked while searching.
  const wantPhotos = !inDrill && view.kind === "root" && searching && !filterCount && (pill === "all" || pill === "photos");
  const photoSearch = usePhotoSearch(wantPhotos ? query : null);

  const onQuery = (v: string) => setQuery(v);

  // ---- Sub-view (Graphics › See all icons)
  if (view.kind === "icons") {
    return (
      <div className="space-y-3">
        <SubHeader title="Icons" onBack={() => { setView({ kind: "root" }); setQuery(""); }} />
        <SearchBox label="Search icons" value={query} onChange={onQuery} />
        <IconGrid search={iconSearch} />
        <StockIconResults query={query} />
      </div>
    );
  }

  const openIcons = () => setView({ kind: "icons" });
  const openCategory = useElements.getState().openCategory;

  if (nav.category) {
    return (
      <div ref={rootRef} data-elements-pill={pill}>
        <CategoryDrillDown key={nav.category} id={nav.category} onOpenIcons={openIcons} />
        <ElementInfoPopover />
      </div>
    );
  }

  const header = (
    <div className="sticky top-0 z-[1] -mx-4 space-y-2 bg-white px-4 pb-2 pt-0.5">
      <ElementsSearchBar label="Search elements" value={query} onChange={onQuery} suggestions />
      {searching && <PillBar items={pills} value={pill} onChange={setPill} label="Result type" />}
    </div>
  );

  const iconsBlock = (limit?: number) => (
    <Titled title="Icons" onSeeAll={openIcons} seeAllLabel="See all icons">
      <IconGrid search={iconSearch} limit={limit} />
    </Titled>
  );
  const networkNote = filterCount > 0 && (pill === "all" || pill === "photos" || pill === "graphics") && (
    <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900" data-filter-note>
      Filters apply to Kanvas&apos;s own elements. Stock photos and icons are hidden while filters are on (their filters arrive in Batches 6B and 6D).
    </p>
  );

  let body: React.ReactNode;
  if (!searching) {
    // ---------------------------------------------------------------- landing (Batch 6R: the 3 × 3 grid only)
    // Recently used / Starred: the search field's focus dropdown and each parent's drill-down.
    body = <CategoryGrid />;
  } else {
    // ---------------------------------------------------------------- search / filter results
    const charts = chartHitCount(localQuery, keep);
    const grids = gridHits(localQuery).filter((l) => !keep || keep(`grid:${l.id}`)).length + tableHits(localQuery).filter((p) => !keep || keep(`table:${p.id}`)).length;
    const iconCount = filterCount ? 0 : (iconSearch.results?.length ?? 0);
    const photoCount = filterCount ? 0 : photoSearch.items.length;
    const what = query.trim() ? query : "these filters";
    const none = (n: number, w: string) => (n ? null : <NoMatch what={w} query={what} />);
    switch (pill) {
      case "all": {
        const total = moduleHits.length + graphicHits.length + libHits.length + threeDHits.length + stickerHits.length + photoCount + shapeHits.length + lineHits.length + frameHits.length + grids + charts + iconCount;
        body = (
          <>
            {networkNote}
            {unified?.tier === "some" && (
              <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600" data-search-relaxed="">
                No element matches every word. Showing the closest matches.
              </p>
            )}
            {categoryJumps.length > 0 && (
              <section aria-label="Matching categories">
                <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
                  {categoryJumps.map((c) => (
                    <button key={c.id} type="button" aria-label={`Open ${c.label}`} title={categoryPath(c.id)} data-jump={c.id} onClick={() => openCategory(c.id, { query: c.status === "ready" ? localQuery : "" })} className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-neutral-200 bg-white pl-1 pr-3 text-xs font-medium text-neutral-800 hover:bg-neutral-100">
                      <CategoryIcon id={c.id} size={28} />
                      {isNested(c.id) && <span className="font-normal text-neutral-500">{categoryById(parentOf(c.id))!.label} ›</span>}
                      {c.label}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {allGraphicHits.length > 0 && (
              <Titled title="Graphics" onSeeAll={() => setPill("graphics")} seeAllLabel="See all graphics">
                <div className="grid grid-cols-4 gap-2">
                  {allGraphicHits.slice(0, PREVIEW).map((i) => (
                    <CatalogTile key={i.key} item={i} />
                  ))}
                </div>
              </Titled>
            )}
            {threeDHits.length > 0 && (
              <Titled title="3D" onSeeAll={() => setPill("3d")} seeAllLabel="See all 3D">
                <div className="grid grid-cols-4 gap-2" data-3d-results={threeDHits.length}>
                  {threeDHits.slice(0, 4).map((i) => (
                    <CatalogTile key={i.key} item={i} />
                  ))}
                </div>
              </Titled>
            )}
            {animationHits.length > 0 && (
              <Titled title="Animations" onSeeAll={() => setPill("animations")} seeAllLabel="See all animations">
                <div className="grid grid-cols-3 gap-2" data-animation-results={animationHits.length}>
                  {animationHits.slice(0, PREVIEW).map((i) => (
                    <CatalogTile key={i.key} item={i} />
                  ))}
                </div>
              </Titled>
            )}
            {stickerHits.length > 0 && (
              <Titled title="Stickers" onSeeAll={() => setPill("stickers")} seeAllLabel="See all stickers">
                <StickerGrid items={stickerHits} limit={4} />
              </Titled>
            )}
            {!filterCount && (
              <Titled title="Photos" onSeeAll={() => setPill("photos")}>
                <PhotoGrid search={photoSearch} limit={4} />
              </Titled>
            )}
            {shapeHits.length > 0 && (
              <Titled title="Shapes" onSeeAll={shapeHits.length > PREVIEW ? () => setPill("shapes") : undefined} seeAllLabel="See all shapes">
                <ShapesGrid items={shapeHits} limit={PREVIEW} />
              </Titled>
            )}
            {lineHits.length > 0 && <Section title="Lines" items={lineHits} limit={4} onSeeAll={() => setPill("lines")} />}
            {iconCount > 0 && iconsBlock(PREVIEW)}
            {frameHits.length > 0 && (
              <Titled title="Frames" onSeeAll={() => setPill("frames")} seeAllLabel="See all frames">
                <FramesGrid items={frameHits.slice(0, 4)} />
              </Titled>
            )}
            <GridsSection query={localQuery} keep={keep} limit={PREVIEW} onSeeAll={() => setPill("grids")} />
            <TablesSection query={localQuery} keep={keep} limit={PREVIEW} onSeeAll={() => setPill("tables")} />
            {moduleHits.map(({ c, items }) => (
              <Titled key={c} title={categoryById(c)!.label} onSeeAll={() => setPill(c)} seeAllLabel={`See all ${categoryById(c)!.label}`}>
                <div className="grid grid-cols-3 gap-2" data-module-results={c}>
                  {items.slice(0, 3).map((i) => (
                    <div key={i.key} className={c === "forms" ? "aspect-[3/4]" : "aspect-[4/3]"}>
                      <CatalogTile item={i} />
                    </div>
                  ))}
                </div>
              </Titled>
            ))}
            {charts > 0 && (
              <Titled title="Charts" onSeeAll={() => setPill("charts")} seeAllLabel="See all charts">
                <ChartResults query={localQuery} limit={6} keep={keep} />
              </Titled>
            )}
            {total === 0 && !iconSearch.loading && (
              <>
                <NoMatch what="elements" query={what} />
                {query.trim() && (
                  <div role="group" aria-label="Try searching for" className="flex flex-wrap gap-1.5" data-empty-suggestions="">
                    {EMPTY_SUGGESTIONS.map((t) => (
                      <button key={t} type="button" onClick={() => setQuery(t)} className="h-7 rounded-full border border-neutral-200 px-3 text-xs text-neutral-700 hover:bg-neutral-100">
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        );
        break;
      }
      case "graphics":
        body = (
          <>
            {networkNote}
            {graphicHits.length > 0 && <GraphicCategories items={graphicHits} />}
            {libHits.length > 0 && (
              <section aria-label="Graphics library">
                <SectionTitle>
                  Graphics library <span className="font-normal text-neutral-500">· {libHits.length}</span>
                </SectionTitle>
                <CatalogGrid key={`${query}|${JSON.stringify(filters)}|${libHits.length}`} items={libHits} label="Graphics library results" />
              </section>
            )}
            {!graphicHits.length && !libHits.length && <NoMatch what="graphics" query={what} />}
            {!filterCount && iconsBlock()}
            {!filterCount && query.trim() && <StockIconResults query={query} />}
          </>
        );
        break;
      case "photos":
        body = filterCount ? networkNote : <PhotoGrid search={photoSearch} />;
        break;
      case "shapes":
        body = shapeHits.length ? <ShapesGrid items={shapeHits} /> : <NoMatch what="shapes" query={what} />;
        break;
      case "lines":
        body = lineHits.length ? <LinesGrid items={lineHits} /> : <NoMatch what="lines" query={what} />;
        break;
      case "frames":
        body = frameHits.length ? <FramesGrid items={frameHits} cols={3} /> : <NoMatch what="frames" query={what} />;
        break;
      case "grids":
        body = (
          <>
            <GridsSection query={localQuery} keep={keep} />
            <TablesSection query={localQuery} keep={keep} />
            {none(grids, "grids or tables")}
          </>
        );
        break;
      case "charts":
        body = !charts ? <NoMatch what="charts" query={what} /> : keep ? <ChartResults query={localQuery} keep={keep} /> : <ChartLibraryBody query={localQuery} />;
        break;
      case "stickers":
        body = stickerHits.length ? <StickerGrid items={stickerHits} /> : <NoMatch what="stickers" query={what} />;
        break;
      // Batch 27: the further categories open their full result list in place (tiles reuse each category's insert).
      case "3d":
      case "animations":
      case "sheets":
      case "forms": {
        const list = sectionHits(pill);
        const label = pills.find((p) => p.id === pill)?.label ?? pill;
        body = list.length ? <CatalogGrid key={`${pill}|${query}`} items={list} label={`${label} results`} aspect={pill === "forms" ? "aspect-[3/4]" : pill === "sheets" ? "aspect-[4/3]" : undefined} /> : <NoMatch what={label.toLowerCase()} query={what} />;
        break;
      }
      case "tables": {
        const rich = sectionHits("tables").filter((h) => h.kind !== "table" || h.chip !== "basic");
        body = (
          <>
            <TablesSection query={localQuery} keep={keep} />
            {rich.length > 0 && <CatalogGrid key={`tables|${query}`} items={rich} label="Tables results" aspect="aspect-[4/3]" />}
            {!rich.length && !tableHits(localQuery).length && <NoMatch what="tables" query={what} />}
          </>
        );
        break;
      }
    }
  }

  return (
    <div ref={rootRef} className="space-y-4" data-elements-pill={searching ? pill : "browse"}>
      {header}
      <div
        id="elements-results"
        aria-label={searching ? `${(pills.find((p) => p.id === pill) ?? ELEMENT_PILLS[0]).label} elements` : "Browse elements"}
        role="group"
        className={cx("space-y-5")}
      >
        {body}
      </div>
      <ElementInfoPopover />
    </div>
  );
}
