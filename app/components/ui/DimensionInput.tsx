"use client";

import { useId, useRef, useState } from "react";
import { Lock, LockOpen } from "lucide-react";
import { UNITS, boundsHint, commitDraft, draftOutOfBounds, formatUnit, lockedPartner, sanitizeDraft, type Unit } from "@/lib/units";

/**
 * Batch 27: the one numeric size field used by every size surface (Home custom
 * size, Resize, New page ▾ custom size, element W / H).
 *
 * While focused it keeps the raw string the user types: it can be cleared,
 * backspaced or typed digit by digit ("1" → "1920") and is never clamped.
 * The value is parsed, rounded to whole px and clamped only on blur or Enter.
 * Escape restores the last committed value. Out-of-range input shows an inline
 * hint with the allowed range while typing.
 */
export function DimensionInput({
  label,
  valuePx,
  onCommit,
  unit = "px",
  min,
  max,
  className,
  inputClassName,
  name,
  role,
}: {
  label: string;
  /** Last committed value in page px. */
  valuePx: number;
  onCommit: (px: number) => void;
  unit?: Unit;
  min: number;
  max: number;
  className?: string;
  inputClassName?: string;
  name?: string;
  /** "spinbutton" exposes the field as a number spinner to assistive tech (Resize keeps its Batch 4A role). */
  role?: "spinbutton";
}) {
  const hintId = useId();
  const shown = String(formatUnit(valuePx, unit));
  // null = not editing: the field shows the committed value in the current unit.
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? shown;
  const out = draft !== null && draftOutOfBounds(draft, unit, min, max);
  // Escape blurs the field; this flag stops that blur from committing the abandoned draft.
  const cancelled = useRef(false);

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(null);
      return;
    }
    if (draft === null) return;
    const r = commitDraft(draft, unit, min, max, valuePx);
    setDraft(null);
    if (r.px !== valuePx) onCommit(r.px);
  };

  return (
    <span className={className ?? "flex min-w-0 flex-col gap-1"}>
      <input
        type="text"
        inputMode={unit === "px" ? "numeric" : "decimal"}
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        role={role}
        aria-valuenow={role ? formatUnit(valuePx, unit) : undefined}
        aria-valuemin={role ? formatUnit(min, unit) : undefined}
        aria-valuemax={role ? formatUnit(max, unit) : undefined}
        name={name}
        data-dimension-input={label}
        aria-invalid={out || undefined}
        aria-describedby={out ? hintId : undefined}
        value={value}
        onFocus={(e) => {
          setDraft(shown);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(sanitizeDraft(e.target.value))}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
        className={
          inputClassName ??
          `h-9 w-full rounded-md border px-2 text-sm text-neutral-900 outline-none ${out ? "border-red-400 focus:border-red-500" : "border-neutral-300 focus:border-violet-500"}`
        }
      />
      {out && (
        <span id={hintId} role="status" className="text-[11px] leading-tight text-red-600">
          Use {boundsHint(min, max, unit)}
        </span>
      )}
    </span>
  );
}

/**
 * Width × Height with units and an aspect lock, built on DimensionInput. The
 * lock captures the ratio when it is switched on, so repeated edits never drift.
 */
export function SizeFields({
  width,
  height,
  onChange,
  unit,
  onUnit,
  min,
  max,
  widthLabel = "Width",
  heightLabel = "Height",
  role,
  showUnits = true,
}: {
  width: number;
  height: number;
  onChange: (size: { width: number; height: number }) => void;
  unit: Unit;
  onUnit?: (u: Unit) => void;
  min: number;
  max: number;
  widthLabel?: string;
  heightLabel?: string;
  role?: "spinbutton";
  showUnits?: boolean;
}) {
  const [ratio, setRatio] = useState<number | null>(null);
  const field = "h-9 w-full rounded-md border border-neutral-300 px-2 text-sm text-neutral-900 outline-none focus:border-violet-500 aria-[invalid=true]:border-red-400";
  return (
    <div className="flex items-start gap-2" data-size-fields="">
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-neutral-600">
        Width
        <DimensionInput
          label={widthLabel}
          role={role}
          valuePx={width}
          unit={unit}
          min={min}
          max={max}
          inputClassName={field}
          onCommit={(w) => onChange({ width: w, height: ratio ? lockedPartner(w, ratio, min, max) : height })}
        />
      </label>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-neutral-600">
        Height
        <DimensionInput
          label={heightLabel}
          role={role}
          valuePx={height}
          unit={unit}
          min={min}
          max={max}
          inputClassName={field}
          onCommit={(h) => onChange({ width: ratio ? lockedPartner(h, 1 / ratio, min, max) : width, height: h })}
        />
      </label>
      {showUnits && onUnit && (
        <label className="flex flex-col gap-1 text-xs text-neutral-600">
          Units
          <select
            aria-label="Units"
            title="Changing the unit converts the values"
            value={unit}
            onChange={(e) => onUnit(e.target.value as Unit)}
            className="h-9 rounded-md border border-neutral-300 px-1 text-sm text-neutral-900"
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        aria-label="Lock the aspect ratio"
        aria-pressed={ratio !== null}
        title={ratio !== null ? "Proportions locked" : "Lock proportions"}
        onClick={() => setRatio((r) => (r !== null ? null : height / Math.max(1, width)))}
        className={`mt-5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${ratio !== null ? "bg-violet-100 text-violet-700" : "text-neutral-600 hover:bg-neutral-100"}`}
      >
        {ratio !== null ? <Lock size={15} /> : <LockOpen size={15} />}
      </button>
    </div>
  );
}
