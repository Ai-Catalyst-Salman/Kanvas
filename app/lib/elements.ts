/**
 * Batch 6A: the Elements panel's catalogue registry, shared filter state
 * model, search, recent searches and starred-item merge.
 *
 * Pure data + functions (no React, no storage, no network): the panel, the
 * Drive sync hook and the unit tests all share it, and Batches 6B–6F plug
 * their catalogues in by adding `ElementItem`s (and flipping a category's
 * `status` to "ready").
 *
 * Every item is Easel's own (lib/shapes, lib/graphics, lib/frames,
 * lib/table, lib/grid, lib/chartCatalog); keys are the same keys the
 * "Recently used" list already uses, so recents, stars and tiles line up.
 */
import { z } from "./zod";
import { SHAPE_PRESETS, SHAPE_SECTIONS, type ShapePreset, type ShapeVariant } from "./shapes";
import { GRAPHIC_CATEGORIES, GRAPHICS, STICKERS } from "./graphics";
import { FEATURED_SECTION, GRAPHIC_SECTIONS, graphicsManifest, type LibGraphic } from "./graphicsLibrary";
import { FRAME_MASKS } from "./frames";
import { threeDManifest, type ThreeDItem } from "./threeDLibrary";
import { TABLE_PRESETS } from "./table";
import { modulePresets } from "./moduleCatalog";
import { GRID_LAYOUTS, gridLabel } from "./grid";
import { CHART_CATEGORIES } from "./chart";
import { CHART_PRESETS, CHART_THEMES, chartSize } from "./chartCatalog";
import { RecentItemSchema } from "./recents";
import { animationPresetsPack, chartPresetsPack, framePacks, gridLayoutsPack, threeDPacks } from "./lazyPacks";
import type { RecentItem } from "@/store/editor";

// ---------------------------------------------------------------- categories

export type CategoryId =
  | "shapes"
  | "graphics"
  | "photos"
  | "videos"
  | "3d"
  | "forms"
  | "animations"
  | "audio"
  | "sheets"
  | "tables"
  | "charts"
  | "frames"
  | "grids"
  | "mockups";

export type DeepBatch = "6B" | "6C" | "6D" | "6E" | "6F";

export interface Chip {
  id: string;
  label: string;
}

export interface ElementCategory {
  id: CategoryId;
  label: string;
  /** "ready": existing Easel content browses here today; "planned": honest placeholder until its batch lands. */
  status: "ready" | "planned";
  /** The batch that brings this category's deep catalogue. */
  batch: DeepBatch;
  /** One line shown in the drill-down (and the placeholder). */
  blurb: string;
  /** Sub-category / style pills after "All" (placeholders list what their batch will add). */
  chips: Chip[];
  /** What the planned batch adds (placeholder copy). */
  planned: string[];
  /** Extra words the cross-category search matches ("pie" finds Charts…). */
  keywords: string;
}

const chip = (label: string, id = slug(label)): Chip => ({ id, label });
/** Batch 10: the 3D section's chip for the Iconify 3D designer set (remote, not in the catalogue). */
export const GLOSSY_3D_CHIP = "glossy-3d";

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Batch 11: the procedural 3D packs (ids match lib/threeD/index THREE_D_PACKS). */
export const THREE_D_PACK_CHIPS: Chip[] = [
  { id: "solids", label: "Shapes & Solids" },
  { id: "abstract", label: "Glass, Podiums & Abstract" },
  { id: "business", label: "Business, Finance & Office" },
  { id: "tech", label: "Tech, AI & Creator" },
  { id: "social", label: "Social, UI & Badges" },
  { id: "celebration", label: "Celebration, Events & Wedding" },
  { id: "nature", label: "Nature, Food & Lifestyle" },
];

/** Batch 11: Elements › Frames chips (Mockups is the 8th chip; it stays inside Frames). */
export const FRAME_CHIP_LIST: Chip[] = [
  { id: "basic", label: "Basic & Geometric" },
  { id: "badges", label: "Stars & Badges" },
  { id: "organic", label: "Organic & Nature" },
  { id: "ornate", label: "Arch, Ornate & Editorial" },
  { id: "film", label: "Film, Polaroid & Scrapbook" },
  { id: "letters", label: "Letters A–Z" },
  { id: "numbers", label: "Numbers 0–9" },
  { id: "mockups", label: "Mockups" },
];

/** Batch 11: Elements › Grids chips. */
export const GRID_CHIP_LIST: Chip[] = [
  { id: "2", label: "2 photos" },
  { id: "3", label: "3 photos" },
  { id: "4", label: "4 photos" },
  { id: "5-6", label: "5–6 photos" },
  { id: "7-9", label: "7–9 photos" },
  { id: "editorial", label: "Editorial" },
];

/** Batch 11: Elements › Charts chips. */
export const CHART_CHIP_LIST: Chip[] = [
  { id: "bar", label: "Bar & Column" },
  { id: "line", label: "Line & Area" },
  { id: "pie", label: "Pie & Donut" },
  { id: "radial", label: "Radial & Progress" },
  { id: "business", label: "Business & Analytics" },
  { id: "kpi", label: "KPI & Infographic" },
];
/** Batch 4B-2 chart categories → Batch 11 chips. */
const CHART_CHIP_OF: Record<string, string> = { bar: "bar", line: "line", area: "line", pie: "pie", scatter: "business", hierarchy: "business", infographic: "radial", other: "business" };
const gridChipOf = (n: number) => (n <= 2 ? "2" : n === 3 ? "3" : n === 4 ? "4" : n <= 6 ? "5-6" : "7-9");

export const PHOTO_TOPIC_CHIPS = ["Nature", "Business", "Travel", "Food", "Abstract", "City", "Party", "Technology"];

/** The exact "Browse categories" order (3 columns: Shapes | Graphics | Photos, Videos | 3D | Forms, …). */
export const ELEMENT_CATEGORIES: readonly ElementCategory[] = [
  {
    id: "shapes",
    label: "Shapes",
    status: "ready",
    batch: "6C",
    blurb: "Lines, basic shapes, polygons, stars, arrows, flowchart, callouts, banners and organic shapes.",
    // Batch 6S: the 9 Shapes sub-categories (each a carousel with its own "See all").
    chips: SHAPE_SECTIONS.map((sec) => chip(sec.label, sec.id)),
    planned: [],
    keywords: "shape geometry square circle rectangle triangle polygon star line arrow connector callout banner ribbon heart cloud blob",
  },
  {
    id: "graphics",
    label: "Graphics",
    status: "ready",
    batch: "6B",
    blurb: "Dividers, arrows, badges, blobs, patterns, florals, celebration, infographics, UI, doodles, borders, stickers and icons.",
    // Batch 6B: the 12 library sections (each a carousel with its own "See all"), then Stickers and Icons.
    chips: [...GRAPHIC_SECTIONS.map((sec) => chip(sec.label, sec.id)), chip("Stickers"), chip("Icons")],
    planned: [],
    keywords: "graphic illustration vector icon sticker badge clipart doodle hand drawn mandala floral wedding confetti divider",
  },
  {
    id: "photos",
    label: "Photos",
    status: "ready",
    batch: "6D",
    blurb: "Free stock photos (Openverse) and a curated offline set.",
    chips: PHOTO_TOPIC_CHIPS.map((l) => chip(l)),
    planned: ["Cut-out photos", "Backgrounds", "Textures"],
    keywords: "photo image picture stock photograph",
  },
  {
    id: "videos",
    label: "Videos",
    status: "planned",
    batch: "6F",
    blurb: "Stock video clips you can drop onto a page.",
    chips: [],
    planned: ["Stock clips", "Backgrounds and loops", "Overlays"],
    keywords: "video clip movie footage motion",
  },
  {
    id: "3d",
    label: "3D",
    // Batch 7T: the imported Business 3D Icon Pack (lazy /3d/3d-v1.json).
    status: "ready",
    batch: "6C",
    blurb: "3D icons and objects: the offline Business 3D pack plus glossy 3D graphics.",
    // Batch 10: a top-level section; "3D Glossy" is the Iconify 3D set (fluent-emoji / noto).
    // Batch 11: + the 7 procedural packs (lib/threeD, lazy chunks).
    chips: [
      chip("Business 3D", "business-3d-icon-pack"),
      ...THREE_D_PACK_CHIPS,
      chip("3D Glossy", GLOSSY_3D_CHIP),
    ],
    planned: [],
    keywords: "3d three dimensional object render isometric icon",
  },
  {
    id: "forms",
    label: "Forms",
    // Batch 10: visual / printable forms (no submission backend; they export their schema as JSON).
    status: "ready",
    batch: "6E",
    blurb: "RSVPs, surveys, sign-ups and polls as visual, printable forms (export schema JSON).",
    chips: [chip("Events"), chip("Feedback"), chip("Business")],
    planned: [],
    keywords: "form forms poll quiz survey rsvp registration feedback input",
  },
  {
    id: "animations",
    label: "Animations",
    // Batch 11: a top-level section (was a planned card inside Graphics): element animations, page combos, transitions.
    status: "ready",
    batch: "6C",
    blurb: "Element animations, one-click page combos and slide transitions for Present and GIF export.",
    chips: [
      chip("Basic"),
      chip("Dynamic"),
      chip("Text"),
      chip("Photo"),
      chip("Emphasis"),
      chip("Exit"),
      chip("Page Combos", "combos"),
      chip("Transitions"),
    ],
    planned: [],
    keywords: "animation animate animated motion moving gif transition fade rise pop wipe combo present slide",
  },
  {
    id: "audio",
    label: "Audio",
    status: "planned",
    batch: "6F",
    blurb: "Music tracks and sound effects for presentations.",
    chips: [],
    planned: ["Music", "Sound effects", "Ambience"],
    keywords: "audio music sound song track",
  },
  {
    id: "sheets",
    label: "Sheets",
    // Batch 10: spreadsheet blocks with live formulas (pure, bounded parser: no eval).
    status: "ready",
    batch: "6E",
    blurb: "Spreadsheet blocks with live formulas: budgets, cost sheets and trackers.",
    chips: [chip("Finance"), chip("Trackers")],
    planned: [],
    keywords: "sheet sheets spreadsheet data cells formula budget calculator",
  },
  {
    id: "tables",
    label: "Tables",
    status: "ready",
    batch: "6E",
    blurb: "Editable tables: pricing, schedules, menus, invoices and basic grids.",
    chips: [chip("Basic"), chip("Corporate & Pricing", "corporate"), chip("Schedules & Itinerary", "schedules"), chip("Menus & Catalogs", "menus"), chip("Invoices & Budgets", "invoices")],
    planned: [],
    keywords: "table tables rows columns data grid cells pricing invoice menu schedule",
  },
  {
    id: "charts",
    label: "Charts",
    status: "ready",
    batch: "6E",
    blurb: "Bar, line, pie, radial, business and KPI charts with editable data (₹ formats).",
    chips: CHART_CHIP_LIST,
    planned: [],
    keywords: "chart graph data bar line pie donut area scatter",
  },
  {
    id: "frames",
    label: "Frames",
    status: "ready",
    batch: "6D",
    blurb: "Shapes, badges, arches, film, letters A–Z, numbers 0–9 and mockups: drop a photo in.",
    chips: FRAME_CHIP_LIST,
    planned: [],
    keywords: "frame mask photo placeholder device letter number initial monogram polaroid arch",
  },
  {
    id: "grids",
    label: "Grids",
    status: "ready",
    batch: "6D",
    blurb: "Photo grids and collages: 2 to 9 photos, angled and editorial layouts.",
    chips: GRID_CHIP_LIST,
    planned: [],
    keywords: "grid collage layout photo cells",
  },
  {
    id: "mockups",
    label: "Mockups",
    // Batch 11: ready, still nested inside Frames (its 8th chip).
    status: "ready",
    batch: "6D",
    blurb: "Place your design on phones, laptops, prints, merch and signage.",
    chips: [],
    planned: [],
    keywords: "mockup device laptop phone print scene",
  },
];

export const CATEGORY_IDS: CategoryId[] = ELEMENT_CATEGORIES.map((c) => c.id);

export function categoryById(id: string): ElementCategory | undefined {
  return ELEMENT_CATEGORIES.find((c) => c.id === id);
}

// ---------------------------------------------------------------- Batch 6R / 10: the landing hierarchy

/** The 12 parents on the Elements landing (3 × 4). Each is also a category in its own right. */
export type ParentId = "shapes" | "graphics" | "photos" | "videos" | "audio" | "3d" | "animations" | "tables" | "sheets" | "forms" | "charts" | "frames" | "grids";

export interface ParentCategory {
  id: ParentId;
  /** Nested categories that live inside this parent's drill-down (each keeps its own drill-down and "See all"). */
  children: CategoryId[];
}

/**
 * Batch 10: the 3 × 4 landing (Shapes | Graphics | Photos, Videos | Audio | 3D, Tables | Sheets |
 * Forms, Charts | Frames | Grids). 3D, Sheets and Forms are full modules now, so they are
 * top-level tiles (Batch 6R nested them in Graphics / Tables as placeholders). Animations stay
 * in Graphics and Mockups in Frames. All 14 categories are still reachable.
 */
export const PARENT_CATEGORIES: readonly ParentCategory[] = [
  { id: "shapes", children: [] },
  { id: "graphics", children: [] },
  { id: "photos", children: [] },
  { id: "videos", children: [] },
  { id: "audio", children: [] },
  { id: "3d", children: [] },
  // Batch 11: Animations is its own landing icon.
  { id: "animations", children: [] },
  { id: "tables", children: [] },
  { id: "sheets", children: [] },
  { id: "forms", children: [] },
  { id: "charts", children: [] },
  { id: "frames", children: ["mockups"] },
  { id: "grids", children: [] },
];

const PARENT_OF = new Map<CategoryId, ParentId>(PARENT_CATEGORIES.flatMap((p) => [[p.id, p.id] as [CategoryId, ParentId], ...p.children.map((c) => [c, p.id] as [CategoryId, ParentId])]));

/** The landing icon a category lives under (a parent is its own parent). */
export function parentOf(id: CategoryId): ParentId {
  return PARENT_OF.get(id)!;
}

/** True for the categories reached through a parent (Animations, Mockups). */
export const isNested = (id: CategoryId) => parentOf(id) !== id;

/** "Graphics › 3D" for nested categories, the plain label otherwise. */
export function categoryPath(id: CategoryId): string {
  const c = categoryById(id)!;
  return isNested(id) ? `${categoryById(parentOf(id))!.label} › ${c.label}` : c.label;
}

/**
 * The category a "Recently used" / "Starred" key belongs to: catalogue items by their entry,
 * stock media and icons by their key prefix. Null when it has no category (never shown in a scoped strip).
 */
export function categoryOfKey(key: string): CategoryId | null {
  const item = catalogItem(key);
  if (item) return item.category;
  const prefix = key.slice(0, key.indexOf(":"));
  if (prefix === "table") return "tables";
  if (prefix === "sheet") return "sheets";
  if (prefix === "form") return "forms";
  // Batch 11: lazy-catalogue keys before their chunk is loaded.
  if (prefix === "anim" || prefix === "combo" || prefix === "transition") return "animations";
  if (prefix === "frame") return "frames";
  if (prefix === "grid") return "grids";
  if (prefix === "chart") return "charts";
  return prefix === "photo" ? "photos" : prefix === "icon" || prefix === "iconify" || prefix === "gfx" ? "graphics" : prefix === "3d" ? "3d" : null;
}

/** Keys shown in a parent drill-down's scoped strips: the parent's own items and its nested categories'. */
export function inParent(key: string, parent: ParentId): boolean {
  const c = categoryOfKey(key);
  return c !== null && parentOf(c) === parent;
}

// ---------------------------------------------------------------- filters

export const ORIENTATIONS = ["all", "square", "vertical", "horizontal"] as const;
export const STYLES = ["all", "flat", "outline", "duotone", "hand-drawn", "gradient", "minimal", "isometric"] as const;
export const MOTIONS = ["all", "static", "animated"] as const;

export type Orientation = (typeof ORIENTATIONS)[number];
export type ElementStyle = (typeof STYLES)[number];
export type Motion = (typeof MOTIONS)[number];

export const STYLE_LABELS: Record<ElementStyle, string> = {
  all: "All",
  flat: "Flat",
  outline: "Outline",
  duotone: "Duotone",
  "hand-drawn": "Hand-drawn",
  gradient: "Gradient",
  minimal: "Minimal",
  isometric: "Isometric",
};

/** One shared, typed filter state for every Elements view (6B–6F reuse it as is). */
export interface ElementFilters {
  /** "#rrggbb" (lower case) or null for any colour. */
  color: string | null;
  orientation: Orientation;
  style: ElementStyle;
  motion: Motion;
}

export const DEFAULT_FILTERS: ElementFilters = Object.freeze({ color: null, orientation: "all", style: "all", motion: "all" });

export const FILTER_SWATCHES: { hex: string; name: string }[] = [
  { hex: "#ef4444", name: "Red" },
  { hex: "#f97316", name: "Orange" },
  { hex: "#facc15", name: "Yellow" },
  { hex: "#22c55e", name: "Green" },
  { hex: "#14b8a6", name: "Teal" },
  { hex: "#3b82f6", name: "Blue" },
  { hex: "#8b5cf6", name: "Purple" },
  { hex: "#ec4899", name: "Pink" },
  { hex: "#111827", name: "Black" },
  { hex: "#ffffff", name: "White" },
];

export function activeFilterCount(f: ElementFilters): number {
  return (f.color ? 1 : 0) + (f.orientation !== "all" ? 1 : 0) + (f.style !== "all" ? 1 : 0) + (f.motion !== "all" ? 1 : 0);
}

/** "#abc" / "abc" / "#AABBCC" → "#aabbcc"; anything else → null. */
export function normalizeHex(input: string): string | null {
  const s = input.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(s)) return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`;
  if (/^[0-9a-f]{6}$/.test(s)) return `#${s}`;
  return null;
}

function hsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, s, l];
}

/** Greys, near-blacks (slate #1f2937 counts) and near-whites. */
const isNeutral = ([, s, l]: [number, number, number]) => s < 0.18 || l < 0.2 || l > 0.94;

/** Perceptual-enough colour match: same hue family for chromatic colours, similar lightness for neutrals. */
export function colorsMatch(target: string, candidate: string): boolean {
  const a = normalizeHex(target);
  const b = normalizeHex(candidate);
  if (!a || !b) return false;
  const ta = hsl(a);
  const tb = hsl(b);
  if (isNeutral(ta)) return isNeutral(tb) && Math.abs(ta[2] - tb[2]) < 0.3;
  if (isNeutral(tb)) return false;
  const dh = Math.min(Math.abs(ta[0] - tb[0]), 360 - Math.abs(ta[0] - tb[0]));
  return dh <= 28 && Math.abs(ta[2] - tb[2]) < 0.38;
}

export function orientationOf(w: number, h: number): Exclude<Orientation, "all"> {
  const r = w / h;
  return r > 1.25 ? "horizontal" : r < 0.8 ? "vertical" : "square";
}

// ---------------------------------------------------------------- catalogue items

export type ItemKind = "shape" | "graphic" | "libgraphic" | "sticker" | "frame" | "table" | "grid" | "chart" | "model3d" | "sheet" | "form" | "svg3d" | "animation";

export interface ElementItem {
  /** Same key as "Recently used" (`graphic:rocket`, `chart:pie:classic`…). */
  key: string;
  kind: ItemKind;
  /** Id inside its source library (preset / graphic / mask / layout id). */
  ref: string;
  /** Display name. */
  title: string;
  /** Label stored with recents / stars (matches the existing recents labels). */
  label: string;
  category: CategoryId;
  /** Collection / pack name (sub-category). */
  collection: string;
  /** Chip id inside its category ("All" excluded). */
  chip: string;
  tags: string[];
  /** Palette (lower-case #rrggbb); empty = colour filter never matches. */
  colors: string[];
  orientation: Exclude<Orientation, "all">;
  styles: Exclude<ElementStyle, "all">[];
  motion: Exclude<Motion, "all">;
  /** Batch 6S: Shapes "See all" chips (Filled / Outline / Lines). */
  variant?: ShapeVariant;
}

const words = (s: string | undefined) => (s ?? "").toLowerCase().split(/[^a-z0-9#-]+/).filter(Boolean);
const uniq = <T>(xs: T[]) => [...new Set(xs)];

function hexes(markup: string): string[] {
  const out: string[] = [];
  for (const m of markup.matchAll(/(?:fill|stroke|stop-color)="(#[0-9a-fA-F]{3,6})"/g)) {
    const h = normalizeHex(m[1]);
    if (h && !out.includes(h)) out.push(h);
  }
  return out;
}

function svgStyles(markup: string, colors: string[]): Exclude<ElementStyle, "all">[] {
  const filled = /fill="#/.test(markup);
  const stroked = /stroke="#/.test(markup);
  const out: Exclude<ElementStyle, "all">[] = [];
  if (stroked && !filled) out.push("outline");
  else out.push("flat");
  if (colors.length === 2) out.push("duotone");
  if (colors.length <= 2) out.push("minimal");
  if (/Gradient/.test(markup)) out.push("gradient");
  return uniq(out);
}

function shapeItem(p: ShapePreset): ElementItem {
  const line = p.variant === "line";
  const outline = p.variant === "outline";
  const grad = p.props?.gradient;
  const colors = grad ? grad.stops.map((s) => normalizeHex(s.color) ?? "").filter(Boolean) : [line || outline ? "#111827" : "#6366f1"];
  const w = p.props?.width ?? (line ? 400 : 320);
  const h = p.props?.height ?? (line ? 32 : 320);
  return {
    key: `shape:${p.id}`,
    kind: "shape",
    ref: p.id,
    title: p.name,
    label: p.name,
    category: "shapes",
    collection: p.section,
    chip: p.sectionId,
    tags: uniq([...words(p.keywords), ...words(p.name), p.shape.toLowerCase()]).filter((t) => t.length > 1),
    colors,
    orientation: line ? "horizontal" : orientationOf(w, h),
    styles: grad ? ["gradient"] : line ? ["minimal", "outline"] : outline ? ["outline", "minimal"] : ["flat", "minimal"],
    motion: "static",
    variant: p.variant,
  };
}

const GRAPHIC_COLLECTION = Object.fromEntries(GRAPHIC_CATEGORIES.map((c) => [c.id, c.label])) as Record<string, string>;
/** Batch 6B: the built-in (4E-1) artwork's place among the library sections. */
const LEGACY_SECTION: Record<string, string> = { illustrations: FEATURED_SECTION, badges: "badges", ribbons: "badges", arrows: "arrows", dividers: "lines", decorative: "abstract" };
const STYLE_SET = new Set<string>(STYLES);
const SECTION_LABEL = Object.fromEntries(GRAPHIC_SECTIONS.map((s) => [s.id, s.label])) as Record<string, string>;

/** Batch 6B: a library graphic (manifest entry) as a catalogue item. */
export function libGraphicItem(g: LibGraphic): ElementItem {
  const styles = g.st.filter((x): x is Exclude<ElementStyle, "all"> => STYLE_SET.has(x) && x !== "all");
  return {
    key: `gfx:${g.id}`,
    kind: "libgraphic",
    ref: g.id,
    title: g.n,
    label: g.n,
    category: "graphics",
    collection: SECTION_LABEL[g.s] ?? g.s,
    chip: g.s,
    tags: uniq([...words(g.t), ...styles.filter((x) => x === "hand-drawn" || x === "gradient")]).filter((t) => t.length > 1),
    colors: g.c,
    orientation: orientationOf(g.w, g.h),
    styles: styles.length ? styles : ["flat"],
    motion: "static",
  };
}

/** Batch 7T: a 3D pack entry as a catalogue item. */
export function threeDItemToElement(i: ThreeDItem): ElementItem {
  return {
    key: `3d:${i.id}`,
    kind: "model3d",
    ref: i.id,
    title: i.n,
    label: `${i.n} 3D`,
    category: "3d",
    collection: "Business 3D",
    chip: i.pack,
    tags: uniq([...words(i.t), ...words(i.n), "3d"]).filter((t) => t.length > 1),
    colors: [],
    orientation: orientationOf(i.w, i.h),
    styles: ["gradient"],
    motion: "static",
  };
}

function buildCatalog(): ElementItem[] {
  const items: ElementItem[] = [];
  for (const p of SHAPE_PRESETS) items.push(shapeItem(p));
  for (const g of GRAPHICS) {
    const colors = hexes(g.body);
    items.push({
      key: `graphic:${g.id}`,
      kind: "graphic",
      ref: g.id,
      title: g.name,
      label: g.name,
      category: "graphics",
      collection: GRAPHIC_COLLECTION[g.category] ?? g.category,
      chip: LEGACY_SECTION[g.category] ?? g.category,
      tags: uniq(words(g.tags)),
      colors,
      orientation: orientationOf(g.w, g.h),
      styles: svgStyles(g.body, colors),
      motion: "static",
    });
  }
  for (const s of STICKERS) {
    const colors = hexes(s.body);
    items.push({
      key: `sticker:${s.id}`,
      kind: "sticker",
      ref: s.id,
      title: s.name,
      label: `${s.name} sticker`,
      category: "graphics",
      collection: "Stickers",
      chip: "stickers",
      tags: uniq([...words(s.tags), "animated", s.animation]),
      colors,
      orientation: orientationOf(s.w, s.h),
      styles: svgStyles(s.body, colors),
      motion: "animated",
    });
  }
  for (const f of FRAME_MASKS) {
    const device = f.mask === "laptop" || f.mask === "phone";
    const photo = f.mask === "polaroid";
    items.push({
      key: `frame:${f.mask}`,
      kind: "frame",
      ref: f.mask,
      title: `${f.label} frame`,
      label: `${f.label} frame`,
      category: "frames",
      collection: device ? "Mockups" : photo ? "Film, Polaroid & Scrapbook" : "Basic & Geometric",
      chip: device ? "mockups" : photo ? "film" : "basic",
      tags: uniq([...words(f.label), f.mask, "frame", "mask", ...(device ? ["device", "mockup"] : []), ...(photo ? ["photo", "print"] : [])]),
      colors: [normalizeHex(f.chrome) ?? "#111827"],
      orientation: orientationOf(f.width, f.height),
      styles: ["minimal"],
      motion: "static",
    });
  }
  for (const t of TABLE_PRESETS) {
    items.push({
      key: `table:${t.id}`,
      kind: "table",
      ref: t.id,
      title: t.label,
      label: t.label,
      category: "tables",
      collection: "Basic tables",
      chip: "basic",
      tags: uniq(["table", "rows", "columns", ...words(t.label), ...(t.header ? ["header"] : []), ...(t.striped ? ["striped"] : [])]),
      colors: t.header || t.striped ? ["#e5e7eb", "#111827"] : ["#111827"],
      orientation: orientationOf(t.cols * 1.6, t.rows),
      styles: t.minimal ? ["minimal", "outline"] : ["outline"],
      motion: "static",
    });
  }
  for (const l of GRID_LAYOUTS) {
    const n = l.cells.length;
    items.push({
      key: `grid:${l.id}`,
      kind: "grid",
      ref: l.id,
      title: l.label,
      label: gridLabel(n),
      category: "grids",
      collection: GRID_CHIP_LIST.find((c) => c.id === gridChipOf(n))!.label,
      chip: gridChipOf(n),
      tags: uniq(["grid", "collage", "photo", "layout", ...words(l.label)]),
      colors: [],
      orientation: orientationOf(l.aspect, 1),
      styles: ["minimal"],
      motion: "static",
    });
  }
  const classic = CHART_THEMES[0];
  for (const p of CHART_PRESETS) {
    const cat = CHART_CATEGORIES.find((c) => c.id === p.category);
    const size = chartSize(p.chartType);
    items.push({
      key: `chart:${p.id}:${classic.id}`,
      kind: "chart",
      ref: p.id,
      title: p.label,
      label: `${p.label} chart`,
      category: "charts",
      collection: cat?.label ?? "Charts",
      chip: CHART_CHIP_OF[p.category] ?? "business",
      tags: uniq(["chart", "data", ...words(p.label), ...words(p.keywords), p.chartType]),
      colors: classic.colors.slice(0, 3).map((c) => normalizeHex(c) ?? "").filter(Boolean),
      orientation: orientationOf(size.width, size.height),
      styles: ["flat"],
      motion: "static",
    });
  }
  // Batch 6B: the library once its manifest has been fetched (Graphics opened, or a search needed it).
  const lib = graphicsManifest();
  if (lib) for (const g of lib.items) items.push(libGraphicItem(g));
  // Batch 7T: the 3D pack once its index has been fetched (Elements › 3D opened).
  const d3 = threeDManifest();
  if (d3) for (const i of d3.items) items.push(threeDItemToElement(i));
  // Batch 10: Tables / Sheets / Forms catalogues once loaded (lazy chunk).
  const mp = modulePresets();
  if (mp) {
    for (const t of mp.RICH_TABLES) {
      const group = mp.TABLE_GROUPS.find((g) => g.id === t.group)!;
      items.push({
        key: `table:${t.id}`,
        kind: "table",
        ref: t.id,
        title: t.label,
        label: t.label,
        category: "tables",
        collection: group.label,
        chip: t.group,
        tags: uniq(["table", ...words(t.label), ...words(t.keywords)]),
        colors: [normalizeHex(t.accent) ?? "#111827"],
        orientation: orientationOf(Math.max(...t.rows.map((r) => r.length)) * 1.6, t.rows.length),
        styles: ["flat"],
        motion: "static",
      });
    }
    for (const p of mp.SHEET_PRESETS) {
      const finance = /budget|cost|invoice|roi|expense/.test(p.id);
      items.push({
        key: `sheet:${p.id}`,
        kind: "sheet",
        ref: p.id,
        title: p.label,
        label: p.label,
        category: "sheets",
        collection: finance ? "Finance" : "Trackers",
        chip: finance ? "finance" : "trackers",
        tags: uniq(["sheet", "spreadsheet", "formula", ...words(p.label), ...words(p.keywords)]),
        colors: [],
        orientation: orientationOf(Math.max(...p.rows.map((r) => r.length)) * 1.6, p.rows.length),
        styles: ["minimal"],
        motion: "static",
      });
    }
    for (const f of mp.FORM_PRESETS) {
      const chipId = /rsvp|wedding|workshop/.test(f.id) ? "events" : /feedback|poll|nps/.test(f.id) ? "feedback" : "business";
      items.push({
        key: `form:${f.id}`,
        kind: "form",
        ref: f.id,
        title: f.label,
        label: f.label,
        category: "forms",
        collection: chipId === "events" ? "Events" : chipId === "feedback" ? "Feedback" : "Business",
        chip: chipId,
        tags: uniq(["form", ...words(f.label), ...words(f.keywords)]),
        colors: [normalizeHex(f.accent) ?? "#111827"],
        orientation: "vertical",
        styles: ["flat"],
        motion: "static",
      });
    }
  }
  // Batch 11: the expanded catalogues once their lazy chunks are in.
  const anim = animationPresetsPack.get();
  if (anim)
    for (const t of anim.ANIMATION_TILES)
      items.push({ key: t.key, kind: "animation", ref: t.key, title: t.label, label: `${t.label} animation`, category: "animations", collection: t.chip, chip: t.chip, tags: uniq(t.tags), colors: [], orientation: "square", styles: ["minimal"], motion: "animated" });
  const p3 = threeDPacks.get();
  if (p3)
    for (const pack of p3.packs)
      for (const i of pack.items) {
        const colors = hexes(i.svg).slice(0, 3);
        items.push({ key: `3d:${i.id}`, kind: "svg3d", ref: i.id, title: i.n, label: `${i.n} 3D`, category: "3d", collection: pack.title, chip: pack.id, tags: uniq([...words(i.t), ...words(i.n), "3d"]).filter((t) => t.length > 1), colors, orientation: "square", styles: ["gradient", "isometric"], motion: "static" });
      }
  const fp = framePacks.get();
  if (fp)
    for (const fr of fp.shapes) {
      const mock = fr.chip === "mockups";
      items.push({
        key: `frame:${fr.id}`,
        kind: "frame",
        ref: fr.id,
        title: mock ? `${fr.label} mockup` : `${fr.label} frame`,
        label: mock ? `${fr.label} mockup` : `${fr.label} frame`,
        // Mockups are Frames' 8th chip (with the built-in Laptop / Phone); the nested Mockups view shows the same chip.
        category: "frames",
        collection: FRAME_CHIP_LIST.find((c) => c.id === fr.chip)!.label,
        chip: fr.chip,
        tags: uniq(["frame", ...words(fr.tags), ...words(fr.label)]),
        colors: [],
        orientation: orientationOf(fr.width, fr.height),
        styles: ["minimal"],
        motion: "static",
      });
    }
  const gl = gridLayoutsPack.get();
  if (gl)
    for (const l of gl.PACK_GRID_LAYOUTS)
      items.push({ key: `grid:${l.id}`, kind: "grid", ref: l.id, title: l.label, label: gridLabel(l.cells.length), category: "grids", collection: GRID_CHIP_LIST.find((c) => c.id === l.chip)!.label, chip: l.chip, tags: uniq(["grid", "collage", "photo", "layout", ...words(l.label), ...(l.cells.some((c) => c.poly) ? ["angled", "diagonal"] : [])]), colors: [], orientation: orientationOf(l.aspect, 1), styles: ["minimal"], motion: "static" });
  const cp = chartPresetsPack.get();
  if (cp)
    for (const p of cp.PACK_CHART_PRESETS) {
      const size = chartSize(p.chartType);
      items.push({ key: `chart:${p.id}:${classic.id}`, kind: "chart", ref: p.id, title: p.label, label: `${p.label} chart`, category: "charts", collection: CHART_CHIP_LIST.find((c) => c.id === p.group)!.label, chip: p.group, tags: uniq(["chart", "data", ...words(p.label), ...words(p.keywords), p.chartType]), colors: classic.colors.slice(0, 3).map((c) => normalizeHex(c) ?? "").filter(Boolean), orientation: orientationOf(size.width, size.height), styles: ["flat"], motion: "static" });
    }
  return items;
}

let catalog: ElementItem[] | null = null;
let byKey: Map<string, ElementItem> | null = null;
let catalogLib: unknown = null;
let catalog3d: unknown = null;
let catalogMods: unknown = null;
let catalogPacks = "";
const packSig = () => [animationPresetsPack, threeDPacks, framePacks, gridLayoutsPack, chartPresetsPack].map((p) => p.version()).join(".");

/** Every browsable Easel element (built once, lazily; rebuilt when a lazy catalogue arrives). */
export function elementCatalog(): ElementItem[] {
  if (!catalog || catalogLib !== graphicsManifest() || catalog3d !== threeDManifest() || catalogMods !== modulePresets() || catalogPacks !== packSig()) {
    catalogLib = graphicsManifest();
    catalog3d = threeDManifest();
    catalogMods = modulePresets();
    catalogPacks = packSig();
    catalog = buildCatalog();
    byKey = new Map(catalog.map((i) => [i.key, i]));
  }
  return catalog;
}

export function catalogItem(key: string): ElementItem | undefined {
  elementCatalog();
  return byKey!.get(key);
}

// ---------------------------------------------------------------- search + filter

export function matchesFilters(item: ElementItem, f: ElementFilters): boolean {
  if (f.orientation !== "all" && item.orientation !== f.orientation) return false;
  if (f.style !== "all" && !item.styles.includes(f.style)) return false;
  if (f.motion !== "all" && item.motion !== f.motion) return false;
  if (f.color && !item.colors.some((c) => colorsMatch(f.color!, c))) return false;
  return true;
}

function haystack(item: ElementItem, scoped = false): string {
  // Batch 6S: inside one chip ("See all") every item shares the collection and category, so only its own words count.
  if (scoped) return `${item.title} ${item.tags.join(" ")}`.toLowerCase();
  const cat = categoryById(item.category)!;
  return `${item.title} ${item.tags.join(" ")} ${item.collection} ${cat.label} ${item.kind}`.toLowerCase();
}

export function queryTerms(q: string): string[] {
  return q.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Every term must appear in the title, tags, collection or category. */
export function matchesQuery(item: ElementItem, q: string, scoped = false): boolean {
  const terms = queryTerms(q);
  if (!terms.length) return true;
  const hay = haystack(item, scoped);
  return terms.every((t) => hay.includes(t));
}

export interface CatalogQuery {
  query?: string;
  filters?: ElementFilters;
  category?: CategoryId | null;
  /** Chip id inside the category; "all" / undefined = every chip. */
  chip?: string;
  /** "See more like this": rank by similarity to this item. */
  like?: string | null;
}

/** Batch 6B: Graphics › Featured is a curated view (its own items plus the manifest's picks). */
function inChip(i: ElementItem, chip: string): boolean {
  if (i.chip === chip) return true;
  if (chip !== FEATURED_SECTION || i.kind !== "libgraphic") return false;
  return featuredIds().has(i.ref);
}
let featuredFor: unknown = null;
let featuredSet = new Set<string>();
function featuredIds(): Set<string> {
  const m = graphicsManifest();
  if (featuredFor !== m) {
    featuredFor = m;
    featuredSet = new Set(m?.featured ?? []);
  }
  return featuredSet;
}

export function searchCatalog(q: CatalogQuery, items: ElementItem[] = elementCatalog()): ElementItem[] {
  const f = q.filters ?? DEFAULT_FILTERS;
  let list = items;
  if (q.like) {
    const seed = items.find((i) => i.key === q.like);
    list = seed ? moreLike(seed, items) : [];
  }
  return list.filter(
    (i) => (!q.category || i.category === q.category || (q.category === "mockups" && i.category === "frames" && i.chip === "mockups")) && (!q.chip || q.chip === "all" || inChip(i, q.chip)) && matchesQuery(i, q.query ?? "", !!q.chip && q.chip !== "all") && matchesFilters(i, f),
  );
}

/** Items "like" `seed`: same category, sharing its collection or tags; most similar first (seed excluded). */
export function moreLike(seed: ElementItem, items: ElementItem[] = elementCatalog()): ElementItem[] {
  const tags = new Set(seed.tags);
  return items
    .filter((i) => i.key !== seed.key && i.category === seed.category)
    .map((i, n) => ({ i, n, score: (i.collection === seed.collection ? 3 : 0) + i.tags.filter((t) => tags.has(t)).length * 2 }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.n - b.n)
    .map((x) => x.i);
}

/** Item counts per category for a query + filters (cross-category search summary). */
export function categoryCounts(q: CatalogQuery): Partial<Record<CategoryId, number>> {
  const out: Partial<Record<CategoryId, number>> = {};
  for (const i of searchCatalog({ ...q, category: null })) out[i.category] = (out[i.category] ?? 0) + 1;
  return out;
}

/** Categories whose name or keywords match the query (cross-category search jumps). */
export function matchingCategories(query: string): ElementCategory[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  return ELEMENT_CATEGORIES.filter((c) => {
    const hay = `${c.label} ${c.keywords} ${c.chips.map((x) => x.label).join(" ")}`.toLowerCase();
    // Batch 6S: terms match at word starts, so "chart" jumps to Charts and not to Shapes' "Flowchart".
    const words = hay.split(/[^a-z0-9]+/).filter(Boolean);
    return terms.every((t) => words.some((w) => w.startsWith(t)) || (t.includes(" ") && hay.includes(t)));
  });
}

// ---------------------------------------------------------------- recent searches

export const RECENT_SEARCHES_KEY = "easel:element-searches:v1";
export const RECENT_SEARCHES_MAX = 8;

export const KEYWORD_SUGGESTIONS = ["arrow", "star", "badge", "circle", "frame", "chart", "nature", "celebrate"];

/** Newest first, de-duplicated case-insensitively, trimmed, capped. Blank / 1-char queries are ignored. */
export function pushRecentSearch(list: string[], q: string, max = RECENT_SEARCHES_MAX): string[] {
  const s = q.trim().replace(/\s+/g, " ").slice(0, 60);
  if (s.length < 2) return list;
  return [s, ...list.filter((x) => x.toLowerCase() !== s.toLowerCase())].slice(0, max);
}

export function parseRecentSearches(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    const r = z.object({ version: z.literal(1), items: z.array(z.string().max(60)).max(50) }).safeParse(data);
    if (!r.success) return [];
    const out: string[] = [];
    for (const s of r.data.items) {
      const t = s.trim().replace(/\s+/g, " ");
      if (t.length >= 2 && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
      if (out.length >= RECENT_SEARCHES_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

export const serializeRecentSearches = (items: string[]) => JSON.stringify({ version: 1, items });

// ---------------------------------------------------------------- starred

export const STARRED_STORAGE_KEY = "easel:element-stars:v1";
export const STARRED_MAX = 100;
const TOMBSTONES_MAX = 200;

export interface StarredItem extends RecentItem {
  /** Starred at (ms since epoch). */
  at: number;
}

export interface StarredData {
  items: StarredItem[];
  /** Unstar events, so a merge never resurrects an item unstarred elsewhere. */
  removed: { key: string; at: number }[];
}

export const EMPTY_STARRED: StarredData = Object.freeze({ items: [], removed: [] }) as StarredData;

const StarEnvelope = z.object({
  version: z.literal(1),
  updatedAt: z.string().max(40).optional(),
  items: z.array(z.unknown()).max(STARRED_MAX * 2),
  removed: z.array(z.unknown()).max(TOMBSTONES_MAX * 2).optional(),
});
const Tombstone = z.object({ key: z.string().min(1).max(200), at: z.number().finite().nonnegative() });

/** Validate stored / synced stars: bad entries are dropped, never the whole list. */
export function parseStarred(raw: string | null): StarredData {
  if (!raw) return { items: [], removed: [] };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { items: [], removed: [] };
  }
  const env = StarEnvelope.safeParse(data);
  if (!env.success) return { items: [], removed: [] };
  const items: StarredItem[] = [];
  for (const it of env.data.items) {
    const r = RecentItemSchema.safeParse(it);
    const at = (it as { at?: unknown })?.at;
    if (r.success && typeof at === "number" && Number.isFinite(at) && !items.some((o) => o.key === r.data.key)) items.push({ ...r.data, at });
    if (items.length >= STARRED_MAX) break;
  }
  const removed: StarredData["removed"] = [];
  for (const t of env.data.removed ?? []) {
    const r = Tombstone.safeParse(t);
    if (r.success && !removed.some((o) => o.key === r.data.key)) removed.push(r.data);
    if (removed.length >= TOMBSTONES_MAX) break;
  }
  return { items, removed };
}

export function serializeStarred(d: StarredData, now = new Date()): string {
  return JSON.stringify({ version: 1, updatedAt: now.toISOString(), items: d.items.slice(0, STARRED_MAX), removed: d.removed.slice(0, TOMBSTONES_MAX) });
}

export const isStarred = (d: StarredData, key: string) => d.items.some((i) => i.key === key);

/** Star (newest first) or unstar (leaves a tombstone). Pure. */
export function toggleStarred(d: StarredData, item: RecentItem, now = Date.now()): StarredData {
  if (isStarred(d, item.key)) {
    return { items: d.items.filter((i) => i.key !== item.key), removed: [{ key: item.key, at: now }, ...d.removed.filter((r) => r.key !== item.key)].slice(0, TOMBSTONES_MAX) };
  }
  const entry: StarredItem = { key: item.key, label: item.label, payload: item.payload, at: now };
  return { items: [entry, ...d.items].slice(0, STARRED_MAX), removed: d.removed.filter((r) => r.key !== item.key) };
}

/**
 * Merge hook (local ⊕ Drive): per key the latest event wins (star `at` vs
 * unstar `at`; ties keep the star). Starred items newest first.
 */
export function mergeStarred(a: StarredData, b: StarredData): StarredData {
  const star = new Map<string, StarredItem>();
  const gone = new Map<string, number>();
  for (const it of [...a.items, ...b.items]) if (!star.has(it.key) || star.get(it.key)!.at < it.at) star.set(it.key, it);
  for (const r of [...a.removed, ...b.removed]) gone.set(r.key, Math.max(gone.get(r.key) ?? 0, r.at));
  const items = [...star.values()].filter((it) => !(gone.has(it.key) && gone.get(it.key)! > it.at)).sort((x, y) => y.at - x.at).slice(0, STARRED_MAX);
  const removed = [...gone.entries()]
    .filter(([k, at]) => !items.some((i) => i.key === k && i.at >= at))
    .map(([key, at]) => ({ key, at }))
    .sort((x, y) => y.at - x.at)
    .slice(0, TOMBSTONES_MAX);
  return { items, removed };
}

export const sameStarred = (a: StarredData, b: StarredData) =>
  a.items.length === b.items.length && a.items.every((x, i) => x.key === b.items[i].key && x.at === b.items[i].at) && a.removed.length === b.removed.length && a.removed.every((x, i) => x.key === b.removed[i].key && x.at === b.removed[i].at);
