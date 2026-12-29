import { z } from "./zod";

/**
 * Document schema v1: Document -> Pages[] -> Elements[].
 * All geometry is in logical page units (top-left origin). Rotation is in
 * degrees about the element centre. Array order of `elements` is z-order
 * (index 0 is the bottom layer).
 *
 * Batch 2, 3, 4A, 4B, 4C and 4D added fields and element types without bumping
 * the version: every new field is optional or has a default, so documents
 * written by M1 still parse and gain the defaults on load.
 */

export const SCHEMA_VERSION = 1 as const;

const id = z.string().min(1);
const color = z.string().max(64);
const pct = z.number().min(0).max(100);

/**
 * Element shadow (batch 4A parity §3). Slider values mirror the Shadows panel
 * (0..100); lib/shadow.ts turns them into px relative to the element size.
 * Each kind reads a subset: drop = blur/angle/distance, glow/outline = size,
 * curved = size/blur. `intensity` is the shadow opacity in percent.
 */
export const ShadowKind = z.enum(["none", "glow", "drop", "outline", "curved"]);
export const ElementShadowSchema = z.object({
  kind: ShadowKind.default("none"),
  size: pct.default(50),
  blur: pct.default(20),
  angle: pct.default(62),
  distance: pct.default(50),
  intensity: pct.default(50),
  color: color.default("#000000"),
});
export const NO_SHADOW = { kind: "none", size: 50, blur: 20, angle: 62, distance: 50, intensity: 50, color: "#000000" } as const;

/**
 * Element animation (batch 4C parity §1). Optional on every element: missing
 * means "not animated", so pre-4C documents parse unchanged. Played only by
 * the slide player (Present, /view, Play page); static renders and exports
 * never read it and always show the resting state.
 */
export const AnimationKind = z.enum([
  "none",
  "rise",
  "pan",
  "fade",
  "pop",
  "wipe",
  "blur",
  "breathe",
  "baseline",
  "drift",
  "tumble",
  "typewriter",
  "ascend",
  // Batch 11 (additive): dynamic enters, text, photo, emphasis (loop) and dedicated exits.
  "tectonic",
  "neon",
  "scrapbook",
  "stomp",
  "block",
  "skate",
  "flip",
  "zoom-in",
  "zoom-out",
  "bounce",
  "elastic",
  "swing",
  "drop",
  "reveal",
  "skew-slide",
  "curtain",
  "shift",
  "merge",
  "burst",
  "roll",
  "clarify",
  "word-cascade",
  "photo-rise",
  "photo-pan",
  "photo-zoom",
  "ken-burns",
  "drift-zoom",
  "pulse",
  "heartbeat",
  "float",
  "wiggle",
  "jiggle",
  "shake",
  "spin",
  "flash",
  "glow-breathe",
  "fade-out",
  "sink-out",
  "slide-out",
  "pop-out",
  "zoom-out-exit",
  "blur-out",
]);
/** Batch 11 (additive): "emphasis" plays after the page's entrances (and may loop in Present). */
export const AnimationTrigger = z.enum(["both", "enter", "exit", "emphasis"]);
export const MotionDirection = z.enum(["up", "down", "left", "right"]);
/** Animation speed bounds (seconds); unchanged since Batch 4C. */
export const ANIMATION_SPEED_MIN = 0.25;
export const ANIMATION_SPEED_MAX = 2.5;
export const AnimationEasing = z.enum(["smooth", "snappy", "bouncy", "linear"]);
export const AnimationTextMode = z.enum(["element", "line", "word", "character"]);
export const ElementAnimationSchema = z.object({
  kind: AnimationKind.default("none"),
  trigger: AnimationTrigger.default("both"),
  /** Seconds for one element's entrance (or exit). */
  speed: z.number().min(ANIMATION_SPEED_MIN).max(ANIMATION_SPEED_MAX).default(0.8),
  direction: MotionDirection.default("up"),
  /** Extra seconds before this element starts. */
  delay: z.number().min(0).max(5).default(0),
  /** Play order on the page (ascending; ties use layer order). */
  order: z.number().int().min(0).max(99).default(0),
  /** Exit keeps moving the same way instead of retracing the entrance. */
  reverseExit: z.boolean().default(false),
  // Batch 11 (optional, additive): strength of the motion (1 = full), easing curve, text unit, looping emphasis.
  intensity: z.number().min(0).max(1).optional(),
  easing: AnimationEasing.optional(),
  textMode: AnimationTextMode.optional(),
  loop: z.boolean().optional(),
});

const BaseElement = z.object({
  id,
  name: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().min(1),
  height: z.number().min(1),
  rotation: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
  locked: z.boolean().default(false),
  /** Batch 27 (optional; missing = shown): false hides the layer on the canvas, in the viewer and in every export. */
  visible: z.boolean().optional(),
  lockAspect: z.boolean().default(false),
  shadow: ElementShadowSchema.default({ ...NO_SHADOW }),
  // Batch 4C (optional)
  animation: ElementAnimationSchema.optional(),
  // Batch 5B (optional): alternative text for screen readers / PPTX, and a link opened from view-only links.
  alt: z.string().max(1000).optional(),
  link: z
    .string()
    .max(2048)
    .regex(/^(https?:\/\/|mailto:|tel:)/i)
    .optional(),
});

// ---------------------------------------------------------------- text

/**
 * One style effect per text element (parity spec §2.3). Percent-style
 * parameters mirror the side panel sliders; renderers turn them into px
 * relative to the font size. `opacity` is what the observed UI labels
 * "Transparency" (100 = solid).
 */
export const TextEffectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({
    kind: z.literal("shadow"),
    direction: z.number().min(-180).max(180).default(-45),
    offset: pct.default(20),
    blur: pct.default(10),
    opacity: pct.default(30),
    color: color.default("#000000"),
  }),
  z.object({ kind: z.literal("lift"), intensity: pct.default(40) }),
  z.object({
    kind: z.literal("echo"),
    direction: z.number().min(-180).max(180).default(-45),
    offset: pct.default(30),
    color: color.optional(),
  }),
  z.object({ kind: z.literal("outline"), thickness: z.number().min(0).max(200).default(50), color: color.default("#bfbfbf") }),
  z.object({
    kind: z.literal("background"),
    roundness: pct.default(50),
    spread: pct.default(50),
    opacity: pct.default(100),
    color: color.default("#ffed00"),
  }),
  z.object({
    kind: z.literal("splice"),
    thickness: pct.default(50),
    offset: pct.default(30),
    direction: z.number().min(-180).max(180).default(-45),
    color: color.default("#ffd60a"),
  }),
  z.object({ kind: z.literal("hollow"), thickness: pct.default(50) }),
  z.object({ kind: z.literal("neon"), intensity: pct.default(50) }),
  z.object({ kind: z.literal("glitch"), offset: pct.default(30), palette: z.enum(["cyan-magenta", "blue-red"]).default("cyan-magenta") }),
]);

export const TextElementSchema = BaseElement.extend({
  type: z.literal("text"),
  html: z.string(),
  fontFamily: z.string().default("Inter, system-ui, sans-serif"),
  fontSize: z.number().min(1).default(48),
  fontWeight: z.number().min(100).max(900).default(400),
  italic: z.boolean().default(false),
  underline: z.boolean().default(false),
  strike: z.boolean().default(false),
  uppercase: z.boolean().default(false),
  color: color.default("#111827"),
  align: z.enum(["left", "center", "right", "justify"]).default("left"),
  lineHeight: z.number().min(0.5).max(4).default(1.3),
  /** px, positive or negative. */
  letterSpacing: z.number().default(0),
  listType: z.enum(["none", "bullet", "number"]).default("none"),
  effect: TextEffectSchema.default({ kind: "none" }),
  /** -100..100; 0 = straight text. Stacks with `effect`. */
  curve: z.number().min(-100).max(100).default(0),
});

// ---------------------------------------------------------------- shapes

export const ShapeKind = z.enum([
  "rect",
  "ellipse",
  "line",
  "arrow",
  "triangle",
  "diamond",
  "polygon",
  "star",
  "speechBubble",
  "divider",
  // Batch 6S: a procedural library shape (geometry from lib/shapeLibrary by `preset`).
  "custom",
]);

export const GradientSchema = z.object({
  type: z.enum(["linear", "radial"]),
  /** Degrees, 0 = left to right, 90 = top to bottom (linear only). */
  angle: z.number().default(90),
  stops: z
    .array(z.object({ offset: z.number().min(0).max(1), color }))
    .min(2)
    .max(8),
});

/**
 * Line ends. arrow / circle / square / diamond are the filled originals;
 * Batch 6S adds open-arrow, bar and the hollow circle / square.
 */
export const LineCap = z.enum(["none", "arrow", "circle", "square", "diamond", "open-arrow", "bar", "circle-hollow", "square-hollow"]);

/** Batch 6S: text typed inside a shape (or a line's label badge). */
export const ShapeTextSchema = z.object({
  html: z.string().max(20000),
  fontFamily: z.string().default("Inter, system-ui, sans-serif"),
  fontSize: z.number().min(1).max(1000).default(32),
  fontWeight: z.number().min(100).max(900).default(400),
  italic: z.boolean().default(false),
  underline: z.boolean().default(false),
  color: color.default("#111827"),
  align: z.enum(["left", "center", "right"]).default("center"),
  valign: z.enum(["top", "middle", "bottom"]).default("middle"),
});

/** Batch 6S: line endpoints as fractions of the element box (absent = left-middle to right-middle). */
export const LineEndpointsSchema = z.object({
  x1: z.number().min(0).max(1),
  y1: z.number().min(0).max(1),
  x2: z.number().min(0).max(1),
  y2: z.number().min(0).max(1),
});

export const ShapeElementSchema = BaseElement.extend({
  type: z.literal("shape"),
  shape: ShapeKind,
  fill: color.default("#6366f1"),
  /** When set, replaces the solid fill. */
  gradient: GradientSchema.optional(),
  stroke: color.default("transparent"),
  strokeWidth: z.number().min(0).default(0),
  /** "dashed" is the original dash; Batch 6S adds the border popover's long / short dash. */
  strokeDash: z.enum(["solid", "dashed", "dotted", "long-dash", "short-dash"]).default("solid"),
  cornerRadius: z.number().min(0).default(0),
  /** polygon */
  sides: z.number().int().min(3).max(12).default(6),
  /** star */
  points: z.number().int().min(3).max(24).default(5),
  innerRatio: z.number().min(0.1).max(0.95).default(0.5),
  /** line */
  startCap: LineCap.default("none"),
  endCap: LineCap.default("none"),
  // Batch 6S (all optional, additive)
  /** Library geometry id for `shape: "custom"`. */
  preset: z.string().max(64).optional(),
  /** Corner rounding 0–100 % for polygons, stars and library shapes (rects keep cornerRadius px). */
  rounding: z.number().min(0).max(100).optional(),
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  text: ShapeTextSchema.optional(),
  lineType: z.enum(["straight", "elbow", "curved"]).optional(),
  endpoints: LineEndpointsSchema.optional(),
});

// ---------------------------------------------------------------- images

/**
 * Non-destructive colour adjustments (parity spec §2.2). Rendered as one CSS
 * `filter` string (lib/imageFilters.ts) that is also valid for canvas export.
 */
export const ImageAdjustSchema = z.object({
  brightness: z.number().min(-100).max(100).default(0),
  contrast: z.number().min(-100).max(100).default(0),
  saturation: z.number().min(-100).max(100).default(0),
  hue: z.number().min(-180).max(180).default(0),
  blur: z.number().min(0).max(100).default(0),
  grayscale: z.number().min(0).max(100).default(0),
  sepia: z.number().min(0).max(100).default(0),
});

/**
 * Batch 4F: duotone (optional, non-destructive). The image's luminance is
 * mapped from `shadow` (dark) to `highlight` (light) and blended with the
 * original by `intensity` (lib/duotone.ts).
 */
export const DuotoneSchema = z.object({
  highlight: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  shadow: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  intensity: pct.default(100),
  /** Preset id, or "custom" when picked by hand. */
  preset: z.string().max(32).default("custom"),
});

/** Visible window of the source image, normalized to 0..1 (default: whole image). */
export const CropSchema = z.object({
  x: z.number().min(0).max(1).default(0),
  y: z.number().min(0).max(1).default(0),
  width: z.number().min(0.001).max(1).default(1),
  height: z.number().min(0.001).max(1).default(1),
});

/**
 * Attribution for stock media (batch 4D §2). Optional on images and image
 * fills (frames, grid slots); plain text, rendered as text, never HTML.
 */
export const MediaCreditSchema = z.object({
  /** "openverse" | "iconify" | "curated" … (informational). */
  provider: z.string().max(40),
  title: z.string().max(300).default(""),
  creator: z.string().max(200).default(""),
  /** Licence name, e.g. "CC BY 2.0". */
  license: z.string().max(80).default(""),
  licenseUrl: z.string().max(500).optional(),
  /** Page that credits the work (landing page). */
  sourceUrl: z.string().max(1000).optional(),
});

export const BorderStyle = z.enum(["solid", "long-dash", "short-dash", "dots"]);

/**
 * Batch 31: the Adjust panel's pixel settings (all optional; legacy designs have none). Brightness /
 * Contrast / Saturation of the "All" area stay in `adjust` (CSS); everything else, and every
 * Foreground / Background setting, is baked into `src` (lossless PNG) from the untouched `base`.
 */
const adj100 = z.number().min(-100).max(100).optional();
export const ColorEditSchema = z.object({
  targetHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  targetHue: z.number().min(0).max(360),
  hue: z.number().min(-100).max(100),
  saturation: z.number().min(-100).max(100),
  lightness: z.number().min(-100).max(100),
});
export const AdjustParamsSchema = z.object({
  temperature: adj100,
  tint: adj100,
  brightness: adj100,
  contrast: adj100,
  highlights: adj100,
  shadows: adj100,
  whites: adj100,
  blacks: adj100,
  vibrance: adj100,
  saturation: adj100,
  invert: z.boolean().optional(),
  colorEdits: z.array(ColorEditSchema).max(5).optional(),
  sharpness: z.number().min(0).max(100).optional(),
  clarity: adj100,
  vignette: z.number().min(0).max(100).optional(),
});
export const ImageAdjustmentsSchema = z.object({
  /** The unadjusted source every re-adjustment starts from (no generational loss). */
  base: z.string().min(1),
  baseWidth: z.number().min(1).optional(),
  baseHeight: z.number().min(1).optional(),
  /** Fingerprint of the baked `src`; when `src` changes elsewhere (another tool), the settings are stale. */
  sig: z.string().max(64),
  /** Last selected area tab. */
  area: z.enum(["all", "background", "foreground"]).optional(),
  all: AdjustParamsSchema.optional(),
  foreground: AdjustParamsSchema.optional(),
  background: AdjustParamsSchema.optional(),
});

export const ImageElementSchema = BaseElement.extend({
  type: z.literal("image"),
  src: z.string().min(1),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  cornerRadius: z.number().min(0).default(0),
  // Batch 3 (all defaulted)
  naturalWidth: z.number().min(1).optional(),
  naturalHeight: z.number().min(1).optional(),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  crop: CropSchema.default({ x: 0, y: 0, width: 1, height: 1 }),
  adjust: ImageAdjustSchema.default({ brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 }),
  /** Preset id last applied ("none" when adjusted by hand or reset). */
  filter: z.string().max(32).default("none"),
  borderWidth: z.number().min(0).max(1000).default(0),
  borderColor: color.default("#111827"),
  borderStyle: BorderStyle.default("solid"),
  // Batch 4D (optional)
  credit: MediaCreditSchema.optional(),
  // Batch 4F (optional): strength of the filter preset (100 when absent) and duotone
  filterIntensity: pct.optional(),
  duotone: DuotoneSchema.optional(),
  // Batch 6P (optional): BG Remover keeps the source it replaced, for "Restore original".
  originalSrc: z.string().min(1).optional(),
  bgRemoved: z.boolean().optional(),
  // Batch 31 (optional): pixel adjustments + their unadjusted base.
  adjustments: ImageAdjustmentsSchema.optional(),
});

// ---------------------------------------------------------------- frames

export const FrameMask = z.enum(["circle", "rounded", "arch", "hexagon", "star", "polaroid", "laptop", "phone", "custom"]);

/**
 * Batch 11: path data for custom frame silhouettes / mockup chrome, normalized to a 0..100 box.
 * Only absolute/relative path commands and numbers (no exponents, no other characters).
 */
export const NormPathSchema = z
  .string()
  .min(3)
  .max(40_000)
  .regex(/^[MLHVCSQTAZmlhvcsqtaz0-9.,\s-]+$/);
export const FrameChromeSchema = z.object({
  /** Photo hole, 0..100 of the element box. */
  hole: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), w: z.number().min(0.1).max(100), h: z.number().min(0.1).max(100) }),
  under: z.array(z.object({ d: NormPathSchema, fill: color, opacity: z.number().min(0).max(1).optional() })).max(16).default([]),
  over: z.array(z.object({ d: NormPathSchema, fill: color, opacity: z.number().min(0).max(1).optional() })).max(16).default([]),
});

/** An image placed inside a frame's mask: cover-fitted, then zoomed and panned. */
export const ImageFillSchema = z.object({
  src: z.string().min(1),
  naturalWidth: z.number().min(1),
  naturalHeight: z.number().min(1),
  /** 1 = cover the hole exactly. */
  scale: z.number().min(1).max(5).default(1),
  /** Focal point of the overflow, 0..1 (0.5 = centred). */
  focusX: z.number().min(0).max(1).default(0.5),
  focusY: z.number().min(0).max(1).default(0.5),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  adjust: ImageAdjustSchema.default({ brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 }),
  filter: z.string().max(32).default("none"),
  // Batch 4D (optional)
  credit: MediaCreditSchema.optional(),
  // Batch 4F (optional)
  filterIntensity: pct.optional(),
  duotone: DuotoneSchema.optional(),
});

export const FrameElementSchema = BaseElement.extend({
  type: z.literal("frame"),
  mask: FrameMask,
  /** Empty frames show a placeholder until an image is dropped in. */
  image: ImageFillSchema.optional(),
  /** Placeholder tint for empty frames. */
  placeholder: color.default("#d4d4d8"),
  /** Device body / polaroid paper colour. */
  chrome: color.default("#111827"),
  // Batch 11 (optional, additive): catalogue silhouettes and mockups store their own geometry,
  // so rendering and export never depend on the lazily loaded catalogue.
  frameShapeId: z.string().max(80).optional(),
  frameCategory: z.string().max(40).optional(),
  /** mask "custom": the clip silhouette (0..100 box). */
  framePath: NormPathSchema.optional(),
  /** mask "custom" mockups: device / print chrome around the photo hole. */
  frameChrome: FrameChromeSchema.optional(),
  mockupId: z.string().max(80).optional(),
  frameStrokeColor: color.optional(),
  frameStrokeWidth: z.number().min(0).max(40).optional(),
  frameShadow: z.boolean().optional(),
});

/** Inline SVG graphic (icons, vector logos). `markup` is DOMPurify-sanitized. */
export const SvgElementSchema = BaseElement.extend({
  type: z.literal("svg"),
  markup: z.string().min(1).max(500_000),
  /** Tint applied as `color` (icons draw with currentColor). */
  color: color.default("#111827"),
  /** Overrides the root stroke width when > 0 (line icons). */
  strokeWidth: z.number().min(0).max(16).default(0),
  recolor: z.boolean().default(true),
  /**
   * Batch 4E-1: multi-colour tint. `colors[i]` replaces the i-th distinct hex
   * colour of the markup (lib/svgPalette); invalid entries keep the original.
   * Absent on older documents and single-colour icons.
   */
  colors: z.array(color).max(16).optional(),
  /** Batch 6B (optional, additive): mirror the artwork (baked into the rendered markup). */
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  /** Batch 11 (optional, additive): a procedural 3D graphic: palette slots 0..2 are its light / base / dark material (one-click tint). */
  material3d: z.boolean().optional(),
});

/**
 * Freehand stroke. `points` are flattened x,y pairs in the element's local
 * space at creation (`baseWidth` x `baseHeight`); resizing scales the view box.
 */
export const PathElementSchema = BaseElement.extend({
  type: z.literal("path"),
  points: z.array(z.number()).min(4).max(40_000),
  baseWidth: z.number().min(1),
  baseHeight: z.number().min(1),
  brush: z.enum(["pen", "marker", "highlighter"]).default("pen"),
  stroke: color.default("#0571d3"),
  strokeWidth: z.number().min(0.5).max(400).default(4),
  strokeOpacity: z.number().min(0).max(1).default(1),
});

// ---------------------------------------------------------------- tables (batch 4B §1)

export const TableBorderStyle = z.enum(["none", "solid", "long-dash", "short-dash", "dots"]);
export const TableEdgeSchema = z.object({
  /** Border weight 0..10 (design px). */
  width: z.number().min(0).max(10).default(2),
  color: color.default("#111827"),
  style: TableBorderStyle.default("solid"),
});
const EDGE = { width: 2, color: "#111827", style: "solid" } as const;
export const TableBordersSchema = z.object({
  top: TableEdgeSchema.default({ ...EDGE }),
  bottom: TableEdgeSchema.default({ ...EDGE }),
  left: TableEdgeSchema.default({ ...EDGE }),
  right: TableEdgeSchema.default({ ...EDGE }),
  innerH: TableEdgeSchema.default({ ...EDGE }),
  innerV: TableEdgeSchema.default({ ...EDGE }),
});
/** Batch 10: display formats for Sheet cells (the stored text / formula never changes). */
export const NumberFormatSchema = z.enum(["plain", "number", "integer", "percent", "currency_inr", "currency_usd", "date", "compact"]);
/** One cell: plain text (rendered as text nodes, never HTML) plus optional overrides. */
export const TableCellSchema = z.object({
  text: z.string().max(5000).default(""),
  fill: color.default("transparent"),
  color: color.optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  // Batch 10 (additive): per-cell type and layout overrides, and the Sheet display format.
  fontFamily: z.string().max(200).optional(),
  fontSize: z.number().min(4).max(400).optional(),
  valign: z.enum(["top", "middle", "bottom"]).optional(),
  format: NumberFormatSchema.optional(),
});
export const TableMergeSchema = z.object({
  r: z.number().int().min(0),
  c: z.number().int().min(0),
  rs: z.number().int().min(1),
  cs: z.number().int().min(1),
});
/** Schema bounds (Batch 10 raised them additively for Sheets; tables still cap at 50 × 20 in lib/table). */
export const TABLE_MAX_ROWS = 100;
export const TABLE_MAX_COLS = 26;
export const TableElementSchema = BaseElement.extend({
  type: z.literal("table"),
  /** rows × cols; every row has the same length. */
  cells: z.array(z.array(TableCellSchema).min(1).max(TABLE_MAX_COLS)).min(1).max(TABLE_MAX_ROWS),
  /** Fractions of the element width / height (each sums to 1). */
  colWidths: z.array(z.number().positive()).min(1).max(TABLE_MAX_COLS),
  rowHeights: z.array(z.number().positive()).min(1).max(TABLE_MAX_ROWS),
  merges: z.array(TableMergeSchema).max(600).default([]),
  borders: TableBordersSchema.default({ top: { ...EDGE }, bottom: { ...EDGE }, left: { ...EDGE }, right: { ...EDGE }, innerH: { ...EDGE }, innerV: { ...EDGE } }),
  /** Cell padding in px (Spacing). */
  padding: z.number().min(0).max(40).default(10),
  fontFamily: z.string().default("Inter, system-ui, sans-serif"),
  fontSize: z.number().min(4).max(400).default(18),
  color: color.default("#111827"),
  align: z.enum(["left", "center", "right"]).default("left"),
  valign: z.enum(["top", "middle", "bottom"]).default("middle"),
  /** Batch 10 (additive): row styling toggles (the toggles restyle cells; these remember their state). */
  headerRow: z.boolean().optional(),
  totalRow: z.boolean().optional(),
  zebraColor: color.optional(),
  /** Batch 10 (additive): present = this table is a Sheet (cells starting with "=" are formulas, evaluated at render / export time). */
  sheet: z
    .object({
      showHeaders: z.boolean().default(false),
      frozenHeader: z.boolean().default(true),
      theme: z.string().max(40).optional(),
    })
    .optional(),
});

// ---------------------------------------------------------------- forms (batch 10)

export const FORM_FIELD_TYPES = ["heading", "short_text", "long_text", "email", "phone", "dropdown", "radio", "checkbox", "date", "rating_stars", "scale_1_10"] as const;
export const FormFieldTypeSchema = z.enum(FORM_FIELD_TYPES);
export const FormFieldSchema = z.object({
  id,
  type: FormFieldTypeSchema,
  label: z.string().max(300).default(""),
  placeholder: z.string().max(200).optional(),
  helper: z.string().max(300).optional(),
  required: z.boolean().default(false),
  options: z.array(z.string().max(120)).max(20).default([]),
  maxRating: z.number().int().min(3).max(10).default(5),
  width: z.enum(["full", "half"]).default("full"),
});
/** A visual / printable form (no submission backend: it exports its schema as JSON). */
export const FormElementSchema = BaseElement.extend({
  type: z.literal("form"),
  title: z.string().max(200).default(""),
  subtitle: z.string().max(400).default(""),
  layout: z.enum(["single", "two-col", "compact"]).default("single"),
  accentColor: color.default("#7c3aed"),
  surfaceColor: color.default("#ffffff"),
  textColor: color.default("#111827"),
  borderRadius: z.number().min(0).max(48).default(16),
  spacing: z.number().min(4).max(48).default(16),
  submitLabel: z.string().max(60).default("Submit"),
  showNumbers: z.boolean().default(false),
  printLines: z.boolean().default(true),
  fontFamily: z.string().max(200).default("Inter, system-ui, sans-serif"),
  fields: z.array(FormFieldSchema).max(40).default([]),
});

// ---------------------------------------------------------------- photo grids (batch 4B §2)

export const GridRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0.001).max(1),
  h: z.number().min(0.001).max(1),
  /** Batch 11 (optional): angled / diagonal slot outline, points normalized to the element box (inside the rect). */
  poly: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).min(3).max(12).optional(),
});
export const GridElementSchema = BaseElement.extend({
  type: z.literal("grid"),
  layout: z.string().max(40).default("custom"),
  /** Slot rectangles normalized to the element box. */
  cells: z.array(GridRectSchema).min(1).max(12),
  /** One entry per cell; null = empty slot. */
  slots: z.array(ImageFillSchema.nullable()).max(12).default([]),
  /** Spacing between slots in px (outer edge stays flush). */
  gap: z.number().min(0).max(100).default(8),
  cornerRadius: z.number().min(0).max(100).default(0),
  /** Empty-slot fill. */
  slotColor: color.default("#e4e4e7"),
  // Batch 11 (optional, additive): outer padding and the colour shown in the gaps / padding.
  padding: z.number().min(0).max(100).optional(),
  gapColor: color.optional(),
});

// ---------------------------------------------------------------- charts (batch 4B §3)

/**
 * Chart types. Batch 4B shipped the first seven; the rest are additive
 * (Canva-style categories). Variants such as pill bars, smooth or dashed
 * lines and exploded pies are style fields, not types.
 */
export const ChartType = z.enum([
  "bar",
  "bar-horizontal",
  "bar-stacked",
  "line",
  "area",
  "pie",
  "donut",
  "bar-horizontal-stacked",
  "area-stacked",
  "semi-donut",
  "scatter",
  "bubble",
  "treemap",
  "packed-circles",
  "progress-ring",
  "radial-progress",
  "progress-bar",
  "histogram",
  "funnel",
  "radar",
  // Batch 11 (additive)
  "bar-100",
  "lollipop",
  "line-step",
  "combo",
  "polar",
  "donut-nested",
  "gauge",
  "pictogram",
  "waterfall",
  "slope",
  "heatmap",
  "kpi",
  "stat-row",
  "bullet",
  "timeline",
  "split-share",
]);
export const ChartNumberFormat = z.enum(["plain", "percent", "currency_inr", "currency_usd", "compact"]);
export const ChartSeriesSchema = z.object({
  name: z.string().max(120).default("Series"),
  color: color.default("#4a7ff7"),
});
export const ChartRowSchema = z.object({
  label: z.string().max(120).default(""),
  values: z.array(z.number().finite().nullable()).max(8),
  /** Slice colour for pie / donut (falls back to the palette). */
  color: color.optional(),
});
export const ChartDataSchema = z.object({
  labelHeader: z.string().max(120).default("Label"),
  series: z.array(ChartSeriesSchema).min(1).max(8),
  rows: z.array(ChartRowSchema).max(50),
});
export const ChartElementSchema = BaseElement.extend({
  type: z.literal("chart"),
  chartType: ChartType.default("bar"),
  data: ChartDataSchema,
  title: z.string().max(200).default(""),
  legend: z.boolean().default(false),
  dataLabels: z.boolean().default(false),
  gridlines: z.boolean().default(true),
  xLabels: z.boolean().default(true),
  yLabels: z.boolean().default(true),
  /** Bar corner rounding 0..100 (% of half the bar thickness). */
  rounded: z.number().min(0).max(100).default(0),
  /** Gap between bars, % of the band. */
  spacing: z.number().min(0).max(90).default(20),
  donutHole: z.number().min(30).max(90).default(60),
  smooth: z.boolean().default(false),
  /** Line / radar stroke pattern. */
  lineStyle: z.enum(["solid", "dashed", "dotted"]).default("solid"),
  /** Point markers on lines, areas and radar. */
  markers: z.boolean().default(true),
  /** Points (markers, scatter, bubbles): filled or outlined. */
  pointStyle: z.enum(["filled", "outlined"]).default("filled"),
  /** Last applied colour theme (informational; colours live in the data). */
  palette: z.string().max(40).default("classic"),
  /** Mark fill: flat colour, vertical gradient, or a light tint with a solid outline. */
  fillStyle: z.enum(["solid", "gradient", "tint"]).default("solid"),
  /** Pie / donut slice separation in px (exploded / segmented pies). */
  explode: z.number().min(0).max(40).default(0),
  /** Full-scale value for progress charts. */
  progressMax: z.number().positive().max(1e12).default(100),
  fontFamily: z.string().default("Inter, system-ui, sans-serif"),
  fontSize: z.number().min(6).max(120).default(16),
  textColor: color.default("#374151"),
  background: color.default("transparent"),
  // Batch 11 (optional, additive)
  subtitle: z.string().max(200).optional(),
  /** Overrides the legend's place when `legend` is on ("none" hides it). */
  legendPos: z.enum(["top", "bottom", "right", "none"]).optional(),
  numberFormat: ChartNumberFormat.optional(),
  /** Data labels show the value (default) or the share of the total. */
  dataLabelMode: z.enum(["value", "percent"]).optional(),
  /** Line / ring stroke width in px (0 = automatic). */
  strokeWidth: z.number().min(0).max(40).optional(),
  /** Donut / gauge / KPI centre text. */
  centerLabel: z.string().max(80).optional(),
});

export const ElementSchema = z.discriminatedUnion("type", [
  TextElementSchema,
  ShapeElementSchema,
  ImageElementSchema,
  SvgElementSchema,
  PathElementSchema,
  FrameElementSchema,
  TableElementSchema,
  GridElementSchema,
  ChartElementSchema,
  FormElementSchema,
]);

/** Ruler guide (batch 4A §1): a page-space line; axis "x" is vertical, "y" horizontal. */
export const RulerGuideSchema = z.object({
  id,
  axis: z.enum(["x", "y"]),
  pos: z.number(),
});

/** Plain-text comment body; rendered as text, never as HTML. */
const commentBody = z.string().min(1).max(5000);

export const CommentReplySchema = z.object({
  id,
  author: z.string().max(120).default("You"),
  body: commentBody,
  createdAt: z.string(),
});

/** Comment thread (batch 4A §6), optionally anchored to an element on the same page. */
export const CommentThreadSchema = z.object({
  id,
  elementId: z.string().optional(),
  author: z.string().max(120).default("You"),
  body: commentBody,
  createdAt: z.string(),
  resolved: z.boolean().default(false),
  replies: z.array(CommentReplySchema).default([]),
});

/** Page animation styles (batch 4C §2): featured presets, or one general kind for every element. */
export const PAGE_ANIMATION_PRESETS = [
  "simple",
  "sleek",
  "fun",
  "party",
  "corporate",
  "chill",
  // Batch 11 (additive): one-click page combinations.
  "editorial",
  "minimal",
  "dynamic",
  "photo-reel",
  "energetic",
  "luxury",
  "wedding-classic",
  "bold-promo",
  "tech-keynote",
  "playful",
  "documentary",
] as const;
export const PageAnimationStyle = z.enum([...PAGE_ANIMATION_PRESETS, "rise", "pan", "fade", "pop", "wipe", "blur", "breathe", "baseline", "drift", "tumble"]);
export const PageAnimationSchema = z.object({
  style: PageAnimationStyle,
  trigger: AnimationTrigger.default("both"),
});

/** Transition played when leaving this page for the next one (batch 4C §3). */
export const TransitionKind = z.enum([
  "none",
  "dissolve",
  "slide",
  "circle-wipe",
  "color-wipe",
  "line-wipe",
  "flow",
  "stack",
  // Batch 11 (additive)
  "push",
  "diagonal-wipe",
  "blinds",
  "split",
  "chop",
  "zoom",
  "rotate-reveal",
  "match-move",
  "lift",
]);
export const TRANSITION_MIN = 0.2;
/** Transition duration bounds (seconds); unchanged since Batch 4C. */
export const TRANSITION_MAX = 1.5;
export const PageTransitionSchema = z.object({
  kind: TransitionKind.default("none"),
  /** Seconds. */
  duration: z.number().min(TRANSITION_MIN).max(TRANSITION_MAX).default(0.5),
  direction: MotionDirection.default("left"),
  /** Colour Wipe band. */
  color: color.default("#7c3aed"),
});

export const PageSchema = z.object({
  id,
  title: z.string().default(""),
  background: color.default("#ffffff"),
  notes: z.string().default(""),
  elements: z.array(ElementSchema),
  // Batch 4A (defaulted)
  guides: z.array(RulerGuideSchema).max(500).default([]),
  comments: z.array(CommentThreadSchema).max(2000).default([]),
  // Batch 4C (optional: missing = none)
  animation: PageAnimationSchema.optional(),
  transition: PageTransitionSchema.optional(),
  /** Batch 27 (optional): a page's own size; missing = the document size (read through getPageSize). */
  width: z.number().min(16).max(10000).optional(),
  height: z.number().min(16).max(10000).optional(),
});

/** Batch 4E-2: largest uploaded font file (bytes) and how many a document may carry. */
export const CUSTOM_FONT_MAX_BYTES = 2 * 1024 * 1024;
export const CUSTOM_FONTS_MAX = 4;
/** Safe CSS family name: letters, digits, spaces and hyphens only (no quotes, no CSS syntax). */
export const CUSTOM_FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/;

/**
 * Batch 4E-2: a font the user uploaded, embedded in the document so every
 * export (SVG / PNG / JPG / PDF / GIF) and every viewer can render it offline.
 * The user must confirm they may use and embed it.
 */
export const CustomFontSchema = z.object({
  id,
  family: z.string().regex(CUSTOM_FONT_NAME),
  format: z.enum(["woff2", "woff", "truetype", "opentype"]),
  /** base64 data URL of the font file (re-sniffed before use). */
  src: z
    .string()
    .max(Math.ceil((CUSTOM_FONT_MAX_BYTES * 4) / 3) + 64)
    .regex(/^data:font\/(woff2|woff|ttf|otf);base64,[A-Za-z0-9+/]+={0,2}$/),
  weight: z.number().int().min(100).max(900).default(400),
  style: z.enum(["normal", "italic"]).default("normal"),
  licenseConfirmed: z.literal(true),
  fileName: z.string().max(200).optional(),
});

export const DocumentSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id,
  title: z.string(),
  size: z.object({
    width: z.number().min(16).max(10000),
    height: z.number().min(16).max(10000),
  }),
  pages: z.array(PageSchema).min(1),
  /** Batch 4E-2: uploaded fonts (optional; older documents have none). */
  fonts: z.array(CustomFontSchema).max(CUSTOM_FONTS_MAX).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type TextEffect = z.infer<typeof TextEffectSchema>;
export type TextEffectKind = TextEffect["kind"];
export type Gradient = z.infer<typeof GradientSchema>;
export type TextElement = z.infer<typeof TextElementSchema>;
export type ShapeElement = z.infer<typeof ShapeElementSchema>;
export type ShapeText = z.infer<typeof ShapeTextSchema>;
export type LineEndpoints = z.infer<typeof LineEndpointsSchema>;
export type ImageElement = z.infer<typeof ImageElementSchema>;
export type SvgElement = z.infer<typeof SvgElementSchema>;
export type PathElement = z.infer<typeof PathElementSchema>;
export type FrameElement = z.infer<typeof FrameElementSchema>;
export type TableElement = z.infer<typeof TableElementSchema>;
export type TableCell = z.infer<typeof TableCellSchema>;
export type TableEdge = z.infer<typeof TableEdgeSchema>;
export type TableBorders = z.infer<typeof TableBordersSchema>;
export type TableMerge = z.infer<typeof TableMergeSchema>;
export type NumberFormat = z.infer<typeof NumberFormatSchema>;
export type FormElement = z.infer<typeof FormElementSchema>;
export type FormField = z.infer<typeof FormFieldSchema>;
export type FormFieldType = z.infer<typeof FormFieldTypeSchema>;
export type GridElement = z.infer<typeof GridElementSchema>;
export type GridRect = z.infer<typeof GridRectSchema>;
export type ChartElement = z.infer<typeof ChartElementSchema>;
export type ChartTypeName = z.infer<typeof ChartType>;
export type ChartData = z.infer<typeof ChartDataSchema>;
export type FrameMaskKind = z.infer<typeof FrameMask>;
export type ImageFill = z.infer<typeof ImageFillSchema>;
export type ImageAdjust = z.infer<typeof ImageAdjustSchema>;
export type Duotone = z.infer<typeof DuotoneSchema>;
export type Crop = z.infer<typeof CropSchema>;
export type MediaCredit = z.infer<typeof MediaCreditSchema>;
export type EditorElement = z.infer<typeof ElementSchema>;
export type ElementShadow = z.infer<typeof ElementShadowSchema>;
export type ShadowKindName = z.infer<typeof ShadowKind>;
export type RulerGuide = z.infer<typeof RulerGuideSchema>;
export type CommentThread = z.infer<typeof CommentThreadSchema>;
export type CommentReply = z.infer<typeof CommentReplySchema>;
export type ElementType = EditorElement["type"];
export type ElementAnimation = z.infer<typeof ElementAnimationSchema>;
export type AnimationKindName = z.infer<typeof AnimationKind>;
export type AnimationTriggerName = z.infer<typeof AnimationTrigger>;
export type MotionDirectionName = z.infer<typeof MotionDirection>;
export type PageAnimation = z.infer<typeof PageAnimationSchema>;
export type PageAnimationStyleName = z.infer<typeof PageAnimationStyle>;
export type PageTransition = z.infer<typeof PageTransitionSchema>;
export type TransitionKindName = z.infer<typeof TransitionKind>;
export type AnimationEasingName = z.infer<typeof AnimationEasing>;
export type AnimationTextModeName = z.infer<typeof AnimationTextMode>;
export type ChartNumberFormatName = z.infer<typeof ChartNumberFormat>;
export type FrameChrome = z.infer<typeof FrameChromeSchema>;
export type Page = z.infer<typeof PageSchema>;
export type EditorDocument = z.infer<typeof DocumentSchema>;

/** Fill a partially specified effect with its defaults. */
export function makeEffect(kind: TextEffectKind, partial: Record<string, unknown> = {}): TextEffect {
  return TextEffectSchema.parse({ ...partial, kind });
}

// ---------------------------------------------------------------- Batch 27: per-page size

/**
 * The size a page renders, exports and presents at: its own width / height
 * when set, else the document size. Older documents (no per-page size) resolve
 * to doc.size exactly as before.
 */
export function getPageSize(doc: Pick<EditorDocument, "size">, page: Pick<Page, "width" | "height"> | undefined | null): { width: number; height: number } {
  return { width: page?.width ?? doc.size.width, height: page?.height ?? doc.size.height };
}

/** Whether an element is drawn (Batch 27 Layers: visible === false hides it). */
export const isElementVisible = (el: { visible?: boolean }) => el.visible !== false;
