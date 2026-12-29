"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ChevronDown,
  Clapperboard,
  Crop,
  Aperture,
  Brush,
  Droplets,
  Eraser,
  Expand,
  Focus,
  FlipHorizontal2,
  FlipVertical2,
  Grab,
  ImagePlus,
  Images,
  Layers,
  Loader2,
  Maximize2,
  Palette,
  ScanText,
  Scissors,
  Smile,
  SlidersHorizontal,
  Sparkles,
  Sun,
  SquareDashed,
  Upload,
  Wand2,
} from "lucide-react";
import { useImageTools, isRasterView, type Tier2Id, type ToolView } from "@/store/imageTools";
import { useElements } from "@/store/elements";
import { useActivePage, useEditor } from "@/store/editor";
import type { Duotone, ImageAdjust } from "@/lib/schema";
import { ADJUST_CONTROLS, DEFAULT_ADJUST, FILTER_PRESETS, adjustToCssFilter, findPreset, imageCssFilter, isDefaultAdjust } from "@/lib/imageFilters";
import { DEFAULT_CUSTOM_DUOTONE, DUOTONE_PRESETS, presetDuotone } from "@/lib/duotone";
import { CROP_RATIOS } from "@/lib/crop";
import { sliderGesture } from "../actions";
import {
  applyDuotonePreset,
  applyFilterPreset,
  autoEnhance,
  finishCrop,
  flip,
  lookOf,
  resetAdjust,
  setAdjust,
  setCropRatio,
  setDuotoneColor,
  setDuotoneIntensity,
  setFilterIntensity,
  startCrop,
  startCustomDuotone,
  type ImageTarget,
} from "../imageActions";
import { ColorButton, SliderField, cx } from "../ui";
import { DuotoneDefs } from "../DuotoneFilter";
import { ShadowPanel } from "./ShadowPanel";

function useImageTarget(): ImageTarget | null {
  const page = useActivePage();
  const ids = useEditor((s) => s.selectedIds);
  if (ids.length !== 1) return null;
  const el = page.elements.find((e) => e.id === ids[0]);
  if (!el) return null;
  if (el.type === "image") return el;
  if (el.type === "frame" && el.image) return el as ImageTarget;
  return null;
}

function FilterTile({ src, label, adjust, active, onClick }: { src: string; label: string; adjust: ImageAdjust; active: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={`Filter ${label}`} aria-pressed={active} onClick={onClick} className="group flex flex-col items-center gap-1 text-xs text-neutral-700">
      <span className={cx("block aspect-square w-full overflow-hidden rounded-lg border-2", active ? "border-violet-600" : "border-transparent group-hover:border-neutral-300")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" draggable={false} className="h-full w-full object-cover" style={{ filter: adjustToCssFilter(adjust, 80) }} />
      </span>
      {label}
    </button>
  );
}

const GROUP_ICON = { Light: Sun, Colour: Palette, Effects: Sparkles } as const;

function AdjustView({ target, onBack }: { target: ImageTarget; onBack: () => void }) {
  const look = lookOf(target);
  const adjust = { ...DEFAULT_ADJUST, ...look.adjust };
  const groups = [...new Set(ADJUST_CONTROLS.map((c) => c.group))];
  return (
    <div className="flex min-h-full flex-col">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" aria-label="Go back" onClick={onBack} className="-ml-1 flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
          <ArrowLeft size={18} />
        </button>
        <h3 className="text-sm font-semibold">Adjust</h3>
      </div>
      <div className="flex-1 space-y-5">
        {groups.map((g) => {
          const Icon = GROUP_ICON[g];
          return (
            <section key={g} aria-label={g} className="space-y-3">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-neutral-800">
                <Icon size={15} /> {g}
              </h4>
              {ADJUST_CONTROLS.filter((c) => c.group === g).map((c) => (
                <SliderField key={c.key} label={c.label} min={c.min} max={c.max} value={adjust[c.key]} onGesture={sliderGesture} onChange={(v) => setAdjust(c.key, v)} />
              ))}
            </section>
          );
        })}
      </div>
      <div className="sticky bottom-0 -mx-4 mt-4 border-t border-neutral-200 bg-white px-4 py-3">
        <button
          type="button"
          disabled={isDefaultAdjust(adjust)}
          onClick={resetAdjust}
          className="w-full rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Reset adjustments
        </button>
      </div>
    </div>
  );
}

/** Sub-view header: Go back + title (same pattern as Adjust). */
function SubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <button type="button" aria-label="Go back" onClick={onBack} className="-ml-1 flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
        <ArrowLeft size={18} />
      </button>
      <h3 className="text-sm font-semibold">{title}</h3>
    </div>
  );
}

/**
 * Batch 9: Canva-style circular tool tile: the selected image as a round
 * thumbnail with the tool's icon on top (fixed 56 px circle, so the grid
 * never shifts). Tier-2 tools carry a small "AI API" pill.
 */
function ToolButton({ label, Icon, onClick, busy, src, pill, disabled, title }: { label: string; Icon: typeof Sparkles; onClick: () => void; busy?: boolean; src?: string; pill?: string; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      title={title}
      aria-label={pill ? `${label} (requires ${pill})` : undefined}
      data-tool-tile={label}
      aria-busy={busy || undefined}
      className="group flex min-w-0 flex-col items-center gap-1 text-center text-xs leading-tight text-neutral-700 disabled:opacity-50"
    >
      <span className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-neutral-200 bg-neutral-50 shadow-sm transition-shadow group-hover:ring-2 group-hover:ring-violet-300 group-active:ring-violet-500">
        {src && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" aria-hidden draggable={false} className="absolute inset-0 h-full w-full object-cover opacity-60" />
        )}
        <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-neutral-800 shadow-sm">{busy ? <Loader2 size={16} className="animate-spin" /> : <Icon size={16} />}</span>
        {pill && <span aria-hidden className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full bg-amber-100 px-1 text-[9px] font-semibold leading-3 text-amber-800">{pill}</span>}
      </span>
      <span className="w-full truncate">{label}</span>
    </button>
  );
}

/** Batch 9: the on-device tool views load on first use (none of their code is in startup JS). */
const ToolViewHost = dynamic(() => import("./tools/ToolViews"), {
  ssr: false,
  loading: () => (
    <div className="flex h-24 items-center justify-center text-xs text-neutral-500" data-tool-loading>
      <Loader2 size={16} className="mr-1.5 animate-spin" aria-hidden /> Loading tool…
    </div>
  ),
});

/** Batch 4F: Blur tool (the Adjust blur value, on its own). */
function BlurView({ target, onBack }: { target: ImageTarget; onBack: () => void }) {
  const blur = lookOf(target).adjust?.blur ?? 0;
  return (
    <div className="space-y-4">
      <SubHeader title="Blur" onBack={onBack} />
      <SliderField label="Blur intensity" min={0} max={100} value={blur} onGesture={sliderGesture} onChange={(v) => setAdjust("blur", v)} />
      <button type="button" disabled={!blur} onClick={() => setAdjust("blur", 0, "blur-reset")} className="w-full rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-40">
        Remove blur
      </button>
    </div>
  );
}

/** Thumbnail with a duotone look (the filter is rendered next to the img). */
function DuotoneTile({ src, label, d, active, onClick, name }: { src: string; label: string; d?: Duotone; active: boolean; onClick: () => void; name: string }) {
  return (
    <button type="button" aria-label={name} aria-pressed={active} onClick={onClick} className="group relative flex flex-col items-center gap-1 text-xs text-neutral-700">
      <DuotoneDefs d={d} />
      <span className={cx("block aspect-square w-full overflow-hidden rounded-lg border-2", active ? "border-violet-600" : "border-transparent group-hover:border-neutral-300")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" draggable={false} className="h-full w-full object-cover" style={{ filter: d ? imageCssFilter({ duotone: d }) : undefined }} />
      </span>
      {label}
    </button>
  );
}

/** Batch 4F: Duotone → Custom: Highlights / Shadows pickers, intensity, remove. */
function DuotoneCustomView({ target, onBack }: { target: ImageTarget; onBack: () => void }) {
  const look = lookOf(target);
  const d = look.duotone ?? DEFAULT_CUSTOM_DUOTONE;
  const field = (which: "highlight" | "shadow", label: string) => (
    <div className="flex items-center justify-between rounded-lg border border-neutral-200 px-3 py-2">
      <span className="text-sm">{label}</span>
      <span className="flex items-center gap-2">
        <span className="font-mono text-xs uppercase text-neutral-500">{d[which]}</span>
        <ColorButton label={`${label} colour`} value={d[which]} onChange={(v) => setDuotoneColor(which, v)} className="border border-neutral-200" />
      </span>
    </div>
  );
  return (
    <div className="space-y-4" data-duotone-custom>
      <SubHeader title="Custom duotone" onBack={onBack} />
      <div className="mx-auto w-32">
        <DuotoneTile src={look.src} label="Preview" d={d} active={false} onClick={() => {}} name="Custom duotone preview" />
      </div>
      {field("highlight", "Highlights")}
      {field("shadow", "Shadows")}
      <SliderField label="Duotone intensity" min={0} max={100} value={d.intensity} onGesture={sliderGesture} onChange={(v) => setDuotoneIntensity(v)} />
      <button type="button" disabled={!look.duotone} onClick={() => applyDuotonePreset("none")} className="w-full rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-40">
        Remove duotone
      </button>
    </div>
  );
}

/** Batch 4F: Filter dropdown: current filter, tiles, intensity and reset. */
function FilterSection({ target }: { target: ImageTarget }) {
  const look = lookOf(target);
  const [open, setOpen] = useState(false);
  const preset = findPreset(look.filter);
  const current = preset?.label ?? (isDefaultAdjust(look.adjust) ? "None" : "Custom");
  return (
    <section aria-label="Filter">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="image-filter-list"
        aria-label={`Filter, current: ${current}`}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full items-center justify-between rounded-lg border border-neutral-300 px-3 text-sm hover:bg-neutral-50"
      >
        <span className="font-semibold text-neutral-800">Filter</span>
        <span className="flex items-center gap-1 text-neutral-600">
          {current}
          <ChevronDown size={16} className={cx("transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <div id="image-filter-list" role="group" aria-label="Filters" className="mt-2 grid grid-cols-3 gap-2">
          <FilterTile src={look.src} label="None" adjust={DEFAULT_ADJUST} active={look.filter === "none" && isDefaultAdjust(look.adjust)} onClick={() => applyFilterPreset("none")} />
          {FILTER_PRESETS.map((f) => (
            <FilterTile key={f.id} src={look.src} label={f.label} adjust={f.adjust} active={look.filter === f.id} onClick={() => applyFilterPreset(f.id)} />
          ))}
        </div>
      )}
      {preset && (
        <div className="mt-3 space-y-2" data-filter-controls>
          <SliderField label="Filter intensity" min={0} max={100} value={look.filterIntensity ?? 100} onGesture={sliderGesture} onChange={(v) => setFilterIntensity(v)} />
          <button type="button" onClick={() => applyFilterPreset("none")} className="w-full rounded-lg border border-neutral-300 py-1.5 text-sm font-medium hover:bg-neutral-50">
            Reset filter
          </button>
        </div>
      )}
    </section>
  );
}

function DuotoneSection({ target, onCustom }: { target: ImageTarget; onCustom: () => void }) {
  const look = lookOf(target);
  const d = look.duotone;
  return (
    <section aria-label="Duotone">
      <h3 className="mb-2 text-sm font-semibold text-neutral-800">Duotone</h3>
      <div role="group" aria-label="Duotone styles" className="grid grid-cols-4 gap-2">
        <DuotoneTile src={look.src} label="None" active={!d} onClick={() => applyDuotonePreset("none")} name="Duotone None" />
        {DUOTONE_PRESETS.map((p) => (
          <DuotoneTile key={p.id} src={look.src} label={p.label} d={presetDuotone(p.id)} active={d?.preset === p.id} onClick={() => applyDuotonePreset(p.id)} name={`Duotone ${p.label}`} />
        ))}
        <DuotoneTile
          src={look.src}
          label="Custom"
          d={d?.preset === "custom" ? d : { ...DEFAULT_CUSTOM_DUOTONE }}
          active={d?.preset === "custom"}
          onClick={() => {
            if (d?.preset !== "custom") startCustomDuotone();
            onCustom();
          }}
          name="Duotone Custom"
        />
      </div>
      {d && (
        <div className="mt-3">
          <SliderField label="Duotone intensity" min={0} max={100} value={d.intensity} onGesture={sliderGesture} onChange={(v) => setDuotoneIntensity(v)} />
        </div>
      )}
    </section>
  );
}

/** Open a tool view for the current image (also used by the toolbar's Eraser button). */
export function openImageTool(view: ToolView, targetId: string | null) {
  useImageTools.getState().setView(view, targetId);
}

function ToolGroup({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) {
  return (
    <div role="group" aria-label={label}>
      <h4 className="mb-2 flex items-center justify-between text-xs font-medium uppercase tracking-wide text-neutral-500">
        {label}
        {note && <span className="normal-case tracking-normal text-neutral-400">{note}</span>}
      </h4>
      <div className="grid grid-cols-4 gap-x-1.5 gap-y-3">{children}</div>
    </div>
  );
}

const TIER2: { id: Tier2Id; label: string; Icon: typeof Sparkles }[] = [
  { id: "magic-edit", label: "Magic Edit", Icon: Sparkles },
  { id: "image-to-video", label: "Image to Video", Icon: Clapperboard },
  { id: "bg-generator", label: "BG Generator", Icon: ImagePlus },
  { id: "magic-expand", label: "Magic Expand", Icon: Expand },
];

/** Nothing (or no image) selected: say so, and offer a way to get an image. */
function ToolsEmptyState() {
  const s = useEditor.getState;
  return (
    <div className="space-y-3" data-tools-empty>
      <p className="text-sm text-neutral-600">Select an image to use editing tools.</p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            s().setSidePanel(null);
            s().setRailTab("uploads");
          }}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50"
        >
          <Upload size={15} aria-hidden /> Uploads
        </button>
        <button
          type="button"
          onClick={() => {
            s().setSidePanel(null);
            s().setRailTab("elements");
            useElements.getState().openCategory("photos");
          }}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50"
        >
          <Images size={15} aria-hidden /> Photos
        </button>
      </div>
    </div>
  );
}

/**
 * "Edit image" side panel (Batch 9 layout): circular tool tiles grouped as
 * Enhance / Reimagine / Select elements, the existing Edit & Effects tools
 * below them, then the Filter dropdown and Duotone (Batch 4F).
 */
export function ImageEditPanel() {
  const target = useImageTarget();
  const view = useImageTools((s) => s.view);
  const toolTarget = useImageTools((s) => s.targetId);
  const setView = (v: ToolView) => useImageTools.getState().setView(v, target?.id ?? null);
  const [enhancing, setEnhancing] = useState(false);
  const targetId = target?.id ?? null;
  // Switching the selection (or closing the panel) closes a pixel tool and drops its strokes / results.
  useEffect(() => {
    const st = useImageTools.getState();
    if (isRasterView(st.view) && st.targetId !== targetId) st.reset();
  }, [targetId]);
  useEffect(() => () => useImageTools.getState().reset(), []);
  if (typeof view === "object") return <ToolViewHost view={view} el={target?.type === "image" ? target : null} />;
  if (!target) return <ToolsEmptyState />;
  const back = () => setView("root");
  if (view === "adjust") return <AdjustView target={target} onBack={back} />;
  if (view === "shadows") return <ShadowPanel onBack={back} />;
  if (view === "blur") return <BlurView target={target} onBack={back} />;
  if (view === "duotone") return <DuotoneCustomView target={target} onBack={back} />;
  if (isRasterView(view) && toolTarget === target.id) return <ToolViewHost view={view} el={target.type === "image" ? target : null} />;
  const src = lookOf(target).src;
  const isImage = target.type === "image";
  const raster = (v: ToolView, label: string, Icon: typeof Sparkles) => (
    <ToolButton label={label} Icon={Icon} src={src} disabled={!isImage || target.locked} title={isImage ? undefined : "Available for images (not frames)"} onClick={() => setView(v)} />
  );
  return (
    <div className="space-y-5">
      <section aria-label="Tools" className="space-y-4">
        <h3 className="text-sm font-semibold text-neutral-800">Tools</h3>
        <ToolGroup label="Enhance">
          <ToolButton label="Adjust" Icon={SlidersHorizontal} src={src} onClick={() => setView("adjust")} />
          {raster("upscale", "Upscale", Maximize2)}
          {raster("bg-remover", "BG Remover", Scissors)}
          {raster("eraser", "Magic Eraser", Eraser)}
          {raster("pixel-eraser", "Pixel Eraser", Brush)}
          <ToolButton label="Blur" Icon={Droplets} src={src} onClick={() => setView("blur")} />
          {raster("portion-blur", "Portion Blur", Aperture)}
          {raster("autofocus", "Auto Focus", Focus)}
          {raster("retouch", "Face Retouch", Smile)}
        </ToolGroup>
        <ToolGroup label="Reimagine" note="Tier 2">
          {TIER2.map((t) => (
            <ToolButton key={t.id} label={t.label} Icon={t.Icon} src={src} pill="AI API" onClick={() => setView({ info: t.id })} />
          ))}
        </ToolGroup>
        <ToolGroup label="Select elements">
          <ToolButton label="Magic Layers" Icon={Layers} src={src} pill="AI API" onClick={() => setView({ info: "magic-layers" })} />
          {raster("grab", "Magic Grab", Grab)}
          {raster("grabtext", "Grab Text", ScanText)}
        </ToolGroup>
        <ToolGroup label="Edit & Effects">
          <ToolButton
            label="Auto enhance"
            Icon={Wand2}
            src={src}
            busy={enhancing}
            onClick={() => {
              setEnhancing(true);
              void autoEnhance().finally(() => setEnhancing(false));
            }}
          />
          {isImage && <ToolButton label="Crop" Icon={Crop} src={src} onClick={() => void startCrop(target.id)} />}
          <ToolButton label="Flip H" Icon={FlipHorizontal2} src={src} onClick={() => flip("x")} />
          <ToolButton label="Flip V" Icon={FlipVertical2} src={src} onClick={() => flip("y")} />
          <ToolButton label="Shadows" Icon={SquareDashed} src={src} onClick={() => setView("shadows")} />
        </ToolGroup>
      </section>
      <FilterSection target={target} />
      <DuotoneSection target={target} onCustom={() => setView("duotone")} />
    </div>
  );
}

function RatioGlyph({ value }: { value: number | null | "original" }) {
  if (value === null)
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
      </svg>
    );
  if (value === "original")
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="9" cy="10" r="1.6" />
        <path d="m4 18 6-5 4 3 3-2 4 4" />
      </svg>
    );
  const w = value >= 1 ? 22 : 22 * value;
  const h = value >= 1 ? 22 / value : 22;
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
      <rect x={(26 - w) / 2} y={(26 - h) / 2} width={w} height={h} rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** Crop side panel: aspect ratio presets, Cancel / Done (parity §3). */
export function CropPanel() {
  const crop = useEditor((s) => s.crop);
  if (!crop) return <p className="text-sm text-neutral-500">Select an image and choose Crop.</p>;
  return (
    <div className="space-y-4">
      <section aria-label="Aspect ratio">
        <h3 className="mb-2 text-sm font-semibold text-neutral-800">Aspect ratio</h3>
        <div className="grid grid-cols-3 gap-2">
          {CROP_RATIOS.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={crop.ratio === r.id}
              aria-label={`Aspect ratio ${r.label}`}
              onClick={() => setCropRatio(r.id)}
              className="flex flex-col items-center gap-1 text-xs font-medium text-neutral-700"
            >
              <span
                className={cx(
                  "flex aspect-square w-full items-center justify-center rounded-xl border-2",
                  crop.ratio === r.id ? "border-violet-600 bg-white" : "border-transparent bg-neutral-100 hover:bg-neutral-200",
                )}
              >
                <RatioGlyph value={r.value} />
              </span>
              {r.label}
            </button>
          ))}
        </div>
      </section>
      <p className="text-xs text-neutral-500">Drag the box to move it and the handles to resize. Enter applies, Esc cancels.</p>
      <div className="flex gap-2 border-t border-neutral-200 pt-3">
        <button type="button" onClick={() => finishCrop(false)} className="flex-1 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50">
          Cancel
        </button>
        <button type="button" onClick={() => finishCrop(true)} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700">
          Done
        </button>
      </div>
    </div>
  );
}
