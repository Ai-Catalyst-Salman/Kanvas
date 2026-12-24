"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { categoryById, searchCatalog, type CategoryId, type ElementItem } from "@/lib/elements";
import { loadModulePresets, modulePresets, modulePresetsVersion, subscribeModulePresets } from "@/lib/moduleCatalog";
import { FORM_LABEL, layoutForm } from "@/lib/form";
import { sheetTheme, contrastText, tint } from "@/lib/tableKit";
import { useElements } from "@/store/elements";
import type { InsertPayload } from "../../Stage";
import { dragProps, insertAtCenter } from "../insert";
import { InfoTile } from "./InfoTile";
import { Titled } from "./tiles";

/**
 * Batch 10: Elements › Tables / Sheets / Forms tiles and browse views. The
 * catalogues are one lazy chunk (lib/moduleCatalog); every section reserves
 * its final height while it loads (layout shift 0). A click inserts at the
 * visible centre, a drag drops onto the page; either is one undo step.
 */

export function useModulePresetsVersion(): number {
  return useSyncExternalStore(subscribeModulePresets, modulePresetsVersion, modulePresetsVersion);
}

export function useModulePresets(want = true): { version: number; ready: boolean; failed: boolean } {
  const version = useModulePresetsVersion();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!want || modulePresets()) return;
    let alive = true;
    loadModulePresets().catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [want]);
  return { version, ready: !!modulePresets(), failed };
}

const tileCls =
  "flex h-full w-full items-center justify-center overflow-hidden rounded-lg bg-neutral-50 p-1.5 hover:bg-neutral-100 hover:ring-2 hover:ring-violet-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600";

function ModuleTile({ itemKey, label, payload, testId, children }: { itemKey: string; label: string; payload: InsertPayload; testId: Record<string, string>; children: React.ReactNode }) {
  const recent = { key: itemKey, label };
  return (
    <InfoTile itemKey={itemKey} className="h-full">
      <button type="button" aria-label={`Add ${label} to the canvas`} title={label} onClick={() => void insertAtCenter(payload, recent)} {...dragProps(payload, recent)} {...testId} className={tileCls}>
        {children}
      </button>
    </InfoTile>
  );
}

/** A rich table preset: header band + first rows in its own colours. */
export function RichTableTile({ id }: { id: string }) {
  useModulePresetsVersion();
  const t = modulePresets()?.richTable(id);
  if (!t) return null;
  const rows = t.rows.slice(0, 5);
  const cols = Math.min(4, Math.max(...rows.map((r) => r.length)));
  return (
    <ModuleTile itemKey={`table:${id}`} label={t.label} payload={{ kind: "table", preset: id }} testId={{ "data-table": id }}>
      <svg viewBox="0 0 80 56" className="h-full w-full" aria-hidden>
        <rect x="0.5" y="0.5" width="79" height="55" rx="3" fill="#ffffff" stroke="#e5e7eb" />
        {rows.map((_, r) => {
          const y = 0.5 + r * 11;
          const head = r === 0;
          return (
            <g key={r}>
              <rect x="0.5" y={y} width="79" height="11" rx={head ? 3 : 0} fill={head ? t.accent : r % 2 === 0 && t.zebra ? tint(t.accent, 0.9) : "#ffffff"} />
              {Array.from({ length: cols }, (_, c) => (
                <rect key={c} x={4 + c * (76 / cols)} y={y + 4} width={76 / cols - 8} height="3" rx="1.5" fill={head ? contrastText(t.accent) : "#9ca3af"} opacity={head ? 0.9 : 0.7} />
              ))}
            </g>
          );
        })}
      </svg>
    </ModuleTile>
  );
}

/** A Sheet preset: column letters, themed header and an fx hint. */
export function SheetTile({ id }: { id: string }) {
  useModulePresetsVersion();
  const p = modulePresets()?.sheetPreset(id);
  if (!p) return null;
  const th = sheetTheme(p.theme);
  const cols = Math.min(4, Math.max(...p.rows.map((r) => r.length)));
  return (
    <ModuleTile itemKey={`sheet:${id}`} label={p.label} payload={{ kind: "sheet", preset: id }} testId={{ "data-sheet-preset": id }}>
      <svg viewBox="0 0 80 56" className="h-full w-full" aria-hidden>
        <rect x="0.5" y="0.5" width="79" height="55" rx="3" fill="#ffffff" stroke={th.grid} />
        <rect x="0.5" y="0.5" width="79" height="8" fill="#f3f4f6" />
        {Array.from({ length: cols }, (_, c) => (
          <text key={c} x={10 + c * (70 / cols) + 70 / cols / 2} y="6.6" fontSize="5" textAnchor="middle" fill="#6b7280" fontFamily="Inter, sans-serif">
            {String.fromCharCode(65 + c)}
          </text>
        ))}
        <rect x="0.5" y="8.5" width="79" height="9" fill={th.header} />
        {[0, 1, 2, 3].map((r) => (
          <rect key={r} x="0.5" y={17.5 + r * 9} width="79" height="9" fill={r % 2 === 1 ? th.zebra : "#ffffff"} />
        ))}
        {Array.from({ length: cols + 1 }, (_, c) => (
          <line key={c} x1={10 + c * (70 / cols)} y1="0.5" x2={10 + c * (70 / cols)} y2="53.5" stroke={th.grid} strokeWidth="0.6" />
        ))}
        {[8.5, 17.5, 26.5, 35.5, 44.5].map((y) => (
          <line key={y} x1="0.5" y1={y} x2="79.5" y2={y} stroke={th.grid} strokeWidth="0.6" />
        ))}
        <text x="3" y="51.5" fontSize="6" fontStyle="italic" fontWeight="700" fill={th.header} fontFamily="Georgia, serif">
          fx
        </text>
      </svg>
    </ModuleTile>
  );
}

/** A form preset: its real layout, drawn small. */
export function FormTile({ id }: { id: string }) {
  useModulePresetsVersion();
  const mp = modulePresets();
  const p = mp?.formPreset(id);
  const layout = useMemo(() => (p && mp ? layoutForm(mp.formModel(p)) : null), [p, mp]);
  if (!p || !layout) return null;
  return (
    <ModuleTile itemKey={`form:${id}`} label={p.label} payload={{ kind: "form", preset: id }} testId={{ "data-form-preset": id }}>
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="h-full w-full" aria-hidden preserveAspectRatio="xMidYMin meet">
        {layout.chrome.map((c, i) =>
          c.k === "rect" ? (
            <rect key={i} x={c.x} y={c.y} width={c.w} height={c.h} rx={c.rx} fill={c.fill ?? "none"} stroke={c.stroke} strokeWidth={c.sw} />
          ) : c.k === "circle" ? (
            <circle key={i} cx={c.cx} cy={c.cy} r={c.r} fill={c.fill ?? "none"} stroke={c.stroke} strokeWidth={c.sw} />
          ) : c.k === "line" ? (
            <line key={i} x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} stroke={c.stroke} strokeWidth={c.sw ?? 1} />
          ) : (
            <path key={i} d={c.d} fill={c.fill ?? "none"} stroke={c.stroke} strokeWidth={c.sw} />
          ),
        )}
        {layout.texts.map((t, i) => (
          <rect key={`t${i}`} x={t.align === "center" ? t.x + t.w / 2 - Math.min(t.w, t.text.length * t.size * 0.5) / 2 : t.x} y={t.y + t.size * 0.2} width={Math.min(t.w, t.text.length * t.size * 0.5)} height={t.size * 0.75} rx={t.size * 0.3} fill={t.color} opacity={t.weight ? 0.85 : 0.45} />
        ))}
      </svg>
    </ModuleTile>
  );
}

const SKELETON_ROWS = 2;

/** Reserved-height placeholder (same box as a loaded section: CLS 0). */
function SectionSkeleton({ label, aspect }: { label: string; aspect: string }) {
  return (
    <section aria-label={`Loading ${label}`} aria-busy className="space-y-2">
      <div className="h-5 w-40 rounded bg-neutral-100" />
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 * SKELETON_ROWS }, (_, i) => (
          <div key={i} className={`${aspect} rounded-lg bg-neutral-50`} />
        ))}
      </div>
    </section>
  );
}

export const MODULE_ASPECT: Partial<Record<CategoryId, string>> = { tables: "aspect-[4/3]", sheets: "aspect-[4/3]", forms: "aspect-[3/4]" };

/** Browse view for Tables / Sheets / Forms: one section per chip (two rows + "See all"). */
export function ModuleHome({ id, renderTile }: { id: "tables" | "sheets" | "forms"; renderTile: (item: ElementItem) => React.ReactNode }) {
  const { ready, failed, version } = useModulePresets();
  const cat = categoryById(id)!;
  const aspect = MODULE_ASPECT[id]!;
  const sections = useMemo(() => {
    void version;
    return cat.chips.map((c) => ({ chip: c, items: searchCatalog({ category: id, chip: c.id }) }));
  }, [cat, id, version]);
  if (failed) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">The {cat.label.toLowerCase()} catalogue couldn&apos;t load. Check your connection and reopen {cat.label}.</p>;
  return (
    <>
      {id === "forms" && (
        <p className="rounded-lg bg-violet-50 px-3 py-2 text-xs text-violet-900" data-forms-note="">
          {FORM_LABEL}: design RSVPs, surveys and sign-ups to print or share as PDF / PNG. No responses are collected.
        </p>
      )}
      {!ready
        ? cat.chips.map((c) => <SectionSkeleton key={c.id} label={c.label} aspect={aspect} />)
        : sections.map(({ chip, items }) => (
            <Titled key={chip.id} title={chip.label} onSeeAll={() => useElements.getState().setChip(chip.id)} seeAllLabel={`See all ${chip.label}`}>
              <div role="list" aria-label={chip.label} className="grid grid-cols-3 gap-2" data-module-section={`${id}:${chip.id}`}>
                {items.slice(0, 6).map((it) => (
                  <div role="listitem" key={it.key} className={aspect} data-catalog-item={it.key}>
                    {renderTile(it)}
                  </div>
                ))}
              </div>
            </Titled>
          ))}
    </>
  );
}
