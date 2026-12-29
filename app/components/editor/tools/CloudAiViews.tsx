"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import type { ImageElement } from "@/lib/schema";
import { encodeRgba, loadRgba } from "@/lib/imageTools/raster";
import { cloudGenerateBg, getAiStatus, lastEngine, reportEngine, subscribeEngines, type AiAction, type AiStatus, type EngineInfo } from "@/lib/image/cloudClient";
import { commitImagePixels } from "./toolActions";
import { cx } from "../ui";

/**
 * Batch 30: Cloud AI pieces of the Image Studio (loaded with the lazy Tools chunk, never at startup):
 * - EngineBadge: an honest pill saying which engine ran (Cloud AI · Gemini / Cloudflare / Modal GPU, or Local mode);
 * - GrabTextBoxes: the detected text boxes over a crisp preview of the photo, numbered like the list, each one a
 *   toggle, so a box drawn around artwork can be switched off BEFORE any pixel is erased;
 * - BgGeneratePanel: BG Generator (Cloudflare Workers AI) inside the Reimagine sheet: nothing is sent until
 *   Generate is clicked; subject cut-out (Modal → on-device), generated background, contact shadow, Before/After,
 *   Apply = ONE undo step.
 */

const expected = (action: AiAction | undefined, s: AiStatus | null): EngineInfo | null => {
  if (!action || !s) return null;
  if (action === "grab-text-ocr") return s.gemini ? { engine: "cloud", providerLabel: "Cloud AI · Gemini" } : s.ocrSpace ? { engine: "cloud", providerLabel: "Cloud AI · OCR.space" } : { engine: "local", providerLabel: "Local mode" };
  if (action === "generate-bg") return s.cloudflare ? { engine: "cloud", providerLabel: "Cloud AI · Cloudflare" } : null;
  return s.modal ? { engine: "cloud", providerLabel: "Cloud AI · Modal GPU" } : { engine: "local", providerLabel: "Local mode" };
};

/** `info` = what ran (shown as is); otherwise the last run of `action`, or (before any run) the configured engine. */
export function EngineBadge({ action, info, className }: { action?: AiAction; info?: EngineInfo | null; className?: string }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [status, setStatus] = useState<AiStatus | null>(null);
  useEffect(() => subscribeEngines(bump), []);
  useEffect(() => {
    if (info || !action) return;
    let live = true;
    void getAiStatus().then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, [action, info]);
  const shown = info ?? (action ? lastEngine(action) : null) ?? expected(action, status);
  if (!shown) return null;
  const cloud = shown.engine === "cloud";
  return (
    <span
      data-engine-badge={shown.engine}
      data-engine-label={shown.providerLabel}
      title={cloud ? "Processed by a cloud AI model through Kanvas's server" : shown.fallbackReason ? "Cloud AI was unavailable, so this ran on your device" : "Runs on your device"}
      className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", cloud ? "bg-violet-100 text-violet-800" : "bg-neutral-100 text-neutral-700", className)}
    >
      <span aria-hidden className={cx("h-1.5 w-1.5 rounded-full", cloud ? "bg-violet-600" : "bg-neutral-500")} />
      {shown.providerLabel}
      {!cloud && shown.fallbackReason ? " · cloud unavailable" : ""}
    </span>
  );
}

export type BoxLine = { text: string; on: boolean; bbox: { x0: number; y0: number; x1: number; y1: number } };

/** Detected text boxes over the photo; clicking a box ticks / unticks the same block as the list's checkbox. */
export function GrabTextBoxes({ src, natW, natH, lines, onToggle }: { src: string; natW: number; natH: number; lines: readonly BoxLine[]; onToggle: (i: number) => void }) {
  if (!natW || !natH) return null;
  const pct = (v: number, of: number) => `${Math.max(0, Math.min(100, (v / of) * 100))}%`;
  return (
    <figure className="m-0 space-y-1" data-grabtext-preview="">
      <div className="relative overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100" style={{ aspectRatio: `${natW} / ${natH}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data/blob URL preview of the user's own photo */}
        <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none object-fill" />
        {lines.map((l, i) => (
          <button
            key={i}
            type="button"
            data-grabtext-box={i}
            aria-pressed={l.on}
            aria-label={`Detected box ${i + 1}: ${l.text.trim().slice(0, 60)}`}
            onClick={() => onToggle(i)}
            className={cx("absolute rounded-[3px] border-2 text-left", l.on ? "border-violet-600 bg-violet-500/20" : "border-dashed border-neutral-500 bg-white/25")}
            style={{ left: pct(l.bbox.x0, natW), top: pct(l.bbox.y0, natH), width: pct(l.bbox.x1 - l.bbox.x0, natW), height: pct(l.bbox.y1 - l.bbox.y0, natH) }}
          >
            <span className={cx("absolute -left-0.5 -top-4 rounded px-1 text-[10px] font-bold leading-4", l.on ? "bg-violet-600 text-white" : "bg-neutral-500 text-white")}>{i + 1}</span>
          </button>
        ))}
      </div>
      <figcaption className="text-[11px] text-neutral-500">Only ticked boxes are erased and turned into text. Click a box to skip it.</figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- BG Generator (Cloudflare Workers AI)

export const BG_PRESETS = ["Royal Udaipur wedding mandap with warm marigold bokeh", "Soft studio gradient backdrop", "Golden-hour beach with gentle waves", "Garden lawn with fairy lights at dusk"] as const;
export const BG_UNAVAILABLE = "Cloud AI background generator unavailable right now";
export const BG_PROMPT_MAX = 400;

const reasonText = (r: string) =>
  r === "PROVIDER_RATE_LIMITED" || r === "RATE_LIMITED" || r === "HTTP_429"
    ? `${BG_UNAVAILABLE} (busy). Try again in a few minutes.`
    : r === "PROVIDER_NOT_CONFIGURED"
      ? `${BG_UNAVAILABLE}: it isn't set up on this Kanvas server.`
      : `${BG_UNAVAILABLE}. Your image was not changed.`;

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((ok, fail) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => fail(new Error("The image could not be read."));
    i.src = src;
  });

/** Generated background (cover-fitted) + soft contact shadow + the halo-free subject, at the photo's size. */
export async function compositeOnBackground(bgSrc: string, cutoutSrc: string, width: number, height: number) {
  const [bg, cut] = await Promise.all([loadImage(bgSrc), loadImage(cutoutSrc)]);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const x = c.getContext("2d", { willReadFrequently: true })!;
  const k = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
  const bw = bg.naturalWidth * k;
  const bh = bg.naturalHeight * k;
  x.imageSmoothingQuality = "high";
  x.drawImage(bg, (width - bw) / 2, (height - bh) / 2, bw, bh);
  // Contact shadow: the subject's silhouette, darkened, blurred and nudged down.
  const blur = Math.max(2, Math.round(Math.max(width, height) / 120));
  x.save();
  x.globalAlpha = 0.32;
  x.filter = `brightness(0) blur(${blur}px)`;
  x.drawImage(cut, 0, Math.round(height * 0.012), width, height);
  x.restore();
  x.drawImage(cut, 0, 0, width, height);
  const data = x.getImageData(0, 0, width, height).data;
  return { width, height, data, preview: c.toDataURL("image/jpeg", 0.85) };
}

export function BgGeneratePanel({ el }: { el: ImageElement | null }) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [result, setResult] = useState<{ fromSrc: string; preview: string; enc: ReturnType<typeof encodeRgba> } | null>(null);
  const [before, setBefore] = useState(false);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  if (!el) return <p className="text-sm text-neutral-600">Select an image to generate a new background behind its subject.</p>;
  const stale = result && result.fromSrc !== el.src;
  const generate = async () => {
    const text = prompt.trim();
    if (!text) return setError("Describe the background first.");
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    setDone(null);
    setResult(null);
    try {
      const from = el.src;
      setBusy("Finding the subject…");
      const full = await loadRgba(from, { maxEdge: 2048, signal: c.signal });
      const { removeImageBackground } = await import("@/lib/bgRemover");
      const cut = await removeImageBackground(from, { signal: c.signal, matte: {} });
      setBusy("Generating the background…");
      const bg = await cloudGenerateBg(text, full.width, full.height, c.signal);
      if (!bg.ok) {
        reportEngine("generate-bg", { engine: "local", providerLabel: "Local mode", fallbackReason: bg.reason });
        setError(reasonText(bg.reason));
        return;
      }
      setBusy("Placing the subject…");
      const out = await compositeOnBackground(bg.data.image, cut.src, full.width, full.height);
      if (c.signal.aborted) return;
      const engine: EngineInfo = { engine: "cloud", providerLabel: "Cloud AI · Cloudflare" };
      reportEngine("generate-bg", engine);
      setInfo(engine);
      setResult({ fromSrc: from, preview: out.preview, enc: encodeRgba(out) });
    } catch (e) {
      if (!c.signal.aborted) setError(e instanceof Error && e.message ? e.message : BG_UNAVAILABLE);
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        setBusy(null);
      }
    }
  };
  const apply = () => {
    if (!result || stale) return;
    if (!commitImagePixels(el.id, result.fromSrc, result.enc)) return setError("The image changed meanwhile; nothing was applied.");
    setResult(null);
    setDone("New background applied. Press Ctrl+Z to undo.");
  };
  return (
    <section aria-label="Generate a background" className="space-y-3 rounded-lg border border-violet-200 bg-violet-50/40 p-3" data-bg-generate="">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-neutral-800">Generate with Cloud AI</h4>
        {info && <EngineBadge info={info} />}
      </div>
      <label className="block text-xs font-medium text-neutral-700">
        Describe the new background
        <textarea
          aria-label="Background prompt"
          value={prompt}
          maxLength={BG_PROMPT_MAX}
          rows={2}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="Royal Udaipur wedding mandap with warm marigold bokeh"
          className="mt-1 w-full resize-none rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm focus:border-violet-500 focus:outline-none"
        />
      </label>
      <div role="group" aria-label="Background styles" className="flex flex-wrap gap-1.5">
        {BG_PRESETS.map((p) => (
          <button key={p} type="button" onClick={() => setPrompt(p)} className={cx("rounded-full border px-2 py-0.5 text-[11px]", prompt === p ? "border-violet-500 bg-violet-100 text-violet-800" : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50")}>
            {p.split(" with ")[0]}
          </button>
        ))}
      </div>
      <button type="button" disabled={!!busy || !prompt.trim() || el.locked} onClick={() => void generate()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
        {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Sparkles size={15} aria-hidden />} Generate
      </button>
      {busy && (
        <div role="status" className="flex items-center justify-between text-xs text-neutral-700" data-bg-generate-busy="">
          <span>{busy}</span>
          <button type="button" onClick={() => ctrl.current?.abort()} className="font-medium text-violet-700 hover:underline">
            Stop
          </button>
        </div>
      )}
      {error && (
        <p role="alert" data-bg-generate-error="" className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
          {error}
        </p>
      )}
      {result && !stale && (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-lg border border-neutral-200">
            {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the composite */}
            <img src={before ? el.src : result.preview} alt={before ? "Before" : "After: subject on the generated background"} data-bg-generate-preview={before ? "before" : "after"} className="block w-full" />
          </div>
          <div className="flex gap-2">
            <button type="button" aria-pressed={before} onClick={() => setBefore((b) => !b)} className="flex-1 rounded-lg border border-neutral-300 py-1.5 text-xs font-medium hover:bg-neutral-50">
              {before ? "Show after" : "Show before"}
            </button>
            <button type="button" onClick={() => setResult(null)} className="flex-1 rounded-lg border border-neutral-300 py-1.5 text-xs font-medium hover:bg-neutral-50">
              Discard
            </button>
            <button type="button" onClick={apply} className="flex-1 rounded-lg bg-violet-600 py-1.5 text-xs font-semibold text-white hover:bg-violet-700">
              Apply
            </button>
          </div>
        </div>
      )}
      {done && (
        <p role="status" data-tool-done="" className="text-xs text-emerald-700">
          {done}
        </p>
      )}
      <p className="text-[11px] text-neutral-500">The prompt and your photo&apos;s size go to Kanvas&apos;s server, which asks Cloudflare Workers AI for the background; the subject is cut out on this device (or Modal GPU when set up).</p>
    </section>
  );
}
