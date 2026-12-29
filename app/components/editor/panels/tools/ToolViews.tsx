"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Eraser, Loader2, ScanText, SplitSquareHorizontal, Sparkles, Undo2, Wand2, X } from "lucide-react";
import type { ImageElement } from "@/lib/schema";
import { useImageTools, type Tier2Id, type ToolView } from "@/store/imageTools";
import { planUpscale, resizeMask, type AutoFocusOptions, type FocusMode, type RetouchOptions, type Rgba } from "@/lib/imageTools/core";
import { encodeRgba, encodeRgbaLossless, loadRgba, rgbaToCanvas, sourceSize, toolErrorMessage } from "@/lib/imageTools/raster";
import { runImageOp } from "@/lib/imageTools/runner";
import { runInpaint } from "@/lib/imageInpaint";
import { getSubjectMask } from "@/lib/imageMaskCache";
import { subjectMaskProblem } from "@/lib/imageTools/geometry";
import { markConfidence, recognizeLines } from "@/lib/ocr";
import { applyCutout, restoreOriginal } from "../../BgRemoverButton";
import { commitGrabText, commitImagePixels, commitMagicGrabLayers } from "../../tools/toolActions";
import { runMagicGrab } from "@/lib/image/magicGrabRun";
import { cloudBlocksToLines, dropGraphicFalsePositives, mergeOcrBlocks, planCheckedGrabText, prepareOcrImage, type GrabLine } from "@/lib/image/grabText";
import { MAX_UPLOAD_CHARS, cloudGrabText, withCloud } from "@/lib/image/cloudClient";
import { rgbaToDataUrl, upscaleHybrid } from "@/lib/image/cloudImages";
import { BgGeneratePanel, EngineBadge, GrabTextBoxes } from "../../tools/CloudAiViews";
import { BgRefineStudio, DEFAULT_DENOISE, DEFAULT_DETAIL, GrabRefineStudio, MagicRemoverStudio, PixelEraserStudio, PortionBlurStudio, UpscaleCompareStudio } from "../../tools/studioViews";
import { SliderField, cx } from "../../ui";

/**
 * Batch 9 (B9-TOOLS-T1): the on-device tool views of the Tools panel. This
 * module (and every pixel / OCR / mask module it uses) is loaded with a
 * dynamic import the first time a tool opens: none of it is in startup JS.
 */

const isAbort = (e: unknown) => (e as { name?: string })?.name === "AbortError";

/** Sticky "← Tools" header (the back button keeps the shared "Go back" name). */
export function ToolHeader({ title, onBack, subtitle }: { title: string; onBack: () => void; subtitle?: string }) {
  return (
    <div className="sticky top-0 z-10 -mx-4 mb-3 border-b border-neutral-100 bg-white px-4 pb-2">
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Go back" onClick={onBack} className="-ml-1 flex h-8 items-center gap-1 rounded-md px-1.5 text-sm text-neutral-600 hover:bg-neutral-100">
          <ArrowLeft size={16} /> Tools
        </button>
      </div>
      <h3 className="mt-1 text-sm font-semibold text-neutral-900">{title}</h3>
      {subtitle && <p className="text-xs text-neutral-500">{subtitle}</p>}
    </div>
  );
}

function ApplyBar({ onCancel, onApply, applyLabel = "Apply", disabled, busy }: { onCancel: () => void; onApply: () => void; applyLabel?: string; disabled?: boolean; busy?: boolean }) {
  return (
    <div className="sticky bottom-0 -mx-4 mt-4 flex gap-2 border-t border-neutral-200 bg-white px-4 py-3">
      <button type="button" onClick={onCancel} className="flex-1 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50">
        Cancel
      </button>
      <button type="button" disabled={disabled || busy} onClick={onApply} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40">
        {applyLabel}
      </button>
    </div>
  );
}

function Busy({ label, onCancel }: { label: string; onCancel: () => void }) {
  return (
    <div role="status" aria-live="polite" data-tool-busy className="flex h-9 items-center gap-2 rounded-lg bg-violet-50 px-3 text-xs font-medium text-violet-800">
      <Loader2 size={14} className="animate-spin" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
      <button type="button" aria-label="Cancel" onClick={onCancel} className="flex h-6 w-6 items-center justify-center rounded hover:bg-violet-100">
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}

function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" data-tool-error className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
      <span className="flex-1">{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="shrink-0 rounded border border-red-300 bg-white px-2 py-0.5 font-medium hover:bg-red-100">
          Retry
        </button>
      )}
    </div>
  );
}

/** One cancellable job at a time; leaving the view aborts it. */
function useJob() {
  const ctrl = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const run = useCallback(async (label: string, fn: (signal: AbortSignal, status: (s: string) => void) => Promise<string | void>) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    setNote(null);
    setBusy(label);
    try {
      const msg = await fn(c.signal, (s) => !c.signal.aborted && setBusy(s));
      if (!c.signal.aborted && msg) setNote(msg);
    } catch (e) {
      if (!c.signal.aborted && !isAbort(e)) setError(toolErrorMessage(e));
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        setBusy(null);
      }
    }
  }, []);
  const cancel = useCallback(() => {
    ctrl.current?.abort();
    ctrl.current = null;
    setBusy(null);
  }, []);
  return { busy, error, note, run, cancel, setError };
}

/** Preview-size pixels of the element's real source (long edge ≤ 560). */
function usePreviewSource(src: string) {
  const [state, setState] = useState<{ src: string; img?: Rgba; error?: string }>({ src });
  useEffect(() => {
    const c = new AbortController();
    loadRgba(src, { maxEdge: 560, signal: c.signal }).then(
      (img) => !c.signal.aborted && setState({ src, img }),
      (e) => !c.signal.aborted && !isAbort(e) && setState({ src, error: toolErrorMessage(e) }),
    );
    return () => c.abort();
  }, [src]);
  return state.src === src ? state : { src };
}

/** Live preview canvas with a hold-to-compare Before / After toggle. */
function Preview({ original, result, onPick, busy }: { original?: Rgba; result?: Rgba; onPick?: (x: number, y: number) => void; busy?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [before, setBefore] = useState(false);
  const shown = before ? original : (result ?? original);
  useEffect(() => {
    const c = ref.current;
    if (!c || !shown) return;
    c.width = shown.width;
    c.height = shown.height;
    c.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(shown.data), shown.width, shown.height), 0, 0);
  }, [shown]);
  const ratio = original ? original.width / original.height : 4 / 3;
  return (
    <div className="space-y-2">
      <div className="relative w-full overflow-hidden rounded-lg border border-neutral-200 bg-[repeating-conic-gradient(#f4f4f5_0%_25%,#fff_0%_50%)] bg-[length:16px_16px]" style={{ aspectRatio: String(ratio) }}>
        {original ? (
          <canvas
            ref={ref}
            data-tool-preview={before ? "before" : "after"}
            aria-label={onPick ? "Preview: click to set the focus point" : "Preview"}
            onClick={(e) => {
              if (!onPick) return;
              const r = e.currentTarget.getBoundingClientRect();
              onPick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
            }}
            className={cx("block h-full w-full object-contain", onPick && "cursor-crosshair")}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-neutral-500">
            <Loader2 size={16} className="mr-1.5 animate-spin" aria-hidden /> Loading image…
          </div>
        )}
        {busy && original && <Loader2 size={16} className="absolute right-2 top-2 animate-spin text-white drop-shadow" aria-hidden />}
      </div>
      <button
        type="button"
        aria-pressed={before}
        aria-label="Hold to compare with the original"
        onPointerDown={() => setBefore(true)}
        onPointerUp={() => setBefore(false)}
        onPointerLeave={() => setBefore(false)}
        onKeyDown={(e) => (e.key === " " || e.key === "Enter") && setBefore(true)}
        onKeyUp={() => setBefore(false)}
        disabled={!result}
        className="w-full rounded-md border border-neutral-300 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
      >
        {before ? "Showing original" : "Hold to compare (Before / After)"}
      </button>
    </div>
  );
}

/** Debounced worker preview: re-runs when `key` changes, cancelling the previous run. */
function useProcessedPreview(img: Rgba | undefined, make: (img: Rgba) => Parameters<typeof runImageOp>[0] | null, key: string) {
  const [out, setOut] = useState<{ key: string; img: Rgba } | null>(null);
  const [working, setWorking] = useState(false);
  const makeRef = useRef(make);
  useEffect(() => {
    makeRef.current = make;
  });
  useEffect(() => {
    if (!img) return;
    const c = new AbortController();
    const t = setTimeout(() => {
      const job = makeRef.current(img);
      if (!job) return;
      setWorking(true);
      runImageOp(job, c.signal).then(
        (r) => !c.signal.aborted && setOut({ key, img: r }),
        () => {},
      ).finally(() => !c.signal.aborted && setWorking(false));
    }, 90);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [img, key]);
  return { result: out?.key === key ? out.img : undefined, working };
}

const back = () => useImageTools.getState().setView("root");

// ---------------------------------------------------------------- Upscale

function UpscaleView({ el }: { el: ImageElement }) {
  const [factor, setFactor] = useState<2 | 4>(2);
  const [detail, setDetail] = useState(DEFAULT_DETAIL);
  const [denoise, setDenoise] = useState(DEFAULT_DENOISE);
  const [nat, setNat] = useState<{ src: string; w: number; h: number } | null>(null);
  const [compare, setCompare] = useState(false);
  const [doneNote, setDoneNote] = useState<string | null>(null);
  const job = useJob();
  useEffect(() => {
    if (el.naturalWidth && el.naturalHeight) return;
    const c = new AbortController();
    sourceSize(el.src, c.signal).then(
      (s) => setNat({ src: el.src, w: s.width, h: s.height }),
      () => {},
    );
    return () => c.abort();
  }, [el.src, el.naturalWidth, el.naturalHeight]);
  const w = el.naturalWidth ?? (nat?.src === el.src ? nat.w : 0);
  const h = el.naturalHeight ?? (nat?.src === el.src ? nat.h : 0);
  const plan = w && h ? planUpscale(w, h, factor) : null;
  const atCap = plan ? plan.factor <= 1.001 : false;
  const apply = () =>
    job.run("Upscaling on this device…", async (signal, status) => {
      if (!plan || atCap) return;
      setDoneNote(null);
      const from = el.src;
      // Batch 28: real pixel upscaler in the worker (Lanczos-3 2× stages + edge-directed refine,
      // flat-zone denoise, luminance-only detail), from the full-resolution source.
      const src = await loadRgba(from, { maxEdge: 4096, signal });
      // Batch 30: Modal Real-ESRGAN first when configured on the server; the on-device upscaler otherwise.
      const up = await upscaleHybrid(src, factor, { width: plan.width, height: plan.height }, () => runImageOp({ op: "upscale", img: src, scale: factor, detail, denoise }, signal, (f) => status(`Upscaling on this device… ${Math.round(f * 100)}%`)), signal);
      const img = up.value;
      status("Saving…");
      const enc = encodeRgba(img);
      if (signal.aborted) return;
      if (!commitImagePixels(el.id, from, enc)) return "The image changed while upscaling; nothing was applied.";
      return `Upscaled to ${enc.width} × ${enc.height} px. Same size on the page, more detail.`;
    });
  return (
    <div className="flex min-h-full flex-col" data-tool-view="upscale">
      <ToolHeader title="Upscale" subtitle="On-device 2× / 4× upscale (max 4096 px)" onBack={back} />
      <div className="flex-1 space-y-4">
        <EngineBadge action="upscale" />
        <div role="radiogroup" aria-label="Upscale factor" className="flex gap-2">
          {([2, 4] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={factor === f}
              onClick={() => setFactor(f)}
              className={cx("flex-1 rounded-lg border py-2 text-sm font-medium", factor === f ? "border-violet-500 bg-violet-50 text-violet-700" : "border-neutral-300 hover:bg-neutral-50")}
            >
              {f}×
            </button>
          ))}
        </div>
        <p data-upscale-readout className="rounded-lg bg-neutral-50 px-3 py-2 text-sm tabular-nums text-neutral-800">
          {plan ? `Original: ${w} × ${h} px → Upscaled: ${plan.width} × ${plan.height} px` : "Reading image size…"}
        </p>
        {plan?.capped && !atCap && <p className="text-xs text-amber-700">Capped at 4096 px on the long edge ({Math.round(plan.factor * 100) / 100}× instead of {factor}×).</p>}
        {atCap && <p className="text-xs text-amber-700">This image is already 4096 px or larger on its long edge, so it can&apos;t be upscaled further.</p>}
        <SliderField label="Detail enhancement" min={0} max={100} value={detail} onChange={setDetail} />
        <SliderField label="Denoise" min={0} max={100} value={denoise} onChange={setDenoise} />
        <button
          type="button"
          disabled={!plan || atCap || !!job.busy || el.locked}
          onClick={() => setCompare(true)}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-40"
        >
          <SplitSquareHorizontal size={15} aria-hidden /> Compare before / after
        </button>
        <p className="text-xs text-neutral-500">The image keeps its exact place and size on the page; only its pixel density changes.</p>
        {job.busy && <Busy label={job.busy} onCancel={job.cancel} />}
        {job.error && <ErrorNote message={job.error} onRetry={apply} />}
        {(job.note ?? doneNote) && <p role="status" data-tool-done className="text-xs text-emerald-700">{job.note ?? doneNote}</p>}
        {compare && <UpscaleCompareStudio el={el} factor={factor} detail={detail} denoise={denoise} onClose={() => setCompare(false)} onApplied={setDoneNote} />}
      </div>
      <ApplyBar onCancel={back} onApply={apply} disabled={!plan || atCap} busy={!!job.busy} />
    </div>
  );
}

// ---------------------------------------------------------------- Auto Focus

function AutoFocusView({ el }: { el: ImageElement }) {
  const pv = usePreviewSource(el.src);
  const [mode, setMode] = useState<FocusMode>("subject");
  const [o, setO] = useState({ blur: 12, feather: 4, dim: 0, desaturate: 0, swap: false, focusX: 0.5, focusY: 0.5, size: 0.28 });
  const [mask, setMask] = useState<{ src: string; alpha: Float32Array; w: number; h: number } | null>(null);
  const [maskState, setMaskState] = useState<{ src: string; status: "loading" | "failed"; message?: string } | null>(null);
  const job = useJob();
  useEffect(() => {
    const c = new AbortController();
    getSubjectMask(el.src, { signal: c.signal }).then(
      (m) => {
        if (c.signal.aborted) return;
        // No usable subject (empty or whole-image mask): fall back to manual focus.
        const problem = subjectMaskProblem(m.alpha);
        if (problem) {
          setMaskState({ src: el.src, status: "failed", message: problem });
          setMode((cur) => (cur === "subject" ? "radial" : cur));
          return;
        }
        setMask({ src: el.src, alpha: m.alpha, w: m.width, h: m.height });
      },
      (e) => {
        if (c.signal.aborted || isAbort(e)) return;
        setMaskState({ src: el.src, status: "failed", message: toolErrorMessage(e, "Subject detection failed.") });
        setMode((m) => (m === "subject" ? "radial" : m));
      },
    );
    return () => c.abort();
  }, [el.src]);
  const haveMask = mask?.src === el.src ? mask : null;
  const failed = maskState?.src === el.src && maskState.status === "failed" ? maskState : null;
  const effMode: FocusMode = mode === "subject" && !haveMask ? "subject" : mode;
  const options = (): AutoFocusOptions => ({ mode: effMode, blur: o.blur, feather: o.feather, dim: o.dim, desaturate: o.desaturate, swap: o.swap, focusX: o.focusX, focusY: o.focusY, size: o.size });
  const key = JSON.stringify([options(), !!haveMask]);
  const { result, working } = useProcessedPreview(
    pv.img,
    (img) => {
      if (effMode === "subject" && !haveMask) return null;
      const subject = haveMask && effMode === "subject" ? resizeMask(haveMask.alpha, haveMask.w, haveMask.h, img.width, img.height) : null;
      return { op: "autoFocus", img, subject, options: options() };
    },
    key,
  );
  const apply = () =>
    job.run("Applying focus on this device…", async (signal, status) => {
      const from = el.src;
      const full = await loadRgba(from, { signal });
      const subject = haveMask && effMode === "subject" ? resizeMask(haveMask.alpha, haveMask.w, haveMask.h, full.width, full.height) : null;
      const out = await runImageOp({ op: "autoFocus", img: full, subject, options: options() }, signal);
      status("Saving…");
      const enc = encodeRgba(out);
      if (!commitImagePixels(el.id, from, enc)) return "The image changed meanwhile; nothing was applied.";
      back();
    });
  const set = (p: Partial<typeof o>) => setO((cur) => ({ ...cur, ...p }));
  return (
    <div className="flex min-h-full flex-col" data-tool-view="autofocus">
      <ToolHeader title="Auto Focus" subtitle="Keep the subject sharp, soften the rest" onBack={back} />
      <div className="flex-1 space-y-3">
        <Preview original={pv.img} result={result} busy={working} onPick={effMode !== "subject" ? (x, y) => set({ focusX: x, focusY: y }) : undefined} />
        {pv.error && <ErrorNote message={pv.error} />}
        <div role="radiogroup" aria-label="Focus mode" className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["subject", "Subject"],
              ["radial", "Radial"],
              ["tilt", "Tilt-shift"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              disabled={m === "subject" && !!failed}
              onClick={() => setMode(m)}
              className={cx("rounded-md border py-1.5 text-xs font-medium disabled:opacity-40", mode === m ? "border-violet-500 bg-violet-50 text-violet-700" : "border-neutral-300 hover:bg-neutral-50")}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === "subject" && !haveMask && !failed && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-neutral-600">
            <Loader2 size={13} className="animate-spin" aria-hidden /> Finding the subject (on this device)…
          </p>
        )}
        {failed && <p role="status" data-autofocus-fallback className="text-xs text-amber-700">{failed.message} Using manual focus: click the preview to set the focus point.</p>}
        <SliderField label="Background blur" min={0} max={30} value={o.blur} onChange={(v) => set({ blur: v })} />
        <SliderField label="Edge feather" min={0} max={12} value={o.feather} onChange={(v) => set({ feather: v })} />
        {effMode !== "subject" && <SliderField label="Focus size" min={5} max={80} value={Math.round(o.size * 100)} onChange={(v) => set({ size: v / 100 })} />}
        <SliderField label="Dim background" min={0} max={100} value={o.dim} onChange={(v) => set({ dim: v })} />
        <SliderField label="Desaturate background" min={0} max={100} value={o.desaturate} onChange={(v) => set({ desaturate: v })} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={o.swap} onChange={(e) => set({ swap: e.target.checked })} className="h-4 w-4 accent-violet-600" />
          Swap focus ({o.swap ? "focus background" : "focus subject"})
        </label>
        {job.busy && <Busy label={job.busy} onCancel={job.cancel} />}
        {job.error && <ErrorNote message={job.error} onRetry={apply} />}
        {job.note && <p role="status" className="text-xs text-neutral-600">{job.note}</p>}
      </div>
      <ApplyBar onCancel={back} onApply={apply} disabled={!pv.img || (effMode === "subject" && !haveMask)} busy={!!job.busy} />
    </div>
  );
}

// ---------------------------------------------------------------- Face Retouch

function RetouchView({ el }: { el: ImageElement }) {
  const pv = usePreviewSource(el.src);
  const [o, setO] = useState<RetouchOptions>({ smoothness: 40, warmth: 0, brightness: 0, clarity: 0 });
  const job = useJob();
  const { result, working } = useProcessedPreview(pv.img, (img) => ({ op: "retouch", img, options: o }), JSON.stringify(o));
  const identity = !o.smoothness && !o.warmth && !o.brightness && !o.clarity;
  const apply = () =>
    job.run("Retouching on this device…", async (signal, status) => {
      const from = el.src;
      const full = await loadRgba(from, { signal });
      const out = await runImageOp({ op: "retouch", img: full, options: o }, signal);
      status("Saving…");
      if (!commitImagePixels(el.id, from, encodeRgba(out))) return "The image changed meanwhile; nothing was applied.";
      back();
    });
  const set = (p: Partial<RetouchOptions>) => setO((cur) => ({ ...cur, ...p }));
  return (
    <div className="flex min-h-full flex-col" data-tool-view="retouch">
      <ToolHeader title="Face Retouch" subtitle="On-device skin & tone smoothing" onBack={back} />
      <div className="flex-1 space-y-3">
        <Preview original={pv.img} result={identity ? undefined : result} busy={working} />
        {pv.error && <ErrorNote message={pv.error} />}
        <SliderField label="Smoothness" min={0} max={100} value={o.smoothness} onChange={(v) => set({ smoothness: v })} />
        <SliderField label="Warmth" min={0} max={100} value={o.warmth} onChange={(v) => set({ warmth: v })} />
        <SliderField label="Brightness" min={0} max={100} value={o.brightness} onChange={(v) => set({ brightness: v })} />
        <SliderField label="Clarity" min={0} max={100} value={o.clarity} onChange={(v) => set({ clarity: v })} />
        <p className="text-xs text-neutral-500">Edge-aware: eyes, hair and outlines stay crisp. Nothing leaves this device.</p>
        {job.busy && <Busy label={job.busy} onCancel={job.cancel} />}
        {job.error && <ErrorNote message={job.error} onRetry={apply} />}
        {job.note && <p role="status" className="text-xs text-neutral-600">{job.note}</p>}
      </div>
      <ApplyBar onCancel={back} onApply={apply} disabled={!pv.img || identity} busy={!!job.busy} />
    </div>
  );
}

// ---------------------------------------------------------------- Magic Eraser

function EraserView({ el }: { el: ImageElement }) {
  // Batch 29: the Magic Eraser (Magic Remover) runs in the studio workspace and opens at once.
  const [open, setOpen] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex min-h-full flex-col" data-tool-view="eraser">
      <ToolHeader title="Magic Eraser" subtitle="Brush over anything to remove it (on this device)" onBack={back} />
      <div className="flex-1 space-y-3">
        <EngineBadge action="inpaint" />
        <button
          type="button"
          disabled={el.locked}
          onClick={() => {
            setNote(null);
            setOpen(true);
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40"
        >
          <Eraser size={15} aria-hidden /> Open Magic Eraser
        </button>
        {note && (
          <p role="status" data-tool-done className="text-xs text-emerald-700">
            {note}
          </p>
        )}
        <p className="text-xs text-neutral-500">Paint what to remove, preview the result as often as you like, then Apply: everything lands as one undo step. Pixels outside the brushed area never change.</p>
      </div>
      {open && !el.locked && <MagicRemoverStudio el={el} onClose={() => setOpen(false)} onApplied={() => setNote("Removed. Press Ctrl+Z to undo.")} />}
    </div>
  );
}

// ---------------------------------------------------------------- Magic Grab

function MagicGrabView({ el }: { el: ImageElement }) {
  const job = useJob();
  const [refine, setRefine] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const grab = () =>
    job.run("Finding subject…", async (signal, status) => {
      setDone(null);
      const from = el.src;
      const res = await runMagicGrab(el, { signal, onStage: (stage, f) => status(`${stage} ${Math.round(f * 100)}%`) });
      if (signal.aborted) return;
      status("Separating layers…");
      if (!commitMagicGrabLayers(el.id, from, res.bg, res.subject, res.layout)) return "The image changed meanwhile; nothing was applied.";
      return "Subject grabbed onto its own layer (selected: drag it anywhere). Press Ctrl+Z to undo.";
    });
  return (
    <div className="flex min-h-full flex-col" data-tool-view="grab">
      <ToolHeader title="Magic Grab" subtitle="Lift the subject onto its own layer" onBack={back} />
      <div className="flex-1 space-y-3">
        <EngineBadge action="inpaint" />
        <p className="text-sm text-neutral-700">Kanvas finds the main subject, lifts it onto a tightly cropped layer in exactly the same place, and rebuilds the background behind it. Move, resize or restyle the subject on its own afterwards.</p>
        <button type="button" disabled={!!job.busy || el.locked} onClick={grab} className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
          <Sparkles size={15} aria-hidden /> Grab subject
        </button>
        <button type="button" disabled={!!job.busy || el.locked} onClick={() => setRefine(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-violet-300 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-40">
          <Wand2 size={15} aria-hidden /> Refine grab
        </button>
        {job.busy && <Busy label={job.busy} onCancel={job.cancel} />}
        {job.error && <ErrorNote message={job.error} onRetry={grab} />}
        {(job.note || done) && (
          <p role="status" data-tool-done className="text-xs text-emerald-700">
            {job.note ?? done}
          </p>
        )}
      </div>
      {refine && !el.locked && <GrabRefineStudio el={el} onClose={() => setRefine(false)} onDone={setDone} />}
    </div>
  );
}

// ---------------------------------------------------------------- Grab Text

export const NO_TEXT_FOUND = "No readable text found in this image";

function GrabTextView({ el }: { el: ImageElement }) {
  const job = useJob();
  const { ocr, setOcr, toggleLine, setAllLines, setLineText } = useImageTools();
  const res = ocr && ocr.targetId === el.id && ocr.fromSrc === el.src ? ocr : null;
  const find = () =>
    job.run("Loading text recognition…", async (signal, status) => {
      const from = el.src;
      const img = await loadRgba(from, { maxEdge: 2400, signal });
      // Batch 30: Cloud AI first (Gemini Vision → OCR.space on the server: readable text only, never artwork),
      // then the on-device reader below when no provider is configured or the cloud call fails.
      const local = async (): Promise<GrabLine[]> => {
        status("Loading text recognition…");
        // Batch 29: contrast normalisation + 2× upsampling of small images; boxes map back by 1 / scale.
        const prep = prepareOcrImage(img);
        const canvas = rgbaToCanvas(prep.img);
        const raw = await recognizeLines(canvas, { signal, onProgress: (st, p) => status(st === "recognizing" ? `Reading text… ${Math.round(p * 100)}%` : "Loading text recognition…") });
        const k = 1 / prep.scale;
        const mapped = raw.map((l) => ({ ...l, bbox: { x0: l.bbox.x0 * k, y0: l.bbox.y0 * k, x1: l.bbox.x1 * k, y1: l.bbox.y1 * k } }));
        // Batch 29: words → lines / paragraphs, confidence < 35 % and empty text dropped, alignment kept.
        // Batch 30: then boxes that are really artwork (doves, hands, borders read as junk glyphs) are dropped.
        return dropGraphicFalsePositives(mergeOcrBlocks(mapped), img.width, img.height);
      };
      const read = await withCloud(
        "grab-text-ocr",
        async () => {
          status("Finding text with Cloud AI…");
          const up = rgbaToDataUrl(img, { maxEdge: 2048, type: "image/jpeg", quality: 0.92 });
          if (up.dataUrl.length > MAX_UPLOAD_CHARS) return { ok: false, reason: "IMAGE_TOO_LARGE" };
          const r = await cloudGrabText(up.dataUrl, signal);
          if (!r?.ok) return r;
          return { ok: true, provider: r.provider, data: cloudBlocksToLines(r.data.blocks, img.width / r.data.width) };
        },
        local,
        signal,
      );
      if (signal.aborted) return;
      const clean = read.value;
      // Batch 10: low-confidence / unreadable lines are kept (visible) but unchecked.
      setOcr({ targetId: el.id, fromSrc: from, natW: img.width, natH: img.height, lines: markConfidence(clean), engine: { engine: read.engine, providerLabel: read.providerLabel, fallbackReason: read.fallbackReason } });
      if (!clean.length) return NO_TEXT_FOUND;
    });
  const convert = () =>
    job.run("Converting to editable text…", async (signal, status) => {
      const r = useImageTools.getState().ocr;
      if (!r) return;
      const chosen = r.lines.filter((l) => l.on);
      if (!chosen.some((l) => l.text.trim())) return "Select at least one line.";
      const full = await loadRgba(r.fromSrc, { maxEdge: 4096, signal });
      // Batch 30: only the ticked blocks (list checkboxes / preview boxes) are planned, erased and converted.
      const plan = planCheckedGrabText(el, full, r.lines, full.width / r.natW);
      if (!plan.texts.length) return "Nothing to convert.";
      status("Removing the original text…");
      const cleaned = await runInpaint(full, plan.mask, { signal, dilate: 0, quality: "high", onProgress: (f) => status(`Removing the original text… ${Math.round(f * 100)}%`) });
      status("Saving…");
      if (!commitGrabText(el.id, r.fromSrc, encodeRgbaLossless(cleaned), plan.texts)) return "The image changed meanwhile; nothing was applied.";
      setOcr(null);
      return `${plan.texts.length} text layer${plan.texts.length === 1 ? "" : "s"} created. Press Ctrl+Z to undo.`;
    });
  const on = res?.lines.filter((l) => l.on).length ?? 0;
  const lowCount = res?.lines.filter((l) => l.lowConfidence).length ?? 0;
  const [hideLow, setHideLow] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <div className="flex min-h-full flex-col" data-tool-view="grabtext">
      <ToolHeader title="Grab Text" subtitle="Turn text in a photo into editable text" onBack={back} />
      <div className="flex-1 space-y-3">
        <EngineBadge action="grab-text-ocr" info={res?.engine ?? null} />
        {!res && (
          <button type="button" disabled={!!job.busy} onClick={find} className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
            <ScanText size={15} aria-hidden /> Find text
          </button>
        )}
        {res && res.lines.length > 0 && (
          <>
            <GrabTextBoxes src={res.fromSrc} natW={res.natW} natH={res.natH} lines={res.lines} onToggle={toggleLine} />
            <div className="flex items-center justify-between text-xs text-neutral-600">
              <span data-grabtext-count={res.lines.length}>
                {res.lines.length} block{res.lines.length === 1 ? "" : "s"} found · {on} selected
              </span>
              <button type="button" onClick={() => setAllLines(on !== res.lines.length)} className="font-medium text-violet-700 hover:underline">
                {on === res.lines.length ? "Select none" : "Select all"}
              </button>
            </div>
            {lowCount > 0 && (
              <div className="flex items-center gap-2 text-[11px] text-neutral-500">
                <span>{lowCount} low-confidence line{lowCount === 1 ? "" : "s"} unticked</span>
                <button type="button" aria-pressed={!hideLow} data-grabtext-filter={hideLow ? "hidden" : "all"} onClick={() => setHideLow((v) => !v)} className="h-6 rounded-full border border-neutral-300 px-2 font-medium text-neutral-700 hover:bg-neutral-100">
                  {hideLow ? "Show all" : "Hide low-confidence"}
                </button>
              </div>
            )}
            <ul aria-label="Detected text" className="max-h-56 space-y-1 overflow-y-auto">
              {res.lines.map((l, i) =>
                hideLow && l.lowConfidence ? null : (
                  <li key={i} data-low-confidence={l.lowConfidence ? "" : undefined} data-align={l.align ?? "left"} className="flex items-start gap-2 rounded-md px-1 py-1 text-sm hover:bg-neutral-50">
                    <input type="checkbox" aria-label={`Use text block ${i + 1}`} checked={l.on} onChange={() => toggleLine(i)} className="mt-1.5 h-4 w-4 shrink-0 accent-violet-600" />
                    {editing === i ? (
                      <textarea
                        aria-label={`Text block ${i + 1}`}
                        value={l.text}
                        autoFocus
                        rows={Math.min(3, Math.max(1, Math.ceil(l.text.length / 28)))}
                        onChange={(e) => setLineText(i, e.target.value)}
                        onBlur={() => setEditing(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
                            e.preventDefault();
                            e.stopPropagation();
                            setEditing(null);
                          }
                        }}
                        className="min-w-0 flex-1 resize-none rounded border border-violet-400 bg-white px-1 py-0.5 text-sm focus:outline-none"
                      />
                    ) : (
                      <span className={cx("min-w-0 flex-1 break-words py-0.5", l.lowConfidence && "text-neutral-500")} style={{ textAlign: l.align ?? "left" }}>
                        {l.text.trim()}
                      </span>
                    )}
                    {editing !== i && (
                      <button type="button" aria-label={`Edit text block ${i + 1}`} onClick={() => setEditing(i)} className="mt-0.5 shrink-0 rounded px-1 text-[11px] font-medium text-violet-700 hover:bg-violet-50">
                        Edit
                      </button>
                    )}
                    {l.lowConfidence && <span className="mt-1 shrink-0 rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold text-amber-800">Low confidence</span>}
                  </li>
                ),
              )}
            </ul>
            <button type="button" disabled={!on || !!job.busy} onClick={convert} className="w-full rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
              Convert to editable text
            </button>
          </>
        )}
        {job.busy && <Busy label={job.busy} onCancel={job.cancel} />}
        {job.error && <ErrorNote message={job.error} onRetry={res ? convert : find} />}
        {job.note && (
          <p role="status" data-tool-done className="text-xs text-neutral-700">
            {job.note}
          </p>
        )}
        <p className="text-xs text-neutral-500">Cloud AI (when set up on the Kanvas server) reads only real text and skips artwork; otherwise text recognition runs on this device and its English model loads from Kanvas on first use. Edit any block before converting; colour, weight, size and alignment are matched to the photo.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- BG Remover (panel tile)

function BgRemoverView({ el }: { el: ImageElement }) {
  const job = useJob();
  const [refine, setRefine] = useState(false);
  const run = () =>
    job.run("Loading AI model…", async (signal, status) => {
      const from = el.src;
      const { removeImageBackground } = await import("@/lib/bgRemover");
      // Batch 28: studio matte (edge snap + halo decontamination at up to 2560 px).
      const out = await removeImageBackground(from, { signal, matte: {}, onProgress: (s) => status(s === "loading_model" ? "Loading AI model…" : "Removing background…") });
      if (!applyCutout(el.id, from, out.src)) return "The image changed meanwhile; nothing was applied.";
      void import("@/lib/imageMaskCache").then((m) => m.seedFromCutout(from, out.src)).catch(() => {});
      return "Background removed. Press Ctrl+Z to undo.";
    });
  return (
    <div className="flex min-h-full flex-col" data-tool-view="bg-remover">
      <ToolHeader title="BG Remover" subtitle="Remove the background (runs on this device)" onBack={back} />
      <div className="flex-1 space-y-3">
        <EngineBadge action="remove-bg" />
        <button type="button" disabled={!!job.busy || el.locked} onClick={run} className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
          <Wand2 size={15} aria-hidden /> Remove background
        </button>
        {el.bgRemoved && el.originalSrc && (
          <button type="button" disabled={!!job.busy || el.locked} onClick={() => setRefine(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-violet-300 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-40">
            <Sparkles size={15} aria-hidden /> Refine edges
          </button>
        )}
        {el.bgRemoved && el.originalSrc && (
          <button type="button" onClick={() => restoreOriginal(el.id)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50">
            <Undo2 size={15} aria-hidden /> Restore original
          </button>
        )}
        <p className="text-xs text-neutral-500">Edges are snapped to the photo and cleaned of background colour (halo) automatically. Use Refine edges to shift, feather, or brush-correct the cut-out.</p>
        {job.busy && <Busy label={job.busy} onCancel={job.cancel} />}
        {job.error && <ErrorNote message={job.error} onRetry={run} />}
        {job.note && <p role="status" data-tool-done className="text-xs text-emerald-700">{job.note}</p>}
      </div>
      {refine && <BgRefineStudio el={el} onClose={() => setRefine(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------- Batch 28: Pixel Eraser / Portion Blur (studio)

function StudioEntryView({ el, view, title, subtitle }: { el: ImageElement; view: "pixel-eraser" | "portion-blur"; title: string; subtitle: string }) {
  const [open, setOpen] = useState(true);
  const Studio = view === "pixel-eraser" ? PixelEraserStudio : PortionBlurStudio;
  return (
    <div className="flex min-h-full flex-col" data-tool-view={view}>
      <ToolHeader title={title} subtitle={subtitle} onBack={back} />
      <div className="flex-1 space-y-3">
        <button type="button" disabled={el.locked} onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-40">
          Open {title}
        </button>
        <p className="text-xs text-neutral-500">Edits run at the image&apos;s full resolution and apply as one undo step.</p>
      </div>
      {open && !el.locked && <Studio el={el} onClose={() => setOpen(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------- Tier 2: honest info sheets (no network)

export const TIER2_INFO: Record<Tier2Id, { title: string; what: string }> = {
  "magic-edit": { title: "Magic Edit", what: "Brush over part of a photo and describe what should appear there; a generative model paints it in." },
  "image-to-video": { title: "Image to Video", what: "Animates a still photo into a short video clip with natural motion." },
  "bg-generator": { title: "BG Generator", what: "Generates a brand-new background behind your subject from a text prompt." },
  "magic-expand": { title: "Magic Expand", what: "Extends a photo beyond its edges (outpainting) to fit a new size or ratio." },
  "magic-layers": { title: "Magic Layers", what: "Splits a flat image into separate editable layers for every object and text block." },
};

function Tier2View({ id, el }: { id: Tier2Id; el: ImageElement | null }) {
  const info = TIER2_INFO[id];
  const live = id === "bg-generator";
  return (
    <div className="space-y-3" data-tool-view="tier2" data-tier2={id}>
      <ToolHeader title={info.title} onBack={back} />
      <span data-ai-api-badge className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
        Requires AI API / GPU
      </span>
      <p className="text-sm text-neutral-700">{info.what}</p>
      {live ? (
        <p className="text-sm text-neutral-600">This needs a generative model, so it runs on Cloud AI (Cloudflare Workers AI) through Kanvas&apos;s server when an administrator has set it up.</p>
      ) : (
        <p className="text-sm text-neutral-600">
          This needs a large generative model: a cloud AI API key or a self-hosted GPU backend. Kanvas&apos;s on-device tools can&apos;t run it in the browser, so it&apos;s planned for Tier 2 and is not available yet.
        </p>
      )}
      <p className="text-xs text-neutral-500">Nothing is sent anywhere from this sheet{live ? " until you click Generate" : ""}.</p>
      {live && <BgGeneratePanel el={el} />}
    </div>
  );
}

// ---------------------------------------------------------------- dispatcher

export default function ToolViewHost({ view, el }: { view: ToolView; el: ImageElement | null }) {
  if (typeof view === "object") return <Tier2View id={view.info} el={el} />;
  if (!el)
    return (
      <div className="space-y-3">
        <ToolHeader title="Tools" onBack={back} />
        <p className="text-sm text-neutral-600">This tool works on image elements. Select an image to use it.</p>
      </div>
    );
  switch (view) {
    case "upscale":
      return <UpscaleView key={el.id} el={el} />;
    case "autofocus":
      return <AutoFocusView key={el.id} el={el} />;
    case "retouch":
      return <RetouchView key={el.id} el={el} />;
    case "eraser":
      return <EraserView key={el.id} el={el} />;
    case "grab":
      return <MagicGrabView key={el.id} el={el} />;
    case "grabtext":
      return <GrabTextView key={el.id} el={el} />;
    case "bg-remover":
      return <BgRemoverView key={el.id} el={el} />;
    case "pixel-eraser":
      return <StudioEntryView key={el.id} el={el} view="pixel-eraser" title="Pixel Eraser" subtitle="Erase or restore exact pixels" />;
    case "portion-blur":
      return <StudioEntryView key={el.id} el={el} view="portion-blur" title="Portion Blur" subtitle="Blur a brushed, rectangular or elliptical area" />;
    default:
      return null;
  }
}
