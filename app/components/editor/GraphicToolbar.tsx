"use client";

import { FlipHorizontal2, FlipVertical2, RotateCcw } from "lucide-react";
import type { EditorElement, SvgElement } from "@/lib/schema";
import { MAX_GRAPHIC_SLOTS, effectivePalette, hasColorOverrides } from "@/lib/svgPalette";
import { useBrand } from "@/store/brand";
import { tint3DColors } from "@/lib/threeD/tint";
import { useEditor } from "@/store/editor";
import { ColorPanel } from "./ShapeToolbar";
import { Popover, cx } from "./ui";

/**
 * Batch 6B: multi-colour graphic toolbar. Up to 5 colour slots (the
 * artwork's distinct solid colours, in order), each with the shared picker
 * (Document colours, Brand Kit, defaults, custom / hex); "Reset colours"
 * drops every override. Overrides are stored non-destructively in
 * `colors` (the markup is never rewritten). Each pick and each reset is one
 * undo step; a custom-colour drag coalesces into one.
 */

function setSlot(el: SvgElement, i: number, c: string, coalesce?: string) {
  const next = effectivePalette(el.markup, el.colors);
  if (i >= next.length) return;
  next[i] = c.toLowerCase();
  useEditor.getState().updateElements([el.id], { colors: next } as Partial<EditorElement>, { coalesce });
}

export function GraphicColors({ el }: { el: SvgElement }) {
  const palette = effectivePalette(el.markup, el.colors);
  if (!palette.length) return null;
  const shown = palette.slice(0, MAX_GRAPHIC_SLOTS);
  const overridden = hasColorOverrides(el.markup, el.colors);
  return (
    <div role="group" aria-label="Graphic colours" data-slots={shown.length} className="flex items-center gap-0.5">
      {shown.map((c, i) => {
        const label = `Graphic colour ${i + 1} of ${shown.length}`;
        return (
          <Popover
            key={i}
            label={label}
            panelClassName="w-72"
            trigger={<span data-slot-color={c} className="block h-5 w-5 rounded-full border border-neutral-300" style={{ background: c }} />}
          >
            <ColorPanel label={`Graphic colour ${i + 1}`} value={c} onPick={(v) => setSlot(el, i, v)} onCustom={(v) => setSlot(el, i, v, `pal-${i}`)} />
          </Popover>
        );
      })}
      <button
        type="button"
        aria-label="Reset colours"
        title="Reset colours"
        disabled={!overridden}
        onClick={() => useEditor.getState().updateElements([el.id], { colors: undefined } as Partial<EditorElement>)}
        className={cx("flex h-8 w-8 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100 disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent")}
      >
        <RotateCcw size={15} aria-hidden />
      </button>
    </div>
  );
}

export function GraphicFlip({ ids, el }: { ids: string[]; el: SvgElement }) {
  const flip = (key: "flipX" | "flipY") =>
    useEditor.getState().updateElements(ids, (e): Partial<EditorElement> => (e.type === "svg" ? ({ [key]: !e[key] } as Partial<EditorElement>) : {}));
  return (
    <Popover label="Flip" align="center" active={!!(el.flipX || el.flipY)} panelClassName="w-48 p-1.5" trigger={<span className="text-sm">Flip</span>}>
      <div role="menu" aria-label="Flip" className="flex flex-col">
        <button type="button" role="menuitem" onClick={() => flip("flipX")} className="flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100">
          <FlipHorizontal2 size={16} /> Flip horizontal
        </button>
        <button type="button" role="menuitem" onClick={() => flip("flipY")} className="flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100">
          <FlipVertical2 size={16} /> Flip vertical
        </button>
      </div>
    </Popover>
  );
}

/**
 * Batch 11: one-click tint for procedural 3D graphics (slots 0..2 are the
 * light / base / dark material), plus "Apply Brand Kit colour". One undo step.
 */
export function ThreeDTint({ el }: { el: SvgElement }) {
  const brand = useBrand((s) => s.activeKit()?.colors?.[0]?.hex ?? null);
  const palette = effectivePalette(el.markup, el.colors);
  const base = palette[1] ?? "#7c5cff";
  const tint = (hex: string, coalesce?: string) =>
    useEditor.getState().updateElements([el.id], (e) => (e.type === "svg" ? ({ colors: tint3DColors(effectivePalette(e.markup, undefined), hex) } as Partial<EditorElement>) : {}), coalesce ? { coalesce } : undefined);
  return (
    <div role="group" aria-label="3D tint" className="flex items-center gap-1">
      <Popover label="3D tint" panelClassName="w-72" trigger={<span data-3d-tint={base} className="block h-5 w-5 rounded-full border border-neutral-300" style={{ background: base }} />}>
        <ColorPanel label="3D tint" value={base} onPick={(v) => tint(v)} onCustom={(v) => tint(v, "tint3d")} />
      </Popover>
      <button
        type="button"
        disabled={!brand}
        title={brand ? "Apply Brand Kit colour" : "Add colours to your Brand Kit first"}
        onClick={() => brand && tint(brand)}
        className="h-8 rounded-md px-2 text-xs text-neutral-700 hover:bg-neutral-100 disabled:cursor-default disabled:opacity-40"
      >
        Brand colour
      </button>
    </div>
  );
}
