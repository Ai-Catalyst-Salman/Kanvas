import { DEFAULT_FILTERS, categoryById, elementCatalog, parentOf, queryTerms, searchCatalog, type ElementFilters, type ElementItem, type ParentId } from "./elements";

/**
 * Batch 27: one search across every Elements category (Canva-style). Local
 * catalogues are searched synchronously from a memoized index; photos, videos
 * and icons come from their own debounced, AbortController-cancelled hooks and
 * never block these results. Videos and Audio have no local catalogue yet, so
 * they never produce a section.
 */

/** Unified result sections in display order (parent categories; network photos are added by the panel). */
export const UNIFIED_SECTIONS: readonly { id: ParentId; label: string }[] = [
  { id: "graphics", label: "Graphics" },
  { id: "photos", label: "Photos" },
  { id: "shapes", label: "Shapes" },
  { id: "frames", label: "Frames" },
  { id: "grids", label: "Grids" },
  { id: "3d", label: "3D" },
  { id: "animations", label: "Animations" },
  { id: "charts", label: "Charts" },
  { id: "tables", label: "Tables" },
  { id: "sheets", label: "Sheets" },
  { id: "forms", label: "Forms" },
  { id: "videos", label: "Videos" },
  { id: "audio", label: "Audio" },
];

/** Items shown per section in the All view before "See all". */
export const SECTION_PREVIEW = 6;
/** Debounce for remote stock searches (photos / videos / graphics), ms. */
export const STOCK_DEBOUNCE_MS = 280;

/**
 * Synonyms, used only when the exact words match nothing, so existing
 * searches keep their exact results and near-misses still find something.
 */
export const SYNONYMS: Record<string, string[]> = {
  circle: ["round", "ellipse", "oval", "ring", "dot"],
  round: ["circle", "ellipse"],
  arrow: ["pointer", "direction", "chevron"],
  wedding: ["love", "heart", "floral", "ring", "romantic", "bride", "celebrate"],
  marriage: ["wedding", "love", "ring"],
  flower: ["floral", "flowers", "botanical", "leaf", "petal", "rose"],
  floral: ["flower", "botanical", "leaf"],
  gold: ["golden", "yellow", "metallic", "luxury"],
  golden: ["gold", "yellow"],
  pie: ["donut", "doughnut", "chart"],
  donut: ["pie", "doughnut"],
  table: ["grid", "schedule", "pricing", "spreadsheet"],
  photo: ["image", "picture", "grid", "frame"],
  picture: ["photo", "image", "frame"],
  square: ["rectangle", "box"],
  rectangle: ["square", "box"],
  line: ["divider", "connector", "stroke"],
  star: ["sparkle", "burst"],
  party: ["celebrate", "confetti", "birthday"],
};

export interface UnifiedGroup {
  id: ParentId;
  label: string;
  items: ElementItem[];
}

export interface UnifiedResult {
  query: string;
  groups: UnifiedGroup[];
  total: number;
  /** True when the exact words matched nothing and synonyms were used. */
  usedSynonyms: boolean;
}

// Memoized search text per item (rebuilt only when the catalogue array changes).
let indexFor: ElementItem[] | null = null;
let index = new Map<string, string>();
function hayOf(item: ElementItem, items: ElementItem[]): string {
  if (indexFor !== items) {
    indexFor = items;
    index = new Map(items.map((i) => [i.key, `${i.title} ${i.tags.join(" ")} ${i.collection} ${categoryById(i.category)?.label ?? ""} ${i.kind}`.toLowerCase()]));
  }
  return index.get(item.key) ?? "";
}

/** Parent section of an item (Mockups → Frames, Stickers / Lines stay with their parents). */
export const sectionOf = (item: ElementItem): ParentId => parentOf(item.category);

/**
 * Search every local Elements catalogue at once and group the hits by parent
 * category in UNIFIED_SECTIONS order. Empty query → no groups.
 */
export function unifiedSearch(query: string, opts: { filters?: ElementFilters; items?: ElementItem[] } = {}): UnifiedResult {
  const q = query.trim();
  const items = opts.items ?? elementCatalog();
  const filters = opts.filters ?? DEFAULT_FILTERS;
  if (!q) return { query: q, groups: [], total: 0, usedSynonyms: false };
  let hits = searchCatalog({ query: q, filters }, items);
  let usedSynonyms = false;
  if (!hits.length) {
    const terms = queryTerms(q);
    const alts = terms.map((t) => [t, ...(SYNONYMS[t] ?? [])]);
    if (alts.some((a) => a.length > 1)) {
      hits = searchCatalog({ filters }, items).filter((i) => {
        const hay = hayOf(i, items);
        return alts.every((a) => a.some((t) => hay.includes(t)));
      });
      usedSynonyms = hits.length > 0;
    }
  }
  const by = new Map<ParentId, ElementItem[]>();
  for (const h of hits) {
    const s = sectionOf(h);
    const list = by.get(s);
    if (list) list.push(h);
    else by.set(s, [h]);
  }
  const groups = UNIFIED_SECTIONS.filter((s) => by.has(s.id)).map((s) => ({ ...s, items: by.get(s.id)! }));
  return { query: q, groups, total: hits.length, usedSynonyms };
}

/** The first `n` items of each group (the All view's capped preview). */
export const previewGroups = (r: UnifiedResult, n = SECTION_PREVIEW) => r.groups.map((g) => ({ ...g, items: g.items.slice(0, n), more: g.items.length > n }));

/** Quick suggestion tags for the zero-results state. */
export const EMPTY_SUGGESTIONS = ["circle", "arrow", "frame", "flower", "chart", "star"];

