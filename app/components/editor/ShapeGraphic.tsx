"use client";

import type { ShapeElement } from "@/lib/schema";
import { dashArray, isLineLike, linearVector, linePath, shapeGeometry, type CapPlacement } from "@/lib/shapes";
import { shapeDefaults } from "@/lib/factory";

/**
 * Batch 6S: the one SVG drawing of a shape or line, shared by the canvas
 * (ElementView), the drawer thumbnails and the shape switcher, so a tile
 * looks exactly like what it inserts. Plain SVG: the raster exports
 * serialize it and the SVG export copies it as-is.
 */

export type ShapeDrawable = Pick<
  ShapeElement,
  "shape" | "width" | "height" | "fill" | "gradient" | "stroke" | "strokeWidth" | "strokeDash" | "cornerRadius" | "sides" | "points" | "innerRatio" | "startCap" | "endCap"
> &
  Partial<Pick<ShapeElement, "preset" | "rounding" | "flipX" | "flipY" | "lineType" | "endpoints">>;

/**
 * Small preview of a shape preset with the canvas geometry, fitted into a
 * `size` box at the preset's proportions (lines keep a thin strip).
 * Filled shapes use currentColor; outline presets draw a currentColor border.
 */
export function ShapeThumb({ shape, props, size = 44, thumbId }: { shape: ShapeElement["shape"]; props?: Partial<ShapeElement>; size?: number; thumbId?: string }) {
  const line = isLineLike(shape);
  const w0 = props?.width ?? (line ? 400 : shape === "speechBubble" ? 360 : 320);
  const h0 = props?.height ?? (line ? (shape === "divider" ? 40 : 32) : shape === "speechBubble" ? 300 : 320);
  const k = size / Math.max(w0, h0);
  const w = line ? size : Math.max(4, w0 * k);
  const h = line ? Math.max(12, h0 * k) : Math.max(4, h0 * k);
  const outline = !line && props?.fill === "transparent";
  const el: ShapeDrawable = {
    ...shapeDefaults(shape),
    ...props,
    width: w,
    height: h,
    fill: props?.gradient ? "#000000" : outline ? "transparent" : "currentColor",
    stroke: "currentColor",
    strokeWidth: line ? 2.5 : outline ? Math.max(1.5, size / 24) : 0,
    cornerRadius: Math.min(9999, (props?.cornerRadius ?? 0) * (line ? 1 : k)),
  };
  return (
    <span className="block" style={{ width: w, height: h }} data-thumb={props?.preset ?? shape}>
      <ShapeSvg el={el} gid={`thumb-${thumbId ?? props?.preset ?? shape}`} className="pointer-events-none" capSize={line ? 7 : undefined} />
    </span>
  );
}

/** One line end, drawn in a local frame where the tip is the origin and the line runs towards -x. */
export function CapMark({ p, size, lineW, color }: { p: CapPlacement; size: number; lineW: number; color: string }) {
  const s = size;
  const t = `translate(${Math.round(p.x * 100) / 100} ${Math.round(p.y * 100) / 100}) rotate(${Math.round(p.angle * 100) / 100})`;
  switch (p.cap) {
    case "arrow":
      return <polygon data-cap="arrow" transform={t} points={`0,0 ${-s},${-s * 0.6} ${-s},${s * 0.6}`} fill={color} />;
    case "open-arrow":
      return <polyline data-cap="open-arrow" transform={t} points={`${-s},${-s * 0.6} 0,0 ${-s},${s * 0.6}`} fill="none" stroke={color} strokeWidth={lineW} strokeLinecap="round" strokeLinejoin="round" />;
    case "bar":
      return <line data-cap="bar" transform={t} x1={0} y1={-s * 0.6} x2={0} y2={s * 0.6} stroke={color} strokeWidth={Math.max(lineW, 2)} strokeLinecap="butt" />;
    case "circle":
      return <circle data-cap="circle" transform={t} cx={-s / 2} cy={0} r={s / 2} fill={color} />;
    case "circle-hollow":
      return <circle data-cap="circle-hollow" transform={t} cx={-s / 2} cy={0} r={Math.max(0.5, s / 2 - lineW / 2)} fill="none" stroke={color} strokeWidth={lineW} />;
    case "square":
      return <rect data-cap="square" transform={t} x={-s} y={-s / 2} width={s} height={s} fill={color} />;
    case "square-hollow":
      return <rect data-cap="square-hollow" transform={t} x={-s + lineW / 2} y={-s / 2 + lineW / 2} width={Math.max(0.5, s - lineW)} height={Math.max(0.5, s - lineW)} fill="none" stroke={color} strokeWidth={lineW} />;
    case "diamond":
      return <polygon data-cap="diamond" transform={t} points={`0,0 ${-s / 2},${-s / 2} ${-s},0 ${-s / 2},${s / 2}`} fill={color} />;
    default:
      return null;
  }
}

/** Detail strokes (cylinder rim, junction cross…) take the border colour, or a soft shade without a border. */
const DETAIL_SHADE = "rgba(17,24,39,0.45)";

export function ShapeSvg({ el, gid, className, capSize }: { el: ShapeDrawable; gid: string; className?: string; capSize?: number }) {
  const { width: w, height: h, strokeWidth: sw } = el;
  const stroke = sw > 0 ? el.stroke : "none";
  const dash = dashArray(el.strokeDash, sw);
  const linecap = el.strokeDash === "dotted" ? ("round" as const) : undefined;
  const fill = el.gradient ? `url(#${gid})` : el.fill;

  let body: React.ReactNode;
  if (el.shape === "line" || el.shape === "arrow") {
    const L = linePath(el, capSize);
    const lineDash = dashArray(el.strokeDash, L.lineW);
    body = (
      <g data-line-type={el.lineType ?? "straight"}>
        <path d={L.d} fill="none" stroke={el.stroke} strokeWidth={L.lineW} strokeLinecap={linecap ?? "round"} strokeLinejoin="round" strokeDasharray={lineDash} />
        <CapMark p={L.start} size={L.capSize} lineW={L.lineW} color={el.stroke} />
        <CapMark p={L.end} size={L.capSize} lineW={L.lineW} color={el.stroke} />
      </g>
    );
  } else if (el.shape === "divider") {
    const lineW = sw || 1;
    const d = Math.min(h * 0.8, Math.max(lineW * 4, 12));
    const cx = w / 2;
    const lineDash = dashArray(el.strokeDash, lineW);
    body = (
      <>
        <line x1={0} y1={h / 2} x2={cx - d} y2={h / 2} stroke={el.stroke} strokeWidth={lineW} strokeLinecap="round" strokeDasharray={lineDash} />
        <line x1={cx + d} y1={h / 2} x2={w} y2={h / 2} stroke={el.stroke} strokeWidth={lineW} strokeLinecap="round" strokeDasharray={lineDash} />
        <polygon points={`${cx},${h / 2 - d / 2} ${cx + d / 2},${h / 2} ${cx},${h / 2 + d / 2} ${cx - d / 2},${h / 2}`} fill={el.stroke} />
      </>
    );
  } else {
    const g = shapeGeometry(el);
    const common = { fill, stroke, strokeWidth: sw, strokeDasharray: dash, strokeLinecap: linecap, strokeLinejoin: "round" as const };
    let main: React.ReactNode = null;
    if (g?.kind === "rect") main = <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={g.rx} {...common} />;
    else if (g?.kind === "ellipse") main = <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} {...common} />;
    else if (g?.kind === "path") main = <path d={g.d} fillRule={g.evenodd ? "evenodd" : undefined} {...common} />;
    const detail =
      g?.kind === "path" && g.detail ? (
        <path d={g.detail} fill="none" stroke={sw > 0 ? el.stroke : DETAIL_SHADE} strokeWidth={Math.max(sw, Math.min(w, h) * 0.025, 1.5)} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash} />
      ) : null;
    const flip = el.flipX || el.flipY ? `translate(${el.flipX ? w : 0} ${el.flipY ? h : 0}) scale(${el.flipX ? -1 : 1} ${el.flipY ? -1 : 1})` : undefined;
    body = (
      <g transform={flip} data-preset={el.preset}>
        {main}
        {detail}
      </g>
    );
  }

  return (
    <svg className={className} width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" overflow="visible" style={{ display: "block" }} aria-hidden={className ? true : undefined}>
      {el.gradient && (
        <defs>
          {el.gradient.type === "linear" ? (
            <linearGradient id={gid} {...linearVector(el.gradient.angle)}>
              {el.gradient.stops.map((s, i) => (
                <stop key={i} offset={s.offset} stopColor={s.color} />
              ))}
            </linearGradient>
          ) : (
            <radialGradient id={gid} cx="0.5" cy="0.5" r="0.5">
              {el.gradient.stops.map((s, i) => (
                <stop key={i} offset={s.offset} stopColor={s.color} />
              ))}
            </radialGradient>
          )}
        </defs>
      )}
      {body}
    </svg>
  );
}
