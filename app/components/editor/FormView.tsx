"use client";

import { useMemo } from "react";
import type { FormElement } from "@/lib/schema";
import { FORM_DESIGN_W, FORM_LABEL, layoutForm, type Chrome } from "@/lib/form";

/**
 * Batch 10: a visual / printable form. Chrome is one inline SVG (exported as
 * vector by the SVG exporter, pixel-exact in PNG / PDF / PPTX rasters); text
 * is plain text nodes positioned from the pure layout, with font sizes and
 * positions scaled in px (no CSS transforms, so the SVG exporter's live text
 * measurement matches). Nothing here submits anywhere.
 */
export function FormView({ el }: { el: FormElement }) {
  const layout = useMemo(
    () => layoutForm(el),
    // The layout depends only on these fields (not position / size).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [el.title, el.subtitle, el.layout, el.accentColor, el.surfaceColor, el.textColor, el.borderRadius, el.spacing, el.submitLabel, el.showNumbers, el.printLines, el.fields],
  );
  // Fit the design-width layout into the element box (uniform scale, top-aligned, centred horizontally).
  const s = Math.min(el.width / FORM_DESIGN_W, el.height / layout.height);
  const ox = (el.width - FORM_DESIGN_W * s) / 2;
  return (
    <div className="relative h-full w-full" role="form" aria-label={`${el.title || "Form"} (${FORM_LABEL})`} data-form="" style={{ fontFamily: el.fontFamily }}>
      <svg
        aria-hidden
        className="pointer-events-none absolute"
        style={{ left: ox, top: 0 }}
        width={FORM_DESIGN_W * s}
        height={layout.height * s}
        viewBox={`0 0 ${FORM_DESIGN_W} ${layout.height}`}
        overflow="visible"
      >
        {layout.chrome.map((c, i) => (
          <ChromeShape key={i} c={c} />
        ))}
      </svg>
      {layout.texts.map((t, i) => (
        <div
          key={i}
          data-form-field={t.field >= 0 ? t.field : undefined}
          className="absolute"
          style={{
            left: ox + t.x * s,
            top: t.y * s,
            width: t.w * s,
            fontSize: t.size * s,
            fontWeight: t.weight ?? 400,
            color: t.color,
            textAlign: t.align ?? "left",
            lineHeight: 1.3,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

function ChromeShape({ c }: { c: Chrome }) {
  switch (c.k) {
    case "rect":
      return <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={c.rx} fill={c.fill ?? "none"} stroke={c.stroke} strokeWidth={c.sw} />;
    case "circle":
      return <circle cx={c.cx} cy={c.cy} r={c.r} fill={c.fill ?? "none"} stroke={c.stroke} strokeWidth={c.sw} />;
    case "line":
      return <line x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} stroke={c.stroke} strokeWidth={c.sw ?? 1} strokeDasharray={c.dash} />;
    case "path":
      return <path d={c.d} fill={c.fill ?? "none"} stroke={c.stroke} strokeWidth={c.sw} strokeLinecap="round" strokeLinejoin="round" />;
  }
}
