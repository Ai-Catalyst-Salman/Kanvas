"use client";

import { useMemo, useState } from "react";
import { ArrowDownAZ, ArrowUpAZ, Download, Palette, Sigma, Upload } from "lucide-react";
import { useEditor, getActivePage } from "@/store/editor";
import { useBrand } from "@/store/brand";
import { showToast } from "@/store/app";
import type { NumberFormat, TableElement } from "@/lib/schema";
import { colsOf, maxCols, maxRows, rowsOf } from "@/lib/table";
import { cellName, evaluateSheet, formatValue } from "@/lib/sheetFormula";
import {
  CSV_MAX_BYTES,
  DEFAULT_ZEBRA,
  SHEET_THEMES,
  applyBrandColors,
  applySheetTheme,
  brandSheetTheme,
  formatCells,
  importGrid,
  parseGrid,
  plainCellText,
  setGridlines,
  setHeaderRow,
  setTotalRow,
  setZebra,
  sortRows,
  tableCsv,
} from "@/lib/tableKit";
import { sanitizeFilename } from "@/lib/security";
import { downloadBlob } from "@/lib/export";
import { editTable, selectedRange } from "../dataActions";
import { SectionTitle, cx } from "../ui";

/**
 * Batch 10: the Table / Sheet design panel (side panel; lazy chunk). Every
 * control is one undo step. Sheets get the formula bar (fx), Σ / Avg,
 * number formats, sort, gridlines, headers, frozen header and themes;
 * tables get header / total / zebra rows and Brand Kit colours. Both import
 * (sanitized, capped) and export CSV (formula-injection guard on).
 */

const FORMATS: { id: NumberFormat; label: string }[] = [
  { id: "plain", label: "Automatic" },
  { id: "number", label: "Number 1,234.56" },
  { id: "integer", label: "Integer 1,235" },
  { id: "percent", label: "Percent 12.5%" },
  { id: "currency_inr", label: "Rupee ₹1,25,000.00" },
  { id: "currency_usd", label: "Dollar $125,000.00" },
  { id: "date", label: "Date DD-MM-YYYY" },
  { id: "compact", label: "Compact 1.2M" },
];

function useSelectedTable(): TableElement | null {
  return useEditor((s) => {
    const id = s.selectedIds.length === 1 ? s.selectedIds[0] : null;
    const el = id ? getActivePage().elements.find((e) => e.id === id) : undefined;
    return el?.type === "table" ? el : null;
  });
}

const toggleCls = (on: boolean) =>
  cx("flex h-8 items-center justify-between rounded-lg border px-3 text-xs font-medium", on ? "border-violet-600 bg-violet-50 text-violet-900" : "border-neutral-200 text-neutral-700 hover:bg-neutral-50");

function Toggle({ label, on, onChange, testId }: { label: string; on: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} data-toggle={testId} onClick={() => onChange(!on)} className={toggleCls(on)}>
      <span>{label}</span>
      <span aria-hidden className={cx("h-4 w-7 rounded-full p-0.5 transition-colors", on ? "bg-violet-600" : "bg-neutral-300")}>
        <span className={cx("block h-3 w-3 rounded-full bg-white transition-transform", on && "translate-x-3")} />
      </span>
    </button>
  );
}

const NO_COLORS: { hex: string }[] = [];

const btn = "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 px-2.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-40";

export default function TableDesignPanel() {
  const t = useSelectedTable();
  if (!t) return <p className="text-sm text-neutral-500">Select a table or sheet to edit its design.</p>;
  return <Body key={t.id} t={t} />;
}

function Body({ t }: { t: TableElement }) {
  const sheet = !!t.sheet;
  const range = useEditor((s) => (s.cellSel?.id === t.id ? s.cellSel.range : null));
  const kitColors = useBrand((s) => s.activeKit()?.colors ?? NO_COLORS);
  const brandColors = useMemo(() => kitColors.map((c) => c.hex), [kitColors]);
  const [msg, setMsg] = useState<string | null>(null);
  const edit = (op: (x: TableElement) => Partial<TableElement> | null, done?: string) => {
    const ok = editTable(t.id, op as Parameters<typeof editTable>[1]);
    if (ok && done) showToast(done);
    return ok;
  };

  const importCsv = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > CSV_MAX_BYTES) return setMsg(`File is too large (max ${CSV_MAX_BYTES / 1024} KB).`);
      const parsed = parseGrid(await f.text(), { rows: maxRows(t), cols: maxCols(t), bytes: CSV_MAX_BYTES });
      if (!parsed) return setMsg("Nothing to import.");
      // A table keeps imported "=…" as text; a Sheet treats it as a formula (evaluated by the bounded parser only).
      edit((x) => importGrid(x, parsed.grid));
      setMsg(`Imported ${parsed.grid.length} × ${Math.max(...parsed.grid.map((r) => r.length))}${parsed.truncated ? ` (trimmed to ${maxRows(t)} × ${maxCols(t)})` : ""}.`);
    };
    input.click();
  };
  const exportCsv = () => {
    const csv = tableCsv(t);
    downloadBlob(`${sanitizeFilename(t.name ?? (sheet ? "sheet" : "table"), sheet ? "sheet" : "table")}.csv`, new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    showToast("CSV downloaded");
  };

  return (
    <div className="space-y-4" data-table-design={sheet ? "sheet" : "table"}>
      {sheet && <FormulaBar t={t} />}
      {sheet && (
        <section aria-label="Formulas" className="space-y-2">
          <SectionTitle>Formulas</SectionTitle>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btn} data-insert-fn="SUM" onClick={() => insertAggregate(t, "SUM")}>
              <Sigma size={14} aria-hidden /> Insert Sum
            </button>
            <button type="button" className={btn} data-insert-fn="AVERAGE" onClick={() => insertAggregate(t, "AVERAGE")}>
              <span aria-hidden className="text-[13px] font-semibold">x̄</span> Insert Average
            </button>
          </div>
          <label className="block text-xs text-neutral-600">
            Number format {range ? `(${cellName(Math.min(range.r0, range.r1), Math.min(range.c0, range.c1))}${range.r0 !== range.r1 || range.c0 !== range.c1 ? `:${cellName(Math.max(range.r0, range.r1), Math.max(range.c0, range.c1))}` : ""})` : "(whole sheet)"}
            <select
              aria-label="Number format"
              className="mt-1 h-8 w-full rounded-lg border border-neutral-200 bg-white px-2 text-xs"
              value={(range ? t.cells[Math.min(range.r0, range.r1)]?.[Math.min(range.c0, range.c1)]?.format : undefined) ?? "plain"}
              onChange={(e) => edit((x) => formatCells(x, selectedRange(x), e.target.value as NumberFormat))}
            >
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}
      <section aria-label="Rows" className="space-y-2">
        <SectionTitle>{sheet ? "Sheet" : "Rows"}</SectionTitle>
        <div className="grid gap-1.5">
          <Toggle label="Header row" testId="header" on={!!t.headerRow} onChange={(v) => edit((x) => setHeaderRow(x, v))} />
          <Toggle label="Total row" testId="total" on={!!t.totalRow} onChange={(v) => edit((x) => setTotalRow(x, v))} />
          <Toggle label="Banded rows" testId="zebra" on={!!t.zebraColor} onChange={(v) => edit((x) => setZebra(x, v ? DEFAULT_ZEBRA : null))} />
          {sheet && (
            <>
              <Toggle label="Row & column headers" testId="headers" on={!!t.sheet?.showHeaders} onChange={(v) => edit((x) => ({ sheet: { ...x.sheet!, showHeaders: v } }))} />
              <Toggle label="Gridlines" testId="gridlines" on={t.borders.innerH.width > 0} onChange={(v) => edit((x) => setGridlines(x, v))} />
              <Toggle label="Freeze header row" testId="frozen" on={t.sheet?.frozenHeader !== false} onChange={(v) => edit((x) => ({ sheet: { ...x.sheet!, frozenHeader: v } }))} />
            </>
          )}
        </div>
      </section>
      <section aria-label="Sort" className="space-y-2">
        <SectionTitle>Sort by {range ? `column ${cellName(0, Math.min(range.c0, range.c1)).replace(/\d+$/, "")}` : "selected column"}</SectionTitle>
        <div className="grid grid-cols-2 gap-2">
          {(["asc", "desc"] as const).map((d) => (
            <button
              key={d}
              type="button"
              className={btn}
              data-sort={d}
              disabled={!range || !!t.merges.length}
              title={t.merges.length ? "Unmerge cells to sort" : !range ? "Select a cell in the column to sort by" : undefined}
              onClick={() => range && edit((x) => sortRows(x, Math.min(range.c0, range.c1), d), "Sorted")}
            >
              {d === "asc" ? <ArrowDownAZ size={14} aria-hidden /> : <ArrowUpAZ size={14} aria-hidden />} {d === "asc" ? "Ascending" : "Descending"}
            </button>
          ))}
        </div>
      </section>
      <section aria-label="Colours" className="space-y-2">
        <SectionTitle>{sheet ? "Theme" : "Colours"}</SectionTitle>
        {sheet && (
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Sheet themes">
            {SHEET_THEMES.map((th) => (
              <button key={th.id} type="button" aria-pressed={t.sheet?.theme === th.id} data-sheet-theme={th.id} onClick={() => edit((x) => applySheetTheme(x, th))} className={cx("flex h-9 items-center gap-1.5 rounded-lg border px-2 text-[11px]", t.sheet?.theme === th.id ? "border-violet-600 bg-violet-50" : "border-neutral-200 hover:bg-neutral-50")}>
                <span aria-hidden className="h-4 w-4 shrink-0 rounded" style={{ background: th.header, boxShadow: `inset 0 -6px 0 ${th.zebra}` }} />
                <span className="truncate">{th.label}</span>
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className={cx(btn, "w-full")}
          data-apply-brand=""
          disabled={!brandColors.length}
          title={brandColors.length ? undefined : "Add colours to your Brand Kit first"}
          onClick={() => {
            if (sheet) {
              const th = brandSheetTheme(brandColors);
              if (th) edit((x) => applySheetTheme(x, th), "Brand colours applied");
            } else edit((x) => applyBrandColors(x, brandColors), "Brand colours applied");
          }}
        >
          <Palette size={14} aria-hidden /> Apply brand colours
        </button>
      </section>
      <section aria-label="Data" className="space-y-2">
        <SectionTitle>Data</SectionTitle>
        <p className="text-xs text-neutral-500">
          Paste from Excel or Google Sheets: select a cell and press Ctrl+V (up to {maxRows(t)} × {maxCols(t)}).
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn} data-csv="import" onClick={importCsv}>
            <Upload size={14} aria-hidden /> Import CSV
          </button>
          <button type="button" className={btn} data-csv="export" onClick={exportCsv}>
            <Download size={14} aria-hidden /> Export CSV
          </button>
        </div>
        {msg && (
          <p role="status" className="text-xs text-neutral-600">
            {msg}
          </p>
        )}
        <p className="text-[11px] text-neutral-500">
          {rowsOf(t)} rows × {colsOf(t)} columns. CSV export {sheet ? "writes computed values and " : ""}neutralizes cells that start with = + - @ so spreadsheet apps never run them.
        </p>
      </section>
    </div>
  );
}

/** fx: the selected cell's raw text (formula) with its computed value; Enter commits one undo step. */
function FormulaBar({ t }: { t: TableElement }) {
  const sel = useEditor((s) => (s.cellSel?.id === t.id ? s.cellSel.range : null));
  const r = sel ? Math.min(sel.r0, sel.r1) : 0;
  const c = sel ? Math.min(sel.c0, sel.c1) : 0;
  const raw = t.cells[r]?.[c]?.text ?? "";
  // The input remounts per cell / stored text, so its draft always starts from the cell.
  return <FormulaInput key={`${r},${c},${raw}`} t={t} sel={!!sel} r={r} c={c} raw={raw} />;
}

function FormulaInput({ t, sel, r, c, raw }: { t: TableElement; sel: boolean; r: number; c: number; raw: string }) {
  const [draft, setDraft] = useState(raw);
  const commit = () => {
    if (!sel || draft === raw) return;
    const text = plainCellText(draft);
    editTable(t.id, (x) => ({ cells: x.cells.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? { ...cell, text } : cell)) : row)) }));
  };
  const value = sel ? formatValue(evaluateSheet(t.cells.map((row) => row.map((x) => x.text))).value(r, c), t.cells[r]?.[c]?.format) : "";
  return (
    <section aria-label="Formula bar" className="space-y-1.5" data-formula-bar="">
      <div className="flex items-center gap-1.5">
        <span className="flex h-8 w-12 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-xs font-semibold text-neutral-700" data-cell-ref="">
          {sel ? cellName(r, c) : "—"}
        </span>
        <span aria-hidden className="font-serif text-sm font-bold italic text-violet-700">
          fx
        </span>
        <input
          aria-label="Formula"
          disabled={!sel || t.locked}
          value={draft}
          placeholder={sel ? "Value or =SUM(B2:B7)" : "Select a cell"}
          maxLength={1000}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") setDraft(raw);
          }}
          className="h-8 min-w-0 flex-1 rounded-lg border border-neutral-200 px-2 font-mono text-xs focus:border-violet-600 focus:outline-none"
        />
      </div>
      {sel && raw.startsWith("=") && (
        <p className="truncate text-[11px] text-neutral-500" data-formula-value="">
          = {value}
        </p>
      )}
    </section>
  );
}

/** Σ / Avg: into the selected cell over the numbers above it, or below a selected column range. */
export function insertAggregate(t: TableElement, fn: "SUM" | "AVERAGE"): boolean {
  const sel = selectedRange(t);
  if (!sel) {
    showToast("Select a cell first");
    return false;
  }
  const r0 = Math.min(sel.r0, sel.r1);
  const r1 = Math.max(sel.r0, sel.r1);
  const c = Math.min(sel.c0, sel.c1);
  let target: { r: number; c: number };
  let from: number;
  let to: number;
  if (r1 > r0) {
    // A selected run: the result goes right below it.
    if (r1 + 1 >= rowsOf(t)) {
      showToast("Add a row below the selection first");
      return false;
    }
    target = { r: r1 + 1, c };
    from = r0;
    to = r1;
  } else {
    target = { r: r0, c };
    from = t.headerRow || t.sheet?.frozenHeader ? 1 : 0;
    to = r0 - 1;
    if (to < from) {
      showToast("Nothing above this cell to add up");
      return false;
    }
  }
  const text = `=${fn}(${cellName(from, c)}:${cellName(to, c)})`;
  return editTable(t.id, (x) => ({ cells: x.cells.map((row, i) => (i === target.r ? row.map((cell, j) => (j === target.c ? { ...cell, text } : cell)) : row)) }));
}
