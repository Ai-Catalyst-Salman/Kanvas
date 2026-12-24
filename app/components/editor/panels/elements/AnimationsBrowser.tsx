"use client";

import { useEffect, useMemo, useRef } from "react";
import { ANIMATIONS, PAGE_PRESETS, animationInfo, elementMotion, makeAnimation, makeTransition, pageStyleAnimations, transitionMotion } from "@/lib/animation";
import { animationPresetsPack } from "@/lib/lazyPacks";
import type { AnimationTile, AnimationTileChip } from "@/lib/animationPresets";
import type { AnimationKindName, ElementAnimation, PageAnimationStyleName, TransitionKindName } from "@/lib/schema";
import { getActivePage, useActivePage, useEditor } from "@/store/editor";
import { useElements } from "@/store/elements";
import { cx } from "../../ui";
import { previewLoop } from "../../animationPlayer";
import { applyAnimationToPage, applyPageCombo, clearAnimations, removeElementAnimation, setElementAnimation, setTransitionKind, applyTransitionToAll } from "../../animationActions";
import { ElementOptions } from "../AnimatePanel";
import { TransitionOptions } from "../TransitionsPanel";
import { Titled } from "./tiles";
import { useLazyPack } from "./lazyHooks";

/**
 * Batch 11: Elements › Animations (a top-level section). The same shared
 * engine and store actions as the contextual Animate panel: element
 * animations apply to the selection (or every element on the page when
 * nothing is selected), page combos and transitions to the page. Tile
 * previews play only on hover / focus (never idle loops), and each apply is
 * one undo step.
 */

const GLYPH = { type: "shape" as const, width: 30, height: 30, rotation: 0, opacity: 1 };
const toFrames = (fs: ReturnType<typeof elementMotion>["frames"]) => fs.map(({ offset, ...f }) => ({ ...f, ...(offset === undefined ? {} : { offset }) })) as Keyframe[];

function glyphMotion(t: AnimationTile): { frames: Keyframe[]; duration: number; easing: string } | null {
  if (t.type === "element") {
    const m = elementMotion({ ...GLYPH, type: t.chip === "text" ? "text" : "shape", html: "Aa" }, makeAnimation(t.ref as Exclude<AnimationKindName, "none">), animationInfo(t.ref as AnimationKindName)?.trigger === "exit" ? "exit" : "enter");
    return { frames: toFrames(m.frames), duration: m.duration, easing: m.easing };
  }
  if (t.type === "combo") {
    const p = PAGE_PRESETS.find((x) => x.id === t.ref);
    if (!p) return null;
    const m = elementMotion(GLYPH, makeAnimation(p.pick({ type: "shape" } as never, 0).kind, { speed: p.speed }), "enter");
    return { frames: toFrames(m.frames), duration: m.duration, easing: m.easing };
  }
  if (t.ref === "none") return null;
  const m = transitionMotion(makeTransition(t.ref as TransitionKindName));
  return { frames: m.incoming, duration: m.duration, easing: m.easing };
}

/** One tile: pressed when applied; its glyph (and the selection) animates only while hovered / focused. */
function AnimTile({ t, on, onApply, onPreview }: { t: AnimationTile; on: boolean; onApply: () => void; onPreview?: (on: boolean) => void }) {
  const glyph = useRef<HTMLSpanElement>(null);
  const run = useRef<Animation | null>(null);
  const start = () => {
    onPreview?.(true);
    const n = glyph.current;
    const m = glyphMotion(t);
    if (!n || !m || typeof n.animate !== "function") return;
    run.current?.cancel();
    run.current = n.animate(m.frames, { duration: m.duration, easing: m.easing, iterations: Infinity, endDelay: 400 });
  };
  const stop = () => {
    onPreview?.(false);
    run.current?.cancel();
    run.current = null;
  };
  useEffect(() => () => run.current?.cancel(), []);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`${t.label}${t.type === "combo" ? " page combo" : t.type === "transition" ? " transition" : " animation"}`}
      title={t.hint ? `${t.label}: ${t.hint}` : t.label}
      data-anim-tile={t.key}
      onClick={onApply}
      onMouseEnter={start}
      onMouseLeave={stop}
      onFocus={start}
      onBlur={stop}
      className="group flex w-full flex-col items-center gap-1 text-xs text-neutral-700 focus-visible:outline-none"
    >
      <span
        className={cx(
          "relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border",
          on ? "border-violet-600 bg-violet-950/90 ring-1 ring-violet-600" : "border-neutral-200 bg-white group-hover:border-neutral-400 group-focus-visible:ring-2 group-focus-visible:ring-violet-600",
        )}
      >
        <span
          ref={glyph}
          className={cx(
            "flex h-[30px] w-[30px] items-center justify-center rounded-md text-[13px] font-semibold",
            t.chip === "text" ? (on ? "text-white" : "text-violet-700") : t.type === "transition" ? "bg-gradient-to-br from-sky-400 to-violet-500" : on ? "bg-violet-300" : "bg-gradient-to-br from-violet-400 to-violet-600",
          )}
        >
          {t.chip === "text" ? "Aa" : ""}
        </span>
      </span>
      <span className="w-full truncate text-center">{t.label}</span>
    </button>
  );
}

function useAnimationState() {
  const page = useActivePage();
  const selected = useEditor((s) => s.selectedIds);
  const els = page.elements.filter((e) => selected.includes(e.id));
  const anim = els.find((e) => e.animation && e.animation.kind !== "none")?.animation ?? null;
  return { page, els, anim };
}

/** Apply a tile (one undo step). */
function applyTile(t: AnimationTile, ids: string[]) {
  const page = getActivePage();
  if (t.type === "element") {
    const kind = t.ref as Exclude<AnimationKindName, "none">;
    if (ids.length) setElementAnimation(ids, kind);
    else applyAnimationToPage(kind);
  } else if (t.type === "combo") applyPageCombo(t.ref as PageAnimationStyleName);
  else setTransitionKind(page.id, t.ref as TransitionKindName);
}

function isOn(t: AnimationTile, anim: ElementAnimation | null, page: ReturnType<typeof getActivePage>): boolean {
  if (t.type === "element") return anim?.kind === t.ref;
  if (t.type === "combo") return page.animation?.style === t.ref;
  return (page.transition?.kind ?? "none") === t.ref;
}

/** A search-result / catalogue tile (key = anim:… / combo:… / transition:…). */
export function AnimationCatalogTile({ itemKey }: { itemKey: string }) {
  useLazyPack(animationPresetsPack, false);
  const { page, els, anim } = useAnimationState();
  const t = animationPresetsPack.get()?.ANIMATION_TILES.find((x) => x.key === itemKey);
  if (!t) return null;
  return <AnimTile t={t} on={isOn(t, anim, page)} onApply={() => applyTile(t, els.map((e) => e.id))} />;
}

const CHIP_LABEL: Record<AnimationTileChip, string> = {
  basic: "Basic",
  dynamic: "Dynamic",
  text: "Text",
  photo: "Photo",
  emphasis: "Emphasis",
  exit: "Exit",
  combos: "Page Combos",
  transitions: "Transitions",
};
const ORDER: AnimationTileChip[] = ["combos", "basic", "dynamic", "text", "photo", "emphasis", "exit", "transitions"];

/** The Animations drill-down body (browse sections, a chip's full grid, or search results). */
export function AnimationsBody({ chip, query }: { chip: string; query: string }) {
  const { ready, failed, version } = useLazyPack(animationPresetsPack);
  const { page, els, anim } = useAnimationState();
  const ids = els.map((e) => e.id);
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);
  // With nothing selected, open on Page Combos (the page-level choices).
  const nothingSelected = !els.length;
  useEffect(() => {
    if (nothingSelected && chip === "all" && !query.trim()) useElements.getState().setChip("combos");
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tiles = useMemo(() => {
    void version;
    const mod = animationPresetsPack.get();
    return mod ? mod.animationTilesFor((chip as AnimationTileChip | "all") || "all", query) : [];
  }, [version, chip, query]);

  const preview = (t: AnimationTile, on: boolean) => {
    stopRef.current?.();
    stopRef.current = null;
    if (!on) return;
    if (t.type === "element" && els.length) stopRef.current = previewLoop(els, makeAnimation(t.ref as Exclude<AnimationKindName, "none">));
    else if (t.type === "combo" && page.elements.length) {
      const anims = pageStyleAnimations(page, t.ref as PageAnimationStyleName, "both");
      const stops = page.elements.map((el) => previewLoop([el], anims.get(el.id)!));
      stopRef.current = () => stops.forEach((f) => f());
    }
  };
  const tile = (t: AnimationTile) => (
    <div role="listitem" key={t.key} data-catalog-item={t.key}>
      <AnimTile
        t={t}
        on={isOn(t, anim, page)}
        onApply={() => {
          preview(t, false);
          applyTile(t, ids);
        }}
        onPreview={(on) => preview(t, on)}
      />
    </div>
  );

  if (failed) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Animations couldn&apos;t load. Check your connection and reopen Animations.</p>;
  if (!ready)
    return (
      <div aria-busy aria-label="Loading animations" className="grid grid-cols-3 gap-2">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="aspect-square rounded-lg bg-neutral-50" />
        ))}
      </div>
    );

  const controls = (
    <AnimationControls chip={chip} ids={ids} anim={anim} pageId={page.id} hasTransition={!!page.transition && page.transition.kind !== "none"} hasCombo={!!page.animation} />
  );

  if (chip === "all" && !query.trim()) {
    return (
      <>
        {controls}
        {ORDER.map((c) => {
          const list = tiles.filter((t) => t.chip === c);
          return (
            <Titled key={c} title={CHIP_LABEL[c]} onSeeAll={() => useElements.getState().setChip(c)} seeAllLabel={`See all ${CHIP_LABEL[c]}`}>
              <div role="list" aria-label={`${CHIP_LABEL[c]} animations`} data-anim-section={c} className="grid grid-cols-3 gap-2">
                {list.slice(0, 6).map(tile)}
              </div>
            </Titled>
          );
        })}
      </>
    );
  }
  return (
    <>
      {controls}
      <section aria-label={chip === "all" ? "Animation results" : `${CHIP_LABEL[chip as AnimationTileChip] ?? chip} animations`}>
        <p className="mb-2 text-xs text-neutral-500">
          {tiles.length} {chip === "combos" ? "page combos" : chip === "transitions" ? "transitions" : "animations"} ·{" "}
          {chip === "combos" ? "animate every element + set a matching transition" : chip === "transitions" ? "between this page and the next" : ids.length ? "applies to the selection" : "applies to every element on this page"}
        </p>
        <div role="list" aria-label="Animations" data-anim-chip={chip} className="grid grid-cols-3 gap-2">
          {tiles.map(tile)}
        </div>
      </section>
    </>
  );
}

/** Controls that follow the current chip / selection (shared actions, one undo step each). */
function AnimationControls({ chip, ids, anim, pageId, hasTransition, hasCombo }: { chip: string; ids: string[]; anim: ElementAnimation | null; pageId: string; hasTransition: boolean; hasCombo: boolean }) {
  const page = useActivePage();
  const pages = useEditor((s) => s.doc.pages.length);
  const btn = "h-8 rounded-md border border-neutral-300 px-2 text-xs font-medium hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40";
  if (chip === "transitions") {
    const t = page.transition;
    return (
      <div className="space-y-2" data-anim-controls="transition">
        {pages < 2 && <p className="text-xs text-neutral-500">Add a page after this one to see the transition play.</p>}
        {t && t.kind !== "none" && <TransitionOptions pageId={pageId} t={t} />}
        <button type="button" disabled={!hasTransition} onClick={() => applyTransitionToAll(pageId)} className={cx(btn, "w-full")}>
          Apply between all pages
        </button>
      </div>
    );
  }
  if (chip === "combos") {
    const style = page.animation?.style;
    return (
      <div className="grid grid-cols-2 gap-2" data-anim-controls="combo">
        <button type="button" disabled={!style} onClick={() => style && applyPageCombo(style, true)} className={btn}>
          Apply to all pages
        </button>
        <button type="button" disabled={!hasCombo && !page.elements.some((e) => e.animation)} onClick={() => clearAnimations()} className={btn}>
          Clear page
        </button>
      </div>
    );
  }
  if (!anim) return null;
  return (
    <div className="space-y-2" data-anim-controls="element">
      <ElementOptions ids={ids} anim={anim} />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => anim.kind !== "none" && applyAnimationToPage(anim.kind)} className={btn}>
          Apply to all elements
        </button>
        <button type="button" onClick={() => removeElementAnimation(ids)} className={btn}>
          Clear
        </button>
      </div>
    </div>
  );
}

export const ANIMATION_COUNT = ANIMATIONS.length;
