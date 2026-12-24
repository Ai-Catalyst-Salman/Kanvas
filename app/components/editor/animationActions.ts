import type { AnimationKindName, AnimationTriggerName, EditorElement, ElementAnimation, Page, PageAnimationStyleName, PageTransition, TransitionKindName } from "@/lib/schema";
import { getActivePage, useEditor } from "@/store/editor";
import { animationInfo, defaultDirection, makeAnimation, makeTransition, stripAnimation, withPageCombo, withPageStyle } from "@/lib/animation";

/**
 * Batch 4C document edits. Each call is exactly one undo step; slider edits
 * pass a coalesce key so a burst of keyboard changes merges into one step
 * (pointer drags are wrapped in begin/endGesture by the slider).
 */

const st = () => useEditor.getState();

/** Apply an animation tile to elements, keeping their timing settings when they already animate. */
export function setElementAnimation(ids: string[], kind: Exclude<AnimationKindName, "none">) {
  if (!ids.length) return;
  st().updateElements(ids, (e) => {
    const prev = e.animation;
    const dirs = animationInfo(kind)?.directions ?? [];
    const direction = prev && dirs.includes(prev.direction) ? prev.direction : defaultDirection(kind);
    // Batch 11: emphasis / exit presets bring their own trigger; leaving one goes back to "both".
    const own = animationInfo(kind)?.trigger;
    const prevOwn = prev ? animationInfo(prev.kind)?.trigger : undefined;
    const trigger = own ?? (prev && prevOwn && prev.trigger === prevOwn ? "both" : prev?.trigger);
    return { animation: makeAnimation(kind, prev ? { ...prev, direction, ...(trigger ? { trigger } : {}) } : { direction }) };
  });
}

/** Batch 11: one preset on every element of the active page (one step). */
export function applyAnimationToPage(kind: Exclude<AnimationKindName, "none">) {
  const page = getActivePage();
  if (!page.elements.length) return;
  setElementAnimation(page.elements.map((e) => e.id), kind);
}

/** Batch 11: a one-click page combination (animations + transition) on the active page, or every page. One step. */
export function applyPageCombo(comboId: PageAnimationStyleName, allPages = false) {
  // The last page never carries a transition (nothing follows it), as "Apply between all pages" already does.
  const combo = (p: Page, last: boolean) => {
    const next = withPageCombo(p, comboId, p.animation?.trigger ?? "both");
    return last ? withTransition(next, null) : next;
  };
  if (allPages) {
    st().editPages((p, i, all) => combo(p, i === all.length - 1));
    return;
  }
  const page = getActivePage();
  const pages = st().doc.pages;
  st().editPage(page.id, (p) => combo(p, pages[pages.length - 1]?.id === p.id));
}

/** Batch 11: remove every animation (and transition) from the active page or all pages. One step. */
export function clearAnimations(allPages = false) {
  const clean = (p: Page): Page => withTransition(withPageStyle(p, null), null);
  if (allPages) st().editPages(clean);
  else st().editPage(getActivePage().id, clean);
}

/** Change timing / trigger / direction fields of existing animations. */
export function updateElementAnimation(ids: string[], patch: Partial<Omit<ElementAnimation, "kind">>, coalesce?: string) {
  if (!ids.length) return;
  st().updateElements(ids, (e) => (e.animation ? { animation: { ...e.animation, ...patch } } : {}), { coalesce: coalesce && `anim-${coalesce}` });
}

export function removeElementAnimation(ids: string[]) {
  const page = getActivePage();
  const set = new Set(ids);
  if (!page.elements.some((e) => set.has(e.id) && e.animation)) return;
  st().editPage(page.id, (p) => ({ ...p, elements: p.elements.map((e) => (set.has(e.id) ? stripAnimation(e) : e)) }));
}

// ---------------------------------------------------------------- page animations

export function applyPageStyle(style: PageAnimationStyleName) {
  const page = getActivePage();
  const trigger = page.animation?.trigger ?? "both";
  st().editPage(page.id, (p) => withPageStyle(p, style, trigger));
}

/** Change the page style's trigger (and every element animation on the page with it). */
export function setPageTrigger(trigger: AnimationTriggerName) {
  const page = getActivePage();
  if (!page.animation) return;
  st().editPage(page.id, (p) => ({
    ...p,
    animation: { ...p.animation!, trigger },
    elements: p.elements.map((e) => (e.animation ? ({ ...e, animation: { ...e.animation, trigger } } as EditorElement) : e)),
  }));
}

export function removeAllAnimations() {
  const page = getActivePage();
  if (!page.animation && !page.elements.some((e) => e.animation)) return;
  st().editPage(page.id, (p) => withPageStyle(p, null));
}

/** Apply the active page's style and trigger to every page. */
export function applyStyleToAllPages() {
  const anim = getActivePage().animation;
  if (!anim) return;
  st().editPages((p) => withPageStyle(p, anim.style, anim.trigger));
}

// ---------------------------------------------------------------- transitions

function withTransition(p: Page, t: PageTransition | null): Page {
  if (t && t.kind !== "none") return { ...p, transition: t };
  const { transition: _t, ...rest } = p;
  void _t;
  return rest;
}

export function setTransitionKind(pageId: string, kind: TransitionKindName) {
  const page = st().doc.pages.find((p) => p.id === pageId);
  if (!page) return;
  const prev = page.transition;
  st().editPage(pageId, (p) => withTransition(p, kind === "none" ? null : makeTransition(kind, prev ? { duration: prev.duration, direction: prev.direction, color: prev.color } : {})));
}

export function updateTransition(pageId: string, patch: Partial<Omit<PageTransition, "kind">>, coalesce?: string) {
  const page = st().doc.pages.find((p) => p.id === pageId);
  if (!page?.transition) return;
  st().updatePage(pageId, { transition: { ...page.transition, ...patch } }, { coalesce: coalesce && `tr-${coalesce}` });
}

/** Copy a page's transition onto every page except the last (one step). */
export function applyTransitionToAll(pageId: string) {
  const src = st().doc.pages.find((p) => p.id === pageId)?.transition ?? null;
  st().editPages((p, i, all) => (i < all.length - 1 ? withTransition(p, src && { ...src }) : withTransition(p, null)));
}
