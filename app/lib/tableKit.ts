import type { NumberFormat, TableCell, TableEdge, TableElement } from "./schema";
import { parseDelimited } from "./chart";
import { colsOf, emptyCell, evenFractions, maxCols, maxRows, normalize, rowsOf, type TablePatch } from "./table";
import { evaluateSheet, isError, literalValue, offsetFormula, sheetValuesForCsv, toCsv } from "./sheetFormula";

/**
 * Batch 10: table / Sheet styling and data helpers (all pure; callers commit
 * each result as one undo step): header / total / zebra rows, brand colours,
 * Sheet themes, sanitized TSV / CSV paste and import with hard caps, CSV
 * export with the formula-injection guard, and sort.
 */

// ---------------------------------------------------------------- colour helpers

export function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
/** Mix a colour with white: amount 0 = colour, 1 = white. */
export function tint(hex: string, amount: number): string {
  const rgb = hexRgb(hex);
  return rgb ? toHex(rgb.map((v) => v + (255 - v) * amount)) : hex;
}
/** Readable text colour on a fill (WCAG relative luminance). */
export function contrastText(fill: string): string {
  const rgb = hexRgb(fill);
  if (!rgb) return "#111827";
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111827" : "#ffffff";
}

// ---------------------------------------------------------------- header / total / zebra

export const DEFAULT_HEADER = "#1f2937";
export const DEFAULT_ZEBRA = "#f3f4f6";
const TOTAL_FILL = "#eef2ff";

const isBody = (t: Pick<TableElement, "headerRow" | "totalRow" | "cells">, r: number) => !(t.headerRow && r === 0) && !(t.totalRow && r === t.cells.length - 1);

function restyle(t: TableElement, next: Pick<TableElement, "headerRow" | "totalRow" | "zebraColor">, header = DEFAULT_HEADER, totalFill = TOTAL_FILL): TableCell[][] {
  const merged = { ...t, ...next };
  const R = t.cells.length;
  return t.cells.map((row, r) =>
    row.map((c) => {
      if (merged.headerRow && r === 0) return { ...c, fill: header, color: contrastText(header), bold: true };
      if (merged.totalRow && r === R - 1) return { ...c, fill: totalFill, color: undefined, bold: true };
      // Body rows: zebra on alternate rows (counting from the first body row), plain otherwise.
      const first = merged.headerRow ? 1 : 0;
      const zebra = merged.zebraColor && isBody(merged, r) && (r - first) % 2 === 1;
      const wasStyled = (t.headerRow && r === 0) || (t.totalRow && r === R - 1) || (!!t.zebraColor && c.fill === t.zebraColor);
      return { ...c, fill: zebra ? merged.zebraColor! : wasStyled ? "transparent" : c.fill, ...(wasStyled ? { color: undefined, bold: undefined } : {}) };
    }),
  );
}

export function setHeaderRow(t: TableElement, on: boolean, fill = t.cells[0]?.[0]?.fill && t.headerRow ? t.cells[0][0].fill : DEFAULT_HEADER): TablePatch & Pick<TableElement, "headerRow"> {
  return { headerRow: on, cells: restyle(t, { headerRow: on, totalRow: t.totalRow, zebraColor: t.zebraColor }, fill) };
}
export function setTotalRow(t: TableElement, on: boolean): TablePatch & Pick<TableElement, "totalRow"> {
  return { totalRow: on, cells: restyle(t, { headerRow: t.headerRow, totalRow: on, zebraColor: t.zebraColor }, headerFill(t)) };
}
export function setZebra(t: TableElement, color: string | null): TablePatch & Pick<TableElement, "zebraColor"> {
  return { zebraColor: color ?? undefined, cells: restyle(t, { headerRow: t.headerRow, totalRow: t.totalRow, zebraColor: color ?? undefined }, headerFill(t)) };
}
const headerFill = (t: TableElement) => (t.headerRow && t.cells[0]?.[0]?.fill && t.cells[0][0].fill !== "transparent" ? t.cells[0][0].fill : DEFAULT_HEADER);

/** Brand Kit colours: header = first colour, zebra / total / grid = tints of the first two. */
export function applyBrandColors(t: TableElement, colors: string[]): (TablePatch & Partial<TableElement>) | null {
  const hex = colors.filter((c) => hexRgb(c));
  if (!hex.length) return null;
  const main = hex[0];
  const second = hex[1] ?? main;
  const zebra = tint(second, 0.88);
  const line = tint(main, 0.7);
  const next = { headerRow: t.headerRow ?? true, totalRow: t.totalRow, zebraColor: zebra };
  const cells = restyle({ ...t, zebraColor: t.zebraColor }, next, main, tint(main, 0.82));
  const borders = Object.fromEntries(Object.entries(t.borders).map(([k, e]) => [k, e.style === "none" || e.width === 0 ? e : { ...e, color: line }])) as TableElement["borders"];
  return { ...next, cells, borders };
}

// ---------------------------------------------------------------- Sheet themes

export interface SheetTheme {
  id: string;
  label: string;
  header: string;
  zebra: string;
  grid: string;
  text: string;
}
export const SHEET_THEMES: SheetTheme[] = [
  { id: "clean", label: "Clean Light", header: "#f3f4f6", zebra: "#fafafa", grid: "#e5e7eb", text: "#111827" },
  { id: "slate", label: "Slate", header: "#334155", zebra: "#f1f5f9", grid: "#cbd5e1", text: "#0f172a" },
  { id: "indigo", label: "Indigo", header: "#4338ca", zebra: "#eef2ff", grid: "#c7d2fe", text: "#1e1b4b" },
  { id: "emerald", label: "Emerald", header: "#047857", zebra: "#ecfdf5", grid: "#a7f3d0", text: "#064e3b" },
  { id: "sand", label: "Warm Sand", header: "#b45309", zebra: "#fffbeb", grid: "#fde68a", text: "#451a03" },
];
export const sheetTheme = (id: string | undefined) => SHEET_THEMES.find((x) => x.id === id) ?? SHEET_THEMES[0];

const line = (color: string, width = 1): TableEdge => ({ width, color, style: "solid" });

/** Restyle a Sheet with a theme (or a Brand Kit theme built from colours). */
export function applySheetTheme(t: TableElement, theme: SheetTheme): Partial<TableElement> {
  const next = { headerRow: true, totalRow: t.totalRow, zebraColor: theme.zebra };
  const cells = restyle({ ...t }, next, theme.header, tint(theme.header, 0.85));
  const gridOn = t.borders.innerH.width > 0 || t.borders.innerV.width > 0;
  const inner = gridOn ? line(theme.grid) : { ...line(theme.grid, 0), style: "none" as const };
  return {
    ...next,
    color: theme.text,
    cells,
    borders: { top: line(theme.grid), bottom: line(theme.grid), left: line(theme.grid), right: line(theme.grid), innerH: inner, innerV: inner },
    sheet: { showHeaders: t.sheet?.showHeaders ?? false, frozenHeader: t.sheet?.frozenHeader ?? true, theme: theme.id },
  };
}
export function brandSheetTheme(colors: string[]): SheetTheme | null {
  const hex = colors.filter((c) => hexRgb(c));
  if (!hex.length) return null;
  return { id: "brand", label: "Brand Kit", header: hex[0], zebra: tint(hex[1] ?? hex[0], 0.9), grid: tint(hex[0], 0.7), text: "#111827" };
}

/** Gridlines on / off (inner lines only; the outer frame stays). */
export function setGridlines(t: TableElement, on: boolean): TablePatch {
  const color = t.borders.top.color || "#e5e7eb";
  const inner: TableEdge = on ? { width: 1, color, style: "solid" } : { width: 0, color, style: "none" };
  return { borders: { ...t.borders, innerH: inner, innerV: inner } };
}

// ---------------------------------------------------------------- paste / import (sanitized, capped)

/** Hard caps so a crafted paste / CSV can never freeze the tab. */
export const PASTE_MAX_BYTES = 256 * 1024;
export const CSV_MAX_BYTES = 512 * 1024;
export const CELL_MAX_CHARS = 5000;

/**
 * Plain text only: control characters (except tab / newline) and any markup
 * are dropped. Cells are rendered as text nodes anyway; this keeps stored
 * documents clean and bounded.
 */
export function plainCellText(s: string): string {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .slice(0, CELL_MAX_CHARS);
}

/** Parse pasted / imported text into a bounded grid (rows × cols caps applied). */
export function parseGrid(text: string, caps: { rows: number; cols: number; bytes: number }): { grid: string[][]; truncated: boolean } | null {
  if (!text || text.length > caps.bytes) return null;
  const raw = parseDelimited(text);
  if (!raw.length) return null;
  const truncated = raw.length > caps.rows || raw.some((r) => r.length > caps.cols);
  const grid = raw.slice(0, caps.rows).map((r) => r.slice(0, caps.cols).map(plainCellText));
  return { grid, truncated };
}

/** Paste a grid into a table at (r, c), growing it within its caps. Formulas stay formulas only in Sheets. */
export function pasteGrid(t: TableElement, r: number, c: number, grid: string[][]): TablePatch | null {
  if (!grid.length) return null;
  const needR = Math.min(maxRows(t), Math.max(rowsOf(t), r + grid.length));
  const needC = Math.min(maxCols(t), Math.max(colsOf(t), c + Math.max(...grid.map((x) => x.length))));
  const R0 = rowsOf(t);
  const C0 = colsOf(t);
  const cells: TableCell[][] = Array.from({ length: needR }, (_, i) =>
    Array.from({ length: needC }, (_, j) => {
      const base = t.cells[i]?.[j] ?? { ...emptyCell(), fill: t.cells[Math.min(i, R0 - 1)][Math.min(j, C0 - 1)].fill };
      const v = grid[i - r]?.[j - c];
      if (v === undefined) return base;
      // A table is not a spreadsheet: a pasted "=..." stays literal text there (shown as typed).
      return { ...base, text: v };
    }),
  );
  const rowHeights = needR > R0 ? normalize([...t.rowHeights, ...Array(needR - R0).fill(1 / R0)]) : t.rowHeights;
  const colWidths = needC > C0 ? normalize([...t.colWidths, ...Array(needC - C0).fill(1 / C0)]) : t.colWidths;
  return {
    cells,
    rowHeights,
    colWidths,
    height: needR > R0 ? Math.round(((t.height * needR) / R0) * 100) / 100 : t.height,
    width: needC > C0 ? Math.round(((t.width * needC) / C0) * 100) / 100 : t.width,
  };
}

/** Replace a table / Sheet's contents with an imported grid (first row becomes the header). */
export function importGrid(t: TableElement, grid: string[][]): TablePatch & Partial<TableElement> {
  const R = Math.max(1, grid.length);
  const C = Math.max(1, ...grid.map((r) => r.length));
  const cells: TableCell[][] = Array.from({ length: R }, (_, i) => Array.from({ length: C }, (_, j) => ({ ...emptyCell(), text: grid[i]?.[j] ?? "" })));
  const base: TableElement = { ...t, cells, colWidths: evenFractions(C), rowHeights: evenFractions(R), merges: [] };
  const header = R > 1;
  return {
    cells: restyle(base, { headerRow: header, totalRow: false, zebraColor: t.zebraColor }, headerFill(t)),
    colWidths: base.colWidths,
    rowHeights: base.rowHeights,
    merges: [],
    headerRow: header,
    totalRow: false,
    height: Math.max(t.height, Math.min(R * 36, 2400)),
  };
}

// ---------------------------------------------------------------- export

/** CSV of a table (cell text) or a Sheet (computed values). The injection guard is on unless explicitly disabled. */
export function tableCsv(t: TableElement, opts: { guard?: boolean } = {}): string {
  const grid = t.sheet ? sheetValuesForCsv(t.cells) : t.cells.map((r) => r.map((c) => c.text));
  return toCsv(grid, opts);
}

// ---------------------------------------------------------------- sort

const sortKey = (v: ReturnType<ReturnType<typeof evaluateSheet>["value"]>) => (isError(v) ? { n: Infinity, s: "" } : typeof v === "number" ? { n: v, s: "" } : { n: NaN, s: String(v).toLowerCase() });

/**
 * Sort the body rows by a column (header and total rows stay put; a Sheet's
 * frozen header too). Numbers before text; formulas are re-pointed like a
 * spreadsheet sort (relative references move with their row).
 */
export function sortRows(t: TableElement, col: number, dir: "asc" | "desc"): TablePatch | null {
  if (t.merges.length) return null;
  const R = rowsOf(t);
  const top = t.headerRow || t.sheet?.frozenHeader ? 1 : 0;
  const bottom = t.totalRow ? R - 1 : R;
  if (bottom - top < 2) return null;
  const ev = evaluateSheet(t.cells.map((r) => r.map((c) => c.text)));
  const val = (r: number) => (t.sheet ? ev.value(r, col) : literalValue(t.cells[r][col]?.text ?? ""));
  const idx = Array.from({ length: bottom - top }, (_, i) => top + i);
  idx.sort((a, b) => {
    const ka = sortKey(val(a));
    const kb = sortKey(val(b));
    const numA = !Number.isNaN(ka.n);
    const numB = !Number.isNaN(kb.n);
    let d: number;
    if (numA && numB) d = ka.n === kb.n ? 0 : ka.n < kb.n ? -1 : 1;
    else if (numA !== numB) d = numA ? -1 : 1;
    else d = ka.s.localeCompare(kb.s);
    return (dir === "asc" ? d : -d) || a - b;
  });
  const cells = t.cells.map((row) => row);
  idx.forEach((from, i) => {
    const to = top + i;
    cells[to] = t.cells[from].map((c) => (t.sheet && c.text.startsWith("=") ? { ...c, text: offsetFormula(c.text, to - from, 0) } : c));
  });
  // Zebra follows positions, not rows.
  const restyled = t.zebraColor ? restyle({ ...t, cells }, { headerRow: t.headerRow, totalRow: t.totalRow, zebraColor: t.zebraColor }, headerFill(t)) : cells;
  return { cells: restyled };
}

/** Apply a number format to a range (or every cell). */
export function formatCells(t: TableElement, range: { r0: number; c0: number; r1: number; c1: number } | null, format: NumberFormat): TablePatch {
  return {
    cells: t.cells.map((row, r) =>
      row.map((c, k) => (!range || (r >= Math.min(range.r0, range.r1) && r <= Math.max(range.r0, range.r1) && k >= Math.min(range.c0, range.c1) && k <= Math.max(range.c0, range.c1)) ? { ...c, format: format === "plain" ? undefined : format } : c)),
    ),
  };
}
