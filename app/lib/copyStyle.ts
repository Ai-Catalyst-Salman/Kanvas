import type { ChartElement, EditorElement, ElementType, FrameElement, GridElement, ImageElement, PathElement, ShapeElement, ShapeText, SvgElement, TableElement, TextElement } from "./schema";
import { isLineLike, lineCaps, roundingPatch, roundingPct } from "./shapes";
import { defaultShapeText } from "./shapeStyle";
import { hasColorOverrides } from "./svgPalette";

/**
 * Copy style / format painter (batch 4A parity §7). A style is a snapshot of
 * the source's visual properties; applying it to a target copies what the
 * target type understands and maps the primary colour across types.
 */
export interface CopiedStyle {
  sourceType: ElementType;
  opacity: number;
  shadow: EditorElement["shadow"];
  /** Text colour / shape fill / graphic tint / drawing stroke. */
  primaryColor?: string;
  text?: Pick<TextElement, "fontFamily" | "fontSize" | "fontWeight" | "italic" | "underline" | "strike" | "uppercase" | "color" | "align" | "lineHeight" | "letterSpacing" | "effect">;
  /**
   * Batch 6S: closed shapes also carry rounding (as %) and their text style;
   * lines carry weight, dash, caps and type.
   */
  shape?: Pick<ShapeElement, "fill" | "gradient" | "stroke" | "strokeWidth" | "strokeDash" | "cornerRadius"> & {
    line?: boolean;
    roundingPct?: number;
    textStyle?: Omit<ShapeText, "html">;
    startCap?: ShapeElement["startCap"];
    endCap?: ShapeElement["endCap"];
    lineType?: ShapeElement["lineType"];
  };
  image?: Pick<ImageElement, "adjust" | "filter"> & Partial<Pick<ImageElement, "filterIntensity" | "duotone" | "borderWidth" | "borderColor" | "borderStyle" | "cornerRadius">>;
  /** Batch 6B: graphics also carry their colour-slot overrides, flip and animation. */
  svg?: Pick<SvgElement, "color" | "strokeWidth"> & Partial<Pick<SvgElement, "colors" | "flipX" | "flipY" | "animation">>;
  path?: Pick<PathElement, "stroke" | "strokeWidth" | "strokeOpacity">;
  table?: Pick<TableElement, "borders" | "padding" | "fontFamily" | "fontSize" | "color" | "align" | "valign">;
  grid?: Pick<GridElement, "gap" | "cornerRadius" | "slotColor">;
  chart?: Pick<ChartElement, "legend" | "dataLabels" | "gridlines" | "xLabels" | "yLabels" | "rounded" | "spacing" | "donutHole" | "smooth" | "lineStyle" | "markers" | "pointStyle" | "fillStyle" | "explode" | "palette" | "fontFamily" | "fontSize" | "textColor" | "background"> & { colors: string[] };
}

const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

function primaryColorOf(el: EditorElement): string | undefined {
  switch (el.type) {
    case "text":
      return el.color;
    case "shape":
      return el.gradient ? el.gradient.stops[0]?.color : el.fill !== "transparent" ? el.fill : el.stroke;
    case "svg":
      return el.recolor ? el.color : undefined;
    case "path":
      return el.stroke;
    case "table":
      return el.color;
    case "chart":
      return el.data.series[0]?.color;
    case "frame":
    case "image":
    case "grid":
      return undefined;
  }
}

export function extractStyle(el: EditorElement): CopiedStyle {
  const style: CopiedStyle = { sourceType: el.type, opacity: el.opacity, shadow: clone(el.shadow), primaryColor: primaryColorOf(el) };
  switch (el.type) {
    case "text":
      style.text = {
        fontFamily: el.fontFamily,
        fontSize: el.fontSize,
        fontWeight: el.fontWeight,
        italic: el.italic,
        underline: el.underline,
        strike: el.strike,
        uppercase: el.uppercase,
        color: el.color,
        align: el.align,
        lineHeight: el.lineHeight,
        letterSpacing: el.letterSpacing,
        effect: clone(el.effect),
      };
      break;
    case "shape": {
      const line = isLineLike(el.shape);
      style.shape = { fill: el.fill, gradient: clone(el.gradient), stroke: el.stroke, strokeWidth: el.strokeWidth, strokeDash: el.strokeDash, cornerRadius: el.cornerRadius, line };
      if (line) {
        const caps = lineCaps(el);
        Object.assign(style.shape, { startCap: caps.start, endCap: caps.end, lineType: el.lineType });
      } else style.shape.roundingPct = roundingPct(el);
      if (el.text) {
        const { html: _html, ...textStyle } = el.text;
        void _html;
        style.shape.textStyle = textStyle;
      }
      break;
    }
    case "image":
      style.image = { adjust: clone(el.adjust), filter: el.filter, filterIntensity: el.filterIntensity, duotone: clone(el.duotone), borderWidth: el.borderWidth, borderColor: el.borderColor, borderStyle: el.borderStyle, cornerRadius: el.cornerRadius };
      break;
    case "frame":
      if (el.image) style.image = { adjust: clone(el.image.adjust), filter: el.image.filter, filterIntensity: el.image.filterIntensity, duotone: clone(el.image.duotone) };
      break;
    case "svg":
      style.svg = { color: el.color, strokeWidth: el.strokeWidth, flipX: !!el.flipX, flipY: !!el.flipY };
      if (hasColorOverrides(el.markup, el.colors)) style.svg.colors = [...el.colors!];
      if (el.animation) style.svg.animation = clone(el.animation);
      break;
    case "path":
      style.path = { stroke: el.stroke, strokeWidth: el.strokeWidth, strokeOpacity: el.strokeOpacity };
      break;
    case "table":
      style.table = { borders: clone(el.borders), padding: el.padding, fontFamily: el.fontFamily, fontSize: el.fontSize, color: el.color, align: el.align, valign: el.valign };
      break;
    case "grid":
      style.grid = { gap: el.gap, cornerRadius: el.cornerRadius, slotColor: el.slotColor };
      break;
    case "chart":
      style.chart = {
        legend: el.legend,
        dataLabels: el.dataLabels,
        gridlines: el.gridlines,
        xLabels: el.xLabels,
        yLabels: el.yLabels,
        rounded: el.rounded,
        spacing: el.spacing,
        donutHole: el.donutHole,
        smooth: el.smooth,
        lineStyle: el.lineStyle,
        markers: el.markers,
        pointStyle: el.pointStyle,
        fillStyle: el.fillStyle,
        explode: el.explode,
        palette: el.palette,
        fontFamily: el.fontFamily,
        fontSize: el.fontSize,
        textColor: el.textColor,
        background: el.background,
        colors: el.data.series.map((s) => s.color),
      };
      break;
  }
  return style;
}

/** The patch that applies `style` to `target` (opacity and shadow always apply). */
export function stylePatch(style: CopiedStyle, target: EditorElement): Partial<EditorElement> {
  const patch: Record<string, unknown> = { opacity: style.opacity, shadow: clone(style.shadow) };
  const c = style.primaryColor;
  switch (target.type) {
    case "text":
      if (style.text) Object.assign(patch, clone(style.text));
      else if (style.shape?.textStyle) {
        const t = style.shape.textStyle;
        Object.assign(patch, { fontFamily: t.fontFamily, fontSize: t.fontSize, fontWeight: t.fontWeight, italic: t.italic, underline: t.underline, color: t.color });
      } else if (c) patch.color = c;
      break;
    case "shape": {
      const line = isLineLike(target.shape);
      const s = style.shape;
      if (s && line && s.line) {
        // Line → line: colour, weight, dash, ends and type.
        Object.assign(patch, { stroke: s.stroke, strokeWidth: s.strokeWidth, strokeDash: s.strokeDash });
        if (target.shape !== "divider") Object.assign(patch, { shape: "line", startCap: s.startCap ?? "none", endCap: s.endCap ?? "none", lineType: s.lineType });
      } else if (s && line) {
        // Shape → line: its border (or fill) colour and weight.
        Object.assign(patch, { stroke: s.strokeWidth > 0 ? s.stroke : s.fill !== "transparent" ? s.fill : s.stroke, strokeWidth: Math.max(1, s.strokeWidth || target.strokeWidth), strokeDash: s.strokeDash });
      } else if (s && s.line) {
        // Line → shape: the line becomes the border.
        Object.assign(patch, { stroke: s.stroke, strokeWidth: s.strokeWidth, strokeDash: s.strokeDash });
      } else if (s) {
        Object.assign(patch, { fill: s.fill, gradient: clone(s.gradient), stroke: s.stroke, strokeWidth: s.strokeWidth, strokeDash: s.strokeDash });
        Object.assign(patch, { cornerRadius: s.cornerRadius }, s.roundingPct !== undefined ? roundingPatch(target, s.roundingPct) : {});
      } else if (c) Object.assign(patch, line ? { stroke: c } : { fill: c, gradient: undefined });
      // Text style (shape text or a text element's font) onto the target's text, keeping what it says.
      const ts = s?.textStyle ?? (style.text ? { fontFamily: style.text.fontFamily, fontSize: style.text.fontSize, fontWeight: style.text.fontWeight, italic: style.text.italic, underline: style.text.underline, color: style.text.color } : undefined);
      if (ts && (target.text || s?.textStyle)) patch.text = { ...(target.text ?? defaultShapeText(target)), ...clone(ts), html: target.text?.html ?? "" };
      break;
    }
    case "image":
      if (style.image) {
        patch.adjust = clone(style.image.adjust);
        patch.filter = style.image.filter;
        patch.filterIntensity = style.image.filterIntensity;
        patch.duotone = clone(style.image.duotone);
        if (style.image.borderWidth !== undefined) {
          patch.borderWidth = style.image.borderWidth;
          patch.borderColor = style.image.borderColor;
          patch.borderStyle = style.image.borderStyle;
          patch.cornerRadius = style.image.cornerRadius;
        }
      }
      break;
    case "frame":
      if (style.image && target.image) patch.image = { ...target.image, adjust: clone(style.image.adjust), filter: style.image.filter, filterIntensity: style.image.filterIntensity, duotone: clone(style.image.duotone) } satisfies FrameElement["image"];
      break;
    case "svg":
      if (style.svg) {
        const { colors, animation, ...rest } = style.svg;
        Object.assign(patch, rest);
        if (colors) patch.colors = [...colors];
        if (animation) patch.animation = clone(animation);
      } else if (c && target.recolor) patch.color = c;
      break;
    case "path":
      if (style.path) Object.assign(patch, style.path);
      else if (c) patch.stroke = c;
      break;
    case "table":
      if (style.table) Object.assign(patch, clone(style.table));
      else if (style.text) Object.assign(patch, { fontFamily: style.text.fontFamily, color: style.text.color });
      else if (c) patch.color = c;
      break;
    case "grid":
      if (style.grid) Object.assign(patch, style.grid);
      break;
    case "chart":
      if (style.chart) {
        const { colors, ...rest } = style.chart;
        Object.assign(patch, rest);
        patch.data = { ...target.data, series: target.data.series.map((s, i) => ({ ...s, color: colors[i] ?? s.color })) };
      } else if (c) patch.data = { ...target.data, series: target.data.series.map((s, i) => (i === 0 ? { ...s, color: c } : s)) };
      break;
  }
  return patch as Partial<EditorElement>;
}
