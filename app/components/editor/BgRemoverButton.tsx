"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Undo2, Wand2, X } from "lucide-react";
import type { ImageElement } from "@/lib/schema";
import { useEditor } from "@/store/editor";
import { cx } from "./ui";

/**
 * Batch 6P: "BG Remover" in the image toolbar. The remover module (and with it
 * the AI library) is imported only on click. Progress shows inline
 * with Cancel; the cutout replaces `src` as one undo step and keeps the
 * previous source in `originalSrc`; "Restore original" is one step too.
 */

type Phase = { kind: "idle" } | { kind: "busy"; stage: "loading_model" | "processing" } | { kind: "error"; message: string };

/** Apply a finished cutout (one history step); ignored when the element changed meanwhile. */
export function applyCutout(id: string, fromSrc: string, cutout: string): boolean {
  const st = useEditor.getState();
  const el = st.doc.pages.flatMap((p) => p.elements).find((e) => e.id === id);
  if (!el || el.type !== "image" || el.src !== fromSrc) return false;
  st.updateElements([id], (e) => (e.type === "image" ? { src: cutout, originalSrc: e.originalSrc ?? e.src, bgRemoved: true } : {}));
  return true;
}

/** Put the original source back (one history step). */
export function restoreOriginal(id: string): boolean {
  const st = useEditor.getState();
  const el = st.doc.pages.flatMap((p) => p.elements).find((e) => e.id === id);
  if (!el || el.type !== "image" || !el.originalSrc) return false;
  st.updateElements([id], (e) => (e.type === "image" && e.originalSrc ? { src: e.originalSrc, originalSrc: undefined, bgRemoved: undefined } : {}));
  return true;
}

const btn = "inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-neutral-700 hover:bg-neutral-100 disabled:opacity-50";

export function BgRemoverButton({ el }: { el: ImageElement }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const ctrl = useRef<AbortController | null>(null);
  // Leaving the element (or the toolbar) cancels a run in flight.
  useEffect(() => () => ctrl.current?.abort(), [el.id]);

  const run = async () => {
    if (phase.kind === "busy" || el.locked) return;
    const c = new AbortController();
    ctrl.current = c;
    const from = el.src;
    setPhase({ kind: "busy", stage: "loading_model" });
    try {
      const { removeImageBackground } = await import("@/lib/bgRemover");
      const out = await removeImageBackground(from, { signal: c.signal, onProgress: (stage) => !c.signal.aborted && setPhase({ kind: "busy", stage }) });
      if (c.signal.aborted) return;
      applyCutout(el.id, from, out.src);
      // Batch 9: Auto Focus / Magic Grab reuse this result instead of running the model again.
      void import("@/lib/imageMaskCache").then((m) => m.seedFromCutout(from, out.src)).catch(() => {});
      setPhase({ kind: "idle" });
    } catch (e) {
      if (c.signal.aborted || (e as { name?: string })?.name === "AbortError") setPhase({ kind: "idle" });
      else setPhase({ kind: "error", message: (e as Error)?.message || "Background removal failed." });
    } finally {
      if (ctrl.current === c) ctrl.current = null;
    }
  };

  if (phase.kind === "busy")
    return (
      <span role="status" aria-live="polite" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-50 px-2 text-xs font-medium text-violet-800" data-bg-remover="busy">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        {phase.stage === "loading_model" ? "Loading AI model…" : "Removing background…"}
        <button type="button" aria-label="Cancel background removal" onMouseDown={(e) => e.preventDefault()} onClick={() => ctrl.current?.abort()} className="ml-0.5 flex h-6 w-6 items-center justify-center rounded hover:bg-violet-100">
          <X size={13} aria-hidden />
        </button>
      </span>
    );

  return (
    <>
      <button type="button" aria-label="BG Remover" title="Remove the background (runs on this device)" disabled={el.locked} onMouseDown={(e) => e.preventDefault()} onClick={() => void run()} className={btn} data-bg-remover="idle">
        <Wand2 size={14} aria-hidden /> <span className="easel-tb-label">BG Remover</span>
      </button>
      {el.bgRemoved && el.originalSrc && (
        <button type="button" aria-label="Restore original" title="Put the original image back" disabled={el.locked} onMouseDown={(e) => e.preventDefault()} onClick={() => restoreOriginal(el.id)} className={btn}>
          <Undo2 size={14} aria-hidden /> <span className="easel-tb-label">Restore original</span>
        </button>
      )}
      {phase.kind === "error" && (
        <span role="alert" className={cx("max-w-[180px] truncate text-xs text-red-600")} title={phase.message}>
          {phase.message}
        </span>
      )}
    </>
  );
}
