import { beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFakeDrive, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { SCHEMA_VERSION } from "@/lib/schema";
import { GRAPHICS, STICKERS } from "@/lib/graphics";
import { SHAPE_PRESETS } from "@/lib/shapes";
import { FRAME_MASKS } from "@/lib/frames";
import { TABLE_PRESETS } from "@/lib/table";
import { GRID_LAYOUTS } from "@/lib/grid";
import { CHART_PRESETS } from "@/lib/chartCatalog";
import {
  CATEGORY_IDS,
  DEFAULT_FILTERS,
  ELEMENT_CATEGORIES,
  KEYWORD_SUGGESTIONS,
  PHOTO_TOPIC_CHIPS,
  RECENT_SEARCHES_KEY,
  RECENT_SEARCHES_MAX,
  STARRED_STORAGE_KEY,
  activeFilterCount,
  catalogItem,
  categoryCounts,
  colorsMatch,
  elementCatalog,
  matchesFilters,
  matchingCategories,
  mergeStarred,
  moreLike,
  normalizeHex,
  orientationOf,
  parseRecentSearches,
  parseStarred,
  pushRecentSearch,
  searchCatalog,
  serializeRecentSearches,
  serializeStarred,
  toggleStarred,
  type ElementFilters,
} from "@/lib/elements";
import { SETTINGS_FILES } from "@/lib/drive/config";
import { DriveClient } from "@/lib/drive/client";
import { DriveRepo } from "@/lib/drive/repo";
import { pullStarred, pushStarred } from "@/lib/drive/sync";
import { useEditor } from "@/store/editor";
import { ROOT_NAV, persistElementsPrefs, useElements } from "@/store/elements";
import { PHOTO_TOPICS } from "@/components/editor/panels/StockMedia";
import { itemPayload, starEntry } from "@/components/editor/panels/elements/payloads";
import { ElementInfoPopover, InfoTile, clampPopover } from "@/components/editor/panels/elements/InfoTile";
import { CategoryGrid } from "@/components/editor/panels/elements/CategoryGrid";

const steps = () => useEditor.temporal.getState().pastStates.length;
const EXACT_ORDER = ["Shapes", "Graphics", "Photos", "Videos", "3D", "Forms", "Animations", "Audio", "Sheets", "Tables", "Charts", "Frames", "Grids", "Mockups"];

beforeEach(() => {
  localStorage.clear();
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
  useElements.setState({ nav: ROOT_NAV, filters: DEFAULT_FILTERS, recentSearches: [], starred: { items: [], removed: [] }, info: null });
});

// ---------------------------------------------------------------- 1. registry

describe("Browse categories registry", () => {
  it("has exactly 14 categories in the exact order", () => {
    expect(ELEMENT_CATEGORIES.map((c) => c.label)).toEqual(EXACT_ORDER);
    expect(CATEGORY_IDS).toEqual(["shapes", "graphics", "photos", "videos", "3d", "forms", "animations", "audio", "sheets", "tables", "charts", "frames", "grids", "mockups"]);
    // 3 columns: row 5 holds the last two.
    const rows = Array.from({ length: 5 }, (_, r) => EXACT_ORDER.slice(r * 3, r * 3 + 3));
    expect(rows[4]).toEqual(["Grids", "Mockups"]);
  });

  it("marks existing content ready and the rest planned with the batch that brings it", () => {
    const status = Object.fromEntries(ELEMENT_CATEGORIES.map((c) => [c.id, `${c.status}:${c.batch}`]));
    expect(status).toEqual({
      shapes: "ready:6C",
      graphics: "ready:6B",
      photos: "ready:6D",
      videos: "planned:6F",
      // Batch 7T: the imported Business 3D Icon Pack makes 3D browsable.
      "3d": "ready:6C",
      // Batch 10: Sheets and Forms are real modules now.
      forms: "ready:6E",
      // Batch 11: Animations is a top-level section and Mockups (inside Frames) is browsable.
      animations: "ready:6C",
      audio: "planned:6F",
      sheets: "ready:6E",
      tables: "ready:6E",
      charts: "ready:6E",
      frames: "ready:6D",
      grids: "ready:6D",
      mockups: "ready:6D",
    });
    for (const c of ELEMENT_CATEGORIES) {
      expect(c.blurb.length).toBeGreaterThan(10);
      // Batch 6S / 6B / 10: Shapes, Graphics, 3D, Tables, Sheets and Forms have their full catalogues (nothing left planned).
      if (["shapes", "graphics", "3d", "tables", "sheets", "forms", "animations", "mockups", "charts", "frames", "grids"].includes(c.id)) expect(c.planned).toEqual([]);
      else expect(c.planned.length).toBeGreaterThan(0);
      if (c.status === "planned") expect(c.chips).toEqual([]);
      expect(new Set(c.chips.map((x) => x.id)).size).toBe(c.chips.length);
      expect(c.chips.some((x) => x.id === "all")).toBe(false);
    }
  });

  it("photo chips are exactly the Photos topics", () => {
    expect(PHOTO_TOPIC_CHIPS).toEqual(PHOTO_TOPICS);
  });

  it("indexes every existing element under the same key Recently used uses", () => {
    const cat = elementCatalog();
    expect(cat.length).toBe(SHAPE_PRESETS.length + GRAPHICS.length + STICKERS.length + FRAME_MASKS.length + TABLE_PRESETS.length + GRID_LAYOUTS.length + CHART_PRESETS.length);
    expect(new Set(cat.map((i) => i.key)).size).toBe(cat.length);
    expect(catalogItem("shape:square")).toMatchObject({ kind: "shape", category: "shapes", collection: "Basic Geometric", chip: "basic-shapes", label: "Square" });
    expect(catalogItem("sticker:pop-heart")).toMatchObject({ category: "graphics", chip: "stickers", motion: "animated", label: "Pop heart sticker" });
    // Batch 11: device frames moved to Frames' Mockups chip.
    expect(catalogItem("frame:laptop")).toMatchObject({ category: "frames", chip: "mockups", orientation: "horizontal" });
    expect(catalogItem("chart:pie:classic")).toMatchObject({ category: "charts", chip: "pie", label: "Pie chart" });
    expect(catalogItem("grid:2-cols")?.label).toBe("Grid, 2 cells");
    // Every item's chip exists in its category, and every item has an insert payload.
    for (const it of cat) {
      const c = ELEMENT_CATEGORIES.find((x) => x.id === it.category)!;
      expect(c.status).toBe("ready");
      expect(c.chips.map((x) => x.id)).toContain(it.chip);
      expect(itemPayload(it)).not.toBeNull();
    }
  });
});

// ---------------------------------------------------------------- 2. search + filters

describe("search and filters", () => {
  it("matches titles, tags, collections and category names", () => {
    const arrows = searchCatalog({ query: "arrow" }).filter((i) => i.kind === "graphic");
    expect(arrows).toHaveLength(GRAPHICS.filter((g) => g.category === "arrows").length);
    // Batch 6S: "Banners, Ribbons & Badges" is a shape collection, so collection matches count too.
    expect(searchCatalog({ query: "badges" }).every((i) => /\bbadges\b/i.test(i.collection) || i.tags.includes("badges"))).toBe(true);
    const speech = searchCatalog({ query: "speech bubbles" });
    expect(speech.map((i) => i.key).slice(0, 2)).toEqual(["shape:bubble-rounded", "shape:bubble-square"]);
    expect(speech.map((i) => i.key)).toEqual(SHAPE_PRESETS.filter((p) => p.sectionId === "speech-bubbles").map((p) => `shape:${p.id}`));
    expect(searchCatalog({ query: "charts pie" }).every((i) => i.category === "charts")).toBe(true);
    expect(searchCatalog({ query: "zzzz-nothing" })).toEqual([]);
    expect(matchingCategories("chart").map((c) => c.id)).toEqual(["charts"]);
    expect(matchingCategories("video").map((c) => c.id)).toEqual(["videos"]);
    expect(categoryCounts({ query: "star" }).shapes).toBeGreaterThanOrEqual(5);
  });

  it("scopes to a category and chip", () => {
    const lines = searchCatalog({ category: "shapes", chip: "lines" });
    expect(lines.length).toBe(SHAPE_PRESETS.filter((p) => p.section === "Lines & Connectors").length);
    expect(lines.every((i) => i.variant === "line")).toBe(true);
    expect(searchCatalog({ category: "graphics", chip: "stickers" })).toHaveLength(STICKERS.length);
    expect(searchCatalog({ category: "frames", chip: "mockups" }).map((i) => i.ref)).toEqual(["laptop", "phone"]);
    expect(searchCatalog({ category: "graphics", chip: "all" }).length).toBe(GRAPHICS.length + STICKERS.length);
  });

  it("filters by colour, orientation, style and motion, and counts active filters", () => {
    const f = (p: Partial<ElementFilters>): ElementFilters => ({ ...DEFAULT_FILTERS, ...p });
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0);
    expect(activeFilterCount(f({ color: "#ef4444", orientation: "square", style: "flat", motion: "animated" }))).toBe(4);
    expect(searchCatalog({ filters: f({ motion: "animated" }) }).map((i) => i.kind)).toEqual(STICKERS.map(() => "sticker"));
    expect(searchCatalog({ filters: f({ orientation: "vertical" }) }).every((i) => i.orientation === "vertical")).toBe(true);
    expect(searchCatalog({ category: "frames", filters: f({ orientation: "vertical" }) }).map((i) => i.ref)).toEqual(expect.arrayContaining(["arch", "phone"]));
    expect(searchCatalog({ category: "shapes", filters: f({ style: "gradient" }) }).map((i) => i.ref)).toEqual(["gradient-square", "gradient-circle", "gradient-star"]);
    // Nothing is hand-drawn or isometric yet: an honest empty result, not a fake match.
    expect(searchCatalog({ filters: f({ style: "isometric" }) })).toEqual([]);
    const red = searchCatalog({ filters: f({ color: "#ef4444" }) });
    expect(red.length).toBeGreaterThan(0);
    expect(red.every((i) => i.colors.some((c) => colorsMatch("#ef4444", c)))).toBe(true);
    expect(red.some((i) => i.key === "sticker:pop-heart")).toBe(true);
    // Grids have no colour: a colour filter never claims them.
    expect(searchCatalog({ category: "grids", filters: f({ color: "#111827" }) })).toEqual([]);
    expect(matchesFilters(catalogItem("shape:square")!, f({ color: "#6366f1", orientation: "square", style: "flat", motion: "static" }))).toBe(true);
  });

  it("normalizes hex input and matches colours perceptually", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("7c3aed")).toBe("#7c3aed");
    expect(normalizeHex("#12345")).toBeNull();
    expect(normalizeHex("red")).toBeNull();
    expect(colorsMatch("#ef4444", "#dc2626")).toBe(true);
    expect(colorsMatch("#ef4444", "#3b82f6")).toBe(false);
    expect(colorsMatch("#111827", "#1f2937")).toBe(true);
    expect(colorsMatch("#ffffff", "#111827")).toBe(false);
    expect(orientationOf(560, 350)).toBe("horizontal");
    expect(orientationOf(230, 460)).toBe("vertical");
    expect(orientationOf(100, 100)).toBe("square");
  });

  it("filter state lives in the elements store and resets with Clear all", () => {
    const st = useElements.getState();
    st.setFilters({ color: "#3b82f6" });
    st.setFilters({ orientation: "horizontal", motion: "static" });
    expect(activeFilterCount(useElements.getState().filters)).toBe(3);
    useElements.getState().clearFilters();
    expect(useElements.getState().filters).toEqual(DEFAULT_FILTERS);
  });
});

// ---------------------------------------------------------------- 3. recent searches

describe("recent searches", () => {
  it("are newest first, de-duplicated, trimmed and capped", () => {
    let l: string[] = [];
    for (const q of ["arrow", "  Star ", "x", "", "ARROW", "badge"]) l = pushRecentSearch(l, q);
    expect(l).toEqual(["badge", "ARROW", "Star"]);
    for (let i = 0; i < 12; i++) l = pushRecentSearch(l, `q${i}`);
    expect(l).toHaveLength(RECENT_SEARCHES_MAX);
    expect(KEYWORD_SUGGESTIONS.length).toBeGreaterThan(4);
  });

  it("persist per browser in a validated envelope and can be cleared", () => {
    const un = persistElementsPrefs();
    useElements.getState().pushSearch("rocket");
    useElements.getState().pushSearch("ribbon");
    expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!)).toEqual({ version: 1, items: ["ribbon", "rocket"] });
    useElements.getState().removeSearch("rocket");
    expect(parseRecentSearches(localStorage.getItem(RECENT_SEARCHES_KEY))).toEqual(["ribbon"]);
    useElements.getState().clearSearches();
    expect(parseRecentSearches(localStorage.getItem(RECENT_SEARCHES_KEY))).toEqual([]);
    un();
    // Reload: stored searches come back; junk is ignored.
    localStorage.setItem(RECENT_SEARCHES_KEY, serializeRecentSearches(["chart", "chart", " ", 7 as unknown as string]));
    expect(parseRecentSearches(localStorage.getItem(RECENT_SEARCHES_KEY))).toEqual([]);
    localStorage.setItem(RECENT_SEARCHES_KEY, serializeRecentSearches(["chart", "CHART", " frame "]));
    useElements.setState({ recentSearches: [] });
    const un2 = persistElementsPrefs();
    expect(useElements.getState().recentSearches).toEqual(["chart", "frame"]);
    un2();
    expect(parseRecentSearches("{bad")).toEqual([]);
  });
});

// ---------------------------------------------------------------- 4. starred

const entry = (key: string) => starEntry(catalogItem(key)!)!;

describe("starred elements", () => {
  it("toggle stars newest first and leaves an unstar tombstone", () => {
    let d = toggleStarred({ items: [], removed: [] }, entry("shape:square"), 100);
    d = toggleStarred(d, entry("graphic:rocket"), 200);
    expect(d.items.map((i) => i.key)).toEqual(["graphic:rocket", "shape:square"]);
    d = toggleStarred(d, entry("shape:square"), 300);
    expect(d.items.map((i) => i.key)).toEqual(["graphic:rocket"]);
    expect(d.removed).toEqual([{ key: "shape:square", at: 300 }]);
    d = toggleStarred(d, entry("shape:square"), 400);
    expect(d.removed).toEqual([]);
    expect(d.items[0]).toMatchObject({ key: "shape:square", label: "Square", at: 400, payload: { kind: "shape", shape: "rect" } });
  });

  it("merge: per-key latest event wins, so unstars are not resurrected", () => {
    const local = { items: [{ ...entry("shape:square"), at: 10 }], removed: [{ key: "graphic:rocket", at: 50 }] };
    const remote = { items: [{ ...entry("graphic:rocket"), at: 40 }, { ...entry("frame:circle"), at: 30 }], removed: [{ key: "shape:square", at: 5 }] };
    const m = mergeStarred(local, remote);
    expect(m.items.map((i) => i.key)).toEqual(["frame:circle", "shape:square"]);
    expect(m.removed).toEqual([{ key: "graphic:rocket", at: 50 }]);
    // A newer star elsewhere beats an older unstar here.
    const m2 = mergeStarred(m, { items: [{ ...entry("graphic:rocket"), at: 60 }], removed: [] });
    expect(m2.items[0].key).toBe("graphic:rocket");
    expect(m2.removed).toEqual([]);
    expect(mergeStarred(m2, m2)).toEqual(m2);
  });

  it("parse validates every entry (bad payloads and junk are dropped)", () => {
    const raw = JSON.stringify({
      version: 1,
      items: [{ ...entry("shape:square"), at: 1 }, { key: "x", label: "X", payload: { kind: "script" }, at: 2 }, { ...entry("graphic:rocket") }, "junk"],
      removed: [{ key: "a", at: 3 }, { key: "", at: 1 }],
    });
    expect(parseStarred(raw)).toEqual({ items: [{ ...entry("shape:square"), at: 1 }], removed: [{ key: "a", at: 3 }] });
    expect(parseStarred("{")).toEqual({ items: [], removed: [] });
    expect(parseStarred(JSON.stringify({ version: 2, items: [] }))).toEqual({ items: [], removed: [] });
  });

  it("signed out: stars persist in browser storage", () => {
    const un = persistElementsPrefs();
    useElements.getState().toggleStar(entry("graphic:rocket"));
    expect(parseStarred(localStorage.getItem(STARRED_STORAGE_KEY)).items.map((i) => i.key)).toEqual(["graphic:rocket"]);
    un();
    useElements.setState({ starred: { items: [], removed: [] } });
    const un2 = persistElementsPrefs();
    expect(useElements.getState().starred.items.map((i) => i.key)).toEqual(["graphic:rocket"]);
    un2();
  });

  it("signed in: stars merge through the .easel/ settings hook without creating empty files", async () => {
    expect(SETTINGS_FILES.starred).toBe("starred-elements.json");
    const fake = createFakeDrive();
    const repo = new DriveRepo(new DriveClient({ token: () => FAKE_TOKEN, fetch: fake.fetch as typeof fetch, sleep: async () => {} }));
    // Nothing starred anywhere: no file is written.
    const none = await pullStarred(repo, { items: [], removed: [] });
    expect(none.wrote).toBe(false);
    expect(await repo.readSettings("starred")).toBeNull();
    // Another device starred two items; this one starred one and unstarred one of theirs.
    await pushStarred(repo, { items: [{ ...entry("graphic:rocket"), at: 10 }, { ...entry("frame:circle"), at: 20 }], removed: [] });
    const local = { items: [{ ...entry("shape:square"), at: 30 }], removed: [{ key: "graphic:rocket", at: 25 }] };
    const pulled = await pullStarred(repo, local);
    expect(pulled.value.items.map((i) => i.key)).toEqual(["shape:square", "frame:circle"]);
    expect(pulled.wrote).toBe(true);
    const onDrive = parseStarred(await repo.readSettings("starred"));
    expect(onDrive.items.map((i) => i.key)).toEqual(["shape:square", "frame:circle"]);
    expect(onDrive.removed).toEqual([{ key: "graphic:rocket", at: 25 }]);
    // Same again: nothing to write.
    expect((await pullStarred(repo, pulled.value)).wrote).toBe(false);
    const settings = fake.byRole("settings").map((f: { name: string }) => f.name);
    expect(settings).toEqual(["starred-elements.json"]);
    expect(serializeStarred(pulled.value)).toContain('"version":1');
  });
});

// ---------------------------------------------------------------- 5. info popover + see more like this

describe("info popover and See more like this", () => {
  it("See more like this opens the category ranked by collection and shared tags", () => {
    const seed = catalogItem("graphic:arrow-right") ?? elementCatalog().find((i) => i.collection === "Arrows")!;
    const like = moreLike(seed);
    expect(like.length).toBeGreaterThan(0);
    expect(like.some((i) => i.key === seed.key)).toBe(false);
    expect(like.every((i) => i.category === "graphics")).toBe(true);
    expect(like[0].collection).toBe("Arrows");
    useElements.getState().seeMoreLike(seed.key);
    const nav = useElements.getState().nav;
    expect(nav).toEqual({ category: "graphics", chip: "all", query: "", like: seed.key });
    expect(searchCatalog({ category: nav.category, chip: nav.chip, query: nav.query, like: nav.like }).map((i) => i.key)).toEqual(like.map((i) => i.key));
  });

  it("a tag searches that tag inside the item's category; back returns to the landing view", () => {
    useElements.getState().searchTag("frame:phone", "device");
    expect(useElements.getState().nav).toEqual({ category: "frames", chip: "all", query: "device", like: null });
    expect(searchCatalog({ category: "frames", query: "device" }).map((i) => i.ref)).toEqual(["laptop", "phone"]);
    useElements.getState().setChip("shape");
    expect(useElements.getState().nav.chip).toBe("shape");
    useElements.getState().back();
    expect(useElements.getState().nav).toEqual(ROOT_NAV);
  });

  it("clamps the popover inside the viewport (below, else above, never off-screen)", () => {
    const vp = { width: 1000, height: 800 };
    const size = { width: 264, height: 200 };
    expect(clampPopover({ left: 100, top: 100, right: 124, bottom: 124 }, size, vp)).toEqual({ left: 8, top: 128 });
    expect(clampPopover({ left: 900, top: 700, right: 990, bottom: 724 }, size, vp)).toEqual({ left: 726, top: 496 });
    const tall = clampPopover({ left: 400, top: 10, right: 424, bottom: 30 }, { width: 264, height: 900 }, vp);
    expect(tall.top).toBeGreaterThanOrEqual(8);
  });

  // Batch 6R: the landing grid shows the 9 parents (the 14 categories stay in ELEMENT_CATEGORIES; see batch6R.test.ts).
  it("renders the 9 parent tiles in order and the … popover with Star / See more like this", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement("div", null, createElement(CategoryGrid), createElement(InfoTile, { itemKey: "graphic:rocket" }, createElement("button", null, "rocket")), createElement(ElementInfoPopover))));
    const tiles = [...host.querySelectorAll<HTMLButtonElement>("[data-category]")];
    // Batch 10 / 11: 3D, Animations, Sheets and Forms are top-level tiles (13).
    expect(tiles.map((b) => b.getAttribute("aria-label"))).toEqual(["Shapes", "Graphics", "Photos", "Videos", "Audio", "3D", "Animations", "Tables", "Sheets", "Forms", "Charts", "Frames", "Grids"]);
    expect(tiles.every((b) => b.querySelector("svg[data-category-icon]"))).toBe(true);

    const more = host.querySelector<HTMLButtonElement>('[data-more="graphic:rocket"]')!;
    expect(more.getAttribute("aria-label")).toBe("Show details for Rocket");
    const before = steps();
    await act(async () => more.click());
    const pop = document.querySelector<HTMLElement>('[role="dialog"][data-info-popover="graphic:rocket"]')!;
    expect(pop).not.toBeNull();
    expect(pop.textContent).toContain("Graphics · Illustrations");
    expect(pop.style.visibility).toBe("visible");
    const star = [...pop.querySelectorAll("button")].find((b) => b.textContent === "Star")!;
    await act(async () => star.click());
    expect(useElements.getState().starred.items.map((i) => i.key)).toEqual(["graphic:rocket"]);
    expect([...pop.querySelectorAll("button")].some((b) => b.textContent === "Unstar")).toBe(true);
    const seeMore = [...pop.querySelectorAll("button")].find((b) => b.textContent === "See more like this")!;
    await act(async () => seeMore.click());
    expect(useElements.getState().nav).toMatchObject({ category: "graphics", like: "graphic:rocket" });
    expect(useElements.getState().info).toBeNull();
    // Category tiles open drill-downs.
    await act(async () => tiles[7].click());
    expect(useElements.getState().nav).toEqual({ category: "tables", chip: "all", query: "", like: null });
    // Browsing, starring and navigating are never undo steps.
    expect(steps()).toBe(before);
    await act(async () => root.unmount());
    host.remove();
  });
});

// ---------------------------------------------------------------- 6. invariants

describe("batch 6A invariants", () => {
  it("browse, search, filter, star and drill-down actions add 0 undo steps; an insert adds 1", async () => {
    const st = useElements.getState();
    const s0 = steps();
    st.openCategory("shapes", { chip: "lines" });
    st.setScopedQuery("arrow");
    st.setFilters({ color: "#111827", orientation: "horizontal" });
    st.pushSearch("arrow");
    st.toggleStar(entry("shape:arrow"));
    st.toggleStar(entry("shape:arrow"));
    st.seeMoreLike("shape:arrow");
    st.clearLike();
    st.clearFilters();
    st.back();
    expect(steps()).toBe(s0);
    expect(useEditor.getState().doc.pages[0].elements).toHaveLength(0);
    const { insertPayloadAt } = await import("@/components/editor/Stage");
    await insertPayloadAt(itemPayload(catalogItem("shape:arrow")!)!, 100, 100);
    expect(steps()).toBe(s0 + 1);
  });

  it("schemaVersion stays 1 and no Supabase anywhere", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const root = join(__dirname, "..");
    expect(readFileSync(join(root, "package.json"), "utf8")).not.toMatch(/supabase/i);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        if (["node_modules", ".next", ".smoke"].includes(n)) continue;
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js|json)$/.test(n) && !/^batch\d\w*\.test\.ts$/.test(n) && /supabase/i.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    for (const d of ["app", "components", "lib", "store", "hooks", "scripts", "tests"]) walk(join(root, d));
    expect(hits).toEqual([]);
  });

  it("new sources are free of mojibake and secrets", () => {
    const root = join(__dirname, "..");
    const files = [
      "lib/elements.ts",
      "store/elements.ts",
      "components/editor/panels/ElementsPanel.tsx",
      ...readdirSync(join(root, "components/editor/panels/elements")).map((n) => `components/editor/panels/elements/${n}`),
    ];
    for (const f of files) {
      const text = readFileSync(join(root, f), "utf8");
      expect(text, f).not.toMatch(/Ã|â€|Â/);
      expect(text, f).not.toMatch(/client_secret|GOCSPX/i);
    }
  });
});
