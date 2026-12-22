"use client";

import { getSelectedElements, useEditor } from "@/store/editor";
import type { EditorElement, ShapeElement, TextEffectKind, TextElement } from "@/lib/schema";
import { defaultShapeText } from "@/lib/shapeStyle";
import { makeEffect } from "@/lib/schema";
import { ensureFontKnown, fontStack, hasBold, hasItalic, loadFont, nearestWeight, primaryFamily, stepFontSize } from "@/lib/fonts";
import { applyTextCase, type TextCase } from "@/lib/textCase";
import { setListType, type ListType } from "@/lib/lists";

/**
 * Editor actions shared by panels and toolbars. Every function performs a
 * single store update so it lands as one undo step.
 */

export const selectedText = (): TextElement[] => getSelectedElements().filter((e): e is TextElement => e.type === "text");

/** Batch 6S: shapes / lines whose typed text the font drawer restyles. */
export const selectedShapeText = (): ShapeElement[] => getSelectedElements().filter((e): e is ShapeElement => e.type === "shape" && (!!e.text || useEditor.getState().editingId === e.id));

/** Slider drags: one history step from pointer-down to pointer-up (wherever it ends). */
export function sliderGesture(phase: "begin" | "end") {
  const s = useEditor.getState();
  if (phase === "end") return s.endGesture();
  s.beginGesture();
  window.addEventListener("pointerup", () => useEditor.getState().endGesture(), { once: true });
}

/**
 * Apply a colour to the selection: text colour, shape fill (stroke for lines),
 * icon tint, drawing stroke; with nothing selected, the page background.
 */
export function applyColor(color: string, opts?: { coalesce?: string }) {
  const s = useEditor.getState();
  const sel = getSelectedElements();
  if (!sel.length) {
    s.updatePage(s.activePageId, { background: color }, opts);
    return;
  }
  s.updateElements(
    sel.map((e) => e.id),
    (e): Partial<EditorElement> => {
      switch (e.type) {
        case "text":
          return { color };
        case "shape":
          return e.shape === "line" || e.shape === "arrow" || e.shape === "divider" ? { stroke: color } : { fill: color, gradient: undefined };
        case "svg":
          // Multi-colour graphics (batch 4E-1): the colour replaces the main (first) palette slot.
          return e.recolor ? { color } : { colors: [color, ...(e.colors ?? []).slice(1)] };
        case "path":
          return { stroke: color };
        default:
          return {};
      }
    },
    opts,
  );
}

/** Load a Google font, then apply it (optionally a specific weight) to the selected text in one step. */
export async function applyFont(family: string, weight?: number) {
  const targets = selectedText();
  const shapes = selectedShapeText();
  if (!targets.length && !shapes.length) return;
  await ensureFontKnown(family); // Batch 4E-3: extended-catalogue families need the manifest for their fallback/weights
  const stack = fontStack(family);
  await Promise.all([
    ...targets.map((t) => loadFont(stack, nearestWeight(stack, weight ?? t.fontWeight), t.italic && hasItalic(stack))),
    ...shapes.map((sh) => loadFont(stack, nearestWeight(stack, weight ?? sh.text?.fontWeight ?? 400), !!sh.text?.italic && hasItalic(stack))),
  ]);
  const ids = [...targets, ...shapes].map((t) => t.id);
  const s = useEditor.getState();
  s.setFontPreview(null);
  s.updateElements(ids, (e) => {
    if (e.type === "text")
      return {
        fontFamily: stack,
        fontWeight: weight ?? (hasBold(stack) || e.fontWeight < 600 ? nearestWeight(stack, e.fontWeight) : nearestWeight(stack, 400)),
        italic: e.italic && hasItalic(stack),
      };
    // Batch 6S: text inside a shape / line label (one step together with any text elements).
    if (e.type === "shape") {
      const t = e.text ?? defaultShapeText(e);
      return { text: { ...t, fontFamily: stack, fontWeight: weight ?? nearestWeight(stack, t.fontWeight), italic: t.italic && hasItalic(stack) } };
    }
    return {};
  });
  s.pushRecentFont({ family: primaryFamily(stack), ...(weight ? { weight } : {}) });
}

/**
 * Batch 4E-2: apply a font pairing to the selection in one step. With several
 * text elements the largest ones (≥ 70% of the biggest size) take the heading
 * font; with a single element, sizes ≥ 40 px count as headings.
 */
export async function applyPairing(heading: string, body: string, headingWeight: number) {
  const targets = selectedText();
  if (!targets.length) return;
  const max = Math.max(...targets.map((t) => t.fontSize));
  const isHeading = (t: TextElement) => (targets.length > 1 ? t.fontSize >= max * 0.7 : t.fontSize >= 40);
  const hs = fontStack(heading);
  const bs = fontStack(body);
  await Promise.all([loadFont(hs, nearestWeight(hs, headingWeight)), loadFont(bs, 400), loadFont(bs, 700)]);
  const s = useEditor.getState();
  s.setFontPreview(null);
  s.updateElements(
    targets.map((t) => t.id),
    (e) => {
      if (e.type !== "text") return {};
      const h = isHeading(e);
      const stack = h ? hs : bs;
      return { fontFamily: stack, fontWeight: h ? nearestWeight(hs, headingWeight) : nearestWeight(bs, e.fontWeight >= 600 ? 700 : 400), italic: e.italic && hasItalic(stack) };
    },
  );
  s.pushRecentFont({ family: body });
  s.pushRecentFont({ family: heading });
}

/** Batch 4E-2: change the weight (and optionally italic) of the selected text's current font. */
export async function applyFontStyle(weight: number, italic?: boolean) {
  const targets = selectedText();
  const shapes = selectedShapeText();
  if (!targets.length && !shapes.length) return;
  await Promise.all([
    ...targets.map((t) => loadFont(t.fontFamily, nearestWeight(t.fontFamily, weight), (italic ?? t.italic) && hasItalic(t.fontFamily))),
    ...shapes.map((sh) => {
      const t = sh.text ?? defaultShapeText(sh);
      return loadFont(t.fontFamily, nearestWeight(t.fontFamily, weight), (italic ?? t.italic) && hasItalic(t.fontFamily));
    }),
  ]);
  useEditor.getState().updateElements(
    [...targets, ...shapes].map((t) => t.id),
    (e) => {
      if (e.type === "text") return { fontWeight: nearestWeight(e.fontFamily, weight), italic: (italic ?? e.italic) && hasItalic(e.fontFamily) };
      if (e.type === "shape") {
        const t = e.text ?? defaultShapeText(e);
        return { text: { ...t, fontWeight: nearestWeight(t.fontFamily, weight), italic: (italic ?? t.italic) && hasItalic(t.fontFamily) } };
      }
      return {};
    },
  );
}

/** Batch 4E-2: font size −/+ stepper (one undo step per click). */
export function stepSelectedFontSize(dir: 1 | -1) {
  const targets = selectedText();
  if (!targets.length) return;
  useEditor.getState().updateElements(
    targets.map((t) => t.id),
    (e) => (e.type === "text" ? { fontSize: stepFontSize(e.fontSize, dir) } : {}),
  );
}

/** Batch 4E-2: lowercase / Sentence case / Title Case on the selected text (one step; markup kept). */
export function applySelectedTextCase(mode: TextCase) {
  const targets = selectedText();
  if (!targets.length) return;
  useEditor.getState().updateElements(
    targets.map((t) => t.id),
    (e) => (e.type === "text" ? { html: applyTextCase(e.html, mode), uppercase: false } : {}),
  );
}

/** Switch the style effect (toggle off when it is already active). */
export function toggleEffect(kind: Exclude<TextEffectKind, "none">) {
  const targets = selectedText();
  if (!targets.length) return;
  const active = targets[0].effect.kind === kind;
  useEditor.getState().updateElements(
    targets.map((t) => t.id),
    { effect: active ? { kind: "none" } : makeEffect(kind) },
  );
}

export function removeEffect() {
  const targets = selectedText();
  if (targets.length) useEditor.getState().updateElements(targets.map((t) => t.id), { effect: { kind: "none" } });
}

/** Patch the active effect's parameters (keeps the kind). */
export function updateEffect(patch: Record<string, unknown>, coalesce?: string) {
  const targets = selectedText();
  if (!targets.length) return;
  useEditor.getState().updateElements(
    targets.map((t) => t.id),
    (e) => (e.type === "text" && e.effect.kind !== "none" ? { effect: makeEffect(e.effect.kind, { ...e.effect, ...patch }) } : {}),
    { coalesce },
  );
}

export function setCurve(curve: number, coalesce?: string) {
  const targets = selectedText();
  if (targets.length) useEditor.getState().updateElements(targets.map((t) => t.id), { curve: Math.round(curve) }, { coalesce });
}

export function applyList(type: ListType) {
  const targets = selectedText();
  if (!targets.length) return;
  useEditor.getState().updateElements(
    targets.map((t) => t.id),
    (e) => (e.type === "text" ? { listType: type, html: setListType(e.html, type) } : {}),
  );
}
