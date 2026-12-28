/** Measurement units for rulers and the Resize popover (96 CSS px per inch). */

export type Unit = "px" | "in" | "mm" | "cm";
export const UNITS: Unit[] = ["px", "in", "mm", "cm"];
export const DPI = 96;

const PX_PER: Record<Unit, number> = { px: 1, in: DPI, mm: DPI / 25.4, cm: DPI / 2.54 };

export const toPx = (value: number, unit: Unit) => value * PX_PER[unit];
export const fromPx = (px: number, unit: Unit) => px / PX_PER[unit];

/** Display rounding per unit (px whole, in 2 dp, mm 1 dp, cm 2 dp). */
export function formatUnit(px: number, unit: Unit): number {
  const v = fromPx(px, unit);
  const d = unit === "px" ? 0 : unit === "mm" ? 1 : 2;
  return Math.round(v * 10 ** d) / 10 ** d;
}

/**
 * Ruler tick spacing: the smallest 1-2-5 step (in `unit`) whose labels are at
 * least `minLabelPx` screen px apart at `zoom`. Returns spacing in page px.
 */
export function rulerStep(zoom: number, unit: Unit, minLabelPx = 60): { major: number; minor: number; majorUnits: number } {
  const pxPerUnitOnScreen = PX_PER[unit] * zoom;
  const want = minLabelPx / Math.max(1e-6, pxPerUnitOnScreen);
  const exp = Math.floor(Math.log10(want));
  let majorUnits = 10 ** exp;
  for (const m of [1, 2, 5, 10]) {
    if (m * 10 ** exp >= want) {
      majorUnits = m * 10 ** exp;
      break;
    }
  }
  majorUnits = Math.round(majorUnits * 1e6) / 1e6;
  const major = toPx(majorUnits, unit);
  const lead = Math.round(majorUnits / 10 ** Math.floor(Math.log10(majorUnits)));
  const minorDiv = lead === 2 ? 4 : lead === 5 ? 5 : 10;
  return { major, minor: major / minorDiv, majorUnits };
}

/** Label for a ruler position (page px) in the given unit. */
export function rulerLabel(px: number, unit: Unit): string {
  const v = fromPx(px, unit);
  const r = Math.round(v * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

// ---------------------------------------------------------------- Batch 27: glitch-free dimension drafts

/** Decimal places shown per unit (px whole, mm 1 dp, in / cm 2 dp). */
export const UNIT_DECIMALS: Record<Unit, number> = { px: 0, in: 2, mm: 1, cm: 2 };

/**
 * Keep what the user typed as a free string while the field is focused:
 * digits and one decimal point (px accepts a point too; it rounds on commit).
 * Nothing is clamped here, so "1" → "19" → "192" → "1920" never snaps to a minimum.
 */
export function sanitizeDraft(raw: string): string {
  const s = raw.replace(/,/g, ".").replace(/[^0-9.]/g, "");
  const dot = s.indexOf(".");
  return dot < 0 ? s : s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "");
}

/** The draft as page px, or null while it is empty / not a number yet. Never clamped. */
export function draftToPx(draft: string, unit: Unit): number | null {
  const t = draft.trim();
  if (!t || t === ".") return null;
  const v = Number(t);
  return Number.isFinite(v) ? toPx(v, unit) : null;
}

export interface DraftCommit {
  /** Whole page px, clamped into [min, max]. */
  px: number;
  /** True when the typed value was outside the bounds (or empty) and was corrected. */
  corrected: boolean;
}

/**
 * Commit a draft (blur / Enter / Apply only): parse, round to whole px, clamp.
 * An empty or unparsable draft falls back to the last committed value.
 */
export function commitDraft(draft: string, unit: Unit, min: number, max: number, fallbackPx: number): DraftCommit {
  const px = draftToPx(draft, unit);
  if (px === null) return { px: fallbackPx, corrected: true };
  const r = Math.round(px);
  const c = Math.min(max, Math.max(min, r));
  return { px: c, corrected: c !== r };
}

/** True when a (parsed) draft lies outside the bounds; drives the inline hint while typing. */
export const draftOutOfBounds = (draft: string, unit: Unit, min: number, max: number) => {
  const px = draftToPx(draft, unit);
  return px !== null && (Math.round(px) < min || Math.round(px) > max);
};

/** "16 px – 10000 px" (or the same bounds in the current unit). */
export const boundsHint = (min: number, max: number, unit: Unit) => `${formatUnit(min, unit)} ${unit} – ${formatUnit(max, unit)} ${unit}`;

/** Aspect-locked partner value: computed from a fixed ratio captured at lock time, so repeated edits never drift. */
export const lockedPartner = (px: number, ratio: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(px * ratio)));
