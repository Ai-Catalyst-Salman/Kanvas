import { DEFAULT_FILTERS, categoryById, elementCatalog, parentOf, searchCatalog, type ElementFilters, type ElementItem, type ParentId } from "./elements";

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
  /**
   * Batch 30: how the hits were found. "exact" = every typed word (Batch 27 behaviour); "stem" = the exact hits
   * followed by those matching every word once plurals / punctuation are folded ("circles" → circle); "synonyms"; "some" = no item has every word, so items matching the
   * most words come first ("wedding card", "gold frame").
   */
  tier: "exact" | "stem" | "synonyms" | "some" | "none";
  /** The normalized words (lower-case, punctuation-free, plurals folded) the local sub-sections search with. */
  terms: string[];
}

/**
 * Batch 30: singular form of an English word ("flowers" → flower, "berries" → berry, "boxes" → box,
 * "glasses" → glass). Words of 3 letters or fewer and ones ending in "ss" / "us" / "is" stay as they are.
 */
export function singular(w: string): string {
  if (w.length <= 3 || /(ss|us|is)$/.test(w)) return w;
  if (/[^aeiou]ies$/.test(w)) return `${w.slice(0, -3)}y`;
  if (/(ches|shes|xes|zes|sses)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s")) return w.slice(0, -1);
  return w;
}

/** Batch 30: the words of a query: lower-case, "3-D" / "3 d" → 3d, punctuation dropped, duplicates removed. */
export function normalizeTerms(q: string): string[] {
  const t = q
    .toLowerCase()
    .replace(/\b3[\s-]?d\b/g, "3d")
    .replace(/[^\p{L}\p{N}&\s-]+/gu, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
  return [...new Set(t)];
}

/** Batch 30: a word matches a haystack as typed or in its singular form. */
const hasTerm = (hay: string, t: string) => hay.includes(t) || hay.includes(singular(t));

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
  const terms = normalizeTerms(q);
  if (!q || !terms.length) return { query: q, groups: [], total: 0, usedSynonyms: false, tier: "none", terms };
  let hits = searchCatalog({ query: q, filters }, items);
  let tier: UnifiedResult["tier"] = hits.length ? "exact" : "none";
  // Everything below only runs when the exact words found nothing, so Batch 27's exact results never change.
  let pool: ElementItem[] | null = null;
  const all = () => (pool ??= searchCatalog({ filters }, items));
  // 1. Plurals and punctuation ("circles", "Flowers!", "3-D"): their matches follow the exact ones (Batch 27's
  //    exact results keep their order at the top; a query already in singular, plain words adds nothing).
  const typed = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.some((t) => singular(t) !== t) || terms.join(" ") !== typed.join(" ")) {
    const seen = new Set(hits.map((h) => h.key));
    const extra = all().filter((i) => {
      if (seen.has(i.key)) return false;
      const hay = hayOf(i, items);
      return terms.every((t) => hasTerm(hay, t));
    });
    if (extra.length) {
      hits = [...hits, ...extra];
      tier = "stem";
    }
  }
  if (!hits.length) {
    // 2. Synonyms (a word without synonyms must still match as typed or singular).
    const alts = terms.map((t) => [t, ...(SYNONYMS[t] ?? SYNONYMS[singular(t)] ?? [])]);
    if (alts.some((a) => a.length > 1)) {
      hits = all().filter((i) => {
        const hay = hayOf(i, items);
        return alts.every((a) => a.some((t) => hasTerm(hay, t)));
      });
      if (hits.length) tier = "synonyms";
    }
  }
  if (!hits.length && terms.length > 1) {
    // 3. No item has every word: items matching the most words (with synonyms) first, catalogue order within a score.
    const alts = terms.map((t) => [t, ...(SYNONYMS[t] ?? SYNONYMS[singular(t)] ?? [])]);
    hits = all()
      .map((i, n) => {
        const hay = hayOf(i, items);
        return { i, n, score: alts.reduce((s, a) => s + (a.some((t) => hasTerm(hay, t)) ? 1 : 0), 0) };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.n - b.n)
      .map((x) => x.i);
    if (hits.length) tier = "some";
  }
  const usedSynonyms = tier === "synonyms";
  const by = new Map<ParentId, ElementItem[]>();
  for (const h of hits) {
    const s = sectionOf(h);
    const list = by.get(s);
    if (list) list.push(h);
    else by.set(s, [h]);
  }
  const groups = UNIFIED_SECTIONS.filter((s) => by.has(s.id)).map((s) => ({ ...s, items: by.get(s.id)! }));
  return { query: q, groups, total: hits.length, usedSynonyms, tier, terms };
}

/** The first `n` items of each group (the All view's capped preview). */
export const previewGroups = (r: UnifiedResult, n = SECTION_PREVIEW) => r.groups.map((g) => ({ ...g, items: g.items.slice(0, n), more: g.items.length > n }));

/** Quick suggestion tags for the zero-results state. */
export const EMPTY_SUGGESTIONS = ["circle", "arrow", "frame", "flower", "chart", "star"];

