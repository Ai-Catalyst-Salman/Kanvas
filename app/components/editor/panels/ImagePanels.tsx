"use client";

import { useState } from "react";
import { ArrowLeft, ChevronDown, Crop, Droplets, FlipHorizontal2, FlipVertical2, Palette, SlidersHorizontal, Sparkles, Sun, SquareDashed, Wand2 } from "lucide-react";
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

function ToolButton({ label, Icon, onClick, busy }: { label: string; Icon: typeof Sparkles; onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} aria-busy={busy || undefined} className="flex flex-col items-center gap-1 text-xs text-neutral-700 disabled:opacity-60">
      <span className="flex h-14 w-14 items-center justify-center rounded-full border border-neutral-200 bg-white shadow-sm hover:bg-neutral-50">
        <Icon size={20} />
      </span>
      {label}
    </button>
  );
}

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

type EditView = "root" | "adjust" | "shadows" | "blur" | "duotone";

/** "Edit image" side panel: Tools (Enhance / Edit), Filter dropdown, Duotone (Batch 4F layout). */
export function ImageEditPanel() {
  const target = useImageTarget();
  const [view, setView] = useState<EditView>("root");
  const [enhancing, setEnhancing] = useState(false);
  if (!target) return <p className="text-sm text-neutral-500">Select an image, or a frame that holds an image, to edit it.</p>;
  if (view === "adjust") return <AdjustView target={target} onBack={() => setView("root")} />;
  if (view === "shadows") return <ShadowPanel onBack={() => setView("root")} />;
  if (view === "blur") return <BlurView target={target} onBack={() => setView("root")} />;
  if (view === "duotone") return <DuotoneCustomView target={target} onBack={() => setView("root")} />;
  return (
    <div className="space-y-5">
      <section aria-label="Tools" className="space-y-3">
        <h3 className="text-sm font-semibold text-neutral-800">Tools</h3>
        <div role="group" aria-label="Enhance">
          <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">Enhance</h4>
          <div className="grid grid-cols-4 gap-2">
            <ToolButton label="Adjust" Icon={SlidersHorizontal} onClick={() => setView("adjust")} />
            <ToolButton
              label="Auto enhance"
              Icon={Wand2}
              busy={enhancing}
              onClick={() => {
                setEnhancing(true);
                void autoEnhance().finally(() => setEnhancing(false));
              }}
            />
            <ToolButton label="Blur" Icon={Droplets} onClick={() => setView("blur")} />
          </div>
        </div>
        <div role="group" aria-label="Edit">
          <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">Edit</h4>
          <div className="grid grid-cols-4 gap-2">
            {target.type === "image" && <ToolButton label="Crop" Icon={Crop} onClick={() => void startCrop(target.id)} />}
            <ToolButton label="Flip H" Icon={FlipHorizontal2} onClick={() => flip("x")} />
            <ToolButton label="Flip V" Icon={FlipVertical2} onClick={() => flip("y")} />
            <ToolButton label="Shadows" Icon={SquareDashed} onClick={() => setView("shadows")} />
          </div>
        </div>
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
