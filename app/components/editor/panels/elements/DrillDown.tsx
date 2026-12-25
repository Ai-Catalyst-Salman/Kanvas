"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import { SHAPE_SECTIONS } from "@/lib/shapes";
import { GLOSSY_3D_CHIP, PARENT_CATEGORIES, activeFilterCount, catalogItem, categoryById, isNested, parentOf, searchCatalog, type CategoryId, type ElementCategory } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { RecentStrip, StarredStrip } from "./Strips";
import { SectionTitle, cx } from "../../ui";
import { ChartLibraryBody } from "../ChartLibrary";
import { SeeAll } from "../GraphicsLibrary";
import { IconGrid, useIconSearch } from "../IconPicker";
import { PhotoGrid, StockIconResults, usePhotoSearch } from "../StockMedia";
import { CatalogGrid, CatalogTile, ChunkedCatalogGrid } from "./CatalogGrid";
import { AnimationsBody } from "./AnimationsBrowser";
import { useLazyPack } from "./lazyHooks";
import { animationPresetsPack, chartPresetsPack, framePacks, gridLayoutsPack, threeDPacks, type LazyPack } from "@/lib/lazyPacks";
import { useThreeDLibrary, useThreeDVersion } from "./ThreeDTile";
import { threeDManifest } from "@/lib/threeDLibrary";
import { modulePresets } from "@/lib/moduleCatalog";
import { CategoryIcon } from "./CategoryIcons";
import { ElementsSearchBar } from "./SearchFilter";
import { PillBar, Titled } from "./tiles";
import { ShapesHome, ShapesSeeAll } from "./ShapesBrowser";
import { GraphicsHome, GraphicsSeeAll, isGraphicSection } from "./GraphicsBrowser";
import { useGraphicsLibrary, useGraphicsVersion } from "./LibGraphicTile";
import { Glossy3DAll, Glossy3DRow, GraphicsStudio, PhotosStudio, PixabayGrid, usePixabayConfigured } from "./StudioShelves";
import { MODULE_ASPECT, ModuleHome, useModulePresets, useModulePresetsVersion } from "./ModuleTiles";
import { DESIGNER_PREFIXES, pixabayColorFor } from "@/lib/pixabay";

/**
 * Batch 6A: one reusable drill-down for every "Browse categories" tile:
 * sticky header (← name, scoped search + filters, "All" + category chips),
 * then the category's content. Categories whose deep catalogue lands in
 * 6C–6F show an honest "coming in Batch 6x" state (with whatever Easel
 * already has that fits) instead of dead clicks.
 *
 * Batch 6R: the parents (landing icons) open with their own "Recently
 * used" / "Starred" rows and one "See all" section per nested category
 * (Graphics › Animations; Frames › Mockups). A nested drill-down goes back
 * to its parent, a parent to the landing.
 *
 * Batch 10: 3D, Tables, Sheets and Forms are top-level modules with real
 * catalogues (no nested placeholders).
 *
 * Batch 11: Animations is a top-level section (nothing nested in Graphics);
 * 3D, Charts, Frames (+ Mockups, still nested), Grids and Animations load
 * their expanded catalogues as lazy chunks and render chunked grids.
 */
export function CategoryDrillDown({ id, onOpenIcons }: { id: CategoryId; onOpenIcons: () => void }) {
  const cat = categoryById(id)!;
  const nav = useElements((s) => s.nav);
  const filters = useElements((s) => s.filters);
  const st = useElements.getState();
  const chips = useMemo(() => [{ id: "all", label: "All" }, ...(cat.status === "ready" ? cat.chips : [])], [cat]);
  const like = nav.like ? catalogItem(nav.like) : undefined;
  const filtered = activeFilterCount(filters) > 0;
  const nested = isNested(id);
  const parentLabel = categoryById(parentOf(id))!.label;
  const parent = PARENT_CATEGORIES.find((p) => p.id === id);
  // Recents, stars and nested sections belong to the plain browse view (not results, chips or "more like").
  const browsing = !!parent && nav.chip === "all" && !nav.query.trim() && !like && !filtered;
  // Batch 6S: a Shapes sub-category chip / "See all" opens that sub-category's own view.
  const shapeSection = id === "shapes" && !like ? SHAPE_SECTIONS.find((s) => s.id === nav.chip) : undefined;
  // Batch 6B: a Graphics section chip / "See all" opens that section's own view.
  const graphicSection = id === "graphics" && !like && isGraphicSection(nav.chip) ? nav.chip : undefined;
  // The graphics library (manifest) loads as soon as Graphics opens, so search, filters and "…" cover it.
  useGraphicsLibrary(id === "graphics");
  // Batch 7T: the 3D pack index loads when 3D (or Graphics, whose search covers it) opens.
  useThreeDLibrary(id === "3d" || id === "graphics");
  // Batch 10: the Tables / Sheets / Forms catalogue chunk loads when one of them opens.
  useModulePresets(id === "tables" || id === "sheets" || id === "forms");
  // Batch 11: the expanded catalogues, each its own chunk, fetched when its section opens.
  useLazyPack(animationPresetsPack, id === "animations");
  useLazyPack(threeDPacks, id === "3d");
  useLazyPack(framePacks, id === "frames" || id === "mockups");
  useLazyPack(gridLayoutsPack, id === "grids");
  useLazyPack(chartPresetsPack, id === "charts");
  if (shapeSection) return <ShapesSeeAll id={shapeSection.id} />;
  if (graphicSection) return <GraphicsSeeAll id={graphicSection} />;

  return (
    <div className="space-y-4" data-drilldown={id} data-parent={nested ? parentOf(id) : undefined}>
      <div className="sticky top-0 z-[1] -mx-4 space-y-2 bg-white px-4 pb-2 pt-0.5">
        <div className="flex h-8 items-center gap-1">
          <button type="button" aria-label={nested ? `Back to ${parentLabel}` : "Back to all elements"} title="Back" onClick={() => st.back()} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
            <ArrowLeft size={18} aria-hidden />
          </button>
          {nested && <span className="text-sm text-neutral-500">{parentLabel} ›</span>}
          <h3 className="text-sm font-semibold text-neutral-900">{cat.label}</h3>
        </div>
        <ElementsSearchBar label={`Search ${cat.label.toLowerCase()}`} value={nav.query} onChange={(q) => st.setScopedQuery(q)} />
        <PillBar items={chips} value={like ? "all" : nav.chip} onChange={(c) => st.setChip(c)} label={`${cat.label} collections`} />
      </div>
      {like && (
        <div className="-mt-2 flex h-7 items-center gap-2 text-xs text-neutral-600">
          <span>
            More like <b className="font-semibold text-neutral-900">{like.title}</b>
          </span>
          <button type="button" aria-label="Clear more like this" onClick={() => st.clearLike()} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-neutral-100">
            <X size={13} aria-hidden />
          </button>
        </div>
      )}
      <div id="elements-results" role="group" aria-label={`${cat.label} elements`} className="space-y-5">
        {browsing && (
          <>
            <RecentStrip parent={parent.id} />
            <StarredStrip parent={parent.id} />
            {parent.children.map((c) => (
              <NestedSection key={c} id={c} />
            ))}
          </>
        )}
        {cat.status === "planned" ? (
          <PlannedCategory cat={cat} />
        ) : (
          <ReadyBody cat={cat} chip={like ? "all" : nav.chip} query={nav.query} like={nav.like} filtered={filtered} onOpenIcons={onOpenIcons} />
        )}
      </div>
    </div>
  );
}

const NESTED_NOW: Partial<Record<CategoryId, string>> = {
  mockups: "Phones, laptops, browsers, prints, merch and signage",
};

/**
 * Batch 6R: a nested category inside its parent's drill-down: a fixed-height
 * card that opens it, plus "See all <name>" (same destination, Canva's section pattern).
 */
function NestedSection({ id }: { id: CategoryId }) {
  const c = categoryById(id)!;
  const open = () => useElements.getState().openCategory(id);
  return (
    <Titled title={c.label} onSeeAll={open} seeAllLabel={`See all ${c.label}`}>
      <button
        type="button"
        aria-label={`Open ${c.label}`}
        data-nested={id}
        onClick={open}
        className="flex h-[76px] w-full items-center gap-3 rounded-xl border border-neutral-200 bg-gradient-to-r from-neutral-50 to-white px-3 text-left hover:border-neutral-300 hover:bg-neutral-50"
      >
        <CategoryIcon id={id} size={48} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="text-[13px] font-semibold text-neutral-900">{c.label}</span>
            {c.status === "planned" && <span className="rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-semibold text-violet-800">Batch {c.batch}</span>}
          </span>
          <span className="mt-0.5 block truncate text-xs text-neutral-600">{c.blurb}</span>
          {NESTED_NOW[id] && <span className="block truncate text-[11px] text-neutral-500">{NESTED_NOW[id]}</span>}
        </span>
      </button>
    </Titled>
  );
}

function ReadyBody({ cat, chip, query, like, filtered, onOpenIcons }: { cat: ElementCategory; chip: string; query: string; like: string | null; filtered: boolean; onOpenIcons: () => void }) {
  const filters = useElements((s) => s.filters);
  const browsing = chip === "all" && !query.trim() && !like && !filtered;

  if (cat.id === "photos") return <PhotosBody chip={chip} query={query} filtered={filtered} />;
  // Batch 11: Animations has its own browser (apply, not insert).
  if (cat.id === "animations") return <AnimationsBody chip={chip} query={query} />;
  if (browsing && cat.id === "3d") return <ThreeDHome />;
  if (browsing && (cat.id === "frames" || cat.id === "grids")) return <PackHome cat={cat} />;
  // Batch 10: 3D Glossy (Iconify 3D set) has its own "See all"; a 3D search also asks that set.
  if (cat.id === "3d" && chip === GLOSSY_3D_CHIP) return <Glossy3DAll />;
  if (cat.id === "3d" && chip === "all" && query.trim() && !like) {
    return (
      <>
        <CatalogResults cat={cat} chip={chip} query={query} like={like} filters={filters} />
        <StockIconResults query={query} limit={24} prefixes={["fluent-emoji", "noto"]} title="3D Glossy graphics" region="3D Glossy graphics" />
      </>
    );
  }
  if (browsing && (cat.id === "tables" || cat.id === "sheets" || cat.id === "forms")) return <ModuleHome id={cat.id} renderTile={(it) => <CatalogTile item={it} />} />;
  if (cat.id === "graphics" && chip === "icons") return <IconsBody query={query} onOpenIcons={onOpenIcons} />;

  if (browsing && cat.id === "shapes") return <ShapesHome />;
  // Batch 6P: studio shelves (Pixabay + Iconify designer sets) lead; the 6B library follows as "Basic Vectors (Offline)".
  if (browsing && cat.id === "graphics") {
    return (
      <GraphicsStudio
        basic={
          <>
            <GraphicsHome />
            <IconsSection query="" limit={18} onOpenIcons={onOpenIcons} />
          </>
        }
      />
    );
  }
  // Batch 6B: graphics search / filters also list live Iconify icons (tinted by the colour filter, never hidden).
  // Batch 6P: plus Pixabay illustrations / vectors and the Iconify 3D & full-colour designer sets.
  if (cat.id === "graphics" && chip === "all" && !like) {
    const tint = filters.color && /^#[0-9a-f]{6}$/i.test(filters.color) ? filters.color : null;
    return (
      <>
        {query.trim() && <PixabayGraphicsResults query={query} color={tint} orientation={filters.orientation} />}
        {query.trim() && <StockIconResults query={query} limit={24} tint={tint} prefixes={DESIGNER_PREFIXES} title="3D & full-colour graphics" region="Designer graphics" />}
        <CatalogResults cat={cat} chip={chip} query={query} like={like} filters={filters} />
        {query.trim() && <StockIconResults query={query} limit={24} tint={tint} />}
      </>
    );
  }
  // Charts browse and search use the full library (8 categories, Start with data, one tile per chart type);
  // Batch 11: the 42 ready-made presets live under the 6 chips (chunked grids) and in Elements search.
  if (cat.id === "charts" && chip === "all" && !like && !filtered) return <ChartLibraryBody query={query} />;

  return <CatalogResults cat={cat} chip={chip} query={query} like={like} filters={filters} />;
}

/**
 * Batch 7T: Elements › 3D browse view: one section per pack (two fixed rows +
 * "See all"), reserved-height skeleton tiles while the index loads (CLS 0).
 */
function ThreeDHome() {
  const { ready, failed, version } = useThreeDLibrary();
  const packs = useMemo(() => {
    void version;
    return threeDManifest()?.packs ?? [];
  }, [version]);
  if (failed) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">The 3D library couldn&apos;t load. Check your connection and reopen 3D.</p>;
  if (!ready)
    return (
      <section aria-label="Loading 3D icons" aria-busy className="space-y-2">
        <div className="h-5 w-40 rounded bg-neutral-100" />
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="aspect-square rounded-lg bg-neutral-50" />
          ))}
        </div>
      </section>
    );
  const open = (chip: string) => useElements.getState().setChip(chip);
  return (
    <>
      {packs.map((p) => {
        const items = searchCatalog({ category: "3d", chip: p.id });
        return (
          <Titled key={p.id} title={p.title} onSeeAll={() => useElements.getState().setChip(p.id)} seeAllLabel={`See all ${p.title}`}>
            <p className="-mt-1 mb-2 text-xs text-neutral-500">{p.count} icons · click to add or drag onto the page</p>
            <div role="list" aria-label={p.title} className="grid grid-cols-3 gap-2" data-3d-pack={p.id}>
              {items.slice(0, 6).map((it) => (
                <div role="listitem" key={it.key} className="aspect-square" data-catalog-item={it.key}>
                  <CatalogTile item={it} />
                </div>
              ))}
            </div>
          </Titled>
        );
      })}
      <ProceduralThreeD />
      <div data-3d-glossy="">
        <Glossy3DRow onSeeAll={() => open(GLOSSY_3D_CHIP)} />
      </div>
    </>
  );
}

/** Batch 11: the 7 procedural 3D packs (lazy chunks): two rows each + "See all". */
function ProceduralThreeD() {
  const { ready, failed, version } = useLazyPack(threeDPacks);
  const packs = useMemo(() => {
    void version;
    return threeDPacks.get()?.packs ?? [];
  }, [version]);
  if (failed) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">The 3D packs couldn&apos;t load. Check your connection and reopen 3D.</p>;
  if (!ready) return <ReservedRows label="Loading 3D packs" />;
  return (
    <>
      {packs.map((p) => {
        const items = searchCatalog({ category: "3d", chip: p.id });
        return (
          <Titled key={p.id} title={p.title} onSeeAll={() => useElements.getState().setChip(p.id)} seeAllLabel={`See all ${p.title}`}>
            <p className="-mt-1 mb-2 text-xs text-neutral-500">{p.items.length} 3D graphics · one-click tint in the toolbar</p>
            <div role="list" aria-label={p.title} className="grid grid-cols-3 gap-2" data-3d-pack={p.id} data-3d-procedural={p.id}>
              {items.slice(0, 6).map((it) => (
                <div role="listitem" key={it.key} className="aspect-square" data-catalog-item={it.key}>
                  <CatalogTile item={it} />
                </div>
              ))}
            </div>
          </Titled>
        );
      })}
    </>
  );
}

function ReservedRows({ label, aspect = "aspect-square" }: { label: string; aspect?: string }) {
  return (
    <section aria-label={label} aria-busy className="space-y-2">
      <div className="h-5 w-40 rounded bg-neutral-100" />
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`${aspect} rounded-lg bg-neutral-50`} />
        ))}
      </div>
    </section>
  );
}

/** Batch 11: Frames / Grids / Charts browse view: one section per chip (two rows + "See all"). */
function PackHome({ cat }: { cat: ElementCategory }) {
  const pack = (cat.id === "frames" ? framePacks : cat.id === "grids" ? gridLayoutsPack : chartPresetsPack) as LazyPack<unknown>;
  const { ready, failed, version } = useLazyPack(pack);
  const sections = useMemo(() => {
    void version;
    // Mockups keeps its nested card (Frames › Mockups, below); its chip lists the tiles.
    return cat.chips.filter((c) => c.id !== "mockups").map((c) => ({ chip: c, items: searchCatalog({ category: cat.id, chip: c.id }) }));
  }, [cat, version]);
  if (failed) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{cat.label} couldn&apos;t load. Check your connection and reopen {cat.label}.</p>;
  if (!ready) return <ReservedRows label={`Loading ${cat.label.toLowerCase()}`} aspect={MODULE_ASPECT[cat.id] ?? "aspect-square"} />;
  return (
    <>
      {sections.map(({ chip, items }) => (
        <Titled key={chip.id} title={chip.label} onSeeAll={() => useElements.getState().setChip(chip.id)} seeAllLabel={`See all ${chip.label}`}>
          <p className="-mt-1 mb-2 text-xs text-neutral-500">{items.length} {cat.id === "charts" ? "charts" : cat.id === "grids" ? "layouts" : chip.id === "mockups" ? "mockups" : "frames"}</p>
          <div role="list" aria-label={`${chip.label} ${cat.id === "charts" ? "charts" : cat.label.toLowerCase()}`} className="grid grid-cols-3 gap-2" data-pack-section={chip.id}>
            {items.slice(0, 6).map((it) => (
              <div role="listitem" key={it.key} className="aspect-square" data-catalog-item={it.key}>
                <CatalogTile item={it} />
              </div>
            ))}
          </div>
        </Titled>
      ))}
    </>
  );
}

function CatalogResults({ cat, chip, query, like, filters }: { cat: ElementCategory; chip: string; query: string; like: string | null; filters: ReturnType<typeof useElements.getState>["filters"] }) {
  const lib = useGraphicsVersion();
  const d3 = useThreeDVersion();
  const mods = useModulePresetsVersion();
  // Batch 11: rebuild when a lazy catalogue lands.
  const v11 = [useLazyPack(animationPresetsPack, false).version, useLazyPack(threeDPacks, false).version, useLazyPack(framePacks, false).version, useLazyPack(gridLayoutsPack, false).version, useLazyPack(chartPresetsPack, false).version].join(".");
  const items = useMemo(() => {
    void lib;
    void d3;
    void mods;
    void v11;
    return searchCatalog({ category: cat.id, chip, query, like, filters });
  }, [cat.id, chip, query, like, filters, lib, d3, mods, v11]);
  const aspect = MODULE_ASPECT[cat.id];
  // Batch 10: while the Tables / Sheets / Forms chunk loads, keep the grid's box (no "no results" flash).
  if (aspect && !modulePresets()) return <div aria-busy aria-label={`Loading ${cat.label.toLowerCase()}`} className="grid grid-cols-3 gap-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className={`${aspect} rounded-lg bg-neutral-50`} />)}</div>;
  const sig = `${cat.id}|${chip}|${query}|${like}|${JSON.stringify(filters)}|${items.length}`;
  const chipLabel = cat.chips.find((c) => c.id === chip)?.label;
  if (!items.length) return <EmptyResults what={chipLabel ?? cat.label} query={query} />;
  return (
    <section aria-label={chipLabel ?? `All ${cat.label.toLowerCase()}`}>
      <SectionTitle>
        {chipLabel ?? (like ? "Similar" : query.trim() ? "Results" : `All ${cat.label.toLowerCase()}`)} <span className="font-normal text-neutral-500">· {items.length}</span>
      </SectionTitle>
      {CHUNKED.has(cat.id) ? (
        <ChunkedCatalogGrid key={sig} items={items} label={`${cat.label} results`} aspect={aspect} />
      ) : (
        <CatalogGrid key={sig} items={items} label={`${cat.label} results`} aspect={aspect} />
      )}
    </section>
  );
}

/** Batch 11: the large lazy catalogues render 36 tiles + "Load more". */
const CHUNKED = new Set<CategoryId>(["3d", "frames", "mockups", "grids", "charts", "animations"]);

function EmptyResults({ what, query }: { what: string; query: string }) {
  const count = useElements((s) => activeFilterCount(s.filters));
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 p-4 text-sm text-neutral-600" data-empty-results>
      <p>
        No {what.toLowerCase()} match{query.trim() ? ` “${query.trim()}”` : ""}
        {count ? " with these filters" : ""}.
      </p>
      {count > 0 && (
        <button type="button" onClick={() => useElements.getState().clearFilters()} className="mt-2 h-7 rounded-lg bg-violet-50 px-2.5 text-xs font-medium text-violet-800 hover:bg-violet-100">
          Clear filters
        </button>
      )}
    </div>
  );
}

function IconsSection({ query, limit, onOpenIcons }: { query: string; limit?: number; onOpenIcons: () => void }) {
  const search = useIconSearch(query);
  return (
    <section aria-label="Icons">
      <SectionTitle action={<SeeAll onClick={onOpenIcons} label="See all icons" />}>Icons</SectionTitle>
      <IconGrid search={search} limit={limit} />
    </section>
  );
}

function IconsBody({ query, onOpenIcons }: { query: string; onOpenIcons: () => void }) {
  return (
    <>
      <IconsSection query={query} onOpenIcons={onOpenIcons} />
      {query.trim() && <StockIconResults query={query} />}
    </>
  );
}

/** Batch 6P: Pixabay illustrations + vectors for a Graphics search (hidden when Pixabay is not configured). */
function PixabayGraphicsResults({ query, color, orientation }: { query: string; color: string | null; orientation: string }) {
  const configured = usePixabayConfigured();
  if (!configured) return null;
  const colors = pixabayColorFor(color);
  const o = orientation === "horizontal" || orientation === "vertical" ? orientation : undefined;
  return <PixabayGrid params={{ q: query.trim(), image_type: "illustration", colors: colors ?? "transparent", orientation: o }} kind="graphic" label="Studio illustrations" />;
}

function PhotosBody({ chip, query, filtered }: { chip: string; query: string; filtered: boolean }) {
  const configured = usePixabayConfigured();
  return configured ? <PixabayPhotosBody chip={chip} query={query} filtered={filtered} /> : <OpenversePhotosBody chip={chip} query={query} filtered={filtered} />;
}

const photoTopic = (chip: string) => categoryById("photos")!.chips.find((c) => c.id === chip)?.label ?? "";

/** Openverse + curated results (the Pixabay fallback when it errors / is offline). */
function FallbackPhotos({ q }: { q: string }) {
  const search = usePhotoSearch(q);
  return <PhotoGrid search={search} />;
}

/** Batch 6P: Pixabay is the primary live source; Openverse + curated stay as the offline / unconfigured fallback. */
function PixabayPhotosBody({ chip, query, filtered }: { chip: string; query: string; filtered: boolean }) {
  const filters = useElements((s) => s.filters);
  const [editorsChoice, setEditorsChoice] = useState(false);
  const q = query.trim() || photoTopic(chip);
  const orientation = filters.orientation === "horizontal" || filters.orientation === "vertical" ? filters.orientation : undefined;
  const params = { q, image_type: "photo" as const, orientation, colors: pixabayColorFor(filters.color), editors_choice: editorsChoice || undefined };
  const browsing = !q && !filtered && !editorsChoice;
  return (
    <>
      <div className="flex h-7 items-center justify-between gap-2">
        <p className="truncate text-xs text-neutral-500">Click to add, or drag onto the page, a frame or a grid slot.</p>
        <button type="button" aria-pressed={editorsChoice} onClick={() => setEditorsChoice((v) => !v)} className={cx("h-7 shrink-0 rounded-full border px-2.5 text-xs font-medium", editorsChoice ? "border-violet-600 bg-violet-50 text-violet-800" : "border-neutral-300 text-neutral-700 hover:bg-neutral-50")}>
          Editor&apos;s choice
        </button>
      </div>
      <PhotosStudio params={params} browsing={browsing} fallback={<FallbackPhotos q={q} />} />
    </>
  );
}

function OpenversePhotosBody({ chip, query, filtered }: { chip: string; query: string; filtered: boolean }) {
  const search = usePhotoSearch(query.trim() || photoTopic(chip));
  return (
    <>
      {filtered && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Colour, style and motion filters apply to Kanvas&apos;s own elements; photo filters arrive with Batch 6D.</p>}
      <p className="text-xs text-neutral-500">Click to add (or fill the selected frame or grid slot). Drag onto the page, a frame or a grid slot.</p>
      <PhotoGrid search={search} />
    </>
  );
}

/** Honest placeholder for a category whose catalogue lands in a later batch (no dead ends). */
function PlannedCategory({ cat }: { cat: ElementCategory }) {
  const st = useElements.getState();
  const related: { label: string; go: () => void }[] =
    cat.id === "videos"
      ? [{ label: "Browse photos", go: () => st.openCategory("photos") }, { label: "Animated stickers", go: () => st.openCategory("graphics", { chip: "stickers" }) }]
      : cat.id === "audio"
        ? [{ label: "Animated stickers", go: () => st.openCategory("graphics", { chip: "stickers" }) }]
        : [];
  return (
    <>
      <section aria-label={`${cat.label} coming soon`} data-placeholder={cat.id} className="flex flex-col items-center rounded-2xl border border-neutral-200 bg-gradient-to-b from-neutral-50 to-white px-4 py-6 text-center">
        <CategoryIcon id={cat.id} size={72} />
        <span className="mt-2 rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800">Coming in Batch {cat.batch}</span>
        <p className="mt-2 text-sm text-neutral-700">{cat.blurb}</p>
        <ul className="mt-3 space-y-1 text-xs text-neutral-500">
          {cat.planned.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        {related.length > 0 && (
          <div className="mt-4 flex flex-wrap justify-center gap-1.5">
            {related.map((r) => (
              <button key={r.label} type="button" onClick={r.go} className={cx("h-8 rounded-full border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-800 hover:bg-neutral-100")}>
                {r.label}
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
