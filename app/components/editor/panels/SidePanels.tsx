"use client";

import type { TextEffect, TextEffectKind, TextElement } from "@/lib/schema";
import { EFFECT_LABELS, EFFECT_ORDER, effectCss } from "@/lib/textEffects";
import { makeEffect } from "@/lib/schema";
import { useActivePage, useEditor } from "@/store/editor";
import { removeEffect, setCurve, sliderGesture, toggleEffect, updateEffect } from "../actions";
import { SliderField, ColorButton, cx } from "../ui";

function useSelectedText(): TextElement[] {
  const page = useActivePage();
  const ids = useEditor((s) => s.selectedIds);
  return page.elements.filter((e): e is TextElement => ids.includes(e.id) && e.type === "text");
}

// ---------------------------------------------------------------- Effects

/** Preview tile: "Ag" rendered with the effect's own CSS at a small size. */
function EffectPreview({ kind }: { kind: TextEffectKind }) {
  const sample = { effect: kind === "none" ? ({ kind: "none" } as TextEffect) : makeEffect(kind), fontSize: 30, color: "#1f2937", lineHeight: 1.1 };
  const fx = effectCss(sample);
  return (
    <span className="flex h-14 items-center justify-center">
      <span style={fx.wrapper ? { ...fx.wrapper, margin: 0 } : undefined}>
        <span style={{ fontSize: 30, fontWeight: 800, color: "#1f2937", lineHeight: 1.1, fontFamily: "Inter, system-ui, sans-serif", ...fx.text }}>Ag</span>
      </span>
    </span>
  );
}

function EffectParams({ effect, textColor }: { effect: TextEffect; textColor: string }) {
  const slider = (key: string, label: string, min: number, max: number) => (
    <SliderField
      key={key}
      label={label}
      min={min}
      max={max}
      value={(effect as unknown as Record<string, number>)[key]}
      onGesture={sliderGesture}
      onChange={(v) => updateEffect({ [key]: v }, `fx-${key}`)}
    />
  );
  const colour = (key: string, value: string) => (
    <div key={key} className="flex items-center justify-between text-xs text-neutral-600">
      <span>Colour</span>
      <ColorButton label={`Effect colour ${value}`} value={value} onChange={(v) => updateEffect({ [key]: v }, "fx-color")} />
    </div>
  );
  switch (effect.kind) {
    case "shadow":
      return <>{[slider("offset", "Offset", 0, 100), slider("direction", "Direction", -180, 180), slider("blur", "Blur", 0, 100), slider("opacity", "Transparency", 0, 100), colour("color", effect.color)]}</>;
    case "lift":
      return slider("intensity", "Intensity", 0, 100);
    case "echo":
      return <>{[slider("offset", "Offset", 0, 100), slider("direction", "Direction", -180, 180), colour("color", effect.color ?? textColor)]}</>;
    case "outline":
      return <>{[slider("thickness", "Thickness", 0, 200), colour("color", effect.color)]}</>;
    case "background":
      return <>{[slider("roundness", "Roundness", 0, 100), slider("spread", "Spread", 0, 100), slider("opacity", "Transparency", 0, 100), colour("color", effect.color)]}</>;
    case "splice":
      return <>{[slider("thickness", "Thickness", 0, 100), slider("offset", "Offset", 0, 100), slider("direction", "Direction", -180, 180), colour("color", effect.color)]}</>;
    case "hollow":
      return slider("thickness", "Thickness", 0, 100);
    case "neon":
      return slider("intensity", "Intensity", 0, 100);
    case "glitch":
      return (
        <>
          {slider("offset", "Offset", 0, 100)}
          <div className="flex items-center justify-between text-xs text-neutral-600">
            <span>Colour</span>
            <div className="flex gap-1">
              {(["cyan-magenta", "blue-red"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={effect.palette === p}
                  aria-label={p === "cyan-magenta" ? "Cyan and magenta" : "Blue and red"}
                  onClick={() => updateEffect({ palette: p })}
                  className={cx("flex h-7 w-10 overflow-hidden rounded-md border", effect.palette === p ? "border-violet-600 ring-2 ring-violet-200" : "border-neutral-300")}
                >
                  <span className="h-full w-1/2" style={{ background: p === "cyan-magenta" ? "#00e5ff" : "#2563eb" }} />
                  <span className="h-full w-1/2" style={{ background: p === "cyan-magenta" ? "#ff00d4" : "#ef4444" }} />
                </button>
              ))}
            </div>
          </div>
        </>
      );
    default:
      return null;
  }
}

export function EffectsPanel() {
  const sel = useSelectedText();
  if (!sel.length) return <p className="text-sm text-neutral-500">Select a text element to add effects.</p>;
  const el = sel[0];
  const active = el.effect.kind;
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {EFFECT_ORDER.map((kind) => (
            <div key={kind} role="group" aria-label={EFFECT_LABELS[kind]} className="flex flex-col items-center gap-1">
              <button
                type="button"
                aria-pressed={active === kind}
                aria-label={EFFECT_LABELS[kind]}
                onClick={() => toggleEffect(kind)}
                className={cx(
                  "w-full rounded-xl border bg-neutral-50 hover:bg-neutral-100",
                  active === kind ? "border-violet-600 ring-2 ring-violet-200" : "border-neutral-200",
                )}
              >
                <EffectPreview kind={kind} />
              </button>
              <span className="text-xs text-neutral-700">{EFFECT_LABELS[kind]}</span>
            </div>
          ))}
        </div>
        {active !== "none" && (
          <div className="space-y-3 rounded-lg bg-neutral-50 p-3" aria-label={`${EFFECT_LABELS[active]} settings`} role="region">
            <EffectParams effect={el.effect} textColor={el.color} />
          </div>
        )}
        <section role="region" aria-label="Shape" className="space-y-2">
          <h3 className="text-sm font-semibold">Shape</h3>
          <div className="grid grid-cols-3 gap-2">
            <div role="group" aria-label="Curve" className="flex flex-col items-center gap-1">
              <button
                type="button"
                aria-pressed={el.curve !== 0}
                aria-label="Curve"
                onClick={() => setCurve(el.curve !== 0 ? 0 : 50)}
                className={cx("flex h-14 w-full items-center justify-center rounded-xl border bg-neutral-50 hover:bg-neutral-100", el.curve !== 0 ? "border-violet-600 ring-2 ring-violet-200" : "border-neutral-200")}
              >
                <svg width="48" height="28" viewBox="0 0 48 28" aria-hidden>
                  <path d="M4 24 Q24 -6 44 24" fill="none" stroke="#c4b5fd" strokeWidth="1" />
                  <text fontSize="9" fontWeight="700" fill="#1f2937">
                    <textPath href="#curve-preview" startOffset="50%" textAnchor="middle">
                      CURVE
                    </textPath>
                  </text>
                  <defs>
                    <path id="curve-preview" d="M4 24 Q24 -6 44 24" />
                  </defs>
                </svg>
              </button>
              <span className="text-xs text-neutral-700">Curve</span>
            </div>
          </div>
          {el.curve !== 0 && (
            <SliderField label="Curve" min={-100} max={100} value={el.curve} onGesture={sliderGesture} onChange={(v) => setCurve(v === 0 ? (el.curve > 0 ? 1 : -1) : v, "curve")} />
          )}
        </section>
      </div>
      {active !== "none" && (
        <div className="sticky bottom-0 bg-white pt-3">
          <button type="button" onClick={removeEffect} className="w-full rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700">
            Remove effect
          </button>
        </div>
      )}
    </div>
  );
}
