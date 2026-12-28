"use client";

import { getActivePage, useEditor } from "@/store/editor";
import type { EditorElement, ImageElement, TextElement } from "@/lib/schema";
import { replaceInList, splitLayers } from "@/lib/imageTools/geometry";
import { newId } from "@/lib/factory";
import { FULL_CROP } from "@/lib/imageFilters";
import type { GrabLayout } from "@/lib/image/magicGrab";
import type { EncodedImage } from "@/lib/imageTools/raster";

/**
 * Batch 9: commits for the on-device image tools. Each is ONE store update,
 * so it lands as exactly one undo step, and each is skipped when the image
 * changed while the tool was working (stale results never overwrite edits).
 * The element's frame (x, y, width, height, rotation, crop, fit) never changes.
 */

export function findImage(id: string): ImageElement | null {
  const el = getActivePage().elements.find((e) => e.id === id);
  return el && el.type === "image" ? el : null;
}

/** Swap the pixels of an image (same box), one step. */
export function commitImagePixels(id: string, fromSrc: string, out: EncodedImage): boolean {
  const el = findImage(id);
  if (!el || el.src !== fromSrc) return false;
  useEditor.getState().updateElements([id], (e) => (e.type === "image" && e.src === fromSrc ? { src: out.src, naturalWidth: out.width, naturalHeight: out.height } : {}));
  return true;
}

/** Magic Grab: patched background (same id) + subject layer on top, one step; the subject is selected. */
export function commitMagicGrab(id: string, fromSrc: string, bg: EncodedImage, subject: EncodedImage): string | null {
  const el = findImage(id);
  if (!el || el.src !== fromSrc) return null;
  const [bgEl, subjectEl] = splitLayers(el, bg, subject);
  const s = useEditor.getState();
  s.editPage(getActivePage().id, (p) => ({ ...p, elements: replaceInList(p.elements, id, [bgEl, subjectEl] as EditorElement[]) }));
  useEditor.setState({ selectedIds: [subjectEl.id], editingId: null });
  return subjectEl.id;
}

/** Grab Text: cleaned image + editable text layers above it, one step; the new text is selected. */
export function commitGrabText(id: string, fromSrc: string, cleaned: EncodedImage | null, texts: TextElement[]): boolean {
  const el = findImage(id);
  if (!el || el.src !== fromSrc || !texts.length) return false;
  const img: ImageElement = cleaned ? { ...el, src: cleaned.src, naturalWidth: cleaned.width, naturalHeight: cleaned.height } : el;
  useEditor.getState().editPage(getActivePage().id, (p) => ({ ...p, elements: replaceInList(p.elements, id, [img, ...texts] as EditorElement[]) }));
  useEditor.setState({ selectedIds: texts.map((t) => t.id), editingId: null });
  return true;
}

/**
 * Batch 29: two-layer Magic Grab. The image keeps its id, frame and look and gets the cleaned background;
 * the tight-cropped subject ("Grabbed subject") goes directly above it at `layout` (page units, the
 * image's rotation and flips; full crop, "fill", so its pixels land exactly on their old spot). One
 * store update = ONE undo step; the subject is selected so it can be dragged at once.
 */
export function commitMagicGrabLayers(id: string, fromSrc: string, bg: EncodedImage, subject: EncodedImage, layout: GrabLayout): string | null {
  const el = findImage(id);
  if (!el || el.src !== fromSrc) return null;
  const bgEl: ImageElement = { ...el, src: bg.src, naturalWidth: bg.width, naturalHeight: bg.height, originalSrc: undefined, bgRemoved: undefined };
  const subjectEl: ImageElement = {
    ...el,
    id: newId("el"),
    name: "Grabbed subject",
    src: subject.src,
    naturalWidth: subject.width,
    naturalHeight: subject.height,
    x: layout.x,
    y: layout.y,
    width: layout.width,
    height: layout.height,
    rotation: layout.rotation,
    crop: { ...FULL_CROP },
    fit: "fill",
    borderWidth: 0,
    originalSrc: undefined,
    bgRemoved: true,
  };
  useEditor.getState().editPage(getActivePage().id, (p) => ({ ...p, elements: replaceInList(p.elements, id, [bgEl, subjectEl] as EditorElement[]) }));
  useEditor.setState({ selectedIds: [subjectEl.id], editingId: null });
  return subjectEl.id;
}
