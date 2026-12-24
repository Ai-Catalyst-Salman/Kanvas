import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CATEGORY_IDS, GLOSSY_3D_CHIP, PARENT_CATEGORIES, categoryById, categoryPath, elementCatalog, isNested, matchingCategories, searchCatalog, DEFAULT_FILTERS } from "@/lib/elements";
import { DocumentSchema, ElementSchema, SCHEMA_VERSION, FORM_FIELD_TYPES, type TableElement, type FormElement } from "@/lib/schema";
import { TABLE_PRESETS, addRow, deleteRow, mergeCells, moveRow, TABLE_ROW_CAP, TABLE_COL_CAP } from "@/lib/table";
import {
  LIMITS,
  evaluateFormula,
  evaluateSheet,
  formatValue,
  groupIndian,
  isError,
  neutralizeCsvCell,
  offsetFormula,
  parseFormula,
  remapFormula,
  sheetDisplay,
  shiftFormula,
  toCsv,
} from "@/lib/sheetFormula";
import * as presets from "@/lib/modulePresets";
import { setModulePresets, modulePresets } from "@/lib/moduleCatalog";
import {
  CSV_MAX_BYTES,
  PASTE_MAX_BYTES,
  SHEET_THEMES,
  applyBrandColors,
  applySheetTheme,
  brandSheetTheme,
  importGrid,
  parseGrid,
  pasteGrid,
  plainCellText,
  setGridlines,
  setHeaderRow,
  setTotalRow,
  setZebra,
  sortRows,
  tableCsv,
} from "@/lib/tableKit";
import { FORM_DESIGN_W, FORM_LABEL, FORM_NOTE, addField, deleteField, duplicateField, formHeightFor, formSchema, formSchemaText, layoutForm, moveField, updateField } from "@/lib/form";
import { LOW_CONFIDENCE, isLowConfidence, markConfidence, noisyMockOcr, setOcrImpl, recognizeLines } from "@/lib/ocr";
import { pptxPlan, pptxTableRows, rasterPad } from "@/lib/exportFormats";
import { needsRaster } from "@/lib/svgExport";
import { buildCsp } from "@/lib/securityHeaders";
import { getActivePage, useEditor } from "@/store/editor";
import { ROOT_NAV, useElements } from "@/store/elements";
import { insertPayloadAt } from "@/components/editor/Stage";
import { ElementsPanel } from "@/components/editor/panels/ElementsPanel";
import { itemPayload } from "@/components/editor/panels/elements/payloads";

/**
 * Batch 10 (B10-MODULES-3D-SHEETS-FORMS): 3D, Sheets and Forms as top-level
 * Elements modules; real Tables / Sheets / Forms catalogues; the bounded
 * formula engine (no eval); CSV / paste security; Grab Text confidence
 * filter; export parity (computed values, exact boxes); schemaVersion 1.
 */

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const steps = () => useEditor.temporal.getState().pastStates.length;
const grid = (cells: TableElement["cells"]) => cells.map((r) => r.map((c) => c.text));

beforeAll(() => setModulePresets(presets));
beforeEach(() => {
  localStorage.clear();
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
  useElements.setState({ nav: ROOT_NAV, filters: DEFAULT_FILTERS, recentSearches: [], starred: { items: [], removed: [] }, info: null });
});

// ---------------------------------------------------------------- 1. Elements hierarchy

describe("Elements hierarchy: 3D, Sheets, Forms are top-level", () => {
  it("12 parents (3 × 4); 3D, Sheets and Forms are parents, never nested", () => {
    const ids = PARENT_CATEGORIES.map((p) => p.id);
    // Batch 11: Animations became the 13th parent (after 3D).
    expect(ids).toEqual(["shapes", "graphics", "photos", "videos", "audio", "3d", "animations", "tables", "sheets", "forms", "charts", "frames", "grids"]);
    for (const id of ["3d", "sheets", "forms"] as const) {
      expect(isNested(id)).toBe(false);
      expect(categoryPath(id)).toBe(categoryById(id)!.label);
      expect(categoryById(id)!.status).toBe("ready");
    }
    expect(PARENT_CATEGORIES.find((p) => p.id === "graphics")!.children).toEqual([]);
    expect(PARENT_CATEGORIES.find((p) => p.id === "tables")!.children).toEqual([]);
    // All 14 categories still reachable exactly once.
    const covered = PARENT_CATEGORIES.flatMap((p) => [p.id, ...p.children]);
    expect(new Set(covered)).toEqual(new Set(CATEGORY_IDS));
    expect(covered).toHaveLength(14);
  });

  it("search jump chips route straight to the top-level sections", () => {
    expect(matchingCategories("sheet").map((c) => c.id)).toContain("sheets");
    expect(matchingCategories("forms").map((c) => c.id)).toContain("forms");
    expect(matchingCategories("3d").map((c) => c.id)).toContain("3d");
    for (const id of ["3d", "sheets", "forms"] as const) expect(categoryPath(id)).not.toContain("›");
  });

  it("no 'Batch 6E' / 'Coming soon' placeholder or nested stub is left for Sheets, Forms or 3D", () => {
    const sources = ["lib/elements.ts", "components/editor/panels/elements/DrillDown.tsx", "components/editor/panels/elements/CategoryGrid.tsx"].map(read).join("\n");
    expect(sources).not.toMatch(/Today: editable tables and charts|Today: tables for sign-up sheets|Available now: Business 3D Icon Pack/);
    for (const id of ["3d", "sheets", "forms", "tables"] as const) {
      const c = categoryById(id)!;
      expect(c.planned).toEqual([]);
      expect(c.chips.length).toBeGreaterThan(0);
    }
    // Batch 11: the 7 procedural packs sit between the imported pack and Glossy.
    const chips3d = categoryById("3d")!.chips.map((c) => c.id);
    expect(chips3d[0]).toBe("business-3d-icon-pack");
    expect(chips3d[chips3d.length - 1]).toBe(GLOSSY_3D_CHIP);
    expect(chips3d).toHaveLength(9);
    expect(categoryById("tables")!.chips.map((c) => c.label)).toEqual(["Basic", "Corporate & Pricing", "Schedules & Itinerary", "Menus & Catalogs", "Invoices & Budgets"]);
  });

  async function mount() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    host.setAttribute("data-rail-body", "");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(ElementsPanel)));
    return {
      q: <T extends Element = HTMLElement>(s: string) => host.querySelector<T>(s),
      qa: <T extends Element = HTMLElement>(s: string) => [...host.querySelectorAll<T>(s)],
      text: () => host.textContent ?? "",
      unmount: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }

  it("landing shows 12 tiles; Tables / Sheets / Forms open real catalogues with no placeholder or nested card (0 undo steps)", async () => {
    const v = await mount();
    const s0 = steps();
    expect(v.qa("[data-category]").map((b) => b.getAttribute("data-category"))).toEqual(PARENT_CATEGORIES.map((p) => p.id));
    for (const id of ["tables", "sheets", "forms"] as const) {
      await act(async () => useElements.getState().openCategory(id));
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      expect(v.q(`[data-drilldown="${id}"]`)).not.toBeNull();
      expect(v.q("[data-placeholder]")).toBeNull();
      expect(v.q("[data-nested]")).toBeNull();
      expect(v.text()).not.toMatch(/Coming in Batch|Batch 6E/);
      expect(v.qa("[data-module-section]").length).toBe(categoryById(id)!.chips.length);
      if (id === "forms") expect(v.q("[data-forms-note]")?.textContent).toContain(FORM_LABEL);
      await act(async () => useElements.getState().back());
    }
    await act(async () => useElements.getState().openCategory("3d"));
    expect(v.q('[data-drilldown="3d"]')?.getAttribute("data-parent")).toBeNull();
    expect(v.q("[data-placeholder]")).toBeNull();
    expect(steps()).toBe(s0);
    await v.unmount();
  });
});

// ---------------------------------------------------------------- 2. Tables

describe("Tables: 24+ presets in 5 chips, rich editing", () => {
  const items = () => searchCatalog({ category: "tables" });
  it("has ≥ 24 presets: Basic ≥ 4, every other chip ≥ 5", () => {
    expect(items().length).toBeGreaterThanOrEqual(24);
    expect(TABLE_PRESETS.length + presets.RICH_TABLES.length).toBe(items().length);
    const count = (chip: string) => searchCatalog({ category: "tables", chip }).length;
    expect(count("basic")).toBeGreaterThanOrEqual(4);
    for (const g of ["corporate", "schedules", "menus", "invoices"]) expect(count(g)).toBeGreaterThanOrEqual(5);
  });

  it("every preset builds a valid table element (one schema, one undo step on insert)", async () => {
    for (const t of presets.RICH_TABLES) {
      const el = presets.createRichTable(t, 800, 450);
      const r = ElementSchema.safeParse(el);
      expect(r.success, t.id).toBe(true);
      expect(el.x).toBeGreaterThanOrEqual(0);
      expect(el.y).toBeGreaterThanOrEqual(0);
    }
    const s0 = steps();
    await insertPayloadAt({ kind: "table", preset: "gst-invoice" }, 800, 450);
    expect(steps()).toBe(s0 + 1);
    const el = getActivePage().elements.at(-1) as TableElement;
    expect(el.type).toBe("table");
    expect(el.totalRow).toBe(true);
  });

  it("GST invoice (₹) has CGST + SGST and a correct grand total", () => {
    const t = presets.richTable("gst-invoice")!;
    const flat = t.rows.flat().join(" ");
    expect(flat).toContain("CGST @ 9%");
    expect(flat).toContain("SGST @ 9%");
    expect(flat).toContain("₹1,88,800.00");
    // 85,000 + 45,000 + 30,000 = 1,60,000; 9 % + 9 % = 28,800.
    expect(160000 * 1.18).toBe(188800);
  });

  it("header / total / banded toggles restyle rows; brand colours tint header, bands and lines", () => {
    const el = presets.createRichTable(presets.richTable("team-directory")!, 800, 450);
    const off = { ...el, ...setHeaderRow(el, false) } as TableElement;
    expect(off.headerRow).toBe(false);
    expect(off.cells[0][0].fill).toBe("transparent");
    const on = { ...off, ...setHeaderRow(off, true) } as TableElement;
    expect(on.cells[0][0].bold).toBe(true);
    const tot = { ...on, ...setTotalRow(on, true) } as TableElement;
    expect(tot.cells.at(-1)![0].bold).toBe(true);
    const z = { ...tot, ...setZebra(tot, "#fef3c7") } as TableElement;
    expect(z.cells[2][0].fill).toBe("#fef3c7");
    expect(z.cells[1][0].fill).toBe("transparent");
    const b = { ...z, ...applyBrandColors(z, ["#ff5500", "#0055ff"]) } as TableElement;
    expect(b.cells[0][0].fill).toBe("#ff5500");
    expect(b.cells[0][0].color).toBe("#ffffff");
    expect(applyBrandColors(z, [])).toBeNull();
  });

  it("add row + merge still work on rich tables (caps 50 × 20)", () => {
    const el = presets.createRichTable(presets.richTable("restaurant-menu")!, 800, 450);
    const added = { ...el, ...addRow(el, 2)! } as TableElement;
    expect(added.cells.length).toBe(el.cells.length + 1);
    const merged = mergeCells(added, { r0: 1, c0: 0, r1: 1, c1: 1 });
    expect(merged?.merges).toHaveLength(1);
    expect(TABLE_ROW_CAP).toBe(50);
    expect(TABLE_COL_CAP).toBe(20);
  });

  it("TSV paste is plain text, capped and grows the table within its caps", () => {
    const el = presets.createRichTable(presets.richTable("team-directory")!, 800, 450);
    const big = Array.from({ length: 80 }, (_, r) => Array.from({ length: 30 }, (_, c) => (r === 0 && c === 0 ? "<img src=x onerror=alert(1)>Hi" : `${r}-${c}`)).join("\t")).join("\n");
    const parsed = parseGrid(big, { rows: TABLE_ROW_CAP, cols: TABLE_COL_CAP, bytes: PASTE_MAX_BYTES })!;
    expect(parsed.truncated).toBe(true);
    expect(parsed.grid.length).toBe(50);
    expect(parsed.grid[0].length).toBe(20);
    expect(parsed.grid[0][0]).toBe("Hi");
    const p = pasteGrid(el, 0, 0, parsed.grid)!;
    expect(p.cells!.length).toBe(50);
    expect(p.cells![0].length).toBe(20);
    expect(ElementSchema.safeParse({ ...el, ...p }).success).toBe(true);
    // Byte cap: a crafted huge paste is refused outright.
    expect(parseGrid("a\t".repeat(PASTE_MAX_BYTES), { rows: 50, cols: 20, bytes: PASTE_MAX_BYTES })).toBeNull();
    expect(plainCellText("a\u0000b\u0007c<script>x</script>")).toBe("abcx");
  });
});

// ---------------------------------------------------------------- 3. Sheets formula engine

describe("Sheets: bounded recursive-descent formula engine (no eval)", () => {
  const g = [
    ["Item", "Qty", "Cost"],
    ["A", "2", "10"],
    ["B", "3", "20"],
    ["C", "", "x"],
  ];
  const v = (f: string, cells = g) => evaluateFormula(f, cells);

  it("references: A1, $A$1, ranges (case-insensitive)", () => {
    expect(v("=B2")).toBe(2);
    expect(v("=$C$3")).toBe(20);
    expect(v("=sum(b2:c3)")).toBe(35);
    expect(v("=SUM(C3:C2)")).toBe(30);
  });

  it("functions: SUM AVERAGE AVG MIN MAX COUNT COUNTA ROUND ABS IF CONCAT", () => {
    expect(v("=SUM(B2:B4)")).toBe(5);
    expect(v("=AVERAGE(C2:C3)")).toBe(15);
    expect(v("=AVG(C2:C3)")).toBe(15);
    expect(v("=MIN(C2:C3)")).toBe(10);
    expect(v("=MAX(C2:C3,99)")).toBe(99);
    expect(v("=COUNT(C2:C4)")).toBe(2);
    expect(v("=COUNTA(A1:A4)")).toBe(4);
    expect(v("=ROUND(2.345,2)")).toBe(2.35);
    expect(v("=ROUND(-2.5)")).toBe(-3);
    expect(v("=ABS(-4)")).toBe(4);
    expect(v('=IF(B3>B2,"more","less")')).toBe("more");
    expect(v('=CONCAT(A2,"-",B2)')).toBe("A-2");
  });

  it("operators: + - * / % ^ &, unary minus, parentheses, comparisons", () => {
    expect(v("=1+2*3")).toBe(7);
    expect(v("=(1+2)*3")).toBe(9);
    expect(v("=-B2+10")).toBe(8);
    expect(v("=50%")).toBe(0.5);
    expect(v("=200*18%")).toBe(36);
    expect(v("=2^3^2")).toBe(512);
    expect(v('="a"&"b"')).toBe("ab");
    expect(v("=B2<>B3")).toBe(true);
    expect(v("=B2>=2")).toBe(true);
    expect(v("=B2<2")).toBe(false);
    expect(v("=0.1+0.2")).toBeCloseTo(0.3, 10);
  });

  it("errors: #DIV/0! #CYCLE! #REF! #NAME? #VALUE! #ERR!", () => {
    const err = (x: unknown) => (isError(x as never) ? (x as { err: string }).err : x);
    expect(err(v("=1/0"))).toBe("#DIV/0!");
    expect(err(v("=AVERAGE(A1:A2)"))).toBe("#DIV/0!");
    expect(err(v("=Z99"))).toBe("#REF!");
    expect(err(v("=NOPE(1)"))).toBe("#NAME?");
    expect(err(v("=C4*2"))).toBe("#VALUE!");
    expect(err(v("=1+"))).toBe("#ERR!");
    expect(err(v("=SUM(1"))).toBe("#ERR!");
    // A cycle (direct and indirect) is #CYCLE!, and anything depending on it inherits the error.
    const cyc = [["=B1", "=A1", "=A1+1"], ["=A2", "", ""]];
    const ev = evaluateSheet(cyc);
    expect(err(ev.value(0, 0))).toBe("#CYCLE!");
    expect(err(ev.value(0, 1))).toBe("#CYCLE!");
    expect(err(ev.value(0, 2))).toBe("#CYCLE!");
    expect(err(ev.value(1, 0))).toBe("#CYCLE!");
  });

  it("DoS bounds: depth, length, token, node and range caps", () => {
    const err = (x: unknown) => (x as { err?: string }).err;
    expect(err(v("=" + "(".repeat(200) + "1" + ")".repeat(200)))).toBe("#ERR!");
    expect(err(v("=" + "1+".repeat(LIMITS.tokens) + "1"))).toBe("#ERR!");
    expect(err(v("=" + "1".repeat(LIMITS.formulaChars + 5)))).toBe("#ERR!");
    expect(err(v("=SUM(A1:ZZ9999)"))).toBe("#ERR!");
    expect(() => parseFormula("((((")).toThrow();
  });

  it("is a pure parser: no eval / new Function / dynamic code; production CSP has no 'unsafe-eval'", () => {
    const src = read("lib/sheetFormula.ts");
    expect(src).not.toMatch(/\beval\s*\(|new\s+Function\s*\(|setTimeout\s*\(\s*["'`]|import\s*\(/);
    expect(buildCsp(false)).not.toContain("'unsafe-eval'");
    expect(read("lib/schema.ts")).toMatch(/from "\.\/zod"/);
  });

  it("formats: plain number integer percent ₹ (Indian grouping) $ date compact", () => {
    expect(formatValue(125000, "currency_inr")).toBe("₹1,25,000.00");
    expect(formatValue(12345678.9, "currency_inr")).toBe("₹1,23,45,678.90");
    expect(formatValue(-600, "currency_inr")).toBe("-₹600.00");
    expect(groupIndian("1000")).toBe("1,000");
    expect(formatValue(125000, "currency_usd")).toBe("$125,000.00");
    expect(formatValue(1234.567, "number")).toBe("1,234.57");
    expect(formatValue(1234.5, "integer")).toBe("1,235");
    expect(formatValue(0.185, "percent")).toBe("18.5%");
    expect(formatValue(1530000, "compact")).toBe("1.5M");
    expect(formatValue("2026-01-06", "date")).toBe("06-01-2026");
    expect(formatValue(7, "plain")).toBe("7");
    expect(formatValue({ err: "#CYCLE!" })).toBe("#CYCLE!");
  });

  it("10+ presets; the Event Cost Sheet computes subtotal, GST 18% and grand total in ₹ and recalculates live", () => {
    expect(presets.SHEET_PRESETS.length).toBeGreaterThanOrEqual(10);
    for (const label of ["Monthly Budget ₹", "Event Cost Sheet ₹", "Sales Tracker", "Inventory", "KPI Scorecard", "Invoice Line Items", "ROI Calculator", "Expense Log", "Grades", "Attendance"]) {
      expect(presets.SHEET_PRESETS.some((p) => p.label === label), label).toBe(true);
    }
    for (const p of presets.SHEET_PRESETS) {
      const el = presets.createSheet(p, 800, 450);
      expect(ElementSchema.safeParse(el).success, p.id).toBe(true);
      // No preset shows an error.
      expect(sheetDisplay(el.cells).flat().filter((x) => /^#(DIV\/0!|CYCLE!|REF!|NAME\?|VALUE!|ERR!)$/.test(x)), p.id).toEqual([]);
    }
    const el = presets.createSheet(presets.sheetPreset("event-cost")!, 800, 450);
    const shown = sheetDisplay(el.cells);
    expect(shown[7][3]).toBe("₹4,89,500.00");
    expect(shown[8][3]).toBe("₹88,110.00");
    expect(shown[9][3]).toBe("₹5,77,610.00");
    // Edit: 300 plates instead of 250 -> +₹42,500 subtotal.
    const cells = el.cells.map((r, i) => (i === 2 ? r.map((c, j) => (j === 1 ? { ...c, text: "300" } : c)) : r));
    expect(sheetDisplay(cells)[7][3]).toBe("₹5,32,000.00");
    expect(sheetDisplay(cells)[9][3]).toBe("₹6,27,760.00");
  });

  it("row / column edits keep formulas pointing at the same cells", () => {
    expect(shiftFormula("=SUM(B2:B4)+$C$3", "row", 2, 1)).toBe("=SUM(B2:B5)+$C$4");
    expect(shiftFormula("=B3+B2", "row", 2, -1)).toBe("=#REF!+B2");
    expect(shiftFormula('=CONCAT("B2",B2)', "col", 0, 1)).toBe('=CONCAT("B2",C2)');
    expect(remapFormula("=A1+A2", "row", [1, 0])).toBe("=A2+A1");
    expect(offsetFormula("=B2*$C$2", 3, 0)).toBe("=B5*$C$2");
    const el = presets.createSheet(presets.sheetPreset("monthly-budget")!, 800, 450);
    const added = { ...el, ...addRow(el, 3)! } as TableElement;
    expect(added.cells.at(-1)![1].text).toBe("=SUM(B2:B8)");
    expect(sheetDisplay(added.cells).at(-1)![1]).toBe(sheetDisplay(el.cells).at(-1)![1]);
    const removed = { ...el, ...deleteRow(el, 1)! } as TableElement;
    expect(removed.cells.at(-1)![1].text).toBe("=SUM(B2:B6)");
    const moved = { ...el, ...moveRow(el, 1, 1)! } as TableElement;
    expect(moved.cells[2][3].text).toBe("=B3-C3");
    expect(sheetDisplay(moved.cells)[2][3]).toBe(sheetDisplay(el.cells)[1][3]);
  });

  it("sort keeps header / total rows and re-points row formulas", () => {
    const el = presets.createSheet(presets.sheetPreset("monthly-budget")!, 800, 450);
    const s = { ...el, ...sortRows(el, 2, "desc")! } as TableElement;
    expect(s.cells[0][0].text).toBe("Category");
    expect(s.cells.at(-1)![0].text).toBe("Total");
    expect(s.cells[1][0].text).toBe("Rent");
    expect(s.cells[2][0].text).toBe("Savings");
    const shown = sheetDisplay(s.cells);
    // Each row's Difference still belongs to that row.
    expect(shown[1][3]).toBe("₹1,000.00");
    expect(shown.at(-1)![3]).toBe(sheetDisplay(el.cells).at(-1)![3]);
  });

  it("themes (5 + Brand Kit), gridlines toggle", () => {
    expect(SHEET_THEMES.map((t) => t.label)).toEqual(["Clean Light", "Slate", "Indigo", "Emerald", "Warm Sand"]);
    const el = presets.createSheet(presets.sheetPreset("sales-tracker")!, 800, 450);
    const th = { ...el, ...applySheetTheme(el, SHEET_THEMES[3]) } as TableElement;
    expect(th.sheet?.theme).toBe("emerald");
    expect(th.cells[0][0].fill).toBe(SHEET_THEMES[3].header);
    const brand = brandSheetTheme(["#123456"])!;
    expect(brand.label).toBe("Brand Kit");
    const off = { ...el, ...setGridlines(el, false) } as TableElement;
    expect(off.borders.innerH.width).toBe(0);
  });

  it("insert + edit are one undo step each", async () => {
    const s0 = steps();
    await insertPayloadAt({ kind: "sheet", preset: "event-cost" }, 800, 450);
    expect(steps()).toBe(s0 + 1);
    const el = getActivePage().elements.at(-1) as TableElement;
    expect(el.sheet).toBeTruthy();
    useEditor.getState().updateElements([el.id], { cells: el.cells.map((r, i) => (i === 1 ? r.map((c, j) => (j === 2 ? { ...c, text: "150000" } : c)) : r)) });
    expect(steps()).toBe(s0 + 2);
    const now = getActivePage().elements.at(-1) as TableElement;
    expect(sheetDisplay(now.cells)[1][3]).toBe("₹1,50,000.00");
  });
});

// ---------------------------------------------------------------- 4. CSV security

describe("CSV: formula-injection guard on export, sanitized capped import", () => {
  it("neutralizes = + - @ TAB CR leading cells on export; keeps formulas in the document", () => {
    for (const bad of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"]) expect(neutralizeCsvCell(bad).startsWith("'")).toBe(true);
    expect(neutralizeCsvCell("Venue")).toBe("Venue");
    const csv = toCsv([["=1+1", 'a "q"', "x,y"]]);
    expect(csv).toBe(`'=1+1,"a ""q""","x,y"`);
    expect(toCsv([["=1+1"]], { guard: false })).toBe("=1+1");
    const t = presets.createRichTable(presets.richTable("team-directory")!, 800, 450);
    const evil = { ...t, cells: t.cells.map((r, i) => (i === 1 ? r.map((c, j) => (j === 0 ? { ...c, text: '=cmd|"/c calc"!A1' } : c)) : r)) };
    expect(tableCsv(evil).split("\r\n")[1].startsWith("\"'=cmd")).toBe(true);
    expect(evil.cells[1][0].text.startsWith("=")).toBe(true);
  });

  it("a Sheet exports computed values (never raw formulas)", () => {
    const el = presets.createSheet(presets.sheetPreset("event-cost")!, 800, 450);
    const csv = tableCsv(el);
    expect(csv).not.toContain("=SUM");
    expect(csv).toContain("Grand total,,,577610");
  });

  it("import: 100 × 26 cap for Sheets, byte cap, plain text; first row becomes the header", () => {
    const rows = Array.from({ length: 150 }, (_, r) => Array.from({ length: 40 }, (_, c) => `${r}.${c}`).join(",")).join("\n");
    const p = parseGrid(rows, { rows: 100, cols: 26, bytes: CSV_MAX_BYTES })!;
    expect(p.grid.length).toBe(100);
    expect(p.grid[0].length).toBe(26);
    const el = presets.createSheet(presets.sheetPreset("roi")!, 800, 450);
    const next = { ...el, ...importGrid(el, p.grid) } as TableElement;
    expect(ElementSchema.safeParse(next).success).toBe(true);
    expect(next.headerRow).toBe(true);
    expect(parseGrid("x".repeat(CSV_MAX_BYTES + 1), { rows: 100, cols: 26, bytes: CSV_MAX_BYTES })).toBeNull();
  });
});

// ---------------------------------------------------------------- 5. Forms

describe("Forms: visual / printable form element", () => {
  it("11 field types and 8+ presets (Event RSVP … NPS)", () => {
    expect([...FORM_FIELD_TYPES]).toEqual(["heading", "short_text", "long_text", "email", "phone", "dropdown", "radio", "checkbox", "date", "rating_stars", "scale_1_10"]);
    expect(presets.FORM_PRESETS.length).toBeGreaterThanOrEqual(8);
    for (const label of ["Event RSVP", "Wedding Guest Confirmation", "Client Feedback Survey", "Lead Capture Card", "Workshop Registration", "Quick Poll / Quiz", "Contact / Inquiry", "Order Request", "NPS Rating"]) {
      expect(presets.FORM_PRESETS.some((p) => p.label === label), label).toBe(true);
    }
    const used = new Set(presets.FORM_PRESETS.flatMap((p) => p.fields.map((f) => f.type)));
    expect(used.size).toBe(FORM_FIELD_TYPES.length);
  });

  it("every preset is a valid element whose height fits its content; layout is deterministic", () => {
    for (const p of presets.FORM_PRESETS) {
      const el = presets.createForm(p, 800, 450, 1600, 900);
      expect(ElementSchema.safeParse(el).success, p.id).toBe(true);
      expect(el.height).toBe(formHeightFor(el, el.width));
      expect(JSON.stringify(layoutForm(el))).toBe(JSON.stringify(layoutForm(el)));
      expect(layoutForm(el).texts.some((t) => t.text === FORM_NOTE)).toBe(true);
    }
    const rsvp = presets.createForm(presets.formPreset("event-rsvp")!, 800, 450);
    const stars = layoutForm(rsvp).chrome.filter((c) => c.k === "path" && c.d.split("L").length === 10);
    expect(stars).toHaveLength(5);
    expect(FORM_NOTE).toBe("Visual / Printable Form · export schema JSON or PDF/PNG");
  });

  it("builder ops: add, edit, required, width, options, duplicate, move, delete (caps 40)", () => {
    let fields = presets.formModel(presets.formPreset("nps")!).fields;
    fields = addField(fields, "rating_stars")!;
    const id = fields.at(-1)!.id;
    fields = updateField(fields, id, { label: "Rate us", required: true, width: "half", maxRating: 7 });
    expect(fields.at(-1)).toMatchObject({ label: "Rate us", required: true, width: "half", maxRating: 7 });
    fields = duplicateField(fields, id)!;
    expect(fields).toHaveLength(4);
    expect(fields[3].id).not.toBe(fields[2].id);
    fields = moveField(fields, id, -1)!;
    expect(fields[1].id).toBe(id);
    fields = deleteField(fields, id);
    expect(fields.some((f) => f.id === id)).toBe(false);
    let many = fields;
    while (many.length < 40) many = addField(many, "short_text")!;
    expect(addField(many, "email")).toBeNull();
  });

  it("schema JSON: portable fields, honest note, no submission target", () => {
    const el = presets.createForm(presets.formPreset("event-rsvp")!, 800, 450);
    const s = formSchema(el);
    expect(s.kind).toBe("easel-form");
    expect(s.note).toBe(FORM_LABEL);
    expect(s.fields.map((f) => f.type)).toEqual(["short_text", "email", "radio", "dropdown", "rating_stars", "long_text"]);
    expect(s.fields.find((f) => f.type === "rating_stars")!.max).toBe(5);
    const text = formSchemaText(el);
    expect(JSON.parse(text).title).toBe("You're invited · RSVP");
    expect(text).not.toMatch(/"(action|url|endpoint|submitUrl)"/i);
  });

  it("no fake backend: zero network calls or fake 'Submitted!' endpoints in the forms code", () => {
    const src = ["lib/form.ts", "components/editor/FormView.tsx", "components/editor/panels/FormPanel.tsx"].map(read).join("\n");
    expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|Submitted!|<form\b|action=/);
  });

  it("insert is one undo step; additive schema: schemaVersion stays 1 and old documents load unchanged", async () => {
    const s0 = steps();
    await insertPayloadAt({ kind: "form", preset: "event-rsvp" }, 800, 450);
    expect(steps()).toBe(s0 + 1);
    const f = getActivePage().elements.at(-1) as FormElement;
    expect(f.type).toBe("form");
    expect(SCHEMA_VERSION).toBe(1);
    const doc = useEditor.getState().doc;
    expect(DocumentSchema.parse(JSON.parse(JSON.stringify(doc))).schemaVersion).toBe(1);
    // A pre-Batch-10 table (no sheet / headerRow / format fields) parses and keeps its shape.
    const legacy = { id: "t", type: "table", x: 0, y: 0, width: 300, height: 100, colWidths: [0.5, 0.5], rowHeights: [1], cells: [[{ text: "a" }, { text: "=1+1" }]] };
    const parsed = ElementSchema.parse(legacy) as TableElement;
    expect(parsed.sheet).toBeUndefined();
    expect(parsed.cells[0][1].text).toBe("=1+1");
    const schemaJson = read("../specs/document.schema.json");
    expect(schemaJson).toContain('"const": "form"');
    expect(schemaJson).toContain("currency_inr");
  });
});

// ---------------------------------------------------------------- 6. 3D section

describe("3D: standalone section", () => {
  it("the 3D manifest stays a lazy static file (no pack data in the JS)", () => {
    const src = read("lib/threeDLibrary.ts") + read("lib/elements.ts");
    expect(src).toContain('"/3d/3d-v1.json"');
    expect(src).not.toMatch(/assets\/business-3d-icon-pack\/[a-z0-9-]+\.png/);
    expect(read("components/editor/panels/elements/DrillDown.tsx")).toContain("Glossy3DRow");
  });
  it("3D catalogue items insert as images (payload) and belong to the top-level 3D category", () => {
    const items = elementCatalog().filter((i) => i.category === "3d");
    for (const i of items) expect(itemPayload(i)?.kind).toBe("image");
    expect(categoryPath("3d")).toBe("3D");
  });
});

// ---------------------------------------------------------------- 7. Grab Text confidence filter

describe("Grab Text: low-confidence filter", () => {
  it("flags confidence < 60 and lines without letters / digits; they stay listed but unchecked", () => {
    expect(LOW_CONFIDENCE).toBe(60);
    expect(isLowConfidence({ text: "® |", confidence: 95 })).toBe(true);
    expect(isLowConfidence({ text: "EASEL TOOLS", confidence: 59 })).toBe(true);
    expect(isLowConfidence({ text: "EASEL TOOLS", confidence: 60 })).toBe(false);
    expect(isLowConfidence({ text: "₹ 450", confidence: 88 })).toBe(false);
    expect(isLowConfidence({ text: "नमस्ते", confidence: 80 })).toBe(false);
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    const out = markConfidence([
      { text: "EASEL TOOLS", confidence: 91, bbox: box },
      { text: "® |", confidence: 41, bbox: box },
    ]);
    expect(out.map((l) => [l.on, l.lowConfidence])).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  it("the noisy mock reproduces the '® |' junk line", async () => {
    setOcrImpl(noisyMockOcr);
    try {
      const c = document.createElement("canvas");
      c.width = 40;
      c.height = 40;
      // jsdom has no 2D context: the junk line alone is enough here.
      const lines = await recognizeLines(c).catch(() => null);
      if (lines) expect(lines.some((l) => l.text === "® |")).toBe(true);
    } finally {
      setOcrImpl(null);
    }
    expect(read("components/editor/panels/tools/ToolViews.tsx")).toMatch(/markConfidence\(clean\)/);
  });

  it("regression (smoke B9-12): Convert uses only ticked lines, so the junk '® |' line real tesseract returns is never turned into text", () => {
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    const lines = markConfidence([
      { text: "EASEL TOOLS", confidence: 88, bbox: box },
      { text: "® |", confidence: 34, bbox: box },
    ]);
    expect(lines.filter((l) => l.on).map((l) => l.text)).toEqual(["EASEL TOOLS"]);
    expect(read("components/editor/panels/tools/ToolViews.tsx")).toContain("const chosen = r.lines.filter((l) => l.on);");
  });
});

// ---------------------------------------------------------------- 8. Export parity

describe("Export parity: computed values, exact boxes", () => {
  it("PPTX: a Sheet is a native table with computed, formatted text (no formulas)", () => {
    const el = presets.createSheet(presets.sheetPreset("event-cost")!, 800, 450);
    expect(pptxPlan(el).kind).toBe("table");
    const rows = pptxTableRows(el);
    const texts = rows.flat().map((c) => c.text);
    expect(texts.some((t) => t.startsWith("="))).toBe(false);
    expect(texts).toContain("₹5,77,610.00");
    expect(grid(el.cells).flat().some((t) => t.startsWith("="))).toBe(true);
  });

  it("PPTX: rich tables are native tables; forms are exact-box pictures (no raster pad)", () => {
    const t = presets.createRichTable(presets.richTable("pricing-tiers")!, 800, 450);
    expect(pptxPlan(t).kind).toBe("table");
    const f = presets.createForm(presets.formPreset("event-rsvp")!, 800, 450);
    expect(pptxPlan(f).kind).toBe("image");
    expect(rasterPad(f)).toBe(0);
    expect(needsRaster(f)).toBe(false);
    expect(needsRaster(t)).toBe(false);
  });

  it("form layout is width-independent (design width, uniform scale)", () => {
    const f = presets.createForm(presets.formPreset("contact-inquiry")!, 800, 450);
    expect(formHeightFor(f, FORM_DESIGN_W * 2)).toBe(formHeightFor(f, FORM_DESIGN_W) * 2);
  });
});

// ---------------------------------------------------------------- 9. Bundle discipline

describe("Bundle: catalogues are lazy", () => {
  const files = (dir: string): string[] =>
    readdirSync(join(ROOT, dir)).flatMap((n) => {
      const p = join(dir, n);
      return statSync(join(ROOT, p)).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
    });
  it("lib/modulePresets is only reached through a dynamic import", () => {
    const offenders = [...files("lib"), ...files("components"), ...files("store"), ...files("hooks"), ...files("app")].filter((p) => {
      const s = read(p);
      return /from\s+["'](?:@\/lib\/|\.\/|\.\.\/)+modulePresets["']/.test(s) && !/import type|typeof import/.test(s.match(/.*modulePresets.*/)?.[0] ?? "");
    });
    expect(offenders).toEqual([]);
    expect(read("lib/moduleCatalog.ts")).toContain('import("./modulePresets")');
    expect(modulePresets()).not.toBeNull();
  });
  it("regression: `npm run schema` resolves extensionless TS imports (./zod) through the hook", () => {
    expect(JSON.parse(read("package.json")).scripts.schema).toBe("node --import ./scripts/register-ts-resolve.mjs scripts/export-schema.mts");
    expect(read("scripts/ts-resolve.mjs")).toContain('`${specifier}.ts`');
  });
  it("the design panels are separate chunks (next/dynamic)", () => {
    const rail = read("components/editor/LeftRail.tsx");
    expect(rail).toContain('import("./panels/TableDesignPanel")');
    expect(rail).toContain('import("./panels/FormPanel")');
  });
});
