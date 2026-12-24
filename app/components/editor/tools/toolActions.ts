"use client";

import { getActivePage, useEditor } from "@/store/editor";
import type { EditorElement, ImageElement, TextElement } from "@/lib/schema";
import { replaceInList, splitLayers } from "@/lib/imageTools/geometry";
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
