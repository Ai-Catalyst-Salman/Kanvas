import { create } from "zustand";
import {
  DEFAULT_FILTERS,
  EMPTY_STARRED,
  RECENT_SEARCHES_KEY,
  STARRED_STORAGE_KEY,
  catalogItem,
  isNested,
  mergeStarred,
  parentOf,
  parseRecentSearches,
  parseStarred,
  pushRecentSearch,
  serializeRecentSearches,
  serializeStarred,
  toggleStarred,
  type CategoryId,
  type ElementFilters,
  type StarredData,
} from "@/lib/elements";
import type { RecentItem } from "./editor";

/**
 * Batch 6A: Elements panel UI state. Deliberately outside the editor store,
 * so browsing, searching, filtering, drill-down navigation and starring are
 * never undo steps (the zundo history only tracks the document).
 */

export interface ElementsNav {
  /** Open drill-down, or null for the Elements landing view. */
  category: CategoryId | null;
  /** Selected chip inside the drill-down ("all" or a chip id). */
  chip: string;
  /** Scoped search inside the drill-down. */
  query: string;
  /** "See more like this" seed item key. */
  like: string | null;
}

export interface InfoAnchor {
  key: string;
  rect: { left: number; top: number; right: number; bottom: number };
}

export const ROOT_NAV: ElementsNav = Object.freeze({ category: null, chip: "all", query: "", like: null }) as ElementsNav;

interface ElementsState {
  nav: ElementsNav;
  filters: ElementFilters;
  recentSearches: string[];
  starred: StarredData;
  /** The open "…" info popover. */
  info: InfoAnchor | null;

  openCategory: (category: CategoryId, opts?: Partial<Omit<ElementsNav, "category">>) => void;
  /** One level up: nested category → its parent, parent → landing. */
  back: () => void;
  /** Straight to the landing view (closing the drawer, cross-category jumps). */
  home: () => void;
  setChip: (chip: string) => void;
  setScopedQuery: (query: string) => void;
  /** "See more like this": the item's category, its collection chip, ranked by similarity. */
  seeMoreLike: (key: string) => void;
  /** A tag in the info popover: search that tag inside the item's category. */
  searchTag: (key: string, tag: string) => void;
  clearLike: () => void;

  setFilters: (patch: Partial<ElementFilters>) => void;
  clearFilters: () => void;

  pushSearch: (q: string) => void;
  removeSearch: (q: string) => void;
  clearSearches: () => void;

  toggleStar: (item: RecentItem) => void;
  /** Replace stars (local load, Drive pull). */
  setStarred: (d: StarredData) => void;

  openInfo: (a: InfoAnchor) => void;
  closeInfo: () => void;
}

export const useElements = create<ElementsState>()((set, get) => ({
  nav: ROOT_NAV,
  filters: DEFAULT_FILTERS,
  recentSearches: [],
  starred: EMPTY_STARRED,
  info: null,

  openCategory: (category, opts) => set({ nav: { category, chip: opts?.chip ?? "all", query: opts?.query ?? "", like: opts?.like ?? null }, info: null }),
  // Batch 6R: a nested category (3D, Animations, Sheets, Forms, Mockups) goes back to its parent's drill-down.
  back: () => {
    const c = get().nav.category;
    set({ nav: c && isNested(c) ? { ...ROOT_NAV, category: parentOf(c) } : ROOT_NAV, info: null });
  },
  home: () => set({ nav: ROOT_NAV, info: null }),
  setChip: (chip) => set((s) => (s.nav.chip === chip && !s.nav.like ? s : { nav: { ...s.nav, chip, like: null } })),
  setScopedQuery: (query) => set((s) => (s.nav.query === query ? s : { nav: { ...s.nav, query } })),
  seeMoreLike: (key) => {
    const item = catalogItem(key);
    if (!item) return;
    set({ nav: { category: item.category, chip: "all", query: "", like: key }, info: null });
  },
  searchTag: (key, tag) => {
    const item = catalogItem(key);
    if (!item) return;
    set({ nav: { category: item.category, chip: "all", query: tag, like: null }, info: null });
  },
  clearLike: () => set((s) => ({ nav: { ...s.nav, like: null } })),

  setFilters: (patch) => set((s) => ({ filters: { ...s.filters, ...patch } })),
  clearFilters: () => set({ filters: DEFAULT_FILTERS }),

  pushSearch: (q) => set((s) => {
    const next = pushRecentSearch(s.recentSearches, q);
    return next === s.recentSearches ? s : { recentSearches: next };
  }),
  removeSearch: (q) => set((s) => ({ recentSearches: s.recentSearches.filter((x) => x !== q) })),
  clearSearches: () => set({ recentSearches: [] }),

  toggleStar: (item) => set({ starred: toggleStarred(get().starred, item) }),
  setStarred: (starred) => set({ starred }),

  openInfo: (info) => set({ info }),
  closeInfo: () => set((s) => (s.info ? { info: null } : s)),
}));

/** Load persisted stars + recent searches, then keep storage in step (signed-out fallback; Drive syncs on top). */
export function persistElementsPrefs(): () => void {
  try {
    const stars = parseStarred(localStorage.getItem(STARRED_STORAGE_KEY));
    if (stars.items.length || stars.removed.length) useElements.setState((s) => ({ starred: mergeStarred(s.starred, stars) }));
    const searches = parseRecentSearches(localStorage.getItem(RECENT_SEARCHES_KEY));
    if (searches.length) useElements.setState({ recentSearches: searches });
  } catch {
    /* storage unavailable */
  }
  return useElements.subscribe((s, p) => {
    try {
      if (s.starred !== p.starred) localStorage.setItem(STARRED_STORAGE_KEY, serializeStarred(s.starred));
      if (s.recentSearches !== p.recentSearches) localStorage.setItem(RECENT_SEARCHES_KEY, serializeRecentSearches(s.recentSearches));
    } catch {
      /* quota / private mode: kept in memory */
    }
  });
}
