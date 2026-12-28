"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Pause, Play, Plus, RotateCcw, Tv, X } from "lucide-react";
import { getPageSize, type Page } from "@/lib/schema";
import { NOTES_MAX, formatClock } from "@/lib/presenter";
import { useEditor } from "@/store/editor";
import { SlidePlayer } from "./SlidePlayer";
import { ScaledPage } from "./PageView";
import { timerControls, useTimerRemaining } from "./TimerWidget";
import { cx } from "./ui";

/**
 * Presenter view (batch 4D §3): a dark overlay for the presenter's screen.
 * Left: the live current slide (same SlidePlayer as the audience view, so
 * animations and transitions play). Right: next-slide preview and the page
 * notes, editable live (each edit goes to the document, coalesced into one
 * undo step per burst). Header: elapsed time (pause / reset) and the
 * countdown timer. Footer: Previous / Next and a slide counter.
 */

function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setBox({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return [ref, box] as const;
}

/** Elapsed presenting time with pause / reset (view state only). */
function useElapsed() {
  const [state, setState] = useState(() => ({ base: 0, since: Date.now() as number | null }));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.since === null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [state.since]);
  const ms = state.base + (state.since !== null ? Math.max(0, now - state.since) : 0);
  return {
    ms,
    running: state.since !== null,
    toggle: () => setState((s) => (s.since !== null ? { base: s.base + (Date.now() - s.since), since: null } : { base: s.base, since: Date.now() })),
    reset: () => {
      setNow(Date.now());
      setState((s) => ({ base: 0, since: s.since !== null ? Date.now() : null }));
    },
  };
}

const formatElapsed = (ms: number) => {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const NOTE_SIZES = [14, 16, 18, 22, 26, 32];

export function PresenterView({
  pages,
  size,
  index,
  onPrev,
  onNext,
  onGo,
  onExit,
  onAudience,
}: {
  pages: Page[];
  size: { width: number; height: number };
  index: number;
  onPrev: () => void;
  onNext: () => void;
  onGo: (i: number) => void;
  onExit: () => void;
  onAudience: () => void;
}) {
  const [slideRef, slideBox] = useBox<HTMLDivElement>();
  const [nextRef, nextBox] = useBox<HTMLDivElement>();
  const elapsed = useElapsed();
  const timer = useEditor((s) => s.timer);
  const left = useTimerRemaining();
  const [noteSize, setNoteSize] = useState(2);
  const page = pages[index];
  const nextPage = pages[index + 1] ?? null;
  const last = pages.length - 1;

  // Batch 27: the current and next slides scale by their own page sizes.
  const ps = getPageSize({ size }, page);
  const ns = getPageSize({ size }, nextPage);
  const scale = slideBox.w && slideBox.h ? Math.min(slideBox.w / ps.width, slideBox.h / ps.height) : 0;
  const nextW = nextBox.w ? Math.min(nextBox.w, (nextBox.h || nextBox.w) * (ns.width / ns.height)) : 0;
  const btn = "flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium text-white hover:bg-white/15 disabled:opacity-30";
  const iconBtn = "flex h-8 w-8 items-center justify-center rounded-md text-neutral-300 hover:bg-white/15 hover:text-white disabled:opacity-30";

  return (
    <div data-presenter-view="" className="flex h-full w-full flex-col bg-neutral-950 text-neutral-100">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-white/10 px-4">
        <h2 className="text-sm font-semibold">Presenter view</h2>
        <span className="text-sm text-neutral-400" aria-label="Slide position">
          Slide {index + 1} of {pages.length}
        </span>
        <div role="group" aria-label="Elapsed time" className="ml-auto flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1">
          <span className="text-xs uppercase tracking-wide text-neutral-400">Elapsed</span>
          <span role="timer" aria-label="Elapsed" className="min-w-16 text-center text-lg font-semibold tabular-nums">
            {formatElapsed(elapsed.ms)}
          </span>
          <button type="button" aria-label={elapsed.running ? "Pause elapsed time" : "Resume elapsed time"} onClick={elapsed.toggle} className={iconBtn}>
            {elapsed.running ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button type="button" aria-label="Reset elapsed time" onClick={elapsed.reset} className={iconBtn}>
            <RotateCcw size={15} />
          </button>
        </div>
        <div role="group" aria-label="Countdown" className="flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1">
          <span className="text-xs uppercase tracking-wide text-neutral-400">Timer</span>
          <span role="timer" aria-label="Countdown" className={cx("min-w-16 text-center text-lg font-semibold tabular-nums", left <= 60_000 && timer.startedAt !== null && "text-amber-400")}>
            {formatClock(left)}
          </span>
          <button
            type="button"
            aria-label={timer.startedAt !== null ? "Pause countdown" : "Start countdown"}
            onClick={() => (timer.startedAt !== null ? timerControls.pause() : timerControls.start())}
            className={iconBtn}
          >
            {timer.startedAt !== null ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button type="button" aria-label="Reset countdown" onClick={() => timerControls.reset()} className={iconBtn}>
            <RotateCcw size={15} />
          </button>
        </div>
        <button type="button" onClick={onAudience} className={btn} aria-label="Audience view (P)">
          <Tv size={16} /> Audience view
        </button>
        <button type="button" onClick={onExit} className={btn} aria-label="Exit presentation">
          <X size={16} /> Exit
        </button>
      </header>

      <div className="flex min-h-0 flex-1 gap-4 p-4">
        <section aria-label="Current slide" className="flex min-w-0 flex-[1.7] flex-col">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-400">Current slide</p>
          <div
            ref={slideRef}
            className="flex min-h-0 flex-1 cursor-pointer items-center justify-center"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              if (e.clientX - r.left < r.width / 3) onPrev();
              else onNext();
            }}
          >
            {scale > 0 && (
              <div className="overflow-hidden rounded-md ring-1 ring-white/15" style={{ width: ps.width * scale, height: ps.height * scale }}>
                <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: ps.width, height: ps.height }}>
                  <SlidePlayer pages={pages} index={index} width={size.width} height={size.height} />
                </div>
              </div>
            )}
          </div>
        </section>

        <aside aria-label="Presenter sidebar" className="flex min-w-0 flex-1 flex-col gap-4">
          <section aria-label="Next slide" className="flex h-[38%] min-h-0 flex-col">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-400">Next slide</p>
            <div ref={nextRef} className="flex min-h-0 flex-1 items-start">
              {nextPage ? (
                nextW > 0 && (
                  <button type="button" aria-label={`Go to slide ${index + 2}`} onClick={() => onGo(index + 1)} className="overflow-hidden rounded-md opacity-90 ring-1 ring-white/15 hover:opacity-100">
                    <ScaledPage page={nextPage} width={ns.width} height={ns.height} boxWidth={nextW} />
                  </button>
                )
              ) : (
                <div className="flex h-full w-full items-center justify-center rounded-md border border-dashed border-white/15 text-sm text-neutral-400">End of presentation</div>
              )}
            </div>
          </section>

          <section aria-label="Slide notes" className="flex min-h-0 flex-1 flex-col">
            <div className="mb-2 flex items-center">
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-400">Notes</p>
              <div className="ml-auto flex items-center gap-1">
                <button type="button" aria-label="Smaller notes text" disabled={noteSize === 0} onClick={() => setNoteSize((n) => Math.max(0, n - 1))} className={iconBtn}>
                  <Minus size={14} />
                </button>
                <button type="button" aria-label="Larger notes text" disabled={noteSize === NOTE_SIZES.length - 1} onClick={() => setNoteSize((n) => Math.min(NOTE_SIZES.length - 1, n + 1))} className={iconBtn}>
                  <Plus size={14} />
                </button>
              </div>
            </div>
            <textarea
              aria-label="Slide notes"
              value={page.notes}
              maxLength={NOTES_MAX}
              placeholder="No notes for this slide. Type here to add some."
              onChange={(e) => useEditor.getState().updatePage(page.id, { notes: e.target.value.slice(0, NOTES_MAX) }, { coalesce: "presenter-notes" })}
              style={{ fontSize: NOTE_SIZES[noteSize] }}
              className="min-h-0 flex-1 resize-none rounded-lg bg-white/5 p-4 leading-relaxed text-neutral-100 outline-none placeholder:text-neutral-500 focus:ring-2 focus:ring-violet-500/60"
            />
          </section>
        </aside>
      </div>

      <footer role="toolbar" aria-label="Presenter controls" className="flex h-16 shrink-0 items-center justify-center gap-3 border-t border-white/10">
        <button type="button" aria-label="Previous slide" disabled={index === 0} onClick={onPrev} className={cx(btn, "bg-white/10")}>
          <ChevronLeft size={18} /> Previous
        </button>
        <span className="min-w-20 text-center tabular-nums" aria-label="Slide counter">
          {index + 1} / {pages.length}
        </span>
        <button type="button" aria-label="Next slide" disabled={index === last} onClick={onNext} className={cx(btn, "bg-violet-600 hover:bg-violet-500")}>
          Next <ChevronRight size={18} />
        </button>
      </footer>
    </div>
  );
}
