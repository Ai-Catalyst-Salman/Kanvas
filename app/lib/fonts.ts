/**
 * Curated Google Fonts catalogue (all SIL OFL or Apache 2.0) and a lazy
 * loader. One stylesheet per family declares every weight; the browser only
 * downloads glyph files for faces that are actually used. Callers await
 * `loadFont()` (which ends with `document.fonts.ready`) before measuring.
 *
 * Batch 4E-3: the 44 bundled families are always available synchronously; the
 * extended open-source Google Fonts catalogue (~1,200 families) is a static
 * manifest loaded on demand (see "extended catalogue" below). Drawer rows use
 * tiny text-subset preview faces instead of the full fonts.
 */

export type FontCategory = "Sans Serif" | "Serif" | "Display" | "Handwriting" | "Monospaced";

export interface FontDef {
  family: string;
  category: FontCategory;
  /** css2 axis spec, e.g. "wght@100..900" or "ital,wght@0,400;0,700;1,400". */
  axes: string;
  /** Upright weights available (for disabling Bold). */
  weights: number[];
  italic: boolean;
}

const range = (a: number, b: number) => Array.from({ length: (b - a) / 100 + 1 }, (_, i) => a + i * 100);
const v = (family: string, category: FontCategory, min: number, max: number, italic: boolean): FontDef => ({
  family,
  category,
  axes: italic ? `ital,wght@0,${min}..${max};1,${min}..${max}` : `wght@${min}..${max}`,
  weights: range(min, max),
  italic,
});
const s = (family: string, category: FontCategory, weights: number[], italicWeights: number[] = []): FontDef => ({
  family,
  category,
  axes: italicWeights.length
    ? `ital,wght@${[...weights.map((w) => `0,${w}`), ...italicWeights.map((w) => `1,${w}`)].join(";")}`
    : weights.length === 1 && weights[0] === 400
      ? ""
      : `wght@${weights.join(";")}`,
  weights,
  italic: italicWeights.length > 0,
});

export const FONT_CATALOGUE: FontDef[] = [
  v("Inter", "Sans Serif", 100, 900, true),
  v("Roboto", "Sans Serif", 100, 900, true),
  v("Open Sans", "Sans Serif", 300, 800, true),
  v("Montserrat", "Sans Serif", 100, 900, true),
  s("Poppins", "Sans Serif", range(100, 900), range(100, 900)),
  s("Lato", "Sans Serif", [100, 300, 400, 700, 900], [100, 300, 400, 700, 900]),
  v("DM Sans", "Sans Serif", 100, 900, true),
  v("Work Sans", "Sans Serif", 100, 900, true),
  v("Nunito", "Sans Serif", 200, 900, true),
  v("Raleway", "Sans Serif", 100, 900, true),
  v("Rubik", "Sans Serif", 300, 900, true),
  v("Manrope", "Sans Serif", 200, 800, false),
  v("Space Grotesk", "Sans Serif", 300, 700, false),
  v("Outfit", "Sans Serif", 100, 900, false),
  v("Archivo", "Sans Serif", 100, 900, true),
  v("Public Sans", "Sans Serif", 100, 900, true),
  v("League Spartan", "Sans Serif", 100, 900, false),
  v("Josefin Sans", "Sans Serif", 100, 700, true),

  v("Playfair Display", "Serif", 400, 900, true),
  s("Merriweather", "Serif", [300, 400, 700, 900], [300, 400, 700, 900]),
  v("Lora", "Serif", 400, 700, true),
  s("Libre Baskerville", "Serif", [400, 700], [400]),
  v("EB Garamond", "Serif", 400, 800, true),
  s("Cormorant Garamond", "Serif", [300, 400, 500, 600, 700], [300, 400, 500, 600, 700]),
  s("DM Serif Display", "Serif", [400], [400]),
  v("Crimson Pro", "Serif", 200, 900, true),
  v("Roboto Slab", "Serif", 100, 900, false),
  s("Arvo", "Serif", [400, 700], [400, 700]),

  s("Bebas Neue", "Display", [400]),
  s("Anton", "Display", [400]),
  v("Oswald", "Display", 200, 700, false),
  s("Abril Fatface", "Display", [400]),
  s("Righteous", "Display", [400]),
  s("Lobster", "Display", [400]),
  s("Bungee", "Display", [400]),
  s("Alfa Slab One", "Display", [400]),

  s("Pacifico", "Handwriting", [400]),
  v("Caveat", "Handwriting", 400, 700, false),
  v("Dancing Script", "Handwriting", 400, 700, false),
  s("Great Vibes", "Handwriting", [400]),
  s("Satisfy", "Handwriting", [400]),
  s("Permanent Marker", "Handwriting", [400]),
  s("Shadows Into Light", "Handwriting", [400]),

  v("JetBrains Mono", "Monospaced", 100, 800, true),
  s("Space Mono", "Monospaced", [400, 700], [400, 700]),
  s("IBM Plex Mono", "Monospaced", [100, 200, 300, 400, 500, 600, 700], [100, 200, 300, 400, 500, 600, 700]),
];

export const FONT_CATEGORIES: FontCategory[] = ["Sans Serif", "Serif", "Display", "Handwriting", "Monospaced"];

/** Batch 4E-2: font drawer category tabs (label → catalogue category). */
export const FONT_TABS: { id: "all" | FontCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "Sans Serif", label: "Sans serif" },
  { id: "Serif", label: "Serif" },
  { id: "Display", label: "Display" },
  { id: "Handwriting", label: "Handwriting" },
  { id: "Monospaced", label: "Monospace" },
];

const SYNONYMS: Record<FontCategory, string> = {
  "Sans Serif": "sans serif sans-serif grotesk geometric",
  Serif: "serif roman book",
  Display: "display headline poster title",
  Handwriting: "handwriting script calligraphy brush cursive",
  Monospaced: "monospace monospaced mono code typewriter",
};
const haystacks = new WeakMap<FontDef, string>();
const haystack = (f: FontDef) => {
  let h = haystacks.get(f);
  if (!h) haystacks.set(f, (h = `${f.family} ${f.category} ${SYNONYMS[f.category]}`.toLowerCase()));
  return h;
};

/**
 * Search the bundled catalogue plus the extended Google Fonts manifest (once
 * loaded) by name, category and common synonyms ("mono", "script", "sans").
 * Bundled fonts come first, then the manifest in popularity order.
 */
export function searchFonts(query: string, category: "all" | FontCategory = "all"): FontDef[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return allFonts().filter((f) => (category === "all" || f.category === category) && words.every((w) => haystack(f).includes(w)));
}

/** Batch 4E-2: font size presets used by the toolbar's −/+ steppers and list. */
export const FONT_SIZE_PRESETS = [6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72, 80, 96, 120, 144, 180, 240];

/** Next preset size up or down; past either end, steps by 10% (clamped to 1..1000). */
export function stepFontSize(size: number, dir: 1 | -1): number {
  const s = Math.round(size * 10) / 10;
  if (dir > 0) {
    const next = FONT_SIZE_PRESETS.find((p) => p > s);
    return Math.min(1000, next ?? Math.round(s * 1.1));
  }
  const prev = [...FONT_SIZE_PRESETS].reverse().find((p) => p < s);
  return Math.max(1, prev ?? Math.floor(s * 0.9));
}

const FALLBACK: Record<FontCategory, string> = {
  "Sans Serif": "system-ui, sans-serif",
  Serif: "Georgia, serif",
  Display: "Impact, sans-serif",
  Handwriting: "cursive",
  Monospaced: "ui-monospace, monospace",
};

const byFamily = new Map(FONT_CATALOGUE.map((f) => [f.family.toLowerCase(), f]));

// ---------------------------------------------------------------- extended catalogue (lazy manifest)

/**
 * The extended Google Fonts catalogue lives in a static, versioned manifest
 * (`public/fonts/google-fonts-v1.json`, built by scripts/build-font-manifest.mjs).
 * It is fetched once, only when the Font drawer opens or a document uses a
 * family that is not bundled. Entries are `[family, category, upright, italic]`
 * with weights as digit strings ("1479" = 100, 400, 700, 900).
 */
export const FONT_MANIFEST_URL = "/fonts/google-fonts-v1.json";
const MANIFEST_CATEGORY: Record<string, FontCategory> = { s: "Sans Serif", r: "Serif", d: "Display", h: "Handwriting", m: "Monospaced" };
const SAFE_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/;

const extended = new Map<string, FontDef>();
let extendedList: FontDef[] = [];
let allList: FontDef[] = FONT_CATALOGUE;
/** Uploaded-font names in the current document: they win over manifest families of the same name. */
let shadowed = new Set<string>();
let catalogueVersion = 0;
const listeners = new Set<() => void>();

const digitsToWeights = (d: string) => [...new Set([...d].map((c) => Number(c) * 100))].filter((w) => w >= 100 && w <= 900).sort((a, b) => a - b);

/** Validate a manifest payload; malformed entries, unsafe names and bundled duplicates are dropped. */
export function parseFontManifest(data: unknown): FontDef[] {
  if (!data || typeof data !== "object" || (data as { version?: unknown }).version !== 1) return [];
  const rows = (data as { fonts?: unknown }).fonts;
  if (!Array.isArray(rows)) return [];
  const out: FontDef[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(0, 5000)) {
    if (!Array.isArray(r) || typeof r[0] !== "string" || typeof r[2] !== "string" || typeof r[3] !== "string") continue;
    const [family, cat, up, it] = r as [string, string, string, string];
    const category = MANIFEST_CATEGORY[cat];
    const weights = digitsToWeights(up);
    const key = family.toLowerCase();
    if (!category || !SAFE_FAMILY.test(family) || !weights.length || byFamily.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(s(family, category, weights, digitsToWeights(it)));
  }
  return out;
}

/** Make manifest fonts available to findFont / searchFonts (replaces any earlier registration). */
export function registerFontManifest(defs: FontDef[]): void {
  extended.clear();
  for (const d of defs) if (!byFamily.has(d.family.toLowerCase())) extended.set(d.family.toLowerCase(), d);
  extendedList = [...extended.values()];
  allList = [...FONT_CATALOGUE, ...extendedList];
  catalogueVersion++;
  for (const l of listeners) l();
}

/** Number of fonts searchable right now (bundled + registered manifest). */
export const allFonts = (): FontDef[] => allList;
export const isBundledFont = (stack: string) => byFamily.has(primaryFamily(stack).toLowerCase());
export const fontCatalogueVersion = () => catalogueVersion;
export function subscribeFontCatalogue(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let manifestLoad: Promise<boolean> | null = null;

/** Fetch and register the manifest once. Resolves false (bundled fonts only) when offline or not in a browser. */
export function loadFontManifest(): Promise<boolean> {
  if (extendedList.length) return Promise.resolve(true);
  if (typeof window === "undefined" || typeof fetch === "undefined") return Promise.resolve(false);
  manifestLoad ??= fetch(FONT_MANIFEST_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const defs = parseFontManifest(j);
      if (defs.length) registerFontManifest(defs);
      return defs.length > 0;
    })
    .catch(() => false)
    .then((ok) => {
      if (!ok) manifestLoad = null; // allow a retry later (e.g. back online)
      return ok;
    });
  return manifestLoad;
}

/** Called by the uploaded-font registry so uploads keep precedence over same-named manifest fonts. */
export function setShadowedFamilies(names: string[]): void {
  shadowed = new Set(names.map((n) => n.toLowerCase()));
}

/** First family name of a CSS font-family stack, without quotes. */
export function primaryFamily(stack: string): string {
  return (stack.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

export function findFont(stackOrFamily: string): FontDef | undefined {
  const key = primaryFamily(stackOrFamily).toLowerCase();
  return byFamily.get(key) ?? (shadowed.has(key) ? undefined : extended.get(key));
}

/**
 * Make sure every family used by these pages is known (loads the manifest
 * only if some text uses a family that is neither bundled nor uploaded).
 */
export async function ensureFontsKnown(pages: { elements: { type: string }[] }[]): Promise<void> {
  for (const p of pages)
    for (const e of p.elements)
      if (textFacesOf(e).some((f) => needsManifest(f.fontFamily))) {
        await loadFontManifest();
        return;
      }
}

export interface TextFace {
  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  html: string;
  uppercase: boolean;
}

/** Batch 6S: the text an element carries — text elements, and text typed inside shapes / line labels. */
export function textFacesOf(e: { type: string }): TextFace[] {
  const t = e as { type: string; fontFamily?: string; fontWeight?: number; italic?: boolean; html?: string; uppercase?: boolean; text?: { html: string; fontFamily: string; fontWeight: number; italic: boolean } };
  if (t.type === "text" && t.fontFamily) return [{ fontFamily: t.fontFamily, fontWeight: t.fontWeight ?? 400, italic: !!t.italic, html: t.html ?? "", uppercase: !!t.uppercase }];
  if (t.type === "shape" && t.text?.html && t.text.fontFamily) return [{ fontFamily: t.text.fontFamily, fontWeight: t.text.fontWeight ?? 400, italic: !!t.text.italic, html: t.text.html, uppercase: false }];
  return [];
}

const needsManifest = (stack: string) => !findFont(stack) && !shadowed.has(primaryFamily(stack).toLowerCase());

/** Resolve one family (stack) against the extended catalogue if it is not bundled or uploaded. */
export async function ensureFontKnown(stack: string): Promise<void> {
  if (needsManifest(stack)) await loadFontManifest();
}

// ---------------------------------------------------------------- lightweight previews

/** Family alias under which a row's preview face is registered (never used by documents). */
export const previewFamily = (family: string) => `Easel Preview ${family}`;

/** CSS stack for a drawer row: the tiny preview face, then the real face if already loaded, then the category fallback. */
export function previewStack(family: string): string {
  const def = findFont(family);
  if (!def) return fontStack(family);
  return `"${previewFamily(def.family)}", "${def.family}", ${FALLBACK[def.category]}`;
}

/** css2 URL for a subset that only contains the glyphs of `text` (a few KB). */
export function previewCssUrl(def: FontDef, text = def.family): string {
  const fam = encodeURIComponent(def.family).replace(/%20/g, "+");
  const w = def.weights.includes(400) ? 400 : def.weights[0];
  return `https://fonts.googleapis.com/css2?family=${fam}${w === 400 ? "" : `:wght@${w}`}&text=${encodeURIComponent(text)}&display=swap`;
}

const PREVIEW_CONCURRENCY = 6;
const previews = new Map<string, Promise<boolean>>();
const previewQueue: (() => void)[] = [];
let previewActive = 0;

function runPreviewJob<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      previewActive++;
      job()
        .then(resolve, reject)
        .finally(() => {
          previewActive--;
          previewQueue.shift()?.();
        });
    };
    if (previewActive < PREVIEW_CONCURRENCY) start();
    else previewQueue.push(start);
  });
}

/**
 * Load the preview face for one drawer row: a text-subset of the family's
 * regular weight registered under `previewFamily()`, so it never collides
 * with the full face used on the canvas. At most six load at once.
 */
export function ensureFontPreview(family: string, stillWanted: () => boolean = () => true): Promise<boolean> {
  const def = findFont(family);
  if (!def || typeof document === "undefined" || !("fonts" in document) || typeof FontFace === "undefined") return Promise.resolve(false);
  const hit = previews.get(def.family);
  if (hit) return hit;
  const p = runPreviewJob(async () => {
    // Rows scrolled past before their turn are skipped (and can queue again when seen).
    if (!stillWanted()) return false;
    try {
      const css = await fetch(previewCssUrl(def)).then((r) => (r.ok ? r.text() : ""));
      const url = /url\(\s*['"]?(https:\/\/fonts\.gstatic\.com\/[^'")\s]+)['"]?\s*\)/i.exec(css)?.[1];
      if (!url) return false;
      const face = new FontFace(previewFamily(def.family), `url("${url}")`, { display: "block" });
      document.fonts.add(face);
      await face.load();
      return true;
    } catch {
      return false;
    }
  });
  previews.set(def.family, p);
  void p.then((ok) => ok || previews.delete(def.family)); // failed (offline): retry when the row is seen again
  return p;
}

/** CSS font-family stack stored on text elements. */
export function fontStack(family: string): string {
  const def = findFont(family);
  const fallback = def ? FALLBACK[def.category] : "system-ui, sans-serif";
  return `"${def?.family ?? family}", ${fallback}`;
}

export function displayName(stack: string): string {
  return findFont(stack)?.family ?? primaryFamily(stack) ?? "Font";
}

export function hasBold(stack: string): boolean {
  const def = findFont(stack);
  return !def || def.weights.some((w) => w >= 600);
}

export function hasItalic(stack: string): boolean {
  const def = findFont(stack);
  return !def || def.italic;
}

/** Nearest available weight (for presets asking for 800 on a 400-only face). */
export function nearestWeight(stack: string, wanted: number): number {
  const def = findFont(stack);
  if (!def) return wanted;
  return def.weights.reduce((best, w) => (Math.abs(w - wanted) < Math.abs(best - wanted) ? w : best), def.weights[0]);
}

export function cssUrl(def: FontDef): string {
  const fam = encodeURIComponent(def.family).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${fam}${def.axes ? `:${def.axes}` : ""}&display=swap`;
}

const cssLoads = new Map<string, Promise<void>>();

/**
 * A family whose stylesheet failed is retried after this long (or as soon as the
 * browser reports it is back online), never on every call: text re-renders call
 * ensureFontCss constantly, and an immediate retry would flood the network.
 */
export const FONT_CSS_RETRY_MS = 15_000;
const cssFailedAt = new Map<string, number>();
let onlineHooked = false;

/** Inject the family's stylesheet once. Resolves when it has loaded (or failed). */
export function ensureFontCss(family: string): Promise<void> {
  const def = findFont(family);
  if (!def || typeof document === "undefined") return Promise.resolve();
  const key = def.family;
  const existing = cssLoads.get(key);
  if (existing) return existing;
  // Batch 7F: a failed stylesheet is not cached forever, but it is retried with a back-off, not on every call.
  const failed = cssFailedAt.get(key);
  if (failed !== undefined && Date.now() - failed < FONT_CSS_RETRY_MS) return Promise.resolve();
  if (!onlineHooked && typeof window !== "undefined") {
    onlineHooked = true;
    window.addEventListener("online", () => cssFailedAt.clear());
  }
  const p = new Promise<void>((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = cssUrl(def);
    link.dataset.easelFont = def.family;
    link.onload = () => {
      cssFailedAt.delete(key);
      resolve();
    };
    link.onerror = () => {
      link.remove();
      cssFailedAt.set(key, Date.now());
      if (cssLoads.get(key) === p) cssLoads.delete(key);
      resolve();
    };
    document.head.appendChild(link);
  });
  cssLoads.set(key, p);
  return p;
}

/**
 * Load a face and wait until the document's fonts are settled, so text
 * measured afterwards uses the real metrics. Families outside the bundled
 * catalogue load the manifest first (once); uploaded fonts are left alone.
 */
export async function loadFont(stack: string, weight = 400, italic = false): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  let def = findFont(stack);
  if (!def && needsManifest(stack) && (await loadFontManifest())) def = findFont(stack);
  if (!def) return;
  await ensureFontCss(def.family);
  try {
    await document.fonts.load(`${italic ? "italic " : ""}${weight} 32px "${def.family}"`);
  } catch {
    /* network failure: fall back silently to the stack's fallback */
  }
  await document.fonts.ready;
}

/** Load every face used by text elements in a document. */
export async function loadDocumentFonts(pages: { elements: { type: string }[] }[]): Promise<void> {
  const wanted = new Map<string, { stack: string; weight: number; italic: boolean }>();
  for (const p of pages)
    for (const e of p.elements)
      for (const f of textFacesOf(e)) {
        const key = `${f.fontFamily}|${f.fontWeight}|${f.italic}`;
        wanted.set(key, { stack: f.fontFamily, weight: f.fontWeight, italic: f.italic });
      }
  await Promise.all([...wanted.values()].map((w) => loadFont(w.stack, w.weight, w.italic)));
}

// ---------------------------------------------------------------- pairings

export interface FontPairing {
  id: string;
  heading: string;
  body: string;
  headingWeight: number;
  sample: { kicker: string; title: string; body: string };
}

/** Original pairings for the Text drawer's "Font combinations". */
export const FONT_PAIRINGS: FontPairing[] = [
  { id: "editorial", heading: "Playfair Display", body: "Inter", headingWeight: 700, sample: { kicker: "THE WEEKLY", title: "Slow Mornings", body: "Notes on making time for the small things." } },
  { id: "launch", heading: "Bebas Neue", body: "Open Sans", headingWeight: 400, sample: { kicker: "NOW LIVE", title: "LAUNCH DAY", body: "Everything you need, in one place." } },
  { id: "studio", heading: "Montserrat", body: "Lora", headingWeight: 800, sample: { kicker: "Studio notes", title: "Make It Simple", body: "Good design is mostly subtraction." } },
  { id: "garden", heading: "Dancing Script", body: "Nunito", headingWeight: 700, sample: { kicker: "you're invited", title: "Garden Party", body: "Saturday at four, bring a friend." } },
  { id: "report", heading: "Space Grotesk", body: "IBM Plex Mono", headingWeight: 700, sample: { kicker: "Q3 REVIEW", title: "Signals & Noise", body: "What the numbers told us this quarter." } },
  { id: "classic", heading: "Libre Baskerville", body: "Work Sans", headingWeight: 700, sample: { kicker: "Since 1998", title: "Good Craft", body: "Made slowly, made to last." } },
  { id: "retro", heading: "Righteous", body: "Rubik", headingWeight: 400, sample: { kicker: "SIDE A", title: "Night Drive", body: "Ten tracks for the long road home." } },
  { id: "minimal", heading: "DM Serif Display", body: "DM Sans", headingWeight: 400, sample: { kicker: "Portfolio", title: "Quiet Rooms", body: "Interiors photographed in natural light." } },
  { id: "bold", heading: "Anton", body: "Roboto", headingWeight: 400, sample: { kicker: "TRAINING", title: "NO DAYS OFF", body: "Six weeks. One plan. Show up." } },
  { id: "notes", heading: "Caveat", body: "Manrope", headingWeight: 700, sample: { kicker: "to do", title: "Weekend list", body: "Farmers market, call Sam, finish the book." } },
];
