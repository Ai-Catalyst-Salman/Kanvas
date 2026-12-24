import { beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CATEGORY_IDS,
  DEFAULT_FILTERS,
  ELEMENT_CATEGORIES,
  PARENT_CATEGORIES,
  STARRED_STORAGE_KEY,
  catalogItem,
  categoryOfKey,
  categoryPath,
  elementCatalog,
  inParent,
  isNested,
  matchingCategories,
  parentOf,
  type CategoryId,
} from "@/lib/elements";
import { SCHEMA_VERSION } from "@/lib/schema";
import { SETTINGS_FILES } from "@/lib/drive/config";
import { useEditor } from "@/store/editor";
import { ROOT_NAV, useElements } from "@/store/elements";
import { ElementsPanel } from "@/components/editor/panels/ElementsPanel";
import { starEntry } from "@/components/editor/panels/elements/payloads";

/**
 * Batch 6R: Elements landing = search + 3 × 3 grid of 9 parents only; the 14
 * categories stay reachable through their parent and through search; recents
 * and stars move to the search focus dropdown and the parent drill-downs.
 */

const steps = () => useEditor.temporal.getState().pastStates.length;
// Batch 10 / 11: 3D, Animations, Sheets and Forms are top-level parents (13); only Mockups (Frames) stays nested.
const NINE = ["Shapes", "Graphics", "Photos", "Videos", "Audio", "3D", "Animations", "Tables", "Sheets", "Forms", "Charts", "Frames", "Grids"];
const NESTED: Record<string, CategoryId[]> = { frames: ["mockups"] };
const entry = (key: string) => starEntry(catalogItem(key)!)!;

beforeEach(() => {
  localStorage.clear();
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
  useEditor.setState({ recents: [] });
  useElements.setState({ nav: ROOT_NAV, filters: DEFAULT_FILTERS, recentSearches: [], starred: { items: [], removed: [] }, info: null });
});

// ---------------------------------------------------------------- 1. hierarchy

describe("9-parent hierarchy", () => {
  it("lists exactly 9 parents in the 3 × 3 order with the agreed nesting", () => {
    expect(PARENT_CATEGORIES.map((p) => ELEMENT_CATEGORIES.find((c) => c.id === p.id)!.label)).toEqual(NINE);
    const rows = [0, 1, 2, 3, 4].map((r) => NINE.slice(r * 3, r * 3 + 3));
    expect(rows).toEqual([
      ["Shapes", "Graphics", "Photos"],
      ["Videos", "Audio", "3D"],
      ["Animations", "Tables", "Sheets"],
      ["Forms", "Charts", "Frames"],
      ["Grids"],
    ]);
    expect(Object.fromEntries(PARENT_CATEGORIES.filter((p) => p.children.length).map((p) => [p.id, p.children]))).toEqual(NESTED);
  });

  it("covers all 14 categories exactly once (9 parents + 5 nested), none lost", () => {
    const covered = PARENT_CATEGORIES.flatMap((p) => [p.id, ...p.children]);
    expect(covered).toHaveLength(14);
    expect(new Set(covered)).toEqual(new Set(CATEGORY_IDS));
    expect(ELEMENT_CATEGORIES).toHaveLength(14);
  });

  it("parentOf / isNested / categoryPath", () => {
    for (const p of PARENT_CATEGORIES) {
      expect(parentOf(p.id)).toBe(p.id);
      expect(isNested(p.id)).toBe(false);
      for (const c of p.children) {
        expect(parentOf(c)).toBe(p.id);
        expect(isNested(c)).toBe(true);
      }
    }
    expect(categoryPath("3d")).toBe("3D");
    expect(categoryPath("sheets")).toBe("Sheets");
    expect(categoryPath("animations")).toBe("Animations");
    expect(categoryPath("mockups")).toBe("Frames › Mockups");
    expect(categoryPath("charts")).toBe("Charts");
  });

  it("maps every catalogue, photo and icon key to the parent whose drill-down shows it", () => {
    for (const it of elementCatalog()) expect(inParent(it.key, parentOf(it.category))).toBe(true);
    expect(categoryOfKey("photo:openverse:abc")).toBe("photos");
    expect(categoryOfKey("iconify:mdi:home")).toBe("graphics");
    expect(categoryOfKey("icon:star")).toBe("graphics");
    expect(categoryOfKey("sticker:pop-heart")).toBe("graphics");
    expect(categoryOfKey("chart:bar:classic")).toBe("charts");
    expect(categoryOfKey("table:3x3")).toBe("tables");
    expect(categoryOfKey("grid:2-cols")).toBe("grids");
    expect(categoryOfKey("mystery:1")).toBeNull();
    expect(inParent("shape:arrow", "graphics")).toBe(false);
  });

  it("search still jumps to all 14 categories, nested ones included", () => {
    const ids = new Set<CategoryId>();
    for (const c of ELEMENT_CATEGORIES) for (const m of matchingCategories(c.label)) ids.add(m.id);
    expect(ids).toEqual(new Set(CATEGORY_IDS));
    expect(matchingCategories("3d").map((c) => c.id)).toContain("3d");
    expect(matchingCategories("mockup").map((c) => c.id)).toContain("mockups");
  });
});

// ---------------------------------------------------------------- 2. navigation

describe("nested back navigation (0 undo steps)", () => {
  it("nested → parent → landing; home() jumps straight to the landing", () => {
    const s0 = steps();
    const st = useElements.getState();
    for (const [parent, kids] of Object.entries(NESTED)) {
      for (const kid of kids) {
        st.openCategory(kid);
        useElements.getState().back();
        expect(useElements.getState().nav).toEqual({ ...ROOT_NAV, category: parent });
        useElements.getState().back();
        expect(useElements.getState().nav).toEqual(ROOT_NAV);
      }
    }
    st.openCategory("mockups", { query: "phone" });
    useElements.getState().home();
    expect(useElements.getState().nav).toEqual(ROOT_NAV);
    st.openCategory("charts");
    useElements.getState().back();
    expect(useElements.getState().nav).toEqual(ROOT_NAV);
    expect(steps()).toBe(s0);
  });
});

// ---------------------------------------------------------------- 3. rendering

async function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  host.setAttribute("data-rail-body", "");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(ElementsPanel)));
  return {
    host,
    q: <T extends Element = HTMLElement>(s: string) => host.querySelector<T>(s),
    qa: <T extends Element = HTMLElement>(s: string) => [...host.querySelectorAll<T>(s)],
    regions: () => [...host.querySelectorAll("section[aria-label]")].map((n) => n.getAttribute("aria-label")),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

describe("Elements landing: search + 3 × 3 only", () => {
  it("renders only the search bar and the 9-icon grid, with no preview carousels or strips", async () => {
    useEditor.setState({ recents: [entry("shape:arrow")] });
    useElements.getState().toggleStar(entry("graphic:rocket"));
    const v = await mount();
    expect(v.q('input[type="search"]')?.getAttribute("aria-label")).toBe("Search elements");
    expect(v.qa("[data-category]").map((b) => b.getAttribute("aria-label"))).toEqual(NINE);
    expect(v.regions()).toEqual(["Browse categories"]);
    for (const hidden of ["Recently used", "Starred", "Graphics", "Photos", "Basic shapes", "Lines", "Stickers", "Tables", "Charts", "Frames", "Grids"]) {
      expect(v.q(`section[aria-label="${hidden}"]`)).toBeNull();
    }
    expect(v.qa("[data-recent], [data-starred], [data-graphic], [data-sticker], [data-chart-preset], [data-table], [data-layout]")).toHaveLength(0);
    expect(v.q('[data-category="graphics"]')?.getAttribute("data-children")).toBeNull();
    expect(v.q('[data-category="frames"]')?.getAttribute("data-children")).toBe("mockups");
    await v.unmount();
  });

  it("focusing the empty search shows Recently used, Starred and recent searches in the dropdown", async () => {
    useEditor.setState({ recents: [entry("shape:arrow"), entry("table:3x3")] });
    useElements.getState().toggleStar(entry("graphic:rocket"));
    useElements.getState().pushSearch("rocket");
    const v = await mount();
    await act(async () => v.q<HTMLInputElement>('input[type="search"]')!.focus());
    const dd = v.q('[role="dialog"][aria-label="Search suggestions"]')!;
    expect(dd).not.toBeNull();
    expect([...dd.querySelectorAll("[data-recent]")].map((n) => n.getAttribute("data-recent"))).toEqual(["shape:arrow", "table:3x3"]);
    expect([...dd.querySelectorAll("[data-starred]")].map((n) => n.getAttribute("data-starred"))).toEqual(["graphic:rocket"]);
    expect(dd.querySelector('[data-recent-search="rocket"]')).not.toBeNull();
    await v.unmount();
  });
});

describe("parent drill-downs", () => {
  it("each of the 9 icons opens its drill-down; Graphics / Tables / Frames list their nested categories with See all", async () => {
    const v = await mount();
    const s0 = steps();
    for (const label of NINE) {
      await act(async () => v.q<HTMLButtonElement>(`[data-category][aria-label="${label}"]`)!.click());
      const id = useElements.getState().nav.category!;
      expect(v.q(`[data-drilldown="${id}"]`)).not.toBeNull();
      expect(v.q('button[aria-label="Back to all elements"]')).not.toBeNull();
      const nested = v.qa("[data-nested]").map((n) => n.getAttribute("data-nested"));
      expect(nested).toEqual(NESTED[id] ?? []);
      for (const kid of NESTED[id] ?? []) {
        const label2 = ELEMENT_CATEGORIES.find((c) => c.id === kid)!.label;
        const seeAll = v.qa<HTMLButtonElement>("button").find((b) => b.getAttribute("aria-label") === `See all ${label2}`)!;
        expect(seeAll).toBeDefined();
        await act(async () => seeAll.click());
        expect(v.q(`[data-drilldown="${kid}"][data-parent="${id}"]`)).not.toBeNull();
        const back = v.q<HTMLButtonElement>(`button[aria-label="Back to ${label}"]`)!;
        expect(back).not.toBeNull();
        await act(async () => back.click());
        expect(v.q(`[data-drilldown="${id}"]`)).not.toBeNull();
      }
      await act(async () => v.q<HTMLButtonElement>('button[aria-label="Back to all elements"]')!.click());
      expect(v.qa("[data-category]")).toHaveLength(13);
    }
    expect(steps()).toBe(s0);
    await v.unmount();
    // Batch 6S: 9 drill-downs + 9 nested round-trips in jsdom (Shapes now renders 9 carousels); ~1.5 s alone, more under the
    // parallel suite. Same assertions; the real open-time budget (< 15 ms) is measured in Chrome by the perf probe.
  }, 15_000);

  it("parent drill-downs show only their own recents and stars (nested categories' included)", async () => {
    useEditor.setState({ recents: [entry("shape:arrow"), entry("graphic:rocket"), entry("sticker:pop-heart"), entry("table:3x3"), entry("frame:phone")] });
    useElements.getState().toggleStar(entry("graphic:rocket"));
    useElements.getState().toggleStar(entry("table:3x3"));
    const v = await mount();
    const keys = (attr: string) => v.qa(`[${attr}]`).map((n) => n.getAttribute(attr));
    await act(async () => useElements.getState().openCategory("graphics"));
    expect(keys("data-recent")).toEqual(["graphic:rocket", "sticker:pop-heart"]);
    expect(keys("data-starred")).toEqual(["graphic:rocket"]);
    await act(async () => useElements.getState().openCategory("tables"));
    expect(keys("data-recent")).toEqual(["table:3x3"]);
    expect(keys("data-starred")).toEqual(["table:3x3"]);
    await act(async () => useElements.getState().openCategory("frames"));
    expect(keys("data-recent")).toEqual(["frame:phone"]);
    expect(v.q('section[aria-label="Starred"]')).toBeNull(); // empty strips hide
    // Chips / search / nested views are results, not the browse view: no strips there.
    await act(async () => useElements.getState().openCategory("graphics", { chip: "stickers" }));
    expect(keys("data-recent")).toEqual([]);
    await act(async () => useElements.getState().openCategory("animations"));
    expect(keys("data-recent")).toEqual([]);
    await v.unmount();
  });
});

// ---------------------------------------------------------------- 4. invariants

describe("batch 6R invariants", () => {
  it("starred Drive file, storage key and schemaVersion are unchanged", () => {
    expect(SETTINGS_FILES.starred).toBe("starred-elements.json");
    expect(STARRED_STORAGE_KEY).toBe("easel:element-stars:v1");
    expect(SCHEMA_VERSION).toBe(1);
  });

  it("6R sources: no Supabase, no client secrets, no mojibake", () => {
    const files = [
      "lib/elements.ts",
      "store/elements.ts",
      "components/editor/panels/ElementsPanel.tsx",
      "components/editor/panels/elements/CategoryGrid.tsx",
      "components/editor/panels/elements/DrillDown.tsx",
      "components/editor/panels/elements/SearchFilter.tsx",
      "components/editor/panels/elements/Strips.tsx",
    ];
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      expect(src, f).not.toMatch(/supabase/i);
      expect(src, f).not.toMatch(/GOCSPX-/);
      expect(src, f).not.toMatch(/â€|Ã[\x80-\xbf]|\uFFFD/);
    }
  });
});
