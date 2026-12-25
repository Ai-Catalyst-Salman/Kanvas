import type { Page } from "../schema";

/**
 * Batch 15: the studio template library (84+ templates over 8 categories).
 *
 * This module is the only part in the editor's first chunks, and it holds no
 * template content: types, filters, search, stars and the lazy loaders.
 *  - `loadStudioIndex()` imports the metadata index (./manifest) once
 *    the Templates drawer opens;
 *  - `loadStudioPages(meta)` imports that template's category module
 *    (./builders/<category>) only when one of its cards is shown, previewed
 *    or applied, and builds the pages once per session.
 * The 10 Batch 3 built-ins (lib/templates.ts) and imported Figma packs
 * (lib/templateCatalog.ts) merge into the same gallery unchanged.
 */

export const STUDIO_CATEGORIES = ["Events & Wedding", "Presentations", "Social Media", "Business", "Posters & Flyers", "Invitations & Cards", "Menus & Forms", "Infographics"] as const;
export type StudioCategory = (typeof STUDIO_CATEGORIES)[number];

export const TEMPLATE_FORMATS = ["All sizes", "16:9 Deck", "1:1 Post", "9:16 Story", "A4 / Print", "Multi-page"] as const;
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number];

export type StudioModule = "events" | "presentations" | "social" | "business" | "posters" | "invitations" | "menus" | "infographics";

export interface StudioMeta {
  id: string;
  title: string;
  category: StudioCategory;
  tags: string[];
  width: number;
  height: number;
  pageCount: number;
  /** Colour story: background, surface, accent, second accent, ink. */
  palette: [string, string, string, string, string];
  /** Heading and body families (Brand Kit style maps these to the kit's fonts). */
  fonts: [string, string];
  module: StudioModule;
  /** Print piece that is not A-series shaped (business card, badge, letterhead…). */
  print?: boolean;
}

/** Batch 3 built-ins, placed in the new categories (ids unchanged). */
export const LEGACY_CATEGORY: Record<string, StudioCategory> = {
  "luxury-event-pitch": "Events & Wedding",
  "moodboard-decor": "Events & Wedding",
  "corporate-event-proposal": "Events & Wedding",
  "grand-opening-post": "Social Media",
  "save-the-date-story": "Social Media",
  "jazz-night-poster": "Posters & Flyers",
  "harvest-market-flyer": "Posters & Flyers",
  "quarterly-review": "Presentations",
  "event-producer-resume": "Business",
  "wedding-invitation": "Invitations & Cards",
};

// ---------------------------------------------------------------- lazy loading

type BuilderModule = { BUILDERS: Record<string, () => Page[]> };

/** A builder chunk plus the (lazy) sheet / table / form presets its pages use. */
const withPresets = (load: () => Promise<BuilderModule>) => () =>
  Promise.all([import("../modulePresets"), import("./primitives"), load()]).then(([mp, prim, m]) => {
    prim.providePresets(mp);
    return m;
  });

const MODULES: Record<StudioModule, () => Promise<BuilderModule>> = {
  events: withPresets(() => import("./builders/eventsWedding")),
  presentations: withPresets(() => import("./builders/presentations")),
  social: withPresets(() => import("./builders/socialMedia")),
  business: withPresets(() => import("./builders/businessCorporate")),
  posters: withPresets(() => import("./builders/postersFlyers")),
  invitations: withPresets(() => import("./builders/invitationsCards")),
  menus: withPresets(() => import("./builders/menusCatalogsForms")),
  infographics: withPresets(() => import("./builders/infographicsData")),
};

let index: StudioMeta[] | null = null;
let indexLoad: Promise<StudioMeta[]> | null = null;
let indexVersion = 0;
const indexListeners = new Set<() => void>();

export const studioIndex = () => index;
export const studioIndexVersion = () => indexVersion;
export function subscribeStudioIndex(l: () => void): () => void {
  indexListeners.add(l);
  return () => indexListeners.delete(l);
}

/** The metadata index (a lazy chunk), loaded once per page load; retried after a failure. */
export function loadStudioIndex(): Promise<StudioMeta[]> {
  if (index) return Promise.resolve(index);
  indexLoad ??= import("./manifest")
    .then((m) => {
      const list: StudioMeta[] = m.STUDIO_TEMPLATES;
      index = list;
      indexVersion++;
      for (const l of indexListeners) l();
      return list;
    })
    .catch((e) => {
      indexLoad = null;
      throw e;
    });
  return indexLoad as Promise<StudioMeta[]>;
}

const built = new Map<string, Page[]>();
const building = new Map<string, Promise<Page[]>>();

/** Pages already built this session (thumbnails render from these without waiting). */
export const studioPagesNow = (id: string): Page[] | undefined => built.get(id);

/** One studio template's pages: imports its category module on first use, builds once. */
export function loadStudioPages(meta: Pick<StudioMeta, "id" | "module">): Promise<Page[]> {
  const done = built.get(meta.id);
  if (done) return Promise.resolve(done);
  let p = building.get(meta.id);
  if (!p) {
    p = MODULES[meta.module]().then((m) => {
      const b = m.BUILDERS[meta.id];
      if (!b) throw new Error("This template is unavailable.");
      const pages = b();
      built.set(meta.id, pages);
      return pages;
    });
    building.set(meta.id, p);
    p.catch(() => building.delete(meta.id));
  }
  return p;
}

// ---------------------------------------------------------------- formats & search

export interface GalleryLike {
  id: string;
  title: string;
  category: string;
  tags: string[];
  width: number;
  height: number;
  pageCount: number;
  print?: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.03;

/** Formats a size belongs to (a size can be both "A4 / Print" and "Multi-page"). */
export function formatsOf(t: Pick<GalleryLike, "width" | "height" | "pageCount" | "print">): TemplateFormat[] {
  const r = t.width / t.height;
  const out: TemplateFormat[] = [];
  if (near(r, 16 / 9)) out.push("16:9 Deck");
  if (near(r, 1)) out.push("1:1 Post");
  if (near(r, 9 / 16)) out.push("9:16 Story");
  const long = Math.max(r, 1 / r);
  if (t.print || (long > 1.26 && long <= 1.5)) out.push("A4 / Print");
  if (t.pageCount > 1) out.push("Multi-page");
  return out;
}

export const matchesFormat = (t: GalleryLike, f: TemplateFormat) => f === "All sizes" || formatsOf(t).includes(f);

const FORMAT_WORDS: Record<TemplateFormat, string> = {
  "All sizes": "",
  "16:9 Deck": "16:9 deck slides presentation landscape widescreen",
  "1:1 Post": "1:1 square post instagram",
  "9:16 Story": "9:16 story reel vertical",
  "A4 / Print": "a4 print printable document",
  "Multi-page": "multi-page multipage deck",
};

/** Everything a search word can match: title, category, tags, size, format and page count. */
export function searchText(t: GalleryLike): string {
  const w = Math.round(t.width);
  const h = Math.round(t.height);
  return [t.title, t.category, ...t.tags, `${w}x${h}`, `${w}×${h}`, String(w), String(h), `${t.pageCount} page${t.pageCount > 1 ? "s" : ""}`, ...formatsOf(t).map((f) => FORMAT_WORDS[f])].join(" ").toLowerCase();
}

export function filterGallery<T extends GalleryLike>(list: T[], query: string, category: string, format: TemplateFormat, starred?: ReadonlySet<string>): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = list.filter((t) => {
    if (category === "Starred") {
      if (!starred?.has(t.id)) return false;
    } else if (category !== "All" && t.category !== category) return false;
    if (!matchesFormat(t, format)) return false;
    if (!words.length) return true;
    const hay = searchText(t);
    return words.every((w) => hay.includes(w));
  });
  if (!words.length) return hits;
  // Title matches first (stable), so the best match is never behind "Load more".
  const inTitle = (t: T) => (words.every((w) => t.title.toLowerCase().includes(w)) ? 0 : 1);
  return hits.map((t, i) => [inTitle(t), i, t] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

// ---------------------------------------------------------------- stars (this browser)

export const TEMPLATE_STARS_KEY = "easel:template-stars:v1";
const STAR_ID = /^[a-z0-9-]{1,120}$/;
const MAX_STARS = 500;

let stars: Set<string> | null = null;
let starsVersion = 0;
const starListeners = new Set<() => void>();

export function parseStars(json: string | null): Set<string> {
  try {
    const v = json ? JSON.parse(json) : null;
    const ids = Array.isArray(v?.ids) ? v.ids : [];
    return new Set(ids.filter((x: unknown): x is string => typeof x === "string" && STAR_ID.test(x)).slice(0, MAX_STARS));
  } catch {
    return new Set();
  }
}

export function starredTemplates(): ReadonlySet<string> {
  if (!stars) stars = typeof localStorage === "undefined" ? new Set() : parseStars(localStorage.getItem(TEMPLATE_STARS_KEY));
  return stars;
}
export const templateStarsVersion = () => starsVersion;
export function subscribeTemplateStars(l: () => void): () => void {
  starListeners.add(l);
  return () => starListeners.delete(l);
}

/** Star or unstar a template (persisted in this browser only; never in documents or Drive). */
export function toggleTemplateStar(id: string): boolean {
  if (!STAR_ID.test(id)) return false;
  const next = new Set(starredTemplates());
  const on = !next.has(id);
  if (on) next.add(id);
  else next.delete(id);
  if (next.size > MAX_STARS) return false;
  stars = next;
  try {
    localStorage.setItem(TEMPLATE_STARS_KEY, JSON.stringify({ version: 1, ids: [...next] }));
  } catch {
    /* storage full or blocked: the star still applies for this session */
  }
  starsVersion++;
  for (const l of starListeners) l();
  return on;
}

/** Test hook: forget the cached stars (re-read from storage next time). */
export function resetTemplateStarsForTests() {
  stars = null;
  starsVersion++;
}
