"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { getPageSize, type Page } from "@/lib/schema";
import { SlidePlayer } from "@/components/editor/SlidePlayer";

const IDLE_MS = 2500;

/**
 * Batch 22: the /view cinema Present mode (Batch 24: still the only dark surface of /view, like Canva). Edge-to-edge #07070c backdrop, the
 * slide scaled to the window, a floating translucent HUD (Prev, Page X of Y,
 * Next, Exit (Esc)) that fades after 2.5 s without the pointer. Keys: → / Space
 * / PageDown next, ← / PageUp previous, Home / End, Esc or F exits (Esc also
 * leaves browser full screen, which exits too). Clicking the right two thirds
 * advances, the left third goes back. Fade-in is CSS only (off with reduced motion).
 */
export function CinemaPresent({ pages, size, startIndex, onExit }: { pages: Page[]; size: { width: number; height: number }; startIndex: number; onExit: (index: number) => void }) {
  const last = pages.length - 1;
  const [index, setIndex] = useState(() => Math.min(Math.max(0, startIndex), last));
  const [vw, setVw] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [idle, setIdle] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const indexRef = useRef(index);
  const onExitRef = useRef(onExit);
  useEffect(() => {
    indexRef.current = index;
    onExitRef.current = onExit;
  });

  const next = useCallback(() => setIndex((i) => Math.min(last, i + 1)), [last]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const exit = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    onExitRef.current(indexRef.current);
  }, []);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.requestFullscreen?.().catch(() => {});
    const measure = () => setVw({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", measure);
    let wasFullscreen = false;
    const onFs = () => {
      if (document.fullscreenElement) wasFullscreen = true;
      else if (wasFullscreen) onExitRef.current(indexRef.current);
    };
    document.addEventListener("fullscreenchange", onFs);
    timer.current = setTimeout(() => setIdle(true), IDLE_MS);
    return () => {
      window.removeEventListener("resize", measure);
      document.removeEventListener("fullscreenchange", onFs);
      clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.stopPropagation();
      const k = e.key;
      if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(k)) next();
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) prev();
      else if (k === "Home") setIndex(0);
      else if (k === "End") setIndex(last);
      else if (k === "Escape" || k === "f" || k === "F") exit();
      else return;
      e.preventDefault();
      wake();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [next, prev, exit, last, wake]);

  // Batch 27: scale by the current page's own size.
  const ps = getPageSize({ size }, pages[index]);
  const scale = vw.w ? Math.min(vw.w / ps.width, vw.h / ps.height) : 0;
  const hudBtn = "flex h-9 items-center gap-1 rounded-full px-3 text-sm font-medium text-white hover:bg-white/15 disabled:opacity-30";
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Presentation"
      aria-modal="true"
      tabIndex={-1}
      data-viewer-cinema=""
      onMouseMove={wake}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX - r.left < r.width / 3) prev();
        else next();
      }}
      className={`kv-cinema fixed inset-0 z-[100] flex items-center justify-center outline-none ${idle ? "cursor-none" : ""}`}
    >
      {scale > 0 && (
        <div className="kv-cinema-slide shrink-0 overflow-hidden bg-white" style={{ width: ps.width * scale, height: ps.height * scale }}>
          <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: ps.width, height: ps.height }}>
            <SlidePlayer pages={pages} index={index} width={size.width} height={size.height} />
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center px-3">
        <div
          role="toolbar"
          aria-label="Presentation controls"
          data-idle={idle}
          onClick={(e) => e.stopPropagation()}
          className="kv-cinema-hud pointer-events-auto flex max-w-full items-center gap-1 rounded-full p-1.5"
        >
          <button type="button" aria-label="Previous slide" disabled={index === 0} onClick={prev} className={hudBtn}>
            <ChevronLeft size={17} /> <span className="hidden sm:inline">Prev</span>
          </button>
          <span data-cinema-counter="" aria-live="polite" className="min-w-24 px-1 text-center text-sm tabular-nums text-white/85">
            Page {index + 1} of {pages.length}
          </span>
          <button type="button" aria-label="Next slide" disabled={index === last} onClick={next} className={hudBtn}>
            <span className="hidden sm:inline">Next</span> <ChevronRight size={17} />
          </button>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-white/15" />
          <button type="button" aria-label="Exit presentation" onClick={exit} className={hudBtn}>
            <X size={16} /> <span className="hidden sm:inline">Exit</span>
            <kbd className="hidden rounded border border-white/20 px-1 text-[10px] text-white/60 sm:inline">Esc</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
