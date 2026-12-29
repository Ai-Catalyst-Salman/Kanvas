/**
 * Batch 30: where the floating selection toolbar may sit. Between 768 and 1023 px the rail panel (Edit image,
 * Elements, Layers…) floats over the stage (`position: absolute`), while the toolbar host spans the whole stage:
 * the toolbar slid under the panel, so Restore original / Layers / Lock / Duplicate / Delete were covered and
 * could not be clicked. The host now keeps clear of every panel that overlaps it from either side.
 */

export interface Span {
  left: number;
  right: number;
}

/** Narrowest room (px) worth moving the toolbar into; below it the toolbar stays centred on the whole stage. */
export const TOOLBAR_MIN_ROOM = 240;
/** Space kept between a floating panel and the toolbar, px. */
export const TOOLBAR_PANEL_GAP = 8;

/**
 * Left / right insets (px) that keep the toolbar host clear of overlay panels. A panel counts when it overlaps the
 * host horizontally and covers one of its edges; the inset reaches past the panel plus `gap`. When what is left would
 * be narrower than `minRoom` (a phone-width sheet over the whole stage), no inset is applied.
 */
export function toolbarInsets(host: Span, panels: readonly Span[], gap = TOOLBAR_PANEL_GAP, minRoom = TOOLBAR_MIN_ROOM): { left: number; right: number } {
  let left = 0;
  let right = 0;
  const width = host.right - host.left;
  if (!(width > 0)) return { left: 0, right: 0 };
  for (const p of panels) {
    if (!(p.right > p.left) || p.right <= host.left || p.left >= host.right) continue;
    const mid = (host.left + host.right) / 2;
    if (p.left <= host.left + 1 || (p.left + p.right) / 2 < mid) left = Math.max(left, Math.ceil(p.right - host.left + gap));
    else right = Math.max(right, Math.ceil(host.right - p.left + gap));
  }
  if (width - left - right < minRoom) return { left: 0, right: 0 };
  return { left, right };
}

/** True when a toolbar box lies inside the viewport and the host's free span (the clamp the toolbar must keep). */
export function toolbarInside(box: Span, host: Span, insets: { left: number; right: number }, viewportWidth: number): boolean {
  return box.left >= Math.max(0, host.left + insets.left) - 0.5 && box.right <= Math.min(viewportWidth, host.right - insets.right) + 0.5;
}
