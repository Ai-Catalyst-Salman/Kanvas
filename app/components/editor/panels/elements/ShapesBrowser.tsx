"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { SHAPE_PRESETS, SHAPE_SECTIONS, type ShapePreset, type ShapeSectionId } from "@/lib/shapes";
import { searchCatalog } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { SectionTitle, cx } from "../../ui";
import { SeeAll } from "../GraphicsLibrary";
import { CatalogGrid } from "./CatalogGrid";
import { ElementsSearchBar } from "./SearchFilter";
import { PillBar, PresetTile } from "./tiles";

/**
 * Batch 6S: Elements › Shapes (parity capture elements-capture-6S-shapes).
 * The drill-down shows one carousel per sub-category (4 tiles a page,
 * "Previous page" / "Next page" arrows overlaid so paging never moves
 * anything) with a "See all" that opens the sub-category's own view:
 * sticky "← Back to Shapes" header, scoped search, Filled / Outline /
 * Lines chips and the 24-at-a-time grid. Browsing is never an undo step.
 */

const PAGE = 4;

/** Carousel items: the solid shapes (and lines) of a section; outline twins live in See all. */
export const carouselItems = (id: ShapeSectionId): ShapePreset[] => SHAPE_PRESETS.filter((p) => p.sectionId === id && p.variant !== "outline");

export function ShapesHome() {
  return (
    <>
      {SHAPE_SECTIONS.map((s) => (
        <ShapeCarousel key={s.id} id={s.id} label={s.label} />
      ))}
    </>
  );
}

function ShapeCarousel({ id, label }: { id: ShapeSectionId; label: string }) {
  const items = useMemo(() => carouselItems(id), [id]);
  const [page, setPage] = useState(0);
  const pages = Math.ceil(items.length / PAGE);
  const shown = items.slice(page * PAGE, page * PAGE + PAGE);
  const arrow = "absolute top-1/2 z-[1] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white text-neutral-800 shadow-md ring-1 ring-black/10 hover:bg-neutral-50";
  return (
    <section aria-label={label} data-shape-section={id} data-page={page} data-pages={pages}>
      <SectionTitle action={<SeeAll onClick={() => useElements.getState().setChip(id)} label={`See all ${label}`} />}>{label}</SectionTitle>
      <div className="relative">
        <div className="grid h-[72px] grid-cols-4 gap-2" role="list" aria-label={`${label} page ${page + 1} of ${pages}`}>
          {shown.map((p) => (
            <div role="listitem" key={p.id}>
              <PresetTile preset={p} compact />
            </div>
          ))}
        </div>
        {page > 0 && (
          <button type="button" aria-label={`Previous page of ${label}`} title="Previous page" onClick={() => setPage((n) => Math.max(0, n - 1))} className={cx(arrow, "-left-2")}>
            <ChevronLeft size={16} aria-hidden />
          </button>
        )}
        {page < pages - 1 && (
          <button type="button" aria-label={`Next page of ${label}`} title="Next page" onClick={() => setPage((n) => Math.min(pages - 1, n + 1))} className={cx(arrow, "-right-2")}>
            <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </div>
    </section>
  );
}

const VARIANT_CHIPS = [
  { id: "all", label: "All" },
  { id: "filled", label: "Filled" },
  { id: "outline", label: "Outline" },
  { id: "line", label: "Lines" },
] as const;
type VariantChip = (typeof VARIANT_CHIPS)[number]["id"];

/** A sub-category's "See all": sticky header, scoped search, style chips, chunked grid. */
export function ShapesSeeAll({ id }: { id: ShapeSectionId }) {
  const section = SHAPE_SECTIONS.find((s) => s.id === id)!;
  const query = useElements((s) => s.nav.query);
  const filters = useElements((s) => s.filters);
  const [variant, setVariant] = useState<VariantChip>("all");
  const st = useElements.getState();
  const items = useMemo(
    () => searchCatalog({ category: "shapes", chip: id, query, filters }).filter((i) => variant === "all" || i.variant === variant),
    [id, query, filters, variant],
  );
  const sig = `${id}|${query}|${variant}|${JSON.stringify(filters)}`;
  return (
    <div className="space-y-4" data-drilldown="shapes" data-see-all={id}>
      <div className="sticky top-0 z-[1] -mx-4 space-y-2 bg-white px-4 pb-2 pt-0.5">
        <div className="flex h-8 items-center gap-1">
          <button type="button" aria-label="Back to Shapes" title="Back" onClick={() => st.openCategory("shapes")} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
            <ArrowLeft size={18} aria-hidden />
          </button>
          <h3 className="truncate text-sm font-semibold text-neutral-900">{section.label}</h3>
        </div>
        <ElementsSearchBar label={`Search ${section.label.toLowerCase()}`} value={query} onChange={(q) => st.setScopedQuery(q)} />
        <PillBar items={VARIANT_CHIPS} value={variant} onChange={setVariant} label={`${section.label} styles`} />
      </div>
      <div id="elements-results" role="group" aria-label={`${section.label} elements`}>
        {items.length ? (
          <section aria-label={`All ${section.label}`}>
            <SectionTitle>
              {query.trim() ? "Results" : VARIANT_CHIPS.find((v) => v.id === variant)!.label} <span className="font-normal text-neutral-500">· {items.length}</span>
            </SectionTitle>
            <CatalogGrid key={sig} items={items} label={`${section.label} results`} />
          </section>
        ) : (
          <div className="rounded-xl border border-dashed border-neutral-300 p-4 text-sm text-neutral-600" data-empty-results>
            No {variant === "all" ? "shapes" : VARIANT_CHIPS.find((v) => v.id === variant)!.label.toLowerCase()} in {section.label}
            {query.trim() ? ` match “${query.trim()}”` : ""}.
          </div>
        )}
      </div>
    </div>
  );
}
