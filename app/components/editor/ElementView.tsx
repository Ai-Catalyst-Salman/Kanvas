"use client";

import { FormView } from "./FormView";
import { safeLinkUrl } from "@/lib/security";
import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import type { EditorElement, FrameElement, ImageElement, PathElement, ShapeElement, SvgElement, TextElement } from "@/lib/schema";
import { coverPlacement, croppedImageRect, imageCssFilter, isFullCrop } from "@/lib/imageFilters";
import { isActiveDuotone } from "@/lib/duotone";
import { DuotoneDefs, DuotoneFilter } from "./DuotoneFilter";
import { frameLayoutFor } from "@/lib/frames";
import { htmlToPlainText, renderSafeHtml, sanitizeHtml, sanitizeSvg } from "@/lib/sanitize";
import { applySvgPalette, colorKey, flipSvgMarkup, scopeSvgIds } from "@/lib/svgPalette";
import { useEditor } from "@/store/editor";
import { isLineLike, linePath, textBoxOf } from "@/lib/shapes";
import { defaultShapeText } from "@/lib/shapeStyle";
import { ShapeSvg } from "./ShapeGraphic";
import { curveLayout, effectCss, measureTextWidth } from "@/lib/textEffects";
import { fontStack, hasItalic, loadFont, nearestWeight } from "@/lib/fonts";
import { smoothPath } from "@/lib/draw";
import { curvedLayer, shadowFilter } from "@/lib/shadow";
import { ChartView, PhotoGridView, TableView } from "./DataViews";
import { useId } from "./svgId";
import { useAdjustPreview } from "@/store/adjustPreview";


interface Props {
  el: EditorElement;
  interactive: boolean;
  editing?: boolean;
  /** Batch 4C: tag the wrapper so the slide player can find it (Present, /view). */
  animTarget?: boolean;
}

export const ElementView = memo(function ElementView({ el, interactive, editing = false, animTarget = false }: Props) {
  // Batch 5B: alt text names the element for screen readers; links open from Present and /view (never from the editor or thumbnails).
  // Batch 8: one tested gate (lib/security safeLinkUrl): http(s), mailto, tel only; never javascript:, data:, vbscript:.
  const link = !interactive && animTarget ? (safeLinkUrl(el.link) ?? undefined) : undefined;
  return (
    <div
      data-element-id={interactive ? el.id : undefined}
      data-anim-id={animTarget ? el.id : undefined}
      data-link={link}
      role={link ? "link" : el.alt && el.type !== "text" ? "img" : undefined}
      aria-label={link ? (el.alt ?? el.name ?? link) : el.type !== "text" ? el.alt : undefined}
      tabIndex={link ? 0 : undefined}
      onClick={
        link
          ? (e) => {
              e.stopPropagation();
              window.open(link, "_blank", "noopener,noreferrer");
            }
          : undefined
      }
      onKeyDown={
        link
          ? (e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                window.open(link, "_blank", "noopener,noreferrer");
              }
            }
          : undefined
      }
      className="absolute"
      style={{
        left: el.x,
        top: el.y,
        width: el.width,
        height: el.type === "text" ? "auto" : el.height,
        transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
        transformOrigin: el.type === "text" ? `50% ${el.height / 2}px` : "50% 50%",
        opacity: el.opacity,
        cursor: interactive ? (el.locked ? "default" : editing ? "text" : "move") : link ? "pointer" : undefined,
      }}
    >
      <ShadowWrap el={el}>
        {el.type === "text" && <TextView el={el} interactive={interactive} editing={editing} />}
        {el.type === "shape" && <ShapeView el={el} interactive={interactive} editing={editing} />}
        {el.type === "image" && <ImageView el={el} />}
        {el.type === "svg" && <SvgView el={el} />}
        {el.type === "path" && <PathView el={el} />}
        {el.type === "frame" && <FrameView el={el} interactive={interactive} />}
        {el.type === "table" && <TableView el={el} interactive={interactive} />}
        {el.type === "grid" && <PhotoGridView el={el} interactive={interactive} />}
        {el.type === "chart" && <ChartView el={el} />}
        {el.type === "form" && <FormView el={el} />}
      </ShadowWrap>
    </div>
  );
});

/**
 * Element shadow (batch 4A §3): glow / drop / outline as CSS drop-shadow
 * filters that follow the rendered alpha; curved as a blurred layer behind.
 * Plain CSS so the raster export (SVG foreignObject) reproduces it exactly.
 */
function ShadowWrap({ el, children }: { el: EditorElement; children: React.ReactNode }) {
  const s = el.shadow;
  if (!s || s.kind === "none") return <>{children}</>;
  const filter = shadowFilter(s, el.width, el.height);
  const curved = curvedLayer(s, el.width, el.height);
  const fill = el.type === "text" ? undefined : "100%";
  return (
    <>
      {curved && (
        <div
          aria-hidden
          data-shadow="curved"
          className="pointer-events-none absolute"
          style={{ left: curved.left, top: curved.top, width: curved.width, height: curved.height, borderRadius: "50%", background: curved.background, filter: `blur(${curved.blur}px)` }}
        />
      )}
      <div data-shadow={s.kind} style={{ position: "relative", width: "100%", height: fill, filter }}>
        {children}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- text

function textStyle(el: TextElement): React.CSSProperties {
  const deco = [el.underline && "underline", el.strike && "line-through"].filter(Boolean).join(" ") || "none";
  return {
    fontFamily: el.fontFamily,
    fontSize: el.fontSize,
    fontWeight: el.fontWeight,
    fontStyle: el.italic ? "italic" : "normal",
    textDecoration: deco,
    textTransform: el.uppercase ? "uppercase" : "none",
    color: el.color,
    textAlign: el.align,
    lineHeight: el.lineHeight,
    letterSpacing: el.letterSpacing,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    outline: "none",
    minHeight: Math.round(el.fontSize * el.lineHeight),
  };
}

/** Re-render once web fonts settle (curved text measures glyph widths). */
function useFontsVersion(): number {
  const [v, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (typeof document === "undefined" || !("fonts" in document)) return;
    const on = () => bump();
    document.fonts.addEventListener("loadingdone", on);
    return () => document.fonts.removeEventListener("loadingdone", on);
  }, []);
  return v;
}

function TextView({ el: stored, interactive, editing }: { el: TextElement; interactive: boolean; editing: boolean }) {
  // Batch 4E-2: font drawer hover/focus preview. Only the on-canvas view of
  // selected text changes; the document (and undo history) is untouched.
  const preview = useEditor((s) => (interactive && !editing && s.fontPreview && s.selectedIds.includes(stored.id) ? s.fontPreview : null));
  const el = useMemo(() => {
    if (!preview) return stored;
    const stack = fontStack(preview);
    return { ...stored, fontFamily: stack, fontWeight: nearestWeight(stack, stored.fontWeight), italic: stored.italic && hasItalic(stack) };
  }, [stored, preview]);
  const ref = useRef<HTMLDivElement>(null);
  const curved = el.curve !== 0 && !editing;
  const fx = effectCss(el);

  // Make sure the face is loaded (lazy Google Fonts stylesheet + glyphs).
  useEffect(() => {
    void loadFont(el.fontFamily, el.fontWeight, el.italic);
  }, [el.fontFamily, el.fontWeight, el.italic]);

  // Auto-height: keep the stored height in sync with the rendered text so
  // selection boxes, snapping and exports agree. Not recorded in history.
  // Measurement waits for document.fonts.ready so web-font metrics are final.
  useLayoutEffect(() => {
    if (!interactive || !ref.current) return;
    const node = ref.current;
    let alive = true;
    const measure = () => {
      if (!alive) return;
      // Never store the height of a previewed (uncommitted) font.
      const st = useEditor.getState();
      if (st.fontPreview && st.selectedIds.includes(el.id)) return;
      const h = node.offsetHeight; // layout px are logical units (unaffected by CSS scale)
      const current = useEditor.getState().doc.pages.flatMap((p) => p.elements).find((e) => e.id === el.id);
      if (current && h > 0 && Math.abs(current.height - h) > 0.5)
        useEditor.getState().updateElements([el.id], { height: h }, { silent: true });
    };
    const sync = () => {
      if (typeof document !== "undefined" && "fonts" in document && document.fonts.status !== "loaded") void document.fonts.ready.then(measure);
      else measure();
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(node);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [interactive, el.id, curved]);

  // Enter edit mode: load HTML once, focus, select all.
  useEffect(() => {
    if (!editing || !ref.current) return;
    const node = ref.current;
    node.innerHTML = renderSafeHtml(el.html);
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  if (editing) {
    return (
      <div style={fx.wrapper}>
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          data-text-editor={el.id}
          className="easel-text select-text"
          style={{ ...textStyle(el), ...fx.text }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") (e.currentTarget as HTMLDivElement).blur();
          }}
          onBlur={(e) => {
            const html = sanitizeHtml(e.currentTarget.innerHTML);
            const s = useEditor.getState();
            const plain = e.currentTarget.textContent?.trim() ?? "";
            if (!plain) {
              s.select([el.id]);
              s.deleteSelected();
            } else if (html !== el.html) {
              s.updateElements([el.id], { html, height: e.currentTarget.offsetHeight });
            }
            if (useEditor.getState().editingId === el.id) useEditor.getState().setEditing(null);
          }}
        />
      </div>
    );
  }
  if (curved) {
    return (
      <div ref={ref} style={{ ...fx.wrapper, minHeight: Math.round(el.fontSize * el.lineHeight) }}>
        <CurvedText el={el} textCss={fx.text} />
      </div>
    );
  }
  return (
    <div ref={ref} style={fx.wrapper} data-font-preview={preview ?? undefined}>
      <div className="easel-text" style={{ ...textStyle(el), ...fx.text }} dangerouslySetInnerHTML={{ __html: renderSafeHtml(el.html) }} />
    </div>
  );
}

function CurvedText({ el, textCss }: { el: TextElement; textCss: React.CSSProperties }) {
  const fontsVersion = useFontsVersion();
  const pathId = useId();
  const text = useMemo(() => htmlToPlainText(el.html), [el.html]);
  const layout = useMemo(
    () => curveLayout(el.curve, measureTextWidth(text, el), el.fontSize),
    // fontsVersion re-measures once the face has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [el.curve, text, el.fontFamily, el.fontSize, el.fontWeight, el.italic, el.letterSpacing, el.uppercase, fontsVersion],
  );
  if (!layout) return null;
  const left = (el.width - layout.width) / 2;
  return (
    <svg
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      overflow="visible"
      style={{ display: "block", marginLeft: left }}
      aria-label={text}
    >
      <defs>
        <path id={pathId} d={layout.d} />
      </defs>
      <text
        fill={el.color}
        style={{
          fontFamily: el.fontFamily,
          fontSize: el.fontSize,
          fontWeight: el.fontWeight,
          fontStyle: el.italic ? "italic" : "normal",
          letterSpacing: el.letterSpacing,
          textTransform: el.uppercase ? "uppercase" : "none",
          textDecoration: [el.underline && "underline", el.strike && "line-through"].filter(Boolean).join(" ") || "none",
          ...textCss,
        }}
      >
        <textPath href={`#${pathId}`} startOffset="50%" textAnchor="middle">
          {text}
        </textPath>
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------- shapes

function ShapeView({ el, interactive, editing }: { el: ShapeElement; interactive: boolean; editing: boolean }) {
  const gid = useId();
  const hasText = !!el.text?.html;
  if (!hasText && !editing) return <ShapeSvg el={el} gid={gid} />;
  return (
    <div className="relative h-full w-full">
      <ShapeSvg el={el} gid={gid} />
      <ShapeTextLayer el={el} interactive={interactive} editing={editing} />
    </div>
  );
}

/**
 * Batch 6S: text typed inside a shape (in the shape's inner text box, with
 * horizontal and vertical alignment), or a line's centred label badge.
 * Double-click / Enter edits it; the edit commits once on blur (one step).
 */
function ShapeTextLayer({ el, interactive, editing }: { el: ShapeElement; interactive: boolean; editing: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const preview = useEditor((s) => (interactive && !editing && s.fontPreview && s.selectedIds.includes(el.id) ? s.fontPreview : null));
  const base = el.text ?? defaultShapeText(el);
  const t = preview ? { ...base, fontFamily: fontStack(preview), fontWeight: nearestWeight(fontStack(preview), base.fontWeight) } : base;
  const line = isLineLike(el.shape);

  useEffect(() => {
    if (t.html || editing) void loadFont(t.fontFamily, t.fontWeight, t.italic);
  }, [t.fontFamily, t.fontWeight, t.italic, t.html, editing]);

  useEffect(() => {
    if (!editing || !ref.current) return;
    const node = ref.current;
    node.innerHTML = renderSafeHtml(el.text?.html ?? "");
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!el.text?.html) range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const style: React.CSSProperties = {
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    fontWeight: t.fontWeight,
    fontStyle: t.italic ? "italic" : "normal",
    textDecoration: t.underline ? "underline" : "none",
    color: t.color,
    textAlign: t.align,
    lineHeight: 1.25,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    outline: "none",
    minHeight: editing ? Math.round(t.fontSize * 1.25) : undefined,
    minWidth: editing && line ? Math.round(t.fontSize) : undefined,
  };
  const content = editing ? (
    <div
      ref={ref}
      contentEditable
      suppressContentEditableWarning
      data-text-editor={el.id}
      data-shape-text-editor=""
      aria-label={line ? "Line label" : "Text in shape"}
      className="easel-text select-text"
      style={style}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") (e.currentTarget as HTMLDivElement).blur();
      }}
      onBlur={(e) => {
        const html = sanitizeHtml(e.currentTarget.innerHTML);
        const plain = e.currentTarget.textContent?.trim() ?? "";
        const s = useEditor.getState();
        const cur = s.doc.pages.flatMap((p) => p.elements).find((x) => x.id === el.id);
        if (cur?.type === "shape") {
          const next = plain ? html : "";
          // Empty text keeps the chosen style (cleared html); nothing typed and nothing stored = no step.
          if (next !== (cur.text?.html ?? "")) s.updateElements([el.id], { text: { ...(cur.text ?? defaultShapeText(cur)), html: next } });
        }
        if (useEditor.getState().editingId === el.id) useEditor.getState().setEditing(null);
      }}
    />
  ) : (
    <div className="easel-text" style={style} dangerouslySetInnerHTML={{ __html: renderSafeHtml(t.html) }} />
  );

  if (line) {
    const L = linePath(el);
    return (
      <div
        data-shape-text="label"
        className="pointer-events-none absolute"
        style={{ left: `${(L.mid.x / el.width) * 100}%`, top: `${(L.mid.y / el.height) * 100}%`, transform: "translate(-50%, -50%)" }}
      >
        <div className={editing ? "pointer-events-auto" : undefined} style={{ background: "#ffffff", borderRadius: 6, padding: "2px 8px", whiteSpace: "nowrap" }}>
          {content}
        </div>
      </div>
    );
  }
  const [u0, v0, u1, v1] = textBoxOf(el);
  const justify = t.valign === "top" ? "flex-start" : t.valign === "bottom" ? "flex-end" : "center";
  return (
    <div
      data-shape-text={t.valign}
      className={editing ? "absolute" : "pointer-events-none absolute"}
      style={{ left: `${u0 * 100}%`, top: `${v0 * 100}%`, width: `${(u1 - u0) * 100}%`, height: `${(v1 - v0) * 100}%`, display: "flex", flexDirection: "column", justifyContent: justify }}
    >
      {content}
    </div>
  );
}

// ---------------------------------------------------------------- svg / path / image

const svgCache = new Map<string, string>();
/** Recoloured + flipped + sanitized artwork, memoised across elements and re-renders (bounded). */
export function renderedSvgMarkup(markup: string, colors: readonly string[] | undefined, flipX?: boolean, flipY?: boolean): string {
  const key = `${flipX ? 1 : 0}${flipY ? 1 : 0}|${colors?.join(",") ?? ""}|${markup}`;
  let out = svgCache.get(key);
  if (out === undefined) {
    // Batch 11: recoloured copies get their own gradient / clip ids, so two tints of one graphic never share a <defs> entry.
    const recoloured = colors?.length ? scopeSvgIds(applySvgPalette(markup, colors), colorKey(colors)) : markup;
    out = sanitizeSvg(flipSvgMarkup(recoloured, flipX, flipY)) ?? "";
    if (svgCache.size >= 300) svgCache.delete(svgCache.keys().next().value!);
    svgCache.set(key, out);
  }
  return out;
}

function SvgView({ el }: { el: SvgElement }) {
  // Markup is sanitized on the way in; sanitize again at render as defence in depth.
  // Batch 4E-1: palette overrides are applied first (strict hex only), then sanitized.
  // Batch 6B: flips are baked into the markup; the result is cached so moves / resizes never re-parse.
  const markup = useMemo(() => renderedSvgMarkup(el.markup, el.colors, el.flipX, el.flipY), [el.markup, el.colors, el.flipX, el.flipY]);
  return (
    <div
      className="easel-svg h-full w-full"
      style={{
        color: el.recolor ? el.color : undefined,
        ["--easel-sw" as string]: el.strokeWidth > 0 ? String(el.strokeWidth) : undefined,
      }}
      data-stroke={el.strokeWidth > 0 ? "1" : undefined}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

function PathView({ el }: { el: PathElement }) {
  const d = useMemo(() => smoothPath(el.points), [el.points]);
  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${el.baseWidth} ${el.baseHeight}`}
      preserveAspectRatio="none"
      overflow="visible"
      style={{ display: "block", mixBlendMode: el.brush === "highlighter" ? "multiply" : undefined }}
    >
      <path
        d={d}
        fill="none"
        stroke={el.stroke}
        strokeOpacity={el.strokeOpacity}
        strokeWidth={el.strokeWidth}
        strokeLinecap={el.brush === "highlighter" ? "square" : "round"}
        strokeLinejoin="round"
      />
    </svg>
  );
}

const flipTransform = (fx: boolean, fy: boolean) => (fx || fy ? `scale(${fx ? -1 : 1}, ${fy ? -1 : 1})` : undefined);

/** Border drawn as an SVG rect inside the box so dash patterns and rounding match exactly. */
function BorderOverlay({ w, h, radius, width, color, style }: { w: number; h: number; radius: number; width: number; color: string; style: ImageElement["borderStyle"] }) {
  const sw = Math.min(width, Math.min(w, h) / 2);
  if (sw <= 0) return null;
  const dash = style === "long-dash" ? `${sw * 3} ${sw * 1.6}` : style === "short-dash" ? `${sw * 1.2} ${sw * 1.2}` : style === "dots" ? `0 ${sw * 2}` : undefined;
  return (
    <svg className="pointer-events-none absolute inset-0" width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <rect
        x={sw / 2}
        y={sw / 2}
        width={Math.max(0, w - sw)}
        height={Math.max(0, h - sw)}
        rx={Math.max(0, Math.min(radius, Math.min(w, h) / 2) - sw / 2)}
        fill="none"
        stroke={color}
        strokeWidth={sw}
        strokeDasharray={dash}
        strokeLinecap={style === "dots" ? "round" : "butt"}
      />
    </svg>
  );
}

/**
 * Image: non-destructive crop window, flips, CSS filter pipeline, rounding
 * and border. The same markup renders on the stage, in thumbnails, in
 * present mode and in export.
 */
function ImageView({ el }: { el: ImageElement }) {
  // Batch 31: the Adjust panel's live drag preview (a ≤ 720 px proxy) stands in until the commit lands.
  const preview = useAdjustPreview((s) => (s.id === el.id ? s.src : null));
  const filter = imageCssFilter(el, Math.min(el.width, el.height));
  const cropped = !isFullCrop(el.crop);
  const r = cropped ? croppedImageRect(el.crop, el.width, el.height) : null;
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ borderRadius: el.cornerRadius }}>
      <DuotoneDefs d={el.duotone} />
      <div className="absolute inset-0" style={{ transform: flipTransform(el.flipX, el.flipY), filter }} data-duotone={el.duotone && el.duotone.intensity > 0 ? el.duotone.preset : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={preview ?? el.src}
          alt={el.name ?? ""}
          draggable={false}
          className="block select-none"
          style={
            r
              ? { position: "absolute", left: r.x, top: r.y, width: r.width, height: r.height, maxWidth: "none", pointerEvents: "none" }
              : { width: "100%", height: "100%", objectFit: el.fit, pointerEvents: "none" }
          }
        />
      </div>
      <BorderOverlay w={el.width} h={el.height} radius={el.cornerRadius} width={el.borderWidth} color={el.borderColor} style={el.borderStyle} />
    </div>
  );
}

/** Original placeholder art for empty frames: soft tint, sun and hills. */
function FramePlaceholder({ hole, tint }: { hole: { x: number; y: number; width: number; height: number }; tint: string }) {
  const s = Math.min(hole.width, hole.height);
  const cx = hole.x + hole.width / 2;
  const cy = hole.y + hole.height / 2;
  const k = s * 0.22;
  return (
    <g>
      <rect x={hole.x} y={hole.y} width={hole.width} height={hole.height} fill={tint} />
      <rect x={hole.x} y={hole.y} width={hole.width} height={hole.height} fill="#ffffff" opacity={0.25} />
      <circle cx={cx + k * 0.55} cy={cy - k * 0.45} r={k * 0.22} fill="#ffffff" opacity={0.85} />
      <path
        d={`M${cx - k} ${cy + k * 0.6} L${cx - k * 0.35} ${cy - k * 0.15} L${cx + k * 0.05} ${cy + k * 0.3} L${cx + k * 0.4} ${cy} L${cx + k} ${cy + k * 0.6} Z`}
        fill="#ffffff"
        opacity={0.85}
      />
    </g>
  );
}

/** Frame (mask): SVG clipPath hole, optional device/paper chrome, image or placeholder. */
export function FrameGraphic({ el, panning = false }: { el: FrameElement; panning?: boolean }) {
  const cid = useId();
  const L = useMemo(() => frameLayoutFor(el), [el]);
  const stroke = el.frameStrokeWidth && el.frameStrokeWidth > 0 ? el.frameStrokeWidth : 0;
  const img = el.image;
  const place = img ? coverPlacement(img.naturalWidth, img.naturalHeight, L.hole, img.scale, img.focusX, img.focusY) : null;
  const filter = img ? imageCssFilter(img, Math.min(L.hole.width, L.hole.height)) : undefined;
  const paint = (f: string) => (f === "chrome" ? el.chrome : f);
  const flipT =
    img && place && (img.flipX || img.flipY)
      ? `translate(${place.x + place.width / 2} ${place.y + place.height / 2}) scale(${img.flipX ? -1 : 1} ${img.flipY ? -1 : 1}) translate(${-(place.x + place.width / 2)} ${-(place.y + place.height / 2)})`
      : undefined;
  const picture =
    img && place ? (
      <g transform={flipT}>
        <image href={img.src} x={place.x} y={place.y} width={place.width} height={place.height} preserveAspectRatio="none" style={{ filter }} />
      </g>
    ) : null;
  return (
    <svg width="100%" height="100%" viewBox={`0 0 ${el.width} ${el.height}`} preserveAspectRatio="none" overflow="visible" style={{ display: "block" }}>
      <defs>
        <clipPath id={cid} clipPathUnits="userSpaceOnUse">
          <path d={L.clip} />
        </clipPath>
        {img && isActiveDuotone(img.duotone) && <DuotoneFilter d={img.duotone} />}
      </defs>
      {/* Batch 11: soft silhouette shadow (an offset copy, exact in every export). */}
      {el.frameShadow && <path d={L.clip} fill="#000000" opacity={0.18} transform={`translate(${Math.min(el.width, el.height) * 0.025} ${Math.min(el.width, el.height) * 0.035})`} data-frame-shadow="" />}
      {L.under.map((p, i) => (
        <path key={`u${i}`} d={p.d} fill={paint(p.fill)} opacity={p.opacity} />
      ))}
      {panning && picture && <g opacity={0.35}>{picture}</g>}
      <g clipPath={`url(#${cid})`}>{picture ?? <FramePlaceholder hole={L.hole} tint={el.placeholder} />}</g>
      {L.over.map((p, i) => (
        <path key={`o${i}`} d={p.d} fill={paint(p.fill)} opacity={p.opacity} />
      ))}
      {stroke > 0 && <path d={L.clip} fill="none" stroke={el.frameStrokeColor ?? "#111827"} strokeWidth={stroke} strokeLinejoin="round" data-frame-stroke="" />}
    </svg>
  );
}

function FrameView({ el, interactive }: { el: FrameElement; interactive: boolean }) {
  const panning = useEditor((s) => interactive && s.panId === el.id);
  return (
    <div className="h-full w-full" data-frame={el.image ? "filled" : "empty"}>
      <FrameGraphic el={el} panning={panning} />
    </div>
  );
}
