"use client";

import { fillSlot } from "./dataActions";
import { getActivePage, getActivePageSize, getSelectedElements, useEditor } from "@/store/editor";
import type { EditorElement, FrameElement, ImageAdjust, ImageElement, ImageFill } from "@/lib/schema";
import { DEFAULT_ADJUST, FULL_CROP, autoEnhanceAdjust, findPreset, scaledPresetAdjust, statsFromPixels } from "@/lib/imageFilters";
import { DEFAULT_CUSTOM_DUOTONE, presetDuotone } from "@/lib/duotone";
import { aspectBox, beginCrop, commitCrop, CROP_RATIOS } from "@/lib/crop";
import { createImageFill } from "@/lib/factory";
import { getMediaStore, measureImage, type MediaAsset } from "@/lib/media";
import { pickFile } from "@/lib/io";
import { aabb } from "@/lib/geometry";

/**
 * Batch 3 image, crop and frame actions. Each committing call is a single
 * store update, so it lands as exactly one undo step. Slider drags are
 * grouped by `sliderGesture` (actions.ts) plus a coalesce key.
 */

export type ImageTarget = ImageElement | (FrameElement & { image: ImageFill });

/** The single selected image, or frame that holds an image. */
export function selectedImageTarget(): ImageTarget | null {
  const sel = getSelectedElements();
  if (sel.length !== 1) return null;
  const el = sel[0];
  if (el.type === "image") return el;
  if (el.type === "frame" && el.image) return el as ImageTarget;
  return null;
}

export const lookOf = (t: ImageTarget) => (t.type === "image" ? t : t.image);

type Look = Partial<Pick<ImageElement, "adjust" | "filter" | "flipX" | "flipY" | "filterIntensity" | "duotone">>;

/** Patch the look (adjust / filter / flips) of images and filled frames. */
function patchLook(ids: string[], fn: (cur: ImageElement | ImageFill) => Look, coalesce?: string) {
  useEditor.getState().updateElements(
    ids,
    (e): Partial<EditorElement> => {
      if (e.type === "image") return fn(e);
      if (e.type === "frame" && e.image) return { image: { ...e.image, ...fn(e.image) } };
      return {};
    },
    { coalesce },
  );
}

const targetIds = () => getSelectedElements().filter((e) => e.type === "image" || (e.type === "frame" && e.image)).map((e) => e.id);

export function setAdjust(key: keyof ImageAdjust, value: number, coalesce = `adj-${key}`) {
  patchLook(targetIds(), (cur) => ({ adjust: { ...DEFAULT_ADJUST, ...cur.adjust, [key]: value }, filter: "none", filterIntensity: undefined }), coalesce);
}

export function resetAdjust() {
  patchLook(targetIds(), () => ({ adjust: { ...DEFAULT_ADJUST }, filter: "none", filterIntensity: undefined }));
}

/** One-click filter preset at full intensity (or "none" to clear). One undo step. */
export function applyFilterPreset(id: string) {
  const preset = findPreset(id);
  patchLook(targetIds(), () => ({ adjust: { ...(preset?.adjust ?? DEFAULT_ADJUST) }, filter: preset ? preset.id : "none", filterIntensity: preset ? 100 : undefined }));
}

/**
 * Batch 4F: strength of the current filter preset, 0–100. The stored adjust
 * is the preset scaled by the intensity, so every renderer and export reads
 * the same numbers. Drags coalesce into one undo step.
 */
export function setFilterIntensity(value: number, coalesce = "filter-intensity") {
  patchLook(
    targetIds(),
    (cur) => {
      const preset = findPreset(cur.filter);
      return preset ? { adjust: scaledPresetAdjust(preset, value), filterIntensity: Math.round(value) } : {};
    },
    coalesce,
  );
}

// ---------------------------------------------------------------- Batch 4F: duotone

/** Duotone preset ("none" removes it); keeps the current intensity. One step. */
export function applyDuotonePreset(id: string) {
  patchLook(targetIds(), (cur) => ({ duotone: id === "none" ? undefined : presetDuotone(id, cur.duotone?.intensity || 100) }));
}

/** Custom duotone colour (Highlights / Shadows). Picker drags coalesce into one step. */
export function setDuotoneColor(which: "highlight" | "shadow", hex: string, coalesce = `duo-${which}`) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
  patchLook(targetIds(), (cur) => ({ duotone: { ...(cur.duotone ?? DEFAULT_CUSTOM_DUOTONE), [which]: hex.toLowerCase(), preset: "custom" } }), coalesce);
}

export function setDuotoneIntensity(value: number, coalesce = "duo-intensity") {
  patchLook(targetIds(), (cur) => (cur.duotone ? { duotone: { ...cur.duotone, intensity: Math.round(Math.min(100, Math.max(0, value))) } } : {}), coalesce);
}

/** Start a custom duotone from the current look (or the default pair). One step. */
export function startCustomDuotone() {
  patchLook(targetIds(), (cur) => ({ duotone: { ...(cur.duotone ?? DEFAULT_CUSTOM_DUOTONE), preset: "custom" } }));
}

// ---------------------------------------------------------------- Batch 4F: auto enhance

/** Sample the image at 64 px and measure it; neutral stats if it cannot be read (e.g. a tainted remote image). */
async function sampleStats(src: string) {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, 64, 64);
    return statsFromPixels(ctx.getImageData(0, 0, 64, 64).data);
  } catch {
    return statsFromPixels(new Uint8ClampedArray(0));
  }
}

/** "Auto enhance": bounded brightness / contrast / saturation from the image's statistics. One step. */
export async function autoEnhance() {
  const t = selectedImageTarget();
  if (!t) return;
  const adjust = autoEnhanceAdjust(await sampleStats(lookOf(t).src));
  patchLook([t.id], (cur) => ({ adjust: { ...DEFAULT_ADJUST, ...cur.adjust, brightness: adjust.brightness, contrast: adjust.contrast, saturation: adjust.saturation }, filter: "none", filterIntensity: undefined }));
}

export function flip(axis: "x" | "y") {
  patchLook(targetIds(), (cur) => (axis === "x" ? { flipX: !cur.flipX } : { flipY: !cur.flipY }));
}

// ---------------------------------------------------------------- crop

async function naturalSize(el: ImageElement): Promise<{ w: number; h: number }> {
  if (el.naturalWidth && el.naturalHeight) return { w: el.naturalWidth, h: el.naturalHeight };
  const m = await measureImage(el.src);
  useEditor.getState().updateElements([el.id], { naturalWidth: m.width, naturalHeight: m.height }, { silent: true });
  return { w: m.width, h: m.height };
}

export async function startCrop(id?: string) {
  const el = (id ? getActivePage().elements.find((e) => e.id === id) : getSelectedElements()[0]) as EditorElement | undefined;
  if (!el || el.type !== "image" || el.locked) return;
  const { w, h } = await naturalSize(el);
  const fresh = getActivePage().elements.find((e) => e.id === el.id);
  if (!fresh || fresh.type !== "image") return;
  const { frame, box } = beginCrop(fresh, w, h);
  const s = useEditor.getState();
  s.select([el.id]);
  s.setSidePanel("crop");
  s.setCrop({ id: el.id, frame, box, ratio: "free" });
}

export function setCropRatio(ratioId: string) {
  const s = useEditor.getState();
  const c = s.crop;
  if (!c) return;
  const ratio = CROP_RATIOS.find((r) => r.id === ratioId);
  if (!ratio) return;
  const el = getActivePage().elements.find((e) => e.id === c.id) as ImageElement | undefined;
  let value: number | null = null;
  if (ratio.value === "original") value = el?.naturalWidth && el.naturalHeight ? el.naturalWidth / el.naturalHeight : c.frame.width / c.frame.height;
  else value = ratio.value;
  s.setCrop({ ...c, ratio: ratioId, box: value ? aspectBox(c.box, c.frame, value) : c.box });
}

export function cropAspect(): number | null {
  const c = useEditor.getState().crop;
  if (!c || c.ratio === "free") return null;
  return c.box.width / c.box.height;
}

/** Done (apply = true) commits one undo step; Cancel discards the draft. */
export function finishCrop(apply: boolean) {
  const s = useEditor.getState();
  const c = s.crop;
  if (!c) return;
  if (apply) {
    const el = getActivePage().elements.find((e) => e.id === c.id);
    if (el && el.type === "image") s.updateElements([el.id], commitCrop(el, c.frame, c.box));
  }
  s.setCrop(null);
  s.setSidePanel(null);
}

/** Back to the uncropped image (one step). */
export function resetCrop(id: string) {
  useEditor.getState().updateElements([id], (e) => (e.type === "image" ? { crop: { ...FULL_CROP } } : {}));
}

// ---------------------------------------------------------------- replace / fill frames

/** Put an image into a frame (replacing any previous one) as one step. */
export function fillFrame(frameId: string, asset: Pick<MediaAsset, "src" | "width" | "height" | "credit">) {
  useEditor.getState().updateElements([frameId], (e) => (e.type === "frame" ? { image: createImageFill(asset.src, asset.width, asset.height, asset.credit) } : {}));
}

/** Swap an image element's source, keeping its box; crop resets. One step. */
export function replaceImage(id: string, asset: Pick<MediaAsset, "src" | "width" | "height">) {
  useEditor.getState().updateElements([id], (e) =>
    e.type === "image" ? { src: asset.src, naturalWidth: asset.width, naturalHeight: asset.height, crop: { ...FULL_CROP }, fit: "cover", originalSrc: undefined, bgRemoved: undefined, adjustments: undefined } : {},
  );
}

/** Frame under a page point (top-most first), for drops. */
export function frameAt(x: number, y: number): FrameElement | null {
  const els = getActivePage().elements;
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e.type !== "frame" || e.locked) continue;
    const b = aabb(e);
    if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) return e;
  }
  return null;
}

/** "Replace" button: pick a file, store it, then fill the frame or swap the image. */
export async function pickAndReplace(id: string): Promise<string | null> {
  const file = await pickFile("image/*");
  if (!file) return null;
  try {
    const asset = await getMediaStore().put(file);
    useEditor.getState().addUpload(asset);
    const el = getActivePage().elements.find((e) => e.id === id);
    const slot = useEditor.getState().slotSel;
    if (el?.type === "frame") fillFrame(id, asset);
    else if (el?.type === "image") replaceImage(id, asset);
    else if (el?.type === "grid" && slot?.id === id) fillSlot(id, slot.index, asset);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ---------------------------------------------------------------- frame pan / zoom

export function enterPan(id: string) {
  const el = getActivePage().elements.find((e) => e.id === id);
  if (el?.type !== "frame" || !el.image || el.locked) return;
  const s = useEditor.getState();
  s.select([id]);
  s.setPanId(id);
}

export const exitPan = () => useEditor.getState().setPanId(null);

export function setFrameZoom(id: string, scale: number, coalesce = "frame-zoom") {
  useEditor.getState().updateElements(
    [id],
    (e) => (e.type === "frame" && e.image ? { image: { ...e.image, scale: Math.min(5, Math.max(1, scale)) } } : {}),
    { coalesce },
  );
}

export function removeFrameImage(id: string) {
  useEditor.getState().updateElements([id], (e) => (e.type === "frame" ? { image: undefined } : {}));
}

// ---------------------------------------------------------------- position

export type AlignTarget = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Align the selection's bounds to the page (one step). */
export function alignToPage(to: AlignTarget) {
  const s = useEditor.getState();
  const sel = getSelectedElements().filter((e) => !e.locked);
  if (!sel.length) return;
  const { width: W, height: H } = getActivePageSize();
  const boxes = new Map(sel.map((e) => [e.id, aabb(e)]));
  s.updateElements(
    sel.map((e) => e.id),
    (e) => {
      const b = boxes.get(e.id)!;
      const bw = b.maxX - b.minX;
      const bh = b.maxY - b.minY;
      switch (to) {
        case "left":
          return { x: e.x - b.minX };
        case "center":
          return { x: e.x + (W - bw) / 2 - b.minX };
        case "right":
          return { x: e.x + W - b.maxX };
        case "top":
          return { y: e.y - b.minY };
        case "middle":
          return { y: e.y + (H - bh) / 2 - b.minY };
        case "bottom":
          return { y: e.y + H - b.maxY };
      }
    },
  );
}
