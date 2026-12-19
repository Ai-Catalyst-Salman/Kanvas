import type { Duotone } from "@/lib/schema";
import { LUMA_MATRIX, duotoneFilterId, duotoneTables, isActiveDuotone } from "@/lib/duotone";

/**
 * Batch 4F: the SVG filter behind a duotone look (see lib/duotone.ts). Used
 * inside an existing <svg> (frames, grid slots) or via DuotoneDefs next to an
 * HTML <img>. The id is derived from the look, so duplicates are harmless.
 */
export function DuotoneFilter({ d }: { d: Duotone }) {
  const t = duotoneTables(d);
  const k = Math.min(100, Math.max(0, d.intensity)) / 100;
  return (
    <filter id={duotoneFilterId(d)} colorInterpolationFilters="sRGB" data-duotone={d.preset}>
      <feColorMatrix type="matrix" values={LUMA_MATRIX} in="SourceGraphic" result="luma" />
      <feComponentTransfer in="luma" result="duo">
        <feFuncR type="table" tableValues={t.r} />
        <feFuncG type="table" tableValues={t.g} />
        <feFuncB type="table" tableValues={t.b} />
      </feComponentTransfer>
      <feComposite in="SourceGraphic" in2="duo" operator="arithmetic" k1={0} k2={1 - k} k3={k} k4={0} />
    </filter>
  );
}

/** Zero-size, layout-neutral <svg> holding the filter for HTML content (never display:none, which disables it). */
export function DuotoneDefs({ d }: { d: Duotone | undefined }) {
  if (!isActiveDuotone(d)) return null;
  return (
    <svg aria-hidden width="0" height="0" focusable="false" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" }}>
      <defs>
        <DuotoneFilter d={d} />
      </defs>
    </svg>
  );
}
