"use client";

import { useMemo, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Bold,
  ChevronDown,
  CornerDownRight,
  FlipHorizontal2,
  FlipVertical2,
  Italic,
  Minus,
  Plus,
  Spline,
  Tag,
  Underline,
} from "lucide-react";
import { useEditor } from "@/store/editor";
import { useBrand } from "@/store/brand";
import type { EditorElement, Gradient, ShapeElement, ShapeText } from "@/lib/schema";
import {
  CAP_KINDS,
  CAP_LABELS,
  SHAPE_SECTIONS,
  SHAPE_PRESETS,
  canRound,
  geometryOf,
  isLineLike,
  lineCaps,
  presetOfElement,
  roundingPatch,
  roundingPct,
  type Cap,
  type ShapePreset,
} from "@/lib/shapes";
import { DEFAULT_SWATCHES, defaultShapeText, documentColors } from "@/lib/shapeStyle";
import { displayName, stepFontSize } from "@/lib/fonts";
import { sliderGesture } from "./actions";
import { CapMark, ShapeThumb } from "./ShapeGraphic";
import { Divider, IconButton, Popover, SliderField, cx } from "./ui";

/**
 * Batch 6S: the Shape and Line toolbars (Canva parity, batch6S-shapes-deep).
 *
 * Shape: Change shape · Fill (solid / linear gradient / none, Brand Kit,
 * document and default colours, custom hex) · Border (style, weight 0–24,
 * colour, corner rounding 0–100 %) · text inside the shape (font, size,
 * colour, B/I/U, horizontal + vertical alignment) · Flip.
 * Line: colour · style + weight 1–24 · start / end (9 ends) · type
 * (straight / elbow / curved) · label.
 *
 * Every click is one store update (one undo step); slider drags are grouped
 * by sliderGesture, and colour-input drags / typed numbers coalesce.
 */

type Patch = Partial<ShapeElement>;

function patchShapes(ids: string[], fn: (el: ShapeElement) => Patch, coalesce?: string) {
  useEditor.getState().updateElements(ids, (e): Partial<EditorElement> => (e.type === "shape" ? (fn(e) as Partial<EditorElement>) : {}), { coalesce });
}

const swatchBg = (c: string) => (c === "transparent" ? "repeating-conic-gradient(#ddd 0% 25%, #fff 0% 50%) 50% / 8px 8px" : c);

// ---------------------------------------------------------------- colour picker

/** Swatch groups (No colour · Document · Brand Kit · Default) and a custom colour / hex. */
export function ColorPanel({ label, value, onPick, onCustom, allowNone }: { label: string; value: string; onPick: (c: string) => void; onCustom: (c: string) => void; allowNone?: boolean }) {
  const doc = useEditor((s) => s.doc);
  const kit = useBrand((s) => s.kits.find((k) => k.id === s.activeKitId) ?? s.kits[0]);
  const docColors = useMemo(() => documentColors(doc), [doc]);
  const brand = (kit?.colors ?? []).map((c) => c.hex.toLowerCase());
  const [hex, setHex] = useState(value.startsWith("#") ? value : "");
  const group = (title: string, colors: string[]) =>
    colors.length > 0 && (
      <div role="group" aria-label={`${label}: ${title}`} className="space-y-1">
        <div className="text-[11px] font-medium text-neutral-500">{title}</div>
        <div className="grid grid-cols-8 gap-1">
          {colors.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`${label} ${c === "transparent" ? "none" : c}`}
              aria-pressed={value.toLowerCase() === c}
              title={c}
              onClick={() => onPick(c)}
              className={cx("h-6 w-6 rounded-full border", value.toLowerCase() === c ? "border-violet-600 ring-2 ring-violet-300" : "border-neutral-300")}
              style={{ background: swatchBg(c) }}
            />
          ))}
        </div>
      </div>
    );
  return (
    <div className="space-y-2.5">
      {allowNone && group("No colour", ["transparent"])}
      {group("Document colours", docColors)}
      {group("Brand Kit", brand)}
      {group("Default colours", DEFAULT_SWATCHES)}
      <div className="flex items-center gap-2">
        <label className="relative h-7 w-7 shrink-0 cursor-pointer rounded-full border border-neutral-300" style={{ background: swatchBg(value) }} title="Custom colour">
          <input
            type="color"
            aria-label={`Custom ${label.toLowerCase()}`}
            value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"}
            onChange={(e) => {
              setHex(e.target.value);
              onCustom(e.target.value);
            }}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>
        <input
          type="text"
          aria-label={`${label} hex`}
          placeholder="#rrggbb"
          value={hex}
          maxLength={7}
          onChange={(e) => setHex(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              const v = e.currentTarget.value.trim().toLowerCase();
              const full = /^#?[0-9a-f]{6}$/.test(v) ? (v.startsWith("#") ? v : `#${v}`) : null;
              if (full) onPick(full);
            }
          }}
          className="h-7 min-w-0 flex-1 rounded-md border border-neutral-300 px-2 font-mono text-xs outline-none focus:border-violet-500"
        />
      </div>
    </div>
  );
}

function SwatchTrigger({ color, gradient }: { color: string; gradient?: Gradient }) {
  const bg = gradient ? `linear-gradient(${gradient.angle + 90}deg, ${gradient.stops.map((s) => `${s.color} ${s.offset * 100}%`).join(", ")})` : swatchBg(color);
  return <span className="block h-5 w-5 rounded-full border border-neutral-300" style={{ background: bg }} />;
}

// ---------------------------------------------------------------- shape toolbar

export function ShapeToolbar({ els, editing }: { els: ShapeElement[]; editing: boolean }) {
  const el = els[0];
  const ids = els.map((e) => e.id);
  return (
    <>
      {els.length === 1 && <ShapeSwitcher el={el} />}
      <FillControl el={el} ids={ids} />
      <BorderControl el={el} ids={ids} />
      <Divider />
      <ShapeTextControls el={el} ids={ids} editing={editing} />
      <Divider />
      <ShapeFlip ids={ids} el={el} />
    </>
  );
}

function ShapeSwitcher({ el }: { el: ShapeElement }) {
  const current = presetOfElement(el);
  const sections = useMemo(() => SHAPE_SECTIONS.filter((s) => s.id !== "lines").map((s) => ({ ...s, items: SHAPE_PRESETS.filter((p) => p.sectionId === s.id && p.variant === "filled" && !p.props?.gradient) })), []);
  return (
    <Popover label="Change shape" panelClassName="w-80 max-h-[60vh] overflow-y-auto" trigger={<><span className="text-neutral-800"><ShapeThumb shape={el.shape} props={{ preset: el.preset, sides: el.sides, points: el.points, innerRatio: el.innerRatio, cornerRadius: el.cornerRadius, rounding: el.rounding }} size={18} thumbId="switch-current" /></span><ChevronDown size={13} aria-hidden /></>}>
      <div className="space-y-3" role="group" aria-label="Shapes">
        {sections.map((s) => (
          <div key={s.id} role="group" aria-label={s.label}>
            <div className="mb-1 text-[11px] font-medium text-neutral-500">{s.label}</div>
            <div className="grid grid-cols-6 gap-1">
              {s.items.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`Change to ${p.name}`}
                  aria-pressed={current?.id === p.id}
                  title={p.name}
                  data-switch={p.id}
                  onClick={() => switchShape([el.id], p)}
                  className={cx("flex h-11 items-center justify-center rounded-md text-neutral-700", current?.id === p.id ? "bg-violet-100 text-violet-700" : "hover:bg-neutral-100")}
                >
                  <ShapeThumb shape={p.shape} props={p.props} size={26} thumbId={`sw-${p.id}`} />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Popover>
  );
}

/**
 * Swap only the geometry: fill, border, rounding (as a share of the corner),
 * text, size, rotation, opacity, flips and everything else stay. One step.
 */
export function switchShape(ids: string[], p: ShapePreset) {
  patchShapes(ids, (e) => {
    if (isLineLike(e.shape) || isLineLike(p.shape)) return {};
    const pct = roundingPct(e);
    const next = { ...e, ...geometryOf(p) };
    return { ...geometryOf(p), ...(pct > 0 ? roundingPatch(next, pct) : {}) };
  });
}

function FillControl({ el, ids }: { el: ShapeElement; ids: string[] }) {
  const mode = el.gradient ? (el.gradient.type === "radial" ? "radial" : "linear") : "solid";
  const stops = el.gradient?.stops ?? [
    { offset: 0, color: el.fill === "transparent" ? "#7c3aed" : el.fill },
    { offset: 1, color: "#06b6d4" },
  ];
  const setGradient = (g: Partial<Gradient>, coalesce?: string) => patchShapes(ids, (e) => ({ gradient: { type: "linear", angle: 90, stops, ...e.gradient, ...g } }), coalesce);
  return (
    <Popover label="Fill colour" panelClassName="w-72" trigger={<SwatchTrigger color={el.fill} gradient={el.gradient} />}>
      <div className="space-y-3">
        <div role="radiogroup" aria-label="Fill type" className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 p-1">
          {(
            [
              ["solid", "Solid"],
              ["linear", "Linear"],
              ["radial", "Radial"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => (m === "solid" ? patchShapes(ids, (e) => ({ gradient: undefined, fill: e.gradient?.stops[0]?.color ?? e.fill })) : setGradient({ type: m }))}
              className={cx("h-7 rounded-md text-xs font-medium", mode === m ? "bg-white shadow-sm" : "text-neutral-600 hover:text-neutral-900")}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === "solid" ? (
          <ColorPanel label="Fill colour" value={el.fill} allowNone onPick={(c) => patchShapes(ids, () => ({ fill: c, gradient: undefined }))} onCustom={(c) => patchShapes(ids, () => ({ fill: c, gradient: undefined }), "fill")} />
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-3 text-xs text-neutral-600">
              {[0, stops.length - 1].map((i) => (
                <label key={i} className="flex items-center gap-1.5">
                  <span className="relative block h-6 w-6 rounded-full border border-neutral-300" style={{ background: stops[i].color }}>
                    <input
                      type="color"
                      aria-label={i === 0 ? "Gradient start colour" : "Gradient end colour"}
                      value={/^#[0-9a-f]{6}$/i.test(stops[i].color) ? stops[i].color : "#000000"}
                      onChange={(e) => setGradient({ stops: stops.map((s, j) => (j === i ? { ...s, color: e.target.value } : s)) }, `g${i}`)}
                      className="absolute inset-0 cursor-pointer opacity-0"
                    />
                  </span>
                  {i === 0 ? "Start" : "End"}
                </label>
              ))}
            </div>
            {mode === "linear" && <SliderField label="Gradient angle" min={0} max={360} value={el.gradient?.angle ?? 90} onGesture={sliderGesture} onChange={(v) => setGradient({ angle: v }, "gangle")} />}
          </div>
        )}
      </div>
    </Popover>
  );
}

const BORDER_STYLES = [
  ["none", "None"],
  ["solid", "Solid"],
  ["long-dash", "Long dash"],
  ["short-dash", "Short dash"],
  ["dotted", "Dotted"],
] as const;

function DashGlyph({ kind }: { kind: (typeof BORDER_STYLES)[number][0] }) {
  if (kind === "none")
    return (
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
        <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M5 15 15 5" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  const dash = kind === "long-dash" ? "6 3" : kind === "short-dash" ? "2.5 2.5" : kind === "dotted" ? "0 3.5" : undefined;
  return (
    <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden>
      <line x1="2" y1="10" x2="22" y2="10" stroke="currentColor" strokeWidth="2.5" strokeDasharray={dash} strokeLinecap={kind === "dotted" ? "round" : "butt"} />
    </svg>
  );
}

function BorderControl({ el, ids }: { el: ShapeElement; ids: string[] }) {
  const active = el.strokeWidth > 0 ? (el.strokeDash === "dashed" ? "long-dash" : el.strokeDash) : "none";
  const ensure = (e: ShapeElement): Patch => ({ strokeWidth: e.strokeWidth || 4, stroke: e.stroke === "transparent" ? "#111827" : e.stroke });
  return (
    <Popover label="Border" active={el.strokeWidth > 0} panelClassName="w-72" trigger={<SquareDashGlyph />}>
      <div className="space-y-3">
        <div role="radiogroup" aria-label="Border style" className="grid grid-cols-5 gap-1">
          {BORDER_STYLES.map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={active === k}
              aria-label={label}
              title={label}
              onClick={() => patchShapes(ids, (e) => (k === "none" ? { strokeWidth: 0 } : { ...ensure(e), strokeDash: k }))}
              className={cx("flex h-9 items-center justify-center rounded-md border", active === k ? "border-violet-600 bg-violet-50 text-violet-700" : "border-neutral-200 text-neutral-700 hover:bg-neutral-100")}
            >
              <DashGlyph kind={k} />
            </button>
          ))}
        </div>
        <SliderField
          label="Border weight"
          min={0}
          max={24}
          value={Math.min(24, el.strokeWidth)}
          onGesture={sliderGesture}
          onChange={(v) => patchShapes(ids, (e) => ({ strokeWidth: v, ...(v > 0 && e.stroke === "transparent" ? { stroke: "#111827" } : {}) }), "sw")}
        />
        {canRound(el) && (
          <SliderField label="Corner rounding" min={0} max={100} value={Math.round(roundingPct(el))} onGesture={sliderGesture} onChange={(v) => patchShapes(ids, (e) => roundingPatch(e, v), "rounding")} />
        )}
        <div className="border-t border-neutral-200 pt-2">
          <div className="mb-1.5 text-xs font-medium text-neutral-600">Border colour</div>
          <ColorPanel label="Border colour" value={el.stroke} onPick={(c) => patchShapes(ids, (e) => ({ stroke: c, strokeWidth: e.strokeWidth || 4 }))} onCustom={(c) => patchShapes(ids, (e) => ({ stroke: c, strokeWidth: e.strokeWidth || 4 }), "stroke")} />
        </div>
      </div>
    </Popover>
  );
}

function SquareDashGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <rect x="2.5" y="2.5" width="13" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3 2" />
    </svg>
  );
}

// ---------------------------------------------------------------- text inside the shape

function patchText(ids: string[], fn: (t: ShapeText, e: ShapeElement) => Partial<ShapeText>, coalesce?: string) {
  patchShapes(ids, (e) => {
    const t = e.text ?? defaultShapeText(e);
    return { text: { ...t, ...fn(t, e) } };
  }, coalesce);
}

function ShapeTextControls({ el, ids, editing }: { el: ShapeElement; ids: string[]; editing: boolean }) {
  const t = el.text ?? defaultShapeText(el);
  const fontOpen = useEditor((s) => s.sidePanel === "font");
  const name = displayName(t.fontFamily);
  const line = isLineLike(el.shape);
  return (
    <div role="group" aria-label={line ? "Label text" : "Text in shape"} className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label={`Toggle font selector, current font: ${name}`}
        aria-pressed={fontOpen}
        title="Font"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const st = useEditor.getState();
          st.setSidePanel(st.sidePanel === "font" ? null : "font");
        }}
        className={cx("flex h-8 w-28 items-center justify-between gap-1 rounded-md border px-2 text-sm", fontOpen ? "border-violet-500 bg-violet-50" : "border-neutral-300 hover:bg-neutral-50")}
      >
        <span className="truncate" style={{ fontFamily: t.fontFamily }}>
          {name}
        </span>
        <ChevronDown size={14} className="shrink-0 text-neutral-500" />
      </button>
      <div role="group" aria-label="Font size" className="inline-flex items-center">
        <IconButton keepFocus label="Decrease font size" disabled={t.fontSize <= 1} onClick={() => patchText(ids, (x) => ({ fontSize: stepFontSize(x.fontSize, -1) }))}>
          <Minus size={14} />
        </IconButton>
        <input
          type="number"
          aria-label="Font size"
          value={Math.round(t.fontSize * 10) / 10}
          min={1}
          max={1000}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= 1) patchText(ids, () => ({ fontSize: Math.min(1000, v) }), "shape-font-size");
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className="h-8 w-12 rounded-md border border-neutral-300 px-1 text-center text-sm outline-none focus:border-violet-500"
        />
        <IconButton keepFocus label="Increase font size" disabled={t.fontSize >= 1000} onClick={() => patchText(ids, (x) => ({ fontSize: stepFontSize(x.fontSize, 1) }))}>
          <Plus size={14} />
        </IconButton>
      </div>
      <Popover label="Text colour" panelClassName="w-72" trigger={<span className="flex flex-col items-center leading-none"><span className="text-sm font-semibold">A</span><span className="mt-0.5 block h-1 w-4 rounded-sm" style={{ background: t.color }} /></span>}>
        <ColorPanel label="Text colour" value={t.color} onPick={(c) => patchText(ids, () => ({ color: c }))} onCustom={(c) => patchText(ids, () => ({ color: c }), "shape-text-color")} />
      </Popover>
      <IconButton keepFocus label="Bold" active={t.fontWeight >= 600} onClick={() => patchText(ids, (x) => ({ fontWeight: x.fontWeight >= 600 ? 400 : 700 }))}>
        <Bold size={16} />
      </IconButton>
      <IconButton keepFocus label="Italic" active={t.italic} onClick={() => patchText(ids, (x) => ({ italic: !x.italic }))}>
        <Italic size={16} />
      </IconButton>
      <IconButton keepFocus label="Underline" active={t.underline} onClick={() => patchText(ids, (x) => ({ underline: !x.underline }))}>
        <Underline size={16} />
      </IconButton>
      {!line && (
        <>
          <div role="radiogroup" aria-label="Text alignment" className="inline-flex">
            {(
              [
                ["left", "Align text left", AlignLeft],
                ["center", "Align text centre", AlignCenter],
                ["right", "Align text right", AlignRight],
              ] as const
            ).map(([v, label, Icon]) => (
              <button key={v} type="button" role="radio" aria-checked={t.align === v} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => patchText(ids, () => ({ align: v }))} className={cx("inline-flex h-8 w-8 items-center justify-center rounded-md", t.align === v ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100")}>
                <Icon size={16} />
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Vertical alignment" className="inline-flex">
            {(
              [
                ["top", "Align text top", AlignVerticalJustifyStart],
                ["middle", "Align text middle", AlignVerticalJustifyCenter],
                ["bottom", "Align text bottom", AlignVerticalJustifyEnd],
              ] as const
            ).map(([v, label, Icon]) => (
              <button key={v} type="button" role="radio" aria-checked={t.valign === v} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => patchText(ids, () => ({ valign: v }))} className={cx("inline-flex h-8 w-8 items-center justify-center rounded-md", t.valign === v ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100")}>
                <Icon size={16} />
              </button>
            ))}
          </div>
        </>
      )}
      {!editing && ids.length === 1 && (
        <IconButton label={el.text?.html ? (line ? "Edit label" : "Edit text") : line ? "Add label" : "Add text"} onClick={() => useEditor.getState().setEditing(el.id)}>
          <Tag size={15} />
        </IconButton>
      )}
    </div>
  );
}

function ShapeFlip({ ids, el }: { ids: string[]; el: ShapeElement }) {
  return (
    <Popover label="Flip" align="center" active={!!(el.flipX || el.flipY)} panelClassName="w-48 p-1.5" trigger={<span className="text-sm">Flip</span>}>
      <div role="menu" aria-label="Flip" className="flex flex-col">
        <button type="button" role="menuitem" onClick={() => patchShapes(ids, (e) => ({ flipX: !e.flipX }))} className="flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100">
          <FlipHorizontal2 size={16} /> Flip horizontal
        </button>
        <button type="button" role="menuitem" onClick={() => patchShapes(ids, (e) => ({ flipY: !e.flipY }))} className="flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100">
          <FlipVertical2 size={16} /> Flip vertical
        </button>
      </div>
    </Popover>
  );
}

// ---------------------------------------------------------------- line toolbar

const LINE_STYLES = [
  ["solid", "Solid"],
  ["dashed", "Dashed"],
  ["dotted", "Dotted"],
] as const;

function CapGlyph({ cap, end }: { cap: Cap; end: "start" | "end" }) {
  const x = end === "end" ? 26 : 4;
  return (
    <svg width="30" height="16" viewBox="0 0 30 16" aria-hidden className="overflow-visible">
      <line x1={end === "end" ? 3 : 6} y1="8" x2={end === "end" ? 24 : 27} y2="8" stroke="currentColor" strokeWidth="2" />
      <CapMark p={{ cap, x, y: 8, angle: end === "end" ? 0 : 180 }} size={8} lineW={2} color="currentColor" />
    </svg>
  );
}

function CapPicker({ el, ids, end }: { el: ShapeElement; ids: string[]; end: "start" | "end" }) {
  const caps = lineCaps(el);
  const value = end === "start" ? caps.start : caps.end;
  const label = end === "start" ? "Line start" : "Line end";
  return (
    <Popover label={label} panelClassName="w-56 p-1.5" trigger={<><CapGlyph cap={value} end={end} /><ChevronDown size={12} aria-hidden /></>}>
      <div role="radiogroup" aria-label={label} className="flex flex-col">
        {CAP_KINDS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={CAP_LABELS[c]}
            onClick={() =>
              patchShapes(ids, (e) => {
                const cur = lineCaps(e);
                // Legacy "arrow" shapes become plain lines that keep their arrow end.
                return { shape: e.shape === "arrow" ? "line" : e.shape, startCap: end === "start" ? c : cur.start, endCap: end === "end" ? c : cur.end };
              })
            }
            className={cx("flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", value === c ? "bg-violet-50 text-violet-700" : "text-neutral-800 hover:bg-neutral-100")}
          >
            <CapGlyph cap={c} end={end} />
            {CAP_LABELS[c]}
          </button>
        ))}
      </div>
    </Popover>
  );
}

export function LineToolbar({ els, editing }: { els: ShapeElement[]; editing: boolean }) {
  const el = els[0];
  const ids = els.map((e) => e.id);
  const divider = el.shape === "divider";
  const type = el.lineType ?? "straight";
  const dash = el.strokeDash === "long-dash" || el.strokeDash === "short-dash" ? "dashed" : el.strokeDash;
  return (
    <>
      <Popover label="Line colour" panelClassName="w-72" trigger={<SwatchTrigger color={el.stroke} />}>
        <ColorPanel label="Line colour" value={el.stroke} onPick={(c) => patchShapes(ids, () => ({ stroke: c }))} onCustom={(c) => patchShapes(ids, () => ({ stroke: c }), "stroke")} />
      </Popover>
      <Popover label="Line style" panelClassName="w-64" trigger={<DashGlyph kind={dash === "dashed" ? "long-dash" : dash} />}>
        <div className="space-y-3">
          <div role="radiogroup" aria-label="Line style" className="grid grid-cols-3 gap-1">
            {LINE_STYLES.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={dash === k}
                aria-label={label}
                title={label}
                onClick={() => patchShapes(ids, () => ({ strokeDash: k }))}
                className={cx("flex h-9 items-center justify-center rounded-md border", dash === k ? "border-violet-600 bg-violet-50 text-violet-700" : "border-neutral-200 text-neutral-700 hover:bg-neutral-100")}
              >
                <DashGlyph kind={k === "dashed" ? "long-dash" : k} />
              </button>
            ))}
          </div>
          <SliderField label="Line weight" min={1} max={24} value={Math.max(1, Math.min(24, el.strokeWidth))} onGesture={sliderGesture} onChange={(v) => patchShapes(ids, () => ({ strokeWidth: v }), "sw")} />
        </div>
      </Popover>
      {!divider && (
        <>
          <CapPicker el={el} ids={ids} end="start" />
          <CapPicker el={el} ids={ids} end="end" />
          <div role="radiogroup" aria-label="Line type" className="inline-flex">
            {(
              [
                ["straight", "Straight line", <svg key="s" width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M2 14 14 2" stroke="currentColor" strokeWidth="1.8" /></svg>],
                ["elbow", "Elbow line", <CornerDownRight key="e" size={16} />],
                ["curved", "Curved line", <Spline key="c" size={16} />],
              ] as const
            ).map(([v, label, icon]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={type === v}
                aria-label={label}
                title={label}
                onClick={() => patchShapes(ids, (e) => ({ lineType: v, shape: e.shape === "arrow" ? "line" : e.shape, ...(e.shape === "arrow" ? { endCap: "arrow" as const, startCap: "none" as const } : {}) }))}
                className={cx("inline-flex h-8 w-8 items-center justify-center rounded-md", type === v ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100")}
              >
                {icon}
              </button>
            ))}
          </div>
          <Divider />
          <ShapeTextControls el={el} ids={ids} editing={editing} />
        </>
      )}
      <Divider />
    </>
  );
}
