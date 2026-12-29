"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Loader2, Wand2, X } from "lucide-react";
import { useEditor } from "@/store/editor";
import { setAdjust } from "../imageActions";
import { sliderGesture } from "../actions";
import { setAdjustPreview } from "@/store/adjustPreview";
import { DEFAULT_ADJUST, isDefaultAdjust } from "@/lib/imageFilters";
import { featherMask, resizeMask, type Rgba } from "@/lib/imageTools/core";
import { encodeRgbaLossless, loadRgba, rgbaToCanvas, toolErrorMessage } from "@/lib/imageTools/raster";
import { runImageOp } from "@/lib/imageTools/runner";
import { getSubjectMask } from "@/lib/imageMaskCache";
import {
  ADJUST_SLIDERS,
  applyAdjustLayers,
  computeAutoAdjust,
  extractDominantColors,
  layersNeedMask,
  layersNeutral,
  sanitizeLayers,
  type AdjustArea,
  type AdjustKey,
  type AdjustLayers,
  type AdjustParams,
  type ColorEdit,
  type Swatch,
} from "@/lib/image/adjustEngine";
import { adjustBaseOf, commitAdjustments, freshAdjustments, rememberArea, resetAllAdjustments } from "./adjustActions";
import type { ImageAdjust, ImageElement } from "@/lib/schema";
import type { ImageTarget } from "../imageActions";

/**
 * Batch 31: the Canva-layout Adjust panel. Select area (All / Background / Foreground) → Auto-adjust →
 * White balance · Light · Colour (+ Invert, Colour edit swatches) · Texture → Reset adjustments.
 *
 * - "All" Brightness / Contrast / Saturation keep the CSS `adjust` path (instant, exported everywhere).
 * - Every other setting, and every Foreground / Background setting, is real pixel math: a ≤ 720 px proxy
 *   renders the live preview on the next animation frame; release / Enter / a 400 ms pause commits the
 *   full-resolution bake (image worker, lossless PNG) from the untouched base as ONE undo step.
 */

const PREVIEW_EDGE = 720;
const SETTLE_MS = 400;
const LEGACY: AdjustKey[] = ["brightness", "contrast", "saturation"];
const GROUPS = ["White balance", "Light", "Colour", "Texture"] as const;
const TRACK: Partial<Record<AdjustKey, string>> = {
  temperature: "linear-gradient(90deg,#3b82f6,#e5e7eb 50%,#facc15)",
  tint: "linear-gradient(90deg,#22c55e,#e5e7eb 50%,#d946ef)",
};
const AREAS: { id: AdjustArea; label: string }[] = [
  { id: "all", label: "All" },
  { id: "background", label: "Background" },
  { id: "foreground", label: "Foreground" },
];

/** The cached subject matte at the working size, with a soft (feathered) boundary so area edits blend in. */
function areaMatte(m: { alpha: Float32Array; width: number; height: number }, W: number, H: number): Float32Array {
  return featherMask(resizeMask(m.alpha, m.width, m.height, W, H), W, H, Math.max(1, Math.round(Math.max(W, H) * 0.004)));
}

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Range + free-typing number box (clamped on blur / Enter, Escape reverts). Double-click resets to 0. */
function AdjustRow({
  label,
  aria,
  value,
  min,
  max,
  track,
  disabled,
  onChange,
  onCommit,
  onGesture,
}: {
  label: string;
  aria?: string;
  value: number;
  min: number;
  max: number;
  track?: string;
  disabled?: boolean;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
  onGesture?: (phase: "begin" | "end") => void;
}) {
  const name = aria ?? label;
  const [text, setText] = useState(String(value));
  const [typing, setTyping] = useState(false);
  const shown = typing ? text : String(value);
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)));
  const finish = () => {
    setTyping(false);
    const v = Number(text.trim());
    if (text.trim() === "" || !Number.isFinite(v)) return setText(String(value));
    const c = clamp(v);
    setText(String(c));
    if (c !== value) onCommit(c);
  };
  const bipolar = min < 0;
  return (
    <div className="space-y-1" data-adjust-row={name}>
      <div className="flex items-center justify-between gap-2 text-xs text-neutral-700">
        <span>{label}</span>
        <input
          type="text"
          inputMode="numeric"
          role="spinbutton"
          aria-label={name}
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          disabled={disabled}
          value={shown}
          onFocus={() => {
            setText(String(value));
            setTyping(true);
          }}
          onChange={(e) => setText(e.target.value.replace(/[^0-9-]/g, "").slice(0, 4))}
          onBlur={finish}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setText(String(value));
              setTyping(false);
              requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
            }
          }}
          className="h-7 w-12 rounded-md border border-neutral-300 bg-white text-center text-xs tabular-nums outline-none focus:border-violet-500 disabled:opacity-40"
        />
      </div>
      <div className="relative flex h-5 items-center">
        <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full" style={{ background: track ?? "#e5e7eb" }} />
        {bipolar && <div className="pointer-events-none absolute left-1/2 h-2.5 w-px -translate-x-1/2 bg-neutral-400" aria-hidden />}
        <input
          type="range"
          aria-label={name}
          min={min}
          max={max}
          step={1}
          value={value}
          disabled={disabled}
          onPointerDown={() => onGesture?.("begin")}
          onPointerUp={() => onGesture?.("end")}
          onPointerCancel={() => onGesture?.("end")}
          onLostPointerCapture={() => onGesture?.("end")}
          onDoubleClick={() => value !== 0 && onCommit(0)}
          onChange={(e) => onChange(clamp(Number(e.target.value)))}
          onKeyDown={(e) => e.stopPropagation()}
          className="relative w-full cursor-pointer appearance-none bg-transparent disabled:cursor-not-allowed disabled:opacity-40 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-neutral-300 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-neutral-300 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow"
        />
      </div>
    </div>
  );
}

interface Proxy {
  base: string;
  img: Rgba;
  alpha: Float32Array | null;
  swatches: Swatch[];
}

export default function AdjustPanelView({ target, onBack }: { target: ImageTarget; onBack: () => void }) {
  const isImage = target.type === "image";
  const el = isImage ? (target as ImageElement) : null;
  const legacy: ImageAdjust = { ...DEFAULT_ADJUST, ...(isImage ? (target as ImageElement).adjust : target.image.adjust) };
  const fresh = el ? freshAdjustments(el) : null;
  const stored: AdjustLayers = useMemo(() => (fresh ? sanitizeLayers(fresh) : {}), [fresh]);
  const base = el ? adjustBaseOf(el) : null;
  const locked = !!target.locked;

  const [area, setArea] = useState<AdjustArea>(fresh?.area ?? "all");
  const [draft, setDraft] = useState<AdjustLayers>(stored);
  const [swatch, setSwatch] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proxyState, setProxyState] = useState<Proxy | null>(null);
  const proxyLive = proxyState && proxyState.base === base ? proxyState : null;
  const proxyReady = !!proxyLive;
  /** Mirror for the animation-frame / async callbacks. */
  const proxy = useRef<Proxy | null>(null);
  useEffect(() => {
    proxy.current = proxyLive;
  }, [proxyLive]);
  const editing = useRef(false);
  /** A slider is held down: no settle commits, no resync from the store until release. */
  const holding = useRef(false);
  /** Bumped when a commit lands, so a late preview frame can't cover the committed pixels. */
  const gen = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const raf = useRef(0);
  const draftRef = useRef(draft);
  const queue = useRef<{ running: boolean; next: (() => Promise<void>) | null }>({ running: false, next: null });

  // The stored settings changed (commit, undo / redo, another tool): follow them unless a gesture is live.
  useEffect(() => {
    if (editing.current || holding.current) return;
    draftRef.current = stored;
    setDraft(stored);
  }, [stored]);
  useEffect(() => () => setAdjustPreview(null, null), []);

  // Proxy of the base (+ swatches), once per base.
  useEffect(() => {
    if (!base) return;
    let gone = false;
    (async () => {
      try {
        const img = await loadRgba(base, { maxEdge: PREVIEW_EDGE });
        if (gone) return;
        const p = { base, img, alpha: null, swatches: extractDominantColors(img, 5) };
        proxy.current = p;
        setProxyState(p);
      } catch (e) {
        if (!gone) setError(toolErrorMessage(e, "This image can't be adjusted."));
      }
    })();
    return () => {
      gone = true;
    };
  }, [base]);

  const ensureMask = useCallback(async (): Promise<boolean> => {
    const p = proxy.current;
    if (!p || !base) return false;
    if (p.alpha) return true;
    setBusy("Finding subject…");
    try {
      const m = await getSubjectMask(base);
      p.alpha = areaMatte(m, p.img.width, p.img.height);
      return true;
    } catch (e) {
      setError(toolErrorMessage(e, "The subject couldn't be found in this image."));
      return false;
    } finally {
      setBusy(null);
    }
  }, [base]);

  const renderPreview = useCallback(() => {
    if (raf.current || !el) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const p = proxy.current;
      if (!p) return;
      const layers = sanitizeLayers(draftRef.current);
      if (layersNeedMask(layers) && !p.alpha) return;
      const out = applyAdjustLayers(p.img, layers, p.alpha);
      const g = gen.current;
      rgbaToCanvas(out).toBlob((b) => b && g === gen.current && setAdjustPreview(el.id, URL.createObjectURL(b)), "image/webp", 0.92);
    });
  }, [el]);

  /** Serialized commits: the newest request wins, each starts from the current src. */
  const commit = useCallback(
    (layers: AdjustLayers, legacyPatch?: AdjustCommitLegacy) => {
      if (!el || !base) return;
      const id = el.id;
      const job = async () => {
        const cur = useEditor.getState().doc.pages.flatMap((p) => p.elements).find((e) => e.id === id);
        if (!cur || cur.type !== "image") return;
        const fromSrc = cur.src;
        const b = adjustBaseOf(cur);
        const clean = sanitizeLayers(layers);
        try {
          const full = await loadRgba(b);
          let out = null;
          if (!layersNeutral(clean)) {
            let alpha: Float32Array | null = null;
            if (layersNeedMask(clean)) {
              const m = await getSubjectMask(b);
              alpha = areaMatte(m, full.width, full.height);
            }
            out = encodeRgbaLossless(await runImageOp({ op: "adjust", img: full, layers: clean, alpha }));
          }
          commitAdjustments(id, fromSrc, { out, base: b, baseWidth: full.width, baseHeight: full.height, layers: clean, area, legacy: legacyPatch });
        } catch (e) {
          setError(toolErrorMessage(e, "The adjustment couldn't be applied."));
        }
      };
      const q = queue.current;
      q.next = job;
      if (q.running) return;
      q.running = true;
      setBusy((s) => s ?? "Applying…");
      (async () => {
        while (q.next) {
          const run = q.next;
          q.next = null;
          await run();
        }
        q.running = false;
        if (!holding.current && !timer.current) {
          editing.current = false;
          gen.current++;
          setAdjustPreview(null, null);
        }
        setBusy((s) => (s === "Applying…" ? null : s));
      })();
    },
    [el, base, area],
  );

  const scheduleCommit = useCallback(
    (now = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (holding.current && !now) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        commit(draftRef.current);
      }, now ? 0 : SETTLE_MS);
    },
    [commit],
  );

  const pixelOk = isImage && !locked && proxyReady;
  const layer: AdjustParams = draft[area] ?? {};
  const isLegacy = (k: AdjustKey) => area === "all" && LEGACY.includes(k);
  const valueOf = (k: AdjustKey) => (isLegacy(k) ? Math.round(legacy[k as keyof ImageAdjust] ?? 0) : (layer[k] ?? 0));

  const updateLayer = (fn: (p: AdjustParams) => AdjustParams) => {
    editing.current = true;
    const next = { ...draftRef.current, [area]: fn({ ...(draftRef.current[area] ?? {}) }) };
    draftRef.current = next;
    setDraft(next);
    renderPreview();
  };

  const change = (k: AdjustKey, v: number, settle = true) => {
    if (isLegacy(k)) return setAdjust(k as keyof ImageAdjust, v);
    if (!pixelOk) return;
    updateLayer((p) => ({ ...p, [k]: v }));
    if (settle) scheduleCommit();
  };
  const commitValue = (k: AdjustKey, v: number) => {
    if (isLegacy(k)) return change(k, v);
    change(k, v, false);
    scheduleCommit(true);
  };
  const gesture = (k: AdjustKey) => (phase: "begin" | "end") => {
    if (isLegacy(k)) return sliderGesture(phase);
    if (phase === "begin") {
      editing.current = true;
      holding.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    } else if (holding.current) {
      holding.current = false;
      scheduleCommit(true);
    }
  };

  const pickArea = async (a: AdjustArea) => {
    setError(null);
    if (a !== "all" && !(await ensureMask())) return;
    setArea(a);
    setSwatch(null);
    if (el) rememberArea(el.id, a);
  };

  const autoAdjust = () => {
    const p = proxy.current;
    if (!p || !isImage) return;
    const auto = computeAutoAdjust(p.img);
    if (area === "all") {
      const { brightness = 0, contrast = 0, ...rest } = auto;
      const next = { ...draftRef.current, all: { ...(draftRef.current.all ?? {}), temperature: 0, tint: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, vibrance: 0, ...rest } };
      editing.current = true;
      draftRef.current = next;
      setDraft(next);
      commit(next, { brightness, contrast });
    } else {
      updateLayer((cur) => ({ ...cur, ...auto }));
      scheduleCommit(true);
    }
  };

  const edits = layer.colorEdits ?? [];
  const swatches = proxyLive?.swatches ?? [];
  const selected = swatches.find((s) => s.hex === swatch) ?? null;
  const editOf = (hex: string): ColorEdit | undefined => edits.find((e) => e.targetHex === hex);
  const setEdit = (k: "hue" | "saturation" | "lightness", v: number, settle = true) => {
    if (!selected || !pixelOk) return;
    updateLayer((p) => {
      const list = [...(p.colorEdits ?? [])];
      const i = list.findIndex((e) => e.targetHex === selected.hex);
      const cur: ColorEdit = i >= 0 ? list[i] : { targetHex: selected.hex, targetHue: selected.hue, hue: 0, saturation: 0, lightness: 0 };
      const nextEdit = { ...cur, [k]: v };
      if (i >= 0) list[i] = nextEdit;
      else list.push(nextEdit);
      return { ...p, colorEdits: list };
    });
    if (settle) scheduleCommit();
  };
  const resetColour = () => {
    if (!selected) return;
    updateLayer((p) => ({ ...p, colorEdits: (p.colorEdits ?? []).filter((e) => e.targetHex !== selected.hex) }));
    scheduleCommit(true);
  };

  const anyPixel = !layersNeutral(stored);
  const canReset = !isDefaultAdjust(legacy) || anyPixel || (isImage ? (target as ImageElement).filter !== "none" : target.image.filter !== "none");
  const reset = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    editing.current = false;
    gen.current++;
    setAdjustPreview(null, null);
    resetAllAdjustments(target.id);
    setSwatch(null);
  };
  const close = () => useEditor.getState().setSidePanel(null);
  const disabledPixel = !pixelOk;

  return (
    <div className="flex min-h-full flex-col" data-adjust-panel="">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Go back" onClick={onBack} className="-ml-1 flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
            <ArrowLeft size={18} />
          </button>
          <h3 className="text-sm font-semibold">Adjust</h3>
        </div>
        <button type="button" aria-label="Close adjust" onClick={close} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 space-y-5">
        <section aria-label="Select area" className="space-y-2">
          <h4 className="text-sm font-semibold text-neutral-800">Select area</h4>
          <div role="radiogroup" aria-label="Select area" className="flex gap-1.5">
            {AREAS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={area === a.id}
                data-adjust-area={a.id}
                disabled={a.id !== "all" && disabledPixel}
                onClick={() => void pickArea(a.id)}
                className={cx(
                  "rounded-full border px-3 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40",
                  area === a.id ? "border-violet-600 bg-violet-600 text-white" : "border-neutral-300 text-neutral-700 hover:bg-neutral-50",
                )}
              >
                {a.label}
              </button>
            ))}
          </div>
          {!isImage && <p className="text-xs text-neutral-500">Frames support Brightness, Contrast and Saturation. Select an image for every adjustment.</p>}
        </section>

        <button
          type="button"
          disabled={!pixelOk}
          onClick={autoAdjust}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Wand2 size={15} aria-hidden /> Auto-adjust
        </button>
        {busy && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-neutral-600" data-adjust-busy="">
            <Loader2 size={13} className="animate-spin" aria-hidden /> {busy}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900" data-adjust-error="">
            {error}
          </p>
        )}

        {GROUPS.map((g) => (
          <section key={g} aria-label={g} className="space-y-3" data-adjust-group={g}>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-neutral-800">{g}</h4>
              {g === "Colour" && (
                <label className="flex items-center gap-2 text-xs text-neutral-700">
                  Invert
                  <button
                    type="button"
                    role="switch"
                    aria-label="Invert"
                    aria-checked={!!layer.invert}
                    disabled={disabledPixel}
                    onClick={() => {
                      updateLayer((p) => ({ ...p, invert: !p.invert }));
                      scheduleCommit(true);
                    }}
                    className={cx("relative h-5 w-9 rounded-full transition-colors disabled:opacity-40", layer.invert ? "bg-violet-600" : "bg-neutral-300")}
                  >
                    <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", layer.invert ? "left-[18px]" : "left-0.5")} />
                  </button>
                </label>
              )}
            </div>
            {ADJUST_SLIDERS.filter((s) => s.group === g).map((s) => (
              <AdjustRow
                key={s.key}
                label={s.label}
                value={valueOf(s.key)}
                min={s.min}
                max={s.max}
                track={TRACK[s.key]}
                disabled={isLegacy(s.key) ? locked : disabledPixel}
                onGesture={gesture(s.key)}
                onChange={(v) => change(s.key, v)}
                onCommit={(v) => commitValue(s.key, v)}
              />
            ))}
            {g === "Colour" && (
              <div className="space-y-2" data-colour-edit="">
                <h5 className="text-xs font-medium text-neutral-700">Colour edit</h5>
                <div role="group" aria-label="Colour edit swatches" className="flex flex-wrap gap-2">
                  {swatches.map((s) => {
                    const on = swatch === s.hex;
                    const edited = !!editOf(s.hex);
                    return (
                      <button
                        key={s.hex}
                        type="button"
                        aria-label={`Colour ${s.hex}`}
                        aria-pressed={on}
                        data-swatch={s.hex}
                        disabled={disabledPixel}
                        onClick={() => setSwatch(on ? null : s.hex)}
                        className={cx("relative h-8 w-8 rounded-full border border-black/10 disabled:opacity-40", on ? "ring-2 ring-violet-600 ring-offset-2" : "hover:ring-2 hover:ring-neutral-300 hover:ring-offset-1")}
                        style={{ background: s.hex }}
                      >
                        {edited && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-white bg-violet-600" aria-hidden />}
                      </button>
                    );
                  })}
                  {!swatches.length && isImage && <span className="text-xs text-neutral-500">{proxyReady ? "No distinct colours found." : "Reading colours…"}</span>}
                </div>
                {selected && (
                  <div className="space-y-3 rounded-lg border border-neutral-200 p-2.5" data-colour-edit-sliders={selected.hex}>
                    {(
                      [
                        ["hue", "Hue", "Selected colour hue"],
                        ["saturation", "Saturation", "Selected colour saturation"],
                        ["lightness", "Brightness", "Selected colour lightness"],
                      ] as const
                    ).map(([k, label, aria]) => (
                      <AdjustRow
                        key={k}
                        label={label}
                        aria={aria}
                        value={editOf(selected.hex)?.[k] ?? 0}
                        min={-100}
                        max={100}
                        disabled={disabledPixel}
                        onGesture={(phase) => {
                          if (phase === "begin") {
                            editing.current = true;
                            holding.current = true;
                          } else if (holding.current) {
                            holding.current = false;
                            scheduleCommit(true);
                          }
                        }}
                        onChange={(v) => setEdit(k, v)}
                        onCommit={(v) => {
                          setEdit(k, v, false);
                          scheduleCommit(true);
                        }}
                      />
                    ))}
                    <button type="button" onClick={resetColour} disabled={!editOf(selected.hex)} className="text-xs font-medium text-violet-700 hover:underline disabled:text-neutral-400 disabled:no-underline">
                      Reset colour
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        ))}
      </div>
      <div className="sticky bottom-0 -mx-4 mt-4 border-t border-neutral-200 bg-white px-4 py-3">
        <button
          type="button"
          disabled={!canReset || locked}
          onClick={reset}
          className="w-full rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Reset adjustments
        </button>
      </div>
    </div>
  );
}

type AdjustCommitLegacy = Partial<Pick<ImageAdjust, "brightness" | "contrast" | "saturation">>;
