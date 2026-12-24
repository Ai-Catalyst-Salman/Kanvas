import {
  ElementAnimationSchema,
  PAGE_ANIMATION_PRESETS,
  PageAnimationStyle,
  PageTransitionSchema,
  type AnimationEasingName,
  type AnimationKindName,
  type AnimationTriggerName,
  type EditorElement,
  type ElementAnimation,
  type MotionDirectionName,
  type Page,
  type PageAnimationStyleName,
  type PageTransition,
  type TransitionKindName,
} from "./schema";

/**
 * Batch 4C (parity spec specs/parity/batch4c-animations-transitions.md),
 * extended in Batch 11 (specs/parity/batch11-anim-3d-charts-frames-grids.md):
 * the single shared motion engine. Element animation descriptors, page
 * combinations, the playback timeline, keyframes for element animations and
 * page transitions. Everything here is pure data;
 * components/editor/animationPlayer.ts feeds it to the Web Animations API.
 * Both Elements › Animations and the contextual Animate panel use these
 * tables and the same store actions (components/editor/animationActions.ts).
 *
 * Keyframes always END on the element's resting style (its own rotation and
 * opacity), so a finished or cancelled animation leaves nothing behind and
 * static renders / exports never need to know about animations: they always
 * show the settled state.
 */

// ---------------------------------------------------------------- catalogue

/** Elements › Animations filter chip a preset belongs to. */
export type AnimationChip = "basic" | "dynamic" | "text" | "photo" | "emphasis" | "exit";

export interface AnimationInfo {
  kind: Exclude<AnimationKindName, "none">;
  label: string;
  /** "text" kinds are offered for text only (Batch 4C grouping, kept). */
  group: "text" | "general";
  /** Batch 11: Elements › Animations chip. */
  chip: AnimationChip;
  directions: MotionDirectionName[];
  /** Duration multiplier relative to the speed setting. */
  pace: number;
  /** Direction used when the kind is first applied. */
  defaultDir?: MotionDirectionName;
  /** Batch 11: trigger used when the kind is first applied (emphasis / exit presets). */
  trigger?: AnimationTriggerName;
}

const ALL_DIRS: MotionDirectionName[] = ["up", "down", "left", "right"];
const UD: MotionDirectionName[] = ["up", "down"];
const LR: MotionDirectionName[] = ["left", "right"];

const A = (kind: AnimationInfo["kind"], label: string, chip: AnimationChip, directions: MotionDirectionName[] = [], pace = 1, extra: Partial<AnimationInfo> = {}): AnimationInfo => ({
  kind,
  label,
  group: chip === "text" ? "text" : "general",
  chip,
  directions,
  pace,
  ...extra,
});

export const ANIMATIONS: AnimationInfo[] = [
  // Text (Batch 4C: Typewriter, Ascend; Batch 11: six more)
  A("typewriter", "Typewriter", "text", [], 1.6),
  A("ascend", "Ascend", "text", [], 1.1),
  A("shift", "Shift", "text", LR, 1, { defaultDir: "right" }),
  A("merge", "Merge", "text", [], 1.1),
  A("burst", "Burst", "text", [], 0.9),
  A("roll", "Roll", "text", [], 1.1),
  A("clarify", "Clarify", "text", [], 1.3),
  A("word-cascade", "Word Cascade", "text", UD, 1.4),
  // Basic enters (Batch 4C)
  A("rise", "Rise", "basic", UD),
  A("pan", "Pan", "basic", LR, 1, { defaultDir: "right" }),
  A("fade", "Fade", "basic"),
  A("pop", "Pop", "basic", [], 0.9),
  A("wipe", "Wipe", "basic", ALL_DIRS, 1, { defaultDir: "right" }),
  A("blur", "Blur In", "basic"),
  A("breathe", "Breathe", "basic", [], 1.3),
  A("baseline", "Baseline", "basic", UD),
  A("drift", "Drift", "basic", ALL_DIRS, 1.5, { defaultDir: "right" }),
  A("tumble", "Tumble", "basic", [], 1.1),
  A("zoom-in", "Zoom In", "basic", [], 1),
  A("zoom-out", "Zoom Out", "basic", [], 1),
  A("reveal", "Reveal", "basic", [], 1.1),
  // Dynamic enters (Batch 11)
  A("tectonic", "Tectonic", "dynamic", UD, 1.1),
  A("neon", "Neon", "dynamic", [], 1.4),
  A("scrapbook", "Scrapbook", "dynamic", [], 1),
  A("stomp", "Stomp", "dynamic", [], 0.8),
  A("block", "Block", "dynamic", ALL_DIRS, 1, { defaultDir: "right" }),
  A("skate", "Skate", "dynamic", LR, 1, { defaultDir: "right" }),
  A("flip", "Flip", "dynamic", [], 1),
  A("bounce", "Bounce", "dynamic", [], 1.2),
  A("elastic", "Elastic", "dynamic", [], 1.2),
  A("swing", "Swing", "dynamic", [], 1.2),
  A("drop", "Drop", "dynamic", [], 1),
  A("skew-slide", "Skew Slide", "dynamic", LR, 1, { defaultDir: "right" }),
  A("curtain", "Curtain", "dynamic", [], 1.1),
  // Photo / media (Batch 11)
  A("photo-rise", "Photo Rise", "photo", UD, 1.2),
  A("photo-pan", "Photo Pan", "photo", LR, 1.5, { defaultDir: "right" }),
  A("photo-zoom", "Photo Zoom", "photo", [], 1.3),
  A("ken-burns", "Ken Burns", "photo", [], 2.6),
  A("drift-zoom", "Drift Zoom", "photo", LR, 2, { defaultDir: "right" }),
  // Emphasis (Batch 11): start and end at rest; may loop in Present.
  A("pulse", "Pulse", "emphasis", [], 1, { trigger: "emphasis" }),
  A("heartbeat", "Heartbeat", "emphasis", [], 1.2, { trigger: "emphasis" }),
  A("float", "Float", "emphasis", [], 2, { trigger: "emphasis" }),
  A("wiggle", "Wiggle", "emphasis", [], 1, { trigger: "emphasis" }),
  A("jiggle", "Jiggle", "emphasis", [], 0.9, { trigger: "emphasis" }),
  A("shake", "Shake", "emphasis", [], 0.8, { trigger: "emphasis" }),
  A("spin", "Spin", "emphasis", [], 1.4, { trigger: "emphasis" }),
  A("flash", "Flash", "emphasis", [], 1, { trigger: "emphasis" }),
  A("glow-breathe", "Glow Breathe", "emphasis", [], 2, { trigger: "emphasis" }),
  // Dedicated exits (Batch 11): rest → hidden when the page is left.
  A("fade-out", "Fade Out", "exit", [], 1, { trigger: "exit" }),
  A("sink-out", "Sink Out", "exit", [], 1, { trigger: "exit" }),
  A("slide-out", "Slide Out", "exit", ALL_DIRS, 1, { trigger: "exit", defaultDir: "left" }),
  A("pop-out", "Pop Out", "exit", [], 0.9, { trigger: "exit" }),
  A("zoom-out-exit", "Zoom Out Exit", "exit", [], 1, { trigger: "exit" }),
  A("blur-out", "Blur Out", "exit", [], 1, { trigger: "exit" }),
];

export const ANIMATION_CHIPS: { id: AnimationChip; label: string }[] = [
  { id: "basic", label: "Basic" },
  { id: "dynamic", label: "Dynamic" },
  { id: "text", label: "Text" },
  { id: "photo", label: "Photo" },
  { id: "emphasis", label: "Emphasis" },
  { id: "exit", label: "Exit" },
];

export const animationInfo = (kind: AnimationKindName) => ANIMATIONS.find((a) => a.kind === kind);

/** Default direction when a kind is first applied. */
export function defaultDirection(kind: AnimationKindName): MotionDirectionName {
  const info = animationInfo(kind);
  return info?.defaultDir ?? info?.directions[0] ?? "up";
}

export const SPEED_PRESETS = [
  { id: "slow", label: "Slow", value: 1.2 },
  { id: "medium", label: "Medium", value: 0.8 },
  { id: "fast", label: "Fast", value: 0.45 },
] as const;

export const TRIGGERS: { id: AnimationTriggerName; label: string }[] = [
  { id: "both", label: "Both" },
  { id: "enter", label: "On enter" },
  { id: "exit", label: "On exit" },
  { id: "emphasis", label: "Emphasis" },
];

export const EASINGS: { id: AnimationEasingName; label: string; css: string }[] = [
  { id: "smooth", label: "Smooth", css: "cubic-bezier(0.22, 1, 0.36, 1)" },
  { id: "snappy", label: "Snappy", css: "cubic-bezier(0.2, 0.9, 0.1, 1)" },
  { id: "bouncy", label: "Bouncy", css: "cubic-bezier(0.34, 1.56, 0.64, 1)" },
  { id: "linear", label: "Linear", css: "linear" },
];

export const DIRECTION_LABELS: Record<MotionDirectionName, string> = { up: "Up", down: "Down", left: "Left", right: "Right" };

/** A complete element animation with defaults filled in. */
export function makeAnimation(kind: Exclude<AnimationKindName, "none">, partial: Partial<ElementAnimation> = {}): ElementAnimation {
  const info = animationInfo(kind);
  const trigger = partial.trigger ?? info?.trigger;
  return ElementAnimationSchema.parse({ direction: defaultDirection(kind), ...partial, ...(trigger ? { trigger } : {}), kind });
}

/** True when an element has an animation that plays in this phase (emphasis plays with the entrances). */
export function playsIn(anim: ElementAnimation | undefined, phase: "enter" | "exit"): anim is ElementAnimation {
  if (!anim || anim.kind === "none") return false;
  if (anim.trigger === "both") return true;
  return phase === "enter" ? anim.trigger === "enter" || anim.trigger === "emphasis" : anim.trigger === "exit";
}

export const isAnimated = (el: EditorElement) => !!el.animation && el.animation.kind !== "none";

// ---------------------------------------------------------------- page combinations

export interface PagePresetInfo {
  id: PageAnimationStyleName;
  label: string;
  speed: number;
  /** Element animation for the n-th element (layer order) on the page. */
  pick: (el: EditorElement, n: number) => { kind: Exclude<AnimationKindName, "none">; direction?: MotionDirectionName };
  /** Batch 11: the slide transition the combination sets (Magic Animate style). */
  transition?: TransitionKindName;
}

type K = Exclude<AnimationKindName, "none">;
const PARTY = ["pop", "tumble", "drift", "breathe"] as const;
const isPhoto = (el: EditorElement) => el.type === "image" || el.type === "frame" || el.type === "grid";
/** text / photo / anything else → kind. */
const by = (text: K, photo: K, other: K) => (el: EditorElement) => ({ kind: el.type === "text" ? text : isPhoto(el) ? photo : other });

export const PAGE_PRESETS: PagePresetInfo[] = [
  { id: "simple", label: "Simple", speed: 0.7, pick: (el) => ({ kind: el.type === "text" ? "rise" : "fade" }), transition: "dissolve" },
  { id: "sleek", label: "Sleek", speed: 0.8, pick: (el) => (el.type === "text" ? { kind: "baseline" } : { kind: "pan", direction: "right" }), transition: "slide" },
  { id: "fun", label: "Fun", speed: 0.6, pick: (el) => ({ kind: el.type === "text" ? "pop" : "tumble" }), transition: "flow" },
  { id: "party", label: "Party", speed: 0.6, pick: (_el, n) => ({ kind: PARTY[n % PARTY.length], direction: "up" }), transition: "color-wipe" },
  { id: "corporate", label: "Corporate", speed: 0.7, pick: (el) => (el.type === "text" ? { kind: "wipe", direction: "right" } : { kind: "rise" }), transition: "push" },
  { id: "chill", label: "Chill", speed: 1.2, pick: (el) => (el.type === "text" ? { kind: "fade" } : { kind: "drift", direction: "right" }), transition: "dissolve" },
  // Batch 11
  { id: "editorial", label: "Editorial", speed: 0.9, pick: by("clarify", "photo-pan", "reveal"), transition: "line-wipe" },
  { id: "minimal", label: "Minimal", speed: 1, pick: () => ({ kind: "fade" }), transition: "dissolve" },
  { id: "dynamic", label: "Dynamic", speed: 0.6, pick: by("skate", "zoom-in", "skew-slide"), transition: "push" },
  { id: "photo-reel", label: "Photo Reel", speed: 0.9, pick: by("rise", "ken-burns", "fade"), transition: "slide" },
  { id: "energetic", label: "Energetic", speed: 0.5, pick: by("stomp", "photo-zoom", "bounce"), transition: "zoom" },
  { id: "luxury", label: "Luxury", speed: 1.4, pick: by("ascend", "drift-zoom", "reveal"), transition: "dissolve" },
  { id: "wedding-classic", label: "Wedding Classic", speed: 1.2, pick: by("clarify", "photo-rise", "breathe"), transition: "circle-wipe" },
  { id: "bold-promo", label: "Bold Promo", speed: 0.6, pick: by("block", "zoom-out", "stomp"), transition: "chop" },
  { id: "tech-keynote", label: "Tech Keynote", speed: 0.8, pick: by("shift", "photo-pan", "tectonic"), transition: "split" },
  { id: "playful", label: "Playful", speed: 0.7, pick: by("burst", "swing", "elastic"), transition: "blinds" },
  { id: "documentary", label: "Documentary", speed: 1.1, pick: by("typewriter", "ken-burns", "fade"), transition: "diagonal-wipe" },
];

/** Batch 11: the 16 one-click page combinations shown in Elements › Animations (Chill stays for older designs). */
export const PAGE_COMBOS = PAGE_PRESETS.filter((p) => p.id !== "chill");

/** General kinds offered at page level (one kind for every element): the Batch 4C set the page schema allows. */
const PAGE_STYLE_SET = new Set<string>(PageAnimationStyle.options);
export const PAGE_GENERAL_KINDS = ANIMATIONS.filter((a) => a.group === "general" && PAGE_STYLE_SET.has(a.kind) && !(PAGE_ANIMATION_PRESETS as readonly string[]).includes(a.kind)).map(
  (a) => a.kind as Exclude<PageAnimationStyleName, (typeof PAGE_ANIMATION_PRESETS)[number]>,
);

export function pageStyleLabel(style: PageAnimationStyleName): string {
  return PAGE_PRESETS.find((p) => p.id === style)?.label ?? animationInfo(style as AnimationKindName)?.label ?? style;
}

/** Element animations for a page style: one per element, ordered by layer (bottom first). */
export function pageStyleAnimations(page: Page, style: PageAnimationStyleName, trigger: AnimationTriggerName): Map<string, ElementAnimation> {
  const preset = PAGE_PRESETS.find((p) => p.id === style);
  const out = new Map<string, ElementAnimation>();
  page.elements.forEach((el, n) => {
    const order = Math.min(99, n);
    if (preset) {
      const { kind, direction } = preset.pick(el, n);
      out.set(el.id, makeAnimation(kind, { trigger, speed: preset.speed, order, ...(direction ? { direction } : {}) }));
    } else {
      out.set(el.id, makeAnimation(style as Exclude<AnimationKindName, "none">, { trigger, order }));
    }
  });
  return out;
}

/** Apply a page style (or null = remove all animations) to a page. Pure. */
export function withPageStyle(page: Page, style: PageAnimationStyleName | null, trigger: AnimationTriggerName = "both"): Page {
  if (!style) {
    const { animation: _a, ...rest } = page;
    void _a;
    return { ...rest, elements: page.elements.map(stripAnimation) };
  }
  const anims = pageStyleAnimations(page, style, trigger);
  return { ...page, animation: { style, trigger }, elements: page.elements.map((e) => ({ ...e, animation: anims.get(e.id) }) as EditorElement) };
}

/**
 * Batch 11: a one-click page combination: staggered element animations plus
 * the combination's slide transition (kept duration / colour when the page
 * already has one). Pure; the store applies it as one undo step.
 */
export function withPageCombo(page: Page, comboId: PageAnimationStyleName, trigger: AnimationTriggerName = "both"): Page {
  const combo = PAGE_PRESETS.find((p) => p.id === comboId);
  const next = withPageStyle(page, comboId, trigger);
  if (!combo?.transition) return next;
  const prev = page.transition;
  return { ...next, transition: makeTransition(combo.transition, prev ? { duration: prev.duration, direction: prev.direction, color: prev.color } : {}) };
}

export function stripAnimation<T extends EditorElement>(el: T): T {
  if (!("animation" in el)) return el;
  const { animation: _a, ...rest } = el;
  void _a;
  return rest as T;
}

// ---------------------------------------------------------------- timeline

export const ENTER_STAGGER = 0.12;
export const EXIT_STAGGER = 0.06;

export interface TimelineItem {
  el: EditorElement;
  anim: ElementAnimation;
  /** Seconds from the start of the phase. */
  start: number;
  /** Seconds (one iteration for looping emphasis). */
  duration: number;
}

export const animationDuration = (anim: ElementAnimation) => anim.speed * (animationInfo(anim.kind)?.pace ?? 1);

/**
 * The elements that animate in a phase, in play order (ascending `order`,
 * then layer order), each starting one stagger step after the previous one.
 * Enter adds each element's delay; exits ignore delays. Batch 11: emphasis
 * animations follow once every entrance has finished.
 */
export function buildTimeline(page: Page, phase: "enter" | "exit"): TimelineItem[] {
  const items = page.elements
    .map((el, layer) => ({ el, layer, anim: el.animation }))
    .filter((x): x is { el: EditorElement; layer: number; anim: ElementAnimation } => playsIn(x.anim, phase))
    .sort((a, b) => a.anim.order - b.anim.order || a.layer - b.layer);
  const stagger = phase === "enter" ? ENTER_STAGGER : EXIT_STAGGER;
  const isEmph = (a: ElementAnimation) => phase === "enter" && a.trigger === "emphasis";
  const main = items.filter((x) => !isEmph(x.anim));
  const emph = items.filter((x) => isEmph(x.anim));
  const out: TimelineItem[] = main.map(({ el, anim }, rank) => ({
    el,
    anim,
    start: rank * stagger + (phase === "enter" ? anim.delay : 0),
    duration: animationDuration(anim),
  }));
  const after = timelineLength(out);
  emph.forEach(({ el, anim }, rank) => out.push({ el, anim, start: after + rank * stagger + anim.delay, duration: animationDuration(anim) }));
  return out;
}

/** Seconds until the last item of a timeline has finished. */
export function timelineLength(items: TimelineItem[]): number {
  return items.reduce((m, i) => Math.max(m, i.start + i.duration), 0);
}

// ---------------------------------------------------------------- element keyframes

export interface MotionFrame {
  offset?: number;
  opacity: number;
  transform: string;
  clipPath?: string;
  filter?: string;
}

interface Pose {
  x: number;
  y: number;
  scale: number;
  spin: number;
  opacity: number;
  /** Batch 11: independent horizontal / vertical scale factors (flip, merge, squash). */
  sx?: number;
  sy?: number;
  /** Batch 11: horizontal skew, degrees. */
  skew?: number;
  clip?: [number, number, number, number];
  blur?: number;
  /** Keyframe offset for an intermediate pose (overshoot). */
  offset?: number;
}

const REST: Pose = { x: 0, y: 0, scale: 1, spin: 0, opacity: 1 };
const at = (offset: number, p: Partial<Pose> = {}): Pose => ({ ...REST, ...p, offset });

const vec = (d: MotionDirectionName): [number, number] => (d === "up" ? [0, -1] : d === "down" ? [0, 1] : d === "left" ? [-1, 0] : [1, 0]);

/** Clip that hides everything, opening toward `d` (inset top right bottom left, in %). */
function closedClip(d: MotionDirectionName): [number, number, number, number] {
  if (d === "right") return [0, 100, 0, 0];
  if (d === "left") return [0, 0, 0, 100];
  if (d === "down") return [0, 0, 100, 0];
  return [100, 0, 0, 0];
}

/**
 * Poses an element passes through before it settles at REST (the entrance
 * runs through them in order, then to REST). Emphasis kinds start at REST.
 */
function startPose(kind: AnimationKindName, dir: MotionDirectionName, w: number, h: number): Pose[] {
  const travel = Math.max(24, Math.min(140, h * 0.4));
  const side = Math.max(40, Math.min(220, w * 0.35));
  const [vx, vy] = vec(dir);
  switch (kind) {
    case "rise":
      // Moves in `dir`: starts on the opposite side.
      return [{ ...REST, y: -vy * travel || travel, opacity: 0 }];
    case "pan":
      return [{ ...REST, x: -vx * side, opacity: 0 }];
    case "fade":
      return [{ ...REST, opacity: 0 }];
    case "pop":
      return [{ ...REST, scale: 0.6, opacity: 0 }, { ...REST, scale: 1.08, opacity: 1, offset: 0.7 }];
    case "wipe":
      return [{ ...REST, clip: closedClip(dir) }];
    case "blur":
      return [{ ...REST, opacity: 0, blur: 14 }];
    case "breathe":
      return [{ ...REST, scale: 0.82, opacity: 0 }, { ...REST, scale: 1.04, offset: 0.75 }];
    case "baseline": {
      // Slides out from behind its own bottom (or top) edge.
      const down = dir !== "down";
      const off = h * 0.7;
      return [{ ...REST, y: down ? off : -off, clip: down ? [0, 0, (off / h) * 100, 0] : [(off / h) * 100, 0, 0, 0], opacity: 0.2 }];
    }
    case "drift":
      return [{ ...REST, x: -vx * travel * 0.6, y: -vy * travel * 0.6, opacity: 0 }];
    case "tumble":
      return [{ ...REST, spin: -90, scale: 0.4, opacity: 0 }];
    case "typewriter":
      return [{ ...REST, clip: [0, 100, 0, 0] }];
    case "ascend":
      return [{ ...REST, y: travel * 0.8, opacity: 0, blur: 4 }];
    // Batch 11: basic / dynamic enters
    case "zoom-in":
      return [{ ...REST, scale: 0.3, opacity: 0 }];
    case "zoom-out":
      return [{ ...REST, scale: 1.6, opacity: 0 }];
    case "reveal":
      return [{ ...REST, clip: [50, 50, 50, 50], opacity: 0.4 }];
    case "tectonic":
      return [{ ...REST, y: (vy || -1) * -travel * 0.9, opacity: 0 }, at(0.7, { y: (vy || -1) * 8 })];
    case "neon":
      return [{ ...REST, opacity: 0 }, at(0.15), at(0.3, { opacity: 0.2 }), at(0.45), at(0.6, { opacity: 0.4 }), at(0.8)];
    case "scrapbook":
      return [{ ...REST, spin: -12, scale: 1.2, y: -20, opacity: 0 }, at(0.7, { spin: 4, scale: 0.96 })];
    case "stomp":
      return [{ ...REST, scale: 1.8, opacity: 0 }, at(0.75, { scale: 0.92 })];
    case "block":
      return [{ ...REST, x: -vx * 24, y: -vy * 24, clip: closedClip(dir) }];
    case "skate":
      return [{ ...REST, x: -(vx || 1) * side, skew: (vx || 1) * 20, opacity: 0 }, at(0.75, { skew: -(vx || 1) * 5 })];
    case "flip":
      return [{ ...REST, sx: 0.02, opacity: 0.3 }, at(0.6, { sx: 1.06 })];
    case "bounce":
      return [{ ...REST, y: -travel, opacity: 0 }, at(0.55, { y: 12 }), at(0.8, { y: -6 })];
    case "elastic":
      return [{ ...REST, scale: 0.5, opacity: 0 }, at(0.5, { scale: 1.15 }), at(0.75, { scale: 0.95 })];
    case "swing":
      return [{ ...REST, spin: -25, y: -10, opacity: 0 }, at(0.6, { spin: 8 }), at(0.85, { spin: -3 })];
    case "drop":
      return [{ ...REST, y: -travel * 1.5, opacity: 0 }, at(0.8, { y: 6, sy: 0.94 })];
    case "skew-slide":
      return [{ ...REST, x: -(vx || 1) * side, skew: -(vx || 1) * 25, opacity: 0 }];
    case "curtain":
      return [{ ...REST, clip: [0, 50, 0, 50] }];
    // Batch 11: text
    case "shift":
      return [{ ...REST, x: -(vx || 1) * 30, opacity: 0, blur: 2 }];
    case "merge":
      return [{ ...REST, sx: 1.35, opacity: 0, blur: 6 }];
    case "burst":
      return [{ ...REST, scale: 0.05, opacity: 0 }, at(0.6, { scale: 1.2 })];
    case "roll":
      return [{ ...REST, y: travel * 0.5, spin: -15, opacity: 0 }];
    case "clarify":
      return [{ ...REST, opacity: 0.2, blur: 18, scale: 1.05 }];
    case "word-cascade":
      return [{ ...REST, y: (vy || -1) * travel * 0.5, opacity: 0, clip: vy > 0 ? [100, 0, 0, 0] : [0, 0, 100, 0] }];
    // Batch 11: photo / media
    case "photo-rise":
      return [{ ...REST, y: (vy || -1) * -travel, scale: 1.1, opacity: 0 }];
    case "photo-pan":
      return [{ ...REST, x: -(vx || 1) * side, scale: 1.15, opacity: 0 }];
    case "photo-zoom":
      return [{ ...REST, scale: 1.3, opacity: 0 }];
    case "ken-burns":
      return [{ ...REST, scale: 1.25, x: -w * 0.04, y: h * 0.03, opacity: 0.6 }];
    case "drift-zoom":
      return [{ ...REST, scale: 1.15, x: -(vx || 1) * w * 0.06, opacity: 0.4 }];
    // Batch 11: emphasis (rest → motion → rest)
    case "pulse":
      return [at(0), at(0.5, { scale: 1.08 })];
    case "heartbeat":
      return [at(0), at(0.15, { scale: 1.15 }), at(0.3), at(0.45, { scale: 1.15 }), at(0.7)];
    case "float":
      return [at(0), at(0.5, { y: -Math.max(8, h * 0.06) })];
    case "wiggle":
      return [at(0), at(0.2, { spin: 6 }), at(0.4, { spin: -6 }), at(0.6, { spin: 4 }), at(0.8, { spin: -2 })];
    case "jiggle":
      return [at(0), at(0.25, { sx: 1.08, sy: 0.94 }), at(0.5, { sx: 0.95, sy: 1.05 }), at(0.75, { sx: 1.03, sy: 0.98 })];
    case "shake":
      return [at(0), at(0.2, { x: -10 }), at(0.4, { x: 10 }), at(0.6, { x: -7 }), at(0.8, { x: 5 })];
    case "spin":
      return [at(0, { spin: -360 })];
    case "flash":
      return [at(0), at(0.25, { opacity: 0.15 }), at(0.5), at(0.75, { opacity: 0.15 })];
    case "glow-breathe":
      return [at(0), at(0.5, { scale: 1.05, opacity: 0.85 })];
    // Batch 11: dedicated exits (played rest → hidden on exit)
    case "fade-out":
      return [{ ...REST, opacity: 0 }];
    case "sink-out":
      return [{ ...REST, y: travel, scale: 0.9, opacity: 0 }];
    case "slide-out":
      return [{ ...REST, x: -vx * side, y: -vy * side, opacity: 0 }];
    case "pop-out":
      return [{ ...REST, scale: 0.4, opacity: 0 }, at(0.4, { scale: 1.08 })];
    case "zoom-out-exit":
      return [{ ...REST, scale: 1.5, opacity: 0 }];
    case "blur-out":
      return [{ ...REST, opacity: 0, blur: 16 }];
    default:
      return [REST];
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Batch 11: scale a pose's motion by `k` (0 = no movement, 1 = full); visibility changes stay. */
function scaled(p: Pose, k: number): Pose {
  if (k >= 1) return p;
  const mix = (v: number | undefined, rest: number) => (v === undefined ? undefined : rest + (v - rest) * k);
  return { ...p, x: p.x * k, y: p.y * k, spin: p.spin * k, scale: 1 + (p.scale - 1) * k, sx: mix(p.sx, 1), sy: mix(p.sy, 1), skew: mix(p.skew, 0), blur: mix(p.blur, 0) };
}

function frameOf(p: Pose, base: { rotation: number; opacity: number }, withClip: boolean, withBlur: boolean): MotionFrame {
  const sx = p.scale * (p.sx ?? 1);
  const sy = p.scale * (p.sy ?? 1);
  const scale = sx === sy ? `scale(${r2(sx)})` : `scale(${r2(sx)}, ${r2(sy)})`;
  const f: MotionFrame = {
    opacity: r2(p.opacity * base.opacity),
    transform: `rotate(${r2(base.rotation + p.spin)}deg) translate(${r2(p.x)}px, ${r2(p.y)}px) ${scale}${p.skew ? ` skewX(${r2(p.skew)}deg)` : ""}`,
  };
  if (withClip) {
    const c = p.clip ?? [0, 0, 0, 0];
    f.clipPath = `inset(${r2(c[0])}% ${r2(c[1])}% ${r2(c[2])}% ${r2(c[3])}%)`;
  }
  if (withBlur) f.filter = `blur(${r2(p.blur ?? 0)}px)`;
  return f;
}

/** The element's resting style, expressed in the same function list as its keyframes. */
export function restFrame(el: Pick<EditorElement, "rotation" | "opacity">): MotionFrame {
  return frameOf(REST, { rotation: el.rotation ?? 0, opacity: el.opacity ?? 1 }, false, false);
}

export interface ElementMotion {
  frames: MotionFrame[];
  /** Milliseconds. */
  duration: number;
  easing: string;
  /** Batch 11: loop forever (emphasis with `loop` in Present; previews loop separately). */
  iterations: number;
}

/** Visible text units (lines / words / characters) of a text element's HTML. */
function textUnits(el: { html?: string; height: number }, mode: "line" | "word" | "character"): number {
  const plain = (el.html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(div|p|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ");
  if (mode === "character") return plain.replace(/\s+/g, "").length || 12;
  if (mode === "word") return plain.split(/\s+/).filter(Boolean).length || 3;
  return Math.max(1, plain.split("\n").filter((l) => l.trim()).length);
}

/**
 * Keyframes for one element. Enter runs hidden → rest; exit runs rest →
 * hidden (retracing the entrance, or continuing in the same direction with
 * `reverseExit`). The last enter frame / first exit frame equals the
 * element's resting style.
 */
export function elementMotion(el: Pick<EditorElement, "type" | "width" | "height" | "rotation" | "opacity"> & { html?: string }, anim: ElementAnimation, phase: "enter" | "exit"): ElementMotion {
  const base = { rotation: el.rotation ?? 0, opacity: el.opacity ?? 1 };
  const exitDir: MotionDirectionName =
    phase === "exit" && anim.reverseExit ? ({ up: "down", down: "up", left: "right", right: "left" } as const)[anim.direction] : anim.direction;
  const k = anim.intensity ?? 1;
  let poses = startPose(anim.kind, phase === "exit" ? exitDir : anim.direction, el.width, el.height).map((p) => scaled(p, k));
  // Batch 11: text revealed unit by unit (line / word / character) on top of the kind's motion.
  const unitMode = el.type === "text" && anim.textMode && anim.textMode !== "element" && anim.kind !== "typewriter" && info(anim).chip !== "emphasis" ? anim.textMode : null;
  if (unitMode) {
    const hidden: [number, number, number, number] = unitMode === "line" ? [0, 0, 100, 0] : [0, 100, 0, 0];
    poses = poses.map((p, i) => (i === 0 ? { ...p, clip: hidden } : p));
  }
  const withClip = poses.some((p) => p.clip);
  const withBlur = poses.some((p) => p.blur !== undefined);
  let frames: MotionFrame[] = poses.map((p) => ({ ...frameOf(p, base, withClip, withBlur), ...(p.offset !== undefined ? { offset: p.offset } : {}) }));
  frames.push(frameOf(REST, base, withClip, withBlur));
  if (frames[0].offset === undefined) frames[0] = { ...frames[0], offset: 0 };
  frames[frames.length - 1] = { ...frames[frames.length - 1], offset: 1 };
  if (phase === "exit") frames = frames.reverse().map((f) => ({ ...f, offset: f.offset === undefined ? undefined : r2(1 - f.offset) }));

  let easing = phase === "enter" ? "cubic-bezier(0.22, 1, 0.36, 1)" : "cubic-bezier(0.64, 0, 0.78, 0)";
  const chip = info(anim).chip;
  if (anim.kind === "typewriter") {
    const chars = Math.max(4, Math.min(60, (el.html ? el.html.replace(/<[^>]*>/g, "").length : 12) || 12));
    easing = `steps(${chars}, end)`;
  } else if (unitMode) {
    easing = `steps(${Math.max(1, Math.min(80, textUnits(el, unitMode)))}, end)`;
  } else if (anim.easing) {
    easing = EASINGS.find((e) => e.id === anim.easing)!.css;
  } else if (anim.kind === "fade" || anim.kind === "breathe" || chip === "emphasis" || anim.kind === "neon" || anim.kind === "ken-burns") {
    easing = anim.kind === "neon" ? "linear" : "ease-in-out";
  }
  const pace = phase === "exit" ? 0.8 : 1;
  const loops = phase === "enter" && anim.trigger === "emphasis" && anim.loop;
  return { frames, duration: Math.round(animationDuration(anim) * 1000 * pace), easing, iterations: loops ? Infinity : 1 };
}

const info = (anim: ElementAnimation) => animationInfo(anim.kind) ?? ANIMATIONS[0];

/**
 * Batch 11: sample an element's motion at progress t (0..1, linear in time,
 * easing ignored): the pose a GIF / test would see. Pure; values are always
 * finite. t = 1 is the settled (rest) state.
 */
export function sampleMotion(m: ElementMotion, t: number): { opacity: number; transform: string } {
  const p = Math.max(0, Math.min(1, t));
  const fs = m.frames;
  const offs = fs.map((f, i) => f.offset ?? i / (fs.length - 1));
  let j = 0;
  while (j < fs.length - 2 && offs[j + 1] < p) j++;
  const a = fs[j];
  const b = fs[j + 1] ?? a;
  const span = (offs[j + 1] ?? 1) - offs[j] || 1;
  const u = Math.max(0, Math.min(1, (p - offs[j]) / span));
  // Same function list on both sides → interpolate numbers pairwise; otherwise snap to the nearer frame.
  const na = a.transform.match(/-?\d+(\.\d+)?/g) ?? [];
  const nb = b.transform.match(/-?\d+(\.\d+)?/g) ?? [];
  const shape = (s: string) => s.replace(/-?\d+(\.\d+)?/g, "#");
  let transform = u < 0.5 ? a.transform : b.transform;
  if (shape(a.transform) === shape(b.transform) && na.length === nb.length) {
    let k = 0;
    transform = a.transform.replace(/-?\d+(\.\d+)?/g, () => {
      const v = Number(na[k]) + (Number(nb[k]) - Number(na[k])) * u;
      k++;
      return String(r2(v));
    });
  }
  return { opacity: r2(a.opacity + (b.opacity - a.opacity) * u), transform };
}

// ---------------------------------------------------------------- transitions

export interface TransitionInfo {
  kind: TransitionKindName;
  label: string;
  directional: boolean;
  colour: boolean;
}

export const TRANSITIONS: TransitionInfo[] = [
  { kind: "none", label: "None", directional: false, colour: false },
  { kind: "dissolve", label: "Dissolve", directional: false, colour: false },
  { kind: "slide", label: "Slide", directional: true, colour: false },
  { kind: "push", label: "Push", directional: true, colour: false },
  { kind: "circle-wipe", label: "Circle Wipe", directional: false, colour: false },
  { kind: "color-wipe", label: "Colour Wipe", directional: true, colour: true },
  { kind: "line-wipe", label: "Line Wipe", directional: true, colour: false },
  { kind: "diagonal-wipe", label: "Diagonal Wipe", directional: false, colour: false },
  { kind: "blinds", label: "Blinds", directional: false, colour: false },
  { kind: "split", label: "Split", directional: true, colour: false },
  { kind: "flow", label: "Flow", directional: false, colour: false },
  { kind: "stack", label: "Stack", directional: true, colour: false },
  { kind: "chop", label: "Chop", directional: false, colour: false },
  { kind: "zoom", label: "Zoom", directional: false, colour: false },
  { kind: "rotate-reveal", label: "Rotate Reveal", directional: false, colour: false },
  { kind: "lift", label: "Lift", directional: false, colour: false },
  { kind: "match-move", label: "Match & Move", directional: false, colour: false },
];

export const transitionInfo = (kind: TransitionKindName) => TRANSITIONS.find((t) => t.kind === kind)!;

export function makeTransition(kind: TransitionKindName, partial: Partial<PageTransition> = {}): PageTransition {
  return PageTransitionSchema.parse({ ...partial, kind });
}

/** The transition between page i and i+1 lives on page i. */
export function transitionAfter(pages: Page[], index: number): PageTransition | null {
  const t = pages[index]?.transition;
  return index < pages.length - 1 && t && t.kind !== "none" ? t : null;
}

/** Which transition (if any) plays when moving from page `from` to page `to`. */
export function transitionBetween(pages: Page[], from: number, to: number): { transition: PageTransition; reverse: boolean } | null {
  if (to === from + 1) {
    const t = transitionAfter(pages, from);
    return t ? { transition: t, reverse: false } : null;
  }
  if (to === from - 1) {
    const t = transitionAfter(pages, to);
    return t ? { transition: t, reverse: true } : null;
  }
  return null;
}

type Frames = Keyframe[];
export interface TransitionMotion {
  incoming: Frames;
  outgoing: Frames | null;
  /** Colour band frames (Colour Wipe only). */
  band: Frames | null;
  duration: number;
  easing: string;
}

const opposite = (d: MotionDirectionName): MotionDirectionName => ({ up: "down", down: "up", left: "right", right: "left" } as const)[d];

/** Translate that puts a layer one slide away on the side it comes from when moving toward `d`. */
function offscreen(d: MotionDirectionName, sign = 1): string {
  const [vx, vy] = vec(d);
  return `translate(${-vx * 100 * sign}%, ${-vy * 100 * sign}%)`;
}

/** Inset that hides a layer and reveals it moving toward `d`. */
function hiddenInset(d: MotionDirectionName): string {
  const [t, r, b, l] = closedClip(d);
  return `inset(${t}% ${r}% ${b}% ${l}%)`;
}

/**
 * Batch 11: N bands (rows, or columns with `vertical`) that each grow to full
 * size, as ONE polygon (bands joined along the edge by zero-width seams), so
 * the clip interpolates point by point. `t` = 0 hidden, 1 fully covered.
 */
export function bandsPolygon(n: number, t: number, vertical = false): string {
  const pts: string[] = [];
  const band = 100 / n;
  for (let k = 0; k < n; k++) {
    const a = r2(k * band);
    const b = r2(k * band + band * t);
    const quad: [number, number][] = [
      [0, a],
      [100, a],
      [100, b],
      [0, b],
    ];
    for (const [u, v] of quad) pts.push(vertical ? `${v}% ${u}%` : `${u}% ${v}%`);
  }
  return `polygon(${pts.join(", ")})`;
}

/**
 * Keyframes for the incoming and outgoing page layers. "left" means the
 * motion travels toward the left (the new page comes in from the right).
 * Going back through a transition reverses its direction.
 */
export function transitionMotion(t: PageTransition, reverse = false): TransitionMotion {
  const d = reverse ? opposite(t.direction) : t.direction;
  const duration = Math.round(t.duration * 1000);
  const easing = "cubic-bezier(0.65, 0, 0.35, 1)";
  const still: Frames = [{ transform: "none", opacity: 1 }, { transform: "none", opacity: 1 }];
  switch (t.kind) {
    case "dissolve":
    case "match-move":
      // Match & Move: matching elements glide between their places (SlidePlayer + matchMovePairs); the rest cross-fades.
      return { incoming: [{ opacity: 0 }, { opacity: 1 }], outgoing: null, band: null, duration, easing: t.kind === "dissolve" ? "linear" : easing };
    case "slide":
      return {
        incoming: [{ transform: offscreen(d) }, { transform: "translate(0%, 0%)" }],
        outgoing: [{ transform: "translate(0%, 0%)" }, { transform: offscreen(d, -1) }],
        band: null,
        duration,
        easing,
      };
    case "push":
      return {
        incoming: [{ transform: offscreen(d) }, { transform: "translate(0%, 0%)" }],
        outgoing: [{ transform: "translate(0%, 0%)", opacity: 1 }, { transform: offscreen(d, -0.3), opacity: 0.4 }],
        band: null,
        duration,
        easing,
      };
    case "circle-wipe":
      return { incoming: [{ clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(75% at 50% 50%)" }], outgoing: null, band: null, duration, easing };
    case "line-wipe":
      return { incoming: [{ clipPath: hiddenInset(d) }, { clipPath: "inset(0% 0% 0% 0%)" }], outgoing: null, band: null, duration, easing };
    case "diagonal-wipe":
      return { incoming: [{ clipPath: "polygon(0% 0%, 0% 0%, 0% 0%)" }, { clipPath: "polygon(0% 0%, 200% 0%, 0% 200%)" }], outgoing: null, band: null, duration, easing };
    case "blinds":
      return { incoming: [{ clipPath: bandsPolygon(6, 0) }, { clipPath: bandsPolygon(6, 1) }], outgoing: null, band: null, duration, easing };
    case "chop":
      return {
        incoming: [{ clipPath: bandsPolygon(5, 0, true) }, { clipPath: bandsPolygon(5, 1, true) }],
        outgoing: [{ opacity: 1 }, { opacity: 0.6 }],
        band: null,
        duration,
        easing: "cubic-bezier(0.7, 0, 0.3, 1)",
      };
    case "split": {
      const horizontal = d === "left" || d === "right";
      return { incoming: [{ clipPath: horizontal ? "inset(0% 50% 0% 50%)" : "inset(50% 0% 50% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)" }], outgoing: null, band: null, duration, easing };
    }
    case "zoom":
      return {
        incoming: [{ opacity: 0, transform: "scale(0.6)" }, { opacity: 1, transform: "scale(1)" }],
        outgoing: [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.2)" }],
        band: null,
        duration,
        easing,
      };
    case "lift":
      return {
        incoming: [{ opacity: 0, transform: "translate(0%, 8%)" }, { opacity: 1, transform: "translate(0%, 0%)" }],
        outgoing: [{ opacity: 1, transform: "translate(0%, 0%)" }, { opacity: 0, transform: "translate(0%, -4%)" }],
        band: null,
        duration,
        easing,
      };
    case "rotate-reveal":
      return { incoming: [{ opacity: 0, transform: "rotate(-12deg) scale(0.7)" }, { opacity: 1, transform: "rotate(0deg) scale(1)" }], outgoing: null, band: null, duration, easing };
    case "color-wipe": {
      // Band sweeps in to cover the slide, the new page appears under it, then the band sweeps off.
      const leave = (() => {
        const [t0, r, b, l] = closedClip(opposite(d));
        return `inset(${t0}% ${r}% ${b}% ${l}%)`;
      })();
      return {
        incoming: [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 0.5 }, { opacity: 1, offset: 1 }],
        outgoing: null,
        band: [
          { clipPath: hiddenInset(d), offset: 0 },
          { clipPath: "inset(0% 0% 0% 0%)", offset: 0.5 },
          { clipPath: leave, offset: 1 },
        ],
        duration,
        easing: "ease-in-out",
      };
    }
    case "flow":
      return {
        incoming: [{ opacity: 0, transform: "scale(1.08)" }, { opacity: 1, transform: "scale(1)" }],
        outgoing: [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.92)" }],
        band: null,
        duration,
        easing,
      };
    case "stack":
      return {
        incoming: [{ transform: offscreen(d) }, { transform: "translate(0%, 0%)" }],
        outgoing: [{ transform: "scale(1)", opacity: 1 }, { transform: "scale(0.9)", opacity: 0.5 }],
        band: null,
        duration,
        easing,
      };
    default:
      return { incoming: still, outgoing: null, band: null, duration: 0, easing: "linear" };
  }
}

// ---------------------------------------------------------------- Match & Move

export interface MatchPair {
  /** Element id on the incoming page. */
  toId: string;
  /** Element id on the outgoing page. */
  fromId: string;
  /** Keyframes for the incoming element: from the outgoing element's place to its own (rest). */
  frames: [{ transform: string; opacity: number }, { transform: string; opacity: number }];
}

/** What makes two elements on neighbouring pages "the same" (id first, then type + name / content). */
function matchKey(el: EditorElement): string | null {
  if (el.name) return `${el.type}:n:${el.name}`;
  if (el.type === "text") return `text:${el.html.replace(/<[^>]*>/g, "").trim().slice(0, 120)}`;
  if (el.type === "svg") return `svg:${el.markup.length}:${el.markup.slice(0, 80)}`;
  if (el.type === "image") return `image:${el.src.slice(0, 120)}`;
  return null;
}

/**
 * Batch 11: elements present on both pages (same id, or same type + name /
 * text / artwork), each used once, with keyframes that move the incoming
 * element from the outgoing element's box to its own. The last frame is the
 * incoming element's resting style.
 */
export function matchMovePairs(from: Page, to: Page): MatchPair[] {
  const used = new Set<string>();
  const byId = new Map(from.elements.map((e) => [e.id, e]));
  const byKey = new Map<string, EditorElement[]>();
  for (const e of from.elements) {
    const k = matchKey(e);
    if (k) byKey.set(k, [...(byKey.get(k) ?? []), e]);
  }
  const out: MatchPair[] = [];
  for (const el of to.elements) {
    let src = byId.get(el.id);
    if (src && (src.type !== el.type || used.has(src.id))) src = undefined;
    if (!src) {
      const k = matchKey(el);
      src = k ? byKey.get(k)?.find((c) => !used.has(c.id)) : undefined;
    }
    if (!src) continue;
    used.add(src.id);
    const dx = src.x + src.width / 2 - (el.x + el.width / 2);
    const dy = src.y + src.height / 2 - (el.y + el.height / 2);
    const sx = src.width / Math.max(1, el.width);
    const sy = src.height / Math.max(1, el.height);
    const rest = restFrame(el);
    // `rotate(R) translate(t)` moves by R·t in page space: express the page offset in the rotated frame.
    const rad = ((src.rotation ?? 0) * Math.PI) / 180;
    const tx = dx * Math.cos(rad) + dy * Math.sin(rad);
    const ty = -dx * Math.sin(rad) + dy * Math.cos(rad);
    out.push({
      toId: el.id,
      fromId: src.id,
      frames: [
        { transform: `rotate(${r2(src.rotation ?? 0)}deg) translate(${r2(tx)}px, ${r2(ty)}px) scale(${r2(sx)}, ${r2(sy)})`, opacity: r2(src.opacity ?? 1) },
        { transform: rest.transform, opacity: rest.opacity },
      ],
    });
  }
  return out;
}
