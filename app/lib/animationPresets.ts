import { ANIMATIONS, PAGE_COMBOS, TRANSITIONS, type AnimationChip } from "./animation";
import type { AnimationKindName, PageAnimationStyleName, TransitionKindName } from "./schema";

/**
 * Batch 11: Elements › Animations tile catalogue (a lazy chunk). The motion
 * itself lives in lib/animation (the single shared engine the Animate panel,
 * Present, Presenter view and GIF export use); this module only adds what
 * the drawer needs to browse it: chip, search words and a one-line hint.
 */

export type AnimationTileChip = AnimationChip | "combos" | "transitions";

export interface AnimationTile {
  /** `anim:<kind>`, `combo:<id>` or `transition:<kind>`. */
  key: string;
  type: "element" | "combo" | "transition";
  ref: string;
  label: string;
  chip: AnimationTileChip;
  hint: string;
  tags: string[];
}

const HINT: Partial<Record<AnimationChip, string>> = {
  basic: "Enter animation",
  dynamic: "Expressive entrance",
  text: "For text boxes",
  photo: "For photos, frames and grids",
  emphasis: "Plays after the entrance (can loop in Present)",
  exit: "Plays when the page is left",
};

export const ANIMATION_TILES: AnimationTile[] = [
  ...ANIMATIONS.map(
    (a): AnimationTile => ({
      key: `anim:${a.kind}`,
      type: "element",
      ref: a.kind,
      label: a.label,
      chip: a.chip,
      hint: HINT[a.chip] ?? "",
      tags: [a.kind, a.chip, a.group, ...a.label.toLowerCase().split(/\s+/)],
    }),
  ),
  ...PAGE_COMBOS.map(
    (p): AnimationTile => ({
      key: `combo:${p.id}`,
      type: "combo",
      ref: p.id,
      label: p.label,
      chip: "combos",
      hint: `Staggered animations + ${TRANSITIONS.find((t) => t.kind === p.transition)?.label ?? "no"} transition`,
      tags: ["page", "combo", "magic", p.id, ...p.label.toLowerCase().split(/\s+/)],
    }),
  ),
  ...TRANSITIONS.map(
    (t): AnimationTile => ({
      key: `transition:${t.kind}`,
      type: "transition",
      ref: t.kind,
      label: t.label,
      chip: "transitions",
      hint: t.kind === "match-move" ? "Matching elements glide between pages" : t.kind === "none" ? "Remove the transition" : "Between this page and the next",
      tags: ["transition", "slide", t.kind, ...t.label.toLowerCase().split(/\s+/)],
    }),
  ),
];

export const animationTilesFor = (chip: AnimationTileChip | "all", query = ""): AnimationTile[] => {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return ANIMATION_TILES.filter((t) => (chip === "all" || t.chip === chip) && terms.every((w) => `${t.label} ${t.tags.join(" ")}`.toLowerCase().includes(w)));
};

export type { AnimationKindName, PageAnimationStyleName, TransitionKindName };
