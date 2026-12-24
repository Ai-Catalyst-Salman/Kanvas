"use client";

import type { EditorElement, ElementAnimation, Page } from "@/lib/schema";
import { buildTimeline, elementMotion, matchMovePairs, type MotionFrame } from "@/lib/animation";

/**
 * Batch 4C runtime: plays lib/animation keyframes with the Web Animations
 * API. Nothing is written to inline styles or stylesheets: enter animations
 * use fill "backwards" (held at the first frame during their delay, then
 * released to the element's own style), so a finished or cancelled animation
 * leaves the element exactly in its resting state.
 */

export type NodeFinder = (id: string) => HTMLElement | null;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

const toKeyframes = (frames: MotionFrame[]): Keyframe[] =>
  frames.map(({ offset, ...f }) => ({ ...f, ...(offset === undefined ? {} : { offset }) }) as Keyframe);

/** Find element wrappers rendered by PageView with `animTargets`. */
export const layerFinder =
  (root: HTMLElement | null): NodeFinder =>
  (id) =>
    root?.querySelector<HTMLElement>(`[data-anim-id="${CSS.escape(id)}"]`) ?? null;

/** Find element wrappers on the editor stage. */
export const stageFinder: NodeFinder = (id) => document.querySelector<HTMLElement>(`main [data-element-id="${CSS.escape(id)}"]`);

/**
 * Start every element animation of a phase. `offsetMs` delays the whole
 * phase (enter animations wait for the page transition).
 */
export function playPhase(page: Page, phase: "enter" | "exit", find: NodeFinder, offsetMs = 0): Animation[] {
  const out: Animation[] = [];
  for (const item of buildTimeline(page, phase)) {
    const node = find(item.el.id);
    if (!node || typeof node.animate !== "function") continue;
    const m = elementMotion(item.el as EditorElement & { html?: string }, item.anim, phase);
    out.push(
      node.animate(toKeyframes(m.frames), {
        duration: m.duration,
        delay: offsetMs + item.start * 1000,
        easing: m.easing,
        // Batch 11: looping emphasis repeats until the page changes (cancelled → resting state).
        iterations: m.iterations,
        fill: phase === "enter" ? "backwards" : "forwards",
      }),
    );
  }
  return out;
}

/** True for an endless (looping emphasis) animation: it never "finishes", so nothing waits for it. */
const endless = (a: Animation) => {
  const it = (a.effect as KeyframeEffect | null)?.getTiming?.().iterations;
  return it === Infinity;
};

/** Resolves when every finite animation has finished or been cancelled. */
export function settled(anims: Animation[]): Promise<void> {
  return Promise.all(anims.filter((a) => !endless(a)).map((a) => a.finished.catch(() => undefined))).then(() => undefined);
}

/**
 * Batch 11: Match & Move. Elements on both pages glide from their old box to
 * their new one (incoming layer); their outgoing copies are hidden while the
 * rest of the slide cross-fades. Returns the animations (cancel = rest state).
 */
export function playMatchMove(from: Page, to: Page, outRoot: HTMLElement | null, inRoot: HTMLElement | null, duration: number, easing: string): Animation[] {
  const out: Animation[] = [];
  const inFind = layerFinder(inRoot);
  const outFind = layerFinder(outRoot);
  for (const pair of matchMovePairs(from, to)) {
    const node = inFind(pair.toId);
    if (node && typeof node.animate === "function") out.push(node.animate(pair.frames, { duration, easing, fill: "backwards" }));
    const old = outFind(pair.fromId);
    if (old && typeof old.animate === "function") out.push(old.animate([{ opacity: 0 }, { opacity: 0 }], { duration, fill: "forwards" }));
  }
  return out;
}

export function cancelAll(anims: Animation[]) {
  for (const a of anims) a.cancel();
}

/**
 * Hover preview: loop an animation on the given elements until the returned
 * stop function runs (which restores the resting state). No document edits.
 */
export function previewLoop(els: EditorElement[], anim: ElementAnimation, find: NodeFinder = stageFinder): () => void {
  const running: Animation[] = [];
  for (const el of els) {
    const node = find(el.id);
    if (!node || typeof node.animate !== "function") continue;
    const m = elementMotion(el as EditorElement & { html?: string }, anim, "enter");
    running.push(node.animate(toKeyframes(m.frames), { duration: m.duration, easing: m.easing, iterations: Infinity, endDelay: 500 }));
  }
  return () => cancelAll(running);
}

let stageRun: Animation[] = [];

/** "Play page": run the page's enter animations on the editor stage. */
export function playStagePage(page: Page): Promise<void> {
  cancelAll(stageRun);
  stageRun = playPhase(page, "enter", stageFinder);
  return settled(stageRun);
}

export function stopStagePlayback() {
  cancelAll(stageRun);
  stageRun = [];
}
