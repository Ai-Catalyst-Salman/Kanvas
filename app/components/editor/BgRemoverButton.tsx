"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Loader2, Undo2, Wand2, X } from "lucide-react";
import type { ImageElement } from "@/lib/schema";
import { useEditor } from "@/store/editor";
import { cx } from "./ui";

/**
 * Batch 6P: "BG Remover" in the image toolbar. The remover module (and with it
 * the AI library) is imported only on click. Progress (with Cancel) and errors
 * (with Retry) show in a popover under the button, so the toolbar never grows
 * (Batch 14). The cutout replaces `src` as one undo step and keeps the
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
  const popId = useId();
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
      // Batch 28: studio matte (guided edge snap + halo decontamination, up to 2560 px).
      const out = await removeImageBackground(from, { signal: c.signal, matte: {}, onProgress: (stage) => !c.signal.aborted && setPhase({ kind: "busy", stage }) });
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

  // Batch 14: idle, busy and error share one fixed-footprint button (only the icon changes), so the
  // toolbar row never grows; progress and the full error text sit in a popover anchored under it.
  const busy = phase.kind === "busy";
  const Icon = busy ? Loader2 : phase.kind === "error" ? AlertCircle : Wand2;
  return (
    <>
      <span className="relative inline-flex">
        <button
          type="button"
          aria-label="BG Remover"
          aria-busy={busy || undefined}
          aria-describedby={phase.kind === "idle" ? undefined : popId}
          title="Remove the background (runs on this device)"
          disabled={el.locked}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void run()}
          className={cx(btn, phase.kind === "error" && "text-red-600")}
          data-bg-remover={phase.kind}
        >
          <Icon size={14} className={cx(busy && "animate-spin text-violet-700")} aria-hidden /> <span className="easel-tb-label">BG Remover</span>
        </button>
        {phase.kind !== "idle" && (
          <span
            id={popId}
            role={busy ? "status" : "alert"}
            aria-live={busy ? "polite" : "assertive"}
            data-bg-remover-pop={phase.kind}
            className={cx(
              "absolute left-0 top-full z-40 mt-2 flex w-max max-w-[320px] items-start gap-2 rounded-lg border px-3 py-2 text-xs shadow-lg",
              busy ? "border-violet-200 bg-violet-50 font-medium text-violet-800" : "border-red-200 bg-white text-red-700",
            )}
          >
            <span className="min-w-0 whitespace-normal break-words">{busy ? (phase.stage === "loading_model" ? "Loading AI model…" : "Removing background…") : phase.message}</span>
            {phase.kind === "error" && (
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void run()} className="shrink-0 rounded px-1.5 py-0.5 font-medium text-red-700 underline hover:bg-red-50">
                Retry
              </button>
            )}
            <button
              type="button"
              aria-label={busy ? "Cancel background removal" : "Dismiss error"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (busy ? ctrl.current?.abort() : setPhase({ kind: "idle" }))}
              className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded", busy ? "hover:bg-violet-100" : "hover:bg-red-50")}
            >
              <X size={13} aria-hidden />
            </button>
          </span>
        )}
      </span>
      {el.bgRemoved && el.originalSrc && (
        <button type="button" aria-label="Restore original" title="Put the original image back" disabled={el.locked} onMouseDown={(e) => e.preventDefault()} onClick={() => restoreOriginal(el.id)} className={btn}>
          <Undo2 size={14} aria-hidden /> <span className="easel-tb-label">Restore original</span>
        </button>
      )}
    </>
  );
}
