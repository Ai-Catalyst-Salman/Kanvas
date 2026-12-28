"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { ImageElement } from "@/lib/schema";
import { downscaleRgba, type Rgba } from "@/lib/imageTools/core";
import { decodeSource, encodeRgba, loadRgba, rgbaToCanvas, toolErrorMessage } from "@/lib/imageTools/raster";
import { runImageOp } from "@/lib/imageTools/runner";
import {
  STUDIO_WORK_EDGE,
  StrokePainter,
  historyOf,
  paintStrokes,
  pushHistory,
  redoHistory,
  undoHistory,
  unionRect,
  workDims,
  type DirtyRect,
  type History,
  type StrokeRec,
  type StudioPoint,
  type Viewport,
} from "@/lib/image/studioCore";
import { ERASER_SIZE_MAX, ERASER_SIZE_MIN, eraserComposite } from "@/lib/image/pixelEraser";
import { BLUR_FEATHER_MAX, BLUR_RADIUS_MAX, BLUR_RADIUS_MIN, blurSigma, buildBlurMask, compositeMask, type BlurShape } from "@/lib/image/portionBlur";
import { DEFAULT_DECONTAMINATE } from "@/lib/image/bgMatting";
import { BG_CUTOUT_EDGE, cutoutMatte } from "@/lib/image/bgCutout";
import { DEFAULT_DENOISE, DEFAULT_DETAIL, upscalePlanFor } from "@/lib/image/upscaler";
import { commitImagePixels } from "./toolActions";
import ImageEditWorkspace from "./ImageEditWorkspace";
import { SliderField, cx } from "../ui";

/**
 * Batch 28: the Image Studio tools (lazy, with the tool views): Pixel Eraser, Portion Blur,
 * BG Remover › Refine edges and the Upscale compare view. Every tool records its edits as vectors in
 * NATIVE image px (strokes, shapes, slider values) and previews them on a ≤ 2048 px working copy;
 * Apply replays them at native resolution in the image worker and commits ONE undo step
 * (commitImagePixels: same element id, frame, rotation and page position; only src / natural size).
 */

const isAbort = (e: unknown) => (e as { name?: string })?.name === "AbortError";

/** Exact-size decode of any image source. */
async function loadExact(src: string, w: number, h: number, signal?: AbortSignal): Promise<Rgba> {
  const bmp = await decodeSource(src, signal);
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.imageSmoothingQuality = "high";
    x.drawImage(bmp, 0, 0, w, h);
    return { width: w, height: h, data: x.getImageData(0, 0, w, h).data };
  } finally {
    bmp.close();
  }
}

/** Put a dirty rectangle (or everything) of an Rgba into its canvas. */
function blit(c: HTMLCanvasElement, img: Rgba, r?: DirtyRect | null) {
  const ctx = c.getContext("2d");
  if (!ctx) return;
  const id = new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height);
  if (!r) ctx.putImageData(id, 0, 0);
  else ctx.putImageData(id, 0, 0, r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
}

const cloneRgba = (img: Rgba): Rgba => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });

/** One cancellable studio job with a progress fraction. */
function useStudioJob() {
  const ctrl = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<{ label: string; progress?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const run = useCallback(async (label: string, fn: (signal: AbortSignal, progress: (f: number, label?: string) => void) => Promise<void>) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    setBusy({ label, progress: 0 });
    try {
      await fn(c.signal, (f, l) => !c.signal.aborted && setBusy((b) => ({ label: l ?? b?.label ?? label, progress: f })));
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
  return { busy, error, run, cancel, setError };
}

/** Native (≤ maxEdge) + working (≤ 2048) copies of a source, with canvases for display. */
interface Session {
  src: string;
  native: Rgba;
  work: Rgba;
  /** work px per native px. */
  k: number;
  before: HTMLCanvasElement;
  after: HTMLCanvasElement;
  out: Rgba;
}

function useSession(src: string, maxEdge: number) {
  const [s, setS] = useState<{ src: string; session?: Session; error?: string }>({ src });
  useEffect(() => {
    const c = new AbortController();
    loadRgba(src, { maxEdge, signal: c.signal }).then(
      (native) => {
        if (c.signal.aborted) return;
        const d = workDims(native.width, native.height, STUDIO_WORK_EDGE);
        const work = d.k < 1 ? downscaleRgba(native, d.width, d.height) : cloneRgba(native);
        setS({ src, session: { src, native, work, k: work.width / native.width, before: rgbaToCanvas(work), after: rgbaToCanvas(work), out: cloneRgba(work) } });
      },
      (e) => !c.signal.aborted && !isAbort(e) && setS({ src, error: toolErrorMessage(e) }),
    );
    return () => c.abort();
  }, [src, maxEdge]);
  return s.src === src ? s : { src };
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-neutral-600">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-lg bg-neutral-100 p-1">
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(v)}
            className={cx("min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-xs font-medium", value === v ? "bg-white text-violet-700 shadow-sm" : "text-neutral-600 hover:text-neutral-900")}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

const Loading = ({ error }: { error?: string }) => (
  <p role={error ? "alert" : "status"} className={cx("text-xs", error ? "text-red-700" : "text-neutral-500")}>
    {error ?? "Loading the image at full resolution…"}
  </p>
);

// ---------------------------------------------------------------- Pixel Eraser

export function PixelEraserStudio({ el, onClose }: { el: ImageElement; onClose: () => void }) {
  const { session, error: loadError } = useSession(el.src, 4096);
  const [hist, setHist] = useState<History<StrokeRec[]>>(() => historyOf([]));
  const [mode, setMode] = useState<"erase" | "restore">("erase");
  const [size, setSize] = useState(48);
  const [hardness, setHardness] = useState(80);
  const [strength, setStrength] = useState(100);
  const [version, setVersion] = useState(0);
  const maskRef = useRef<{ src: string; m: Uint8ClampedArray } | null>(null);
  const live = useRef<{ painter: StrokePainter; stroke: StrokeRec } | null>(null);
  const job = useStudioJob();

  /** The working-resolution erase mask (0..255) of this session (handlers only). */
  const ensureMask = (s: Session) => {
    const cur = maskRef.current;
    if (cur && cur.src === s.src && cur.m.length === s.work.width * s.work.height) return cur.m;
    const fresh = new Uint8ClampedArray(s.work.width * s.work.height);
    maskRef.current = { src: s.src, m: fresh };
    return fresh;
  };
  const rebuild = (strokes: StrokeRec[]) => {
    if (!session) return;
    const mk = ensureMask(session);
    mk.fill(0);
    paintStrokes(mk, session.work.width, session.work.height, strokes, session.k);
    eraserComposite(session.work, mk, session.out);
    blit(session.after, session.out);
    setVersion((v) => v + 1);
  };
  const paint = (pts: StudioPoint[]) => {
    const l = live.current;
    if (!l || !session) return;
    const dirty = l.painter.add(pts);
    if (!dirty) return;
    eraserComposite(session.work, ensureMask(session), session.out, dirty);
    blit(session.after, session.out, dirty);
    setVersion((v) => v + 1);
  };
  const pointer = session
    ? {
        down: (p: StudioPoint, vp: Viewport) => {
          const stroke: StrokeRec = { mode: mode === "erase" ? "add" : "sub", radius: size / 2 / vp.scale, hardness: hardness / 100, strength: strength / 100, points: [p] };
          live.current = { painter: new StrokePainter(ensureMask(session), session.work.width, session.work.height, stroke, session.k), stroke };
          paint([p]);
        },
        move: (p: StudioPoint, _vp: Viewport, dragging: boolean) => {
          if (!dragging || !live.current) return;
          live.current.stroke.points.push(p);
          paint([p]);
        },
        up: () => {
          const l = live.current;
          live.current = null;
          if (l) setHist((h) => pushHistory(h, [...h.present, l.stroke]));
        },
      }
    : undefined;
  const apply = () =>
    job.run("Erasing at full resolution…", async (signal, progress) => {
      if (!session) return;
      const from = el.src;
      const out = await runImageOp({ op: "pixelErase", img: session.native, strokes: hist.present, srcW: session.native.width, srcH: session.native.height }, signal, progress);
      progress(1, "Saving…");
      const enc = encodeRgba(out);
      if (signal.aborted) return;
      if (!commitImagePixels(el.id, from, enc)) throw new Error("The image changed meanwhile; nothing was applied.");
      onClose();
    });
  return (
    <ImageEditWorkspace
      title="Pixel Eraser"
      tool="pixel-eraser"
      ready={!!session}
      iw={session?.native.width ?? el.naturalWidth ?? 1}
      ih={session?.native.height ?? el.naturalHeight ?? 1}
      before={session?.before ?? null}
      after={session?.after ?? null}
      version={version}
      brushPx={session ? size : null}
      pointer={pointer}
      canUndo={hist.past.length > 0}
      canRedo={hist.future.length > 0}
      onUndo={() => {
        const h = undoHistory(hist);
        setHist(h);
        rebuild(h.present);
      }}
      onRedo={() => {
        const h = redoHistory(hist);
        setHist(h);
        rebuild(h.present);
      }}
      onReset={() => {
        setHist((h) => pushHistory(h, []));
        rebuild([]);
      }}
      onCancel={onClose}
      onApply={apply}
      applyDisabled={!session || hist.present.length === 0}
      busy={job.busy}
      onCancelBusy={job.cancel}
      error={job.error}
    >
      {!session && <Loading error={loadError} />}
      <Segmented label="Brush" value={mode} options={[["erase", "Erase"], ["restore", "Restore"]]} onChange={setMode} />
      <SliderField label="Brush size" min={ERASER_SIZE_MIN} max={ERASER_SIZE_MAX} value={size} onChange={setSize} />
      <SliderField label="Hardness" min={0} max={100} value={hardness} onChange={setHardness} />
      <SliderField label="Strength" min={10} max={100} value={strength} onChange={setStrength} />
      <p className="text-xs text-neutral-500">
        Erase makes pixels transparent; Restore paints the original pixels back. Works on the full {session ? `${session.native.width} × ${session.native.height}` : ""} px image. Space-drag to pan, wheel to zoom.
      </p>
    </ImageEditWorkspace>
  );
}

// ---------------------------------------------------------------- Portion Blur

interface BlurDoc {
  shapes: BlurShape[];
  strokes: StrokeRec[];
  invert: boolean;
}

type ShapeDrag = { kind: "new" | "move" | "resize"; index: number; ax: number; ay: number; orig: BlurShape };

const normShape = (s: BlurShape): BlurShape => ({ kind: s.kind, x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) });

export function PortionBlurStudio({ el, onClose }: { el: ImageElement; onClose: () => void }) {
  const { session, error: loadError } = useSession(el.src, 4096);
  const [hist, setHist] = useState<History<BlurDoc>>(() => historyOf<BlurDoc>({ shapes: [], strokes: [], invert: false }));
  const [draft, setDraft] = useState<BlurDoc | null>(null);
  const [tool, setTool] = useState<"brush" | "rect" | "ellipse">("rect");
  const [brushMode, setBrushMode] = useState<"blur" | "unblur">("blur");
  const [size, setSize] = useState(60);
  const [softness, setSoftness] = useState(40);
  const [radius, setRadius] = useState(12);
  const [feather, setFeather] = useState(6);
  const [selected, setSelected] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [blurred, setBlurred] = useState<{ key: string; img: Rgba } | null>(null);
  const job = useStudioJob();
  const drag = useRef<ShapeDrag | { kind: "stroke"; stroke: StrokeRec } | null>(null);
  const raf = useRef(0);
  const docNow = draft ?? hist.present;
  const blurKey = session ? `${session.src}|${radius}` : "";
  const blurImg = blurred?.key === blurKey ? blurred.img : null;

  // Blurred working copy (worker), re-made when the strength changes.
  useEffect(() => {
    if (!session) return;
    const c = new AbortController();
    const t = setTimeout(() => {
      runImageOp({ op: "blur", img: session.work, sigma: blurSigma(radius) * session.k }, c.signal).then(
        (img) => !c.signal.aborted && setBlurred({ key: `${session.src}|${radius}`, img }),
        () => {},
      );
    }, 120);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [session, radius]);

  // Preview: mask at working resolution, composited over the blurred copy.
  const doc = useRef(docNow);
  useEffect(() => {
    doc.current = docNow;
  });
  const refresh = useCallback(
    (d: BlurDoc, f: number) => {
      if (!session || !blurImg) return;
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => {
        const maskW = buildBlurMask(session.work.width, session.work.height, { ...d, feather: f }, session.k);
        const out = compositeMask(session.work, blurImg, maskW);
        session.out.data.set(out.data);
        blit(session.after, session.out);
        setVersion((v) => v + 1);
      });
    },
    [session, blurImg],
  );
  useEffect(() => {
    refresh(doc.current, feather);
  }, [refresh, feather]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const commit = (d: BlurDoc) => {
    setHist((h) => pushHistory(h, d));
    setDraft(null);
    refresh(d, feather);
  };
  const live = (d: BlurDoc) => {
    setDraft(d);
    refresh(d, feather);
  };

  const hitShape = (p: StudioPoint, vp: Viewport): { index: number; corner: number } | null => {
    const tol = 10 / vp.scale;
    const shapes = docNow.shapes;
    if (selected !== null && shapes[selected]) {
      const s = shapes[selected];
      const corners = [
        [s.x, s.y],
        [s.x + s.w, s.y],
        [s.x, s.y + s.h],
        [s.x + s.w, s.y + s.h],
      ];
      const c = corners.findIndex(([cx0, cy0]) => Math.abs(p.x - cx0) <= tol && Math.abs(p.y - cy0) <= tol);
      if (c >= 0) return { index: selected, corner: c };
    }
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i];
      if (p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h) return { index: i, corner: -1 };
    }
    return null;
  };

  const pointer = session
    ? {
        down: (p: StudioPoint, vp: Viewport) => {
          if (tool === "brush") {
            const stroke: StrokeRec = { mode: brushMode === "blur" ? "add" : "sub", radius: size / 2 / vp.scale, hardness: 1 - softness / 100, strength: 1, points: [p] };
            drag.current = { kind: "stroke", stroke };
            live({ ...hist.present, strokes: [...hist.present.strokes, stroke] });
            return;
          }
          const hit = hitShape(p, vp);
          if (hit && hit.corner >= 0) {
            const s = docNow.shapes[hit.index];
            const ax = hit.corner % 2 === 0 ? s.x + s.w : s.x;
            const ay = hit.corner < 2 ? s.y + s.h : s.y;
            drag.current = { kind: "resize", index: hit.index, ax, ay, orig: s };
          } else if (hit) {
            setSelected(hit.index);
            drag.current = { kind: "move", index: hit.index, ax: p.x, ay: p.y, orig: docNow.shapes[hit.index] };
          } else {
            const s: BlurShape = { kind: tool, x: p.x, y: p.y, w: 0, h: 0 };
            const shapes = [...hist.present.shapes, s];
            setSelected(shapes.length - 1);
            drag.current = { kind: "new", index: shapes.length - 1, ax: p.x, ay: p.y, orig: s };
            setDraft({ ...hist.present, shapes });
          }
        },
        move: (p: StudioPoint, _vp: Viewport, dragging: boolean) => {
          const d = drag.current;
          if (!dragging || !d) return;
          if (d.kind === "stroke") {
            d.stroke.points.push(p);
            live({ ...hist.present, strokes: [...hist.present.strokes.filter((s) => s !== d.stroke), d.stroke] });
            return;
          }
          const base = draft ?? hist.present;
          const shapes = [...base.shapes];
          if (d.kind === "move") shapes[d.index] = { ...d.orig, x: d.orig.x + p.x - d.ax, y: d.orig.y + p.y - d.ay };
          else shapes[d.index] = normShape({ kind: d.orig.kind, x: d.ax, y: d.ay, w: p.x - d.ax, h: p.y - d.ay });
          live({ ...base, shapes });
        },
        up: (_p: StudioPoint, vp: Viewport) => {
          const d = drag.current;
          drag.current = null;
          if (!d) return;
          if (d.kind === "stroke") return commit({ ...hist.present, strokes: [...hist.present.strokes, d.stroke] });
          const cur = draft ?? hist.present;
          const s = cur.shapes[d.index];
          if (d.kind === "new" && (!s || s.w * vp.scale < 4 || s.h * vp.scale < 4)) {
            setDraft(null);
            setSelected(null);
            refresh(hist.present, feather);
            return;
          }
          commit(cur);
        },
      }
    : undefined;

  const overlay = (vp: Viewport) => {
    const ox = (vp.cw - vp.iw * vp.scale) / 2 + vp.tx;
    const oy = (vp.ch - vp.ih * vp.scale) / 2 + vp.ty;
    return docNow.shapes.map((s, i) => (
      <div
        key={i}
        aria-hidden
        data-blur-shape={s.kind}
        className={cx("pointer-events-none absolute border-2 border-dashed", i === selected ? "border-violet-500" : "border-white/90", s.kind === "ellipse" && "rounded-[50%]")}
        style={{ left: ox + s.x * vp.scale, top: oy + s.y * vp.scale, width: s.w * vp.scale, height: s.h * vp.scale, boxShadow: "0 0 0 1px rgba(0,0,0,.35)" }}
      >
        {i === selected &&
          [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ].map(([hx, hy]) => <span key={`${hx}${hy}`} className="absolute h-2.5 w-2.5 rounded-sm border border-violet-600 bg-white" style={{ left: `calc(${hx * 100}% - 6px)`, top: `calc(${hy * 100}% - 6px)` }} />)}
      </div>
    ));
  };

  const setDoc = (d: BlurDoc) => commit(d);
  const empty = !docNow.shapes.length && !docNow.strokes.length && !docNow.invert;
  const apply = () =>
    job.run("Blurring at full resolution…", async (signal, progress) => {
      if (!session) return;
      const from = el.src;
      const out = await runImageOp(
        { op: "portionBlur", img: session.native, options: { radius, feather, invert: hist.present.invert, shapes: hist.present.shapes, strokes: hist.present.strokes }, srcW: session.native.width, srcH: session.native.height },
        signal,
        progress,
      );
      progress(1, "Saving…");
      const enc = encodeRgba(out);
      if (signal.aborted) return;
      if (!commitImagePixels(el.id, from, enc)) throw new Error("The image changed meanwhile; nothing was applied.");
      onClose();
    });
  return (
    <ImageEditWorkspace
      title="Portion Blur"
      tool="portion-blur"
      ready={!!session && !!blurImg}
      iw={session?.native.width ?? el.naturalWidth ?? 1}
      ih={session?.native.height ?? el.naturalHeight ?? 1}
      before={session?.before ?? null}
      after={session?.after ?? null}
      version={version}
      brushPx={session && tool === "brush" ? size : null}
      pointer={pointer}
      overlay={overlay}
      canUndo={hist.past.length > 0}
      canRedo={hist.future.length > 0}
      onUndo={() => {
        const h = undoHistory(hist);
        setHist(h);
        setSelected(null);
        refresh(h.present, feather);
      }}
      onRedo={() => {
        const h = redoHistory(hist);
        setHist(h);
        refresh(h.present, feather);
      }}
      onReset={() => {
        setSelected(null);
        setDoc({ shapes: [], strokes: [], invert: false });
      }}
      onCancel={onClose}
      onApply={apply}
      applyDisabled={!session || empty}
      busy={job.busy}
      onCancelBusy={job.cancel}
      error={job.error}
    >
      {!session && <Loading error={loadError} />}
      {session && !blurImg && (
        <p role="status" className="text-xs text-neutral-500">
          Preparing the blur preview…
        </p>
      )}
      <Segmented label="Blur area" value={tool} options={[["rect", "Rectangle"], ["ellipse", "Ellipse"], ["brush", "Brush"]]} onChange={setTool} />
      {tool === "brush" ? (
        <>
          <Segmented label="Brush mode" value={brushMode} options={[["blur", "Blur"], ["unblur", "Unblur"]]} onChange={setBrushMode} />
          <SliderField label="Brush size" min={4} max={200} value={size} onChange={setSize} />
          <SliderField label="Softness" min={0} max={100} value={softness} onChange={setSoftness} />
        </>
      ) : (
        <p className="text-xs text-neutral-500">Drag on the image to draw a {tool === "rect" ? "rectangle" : "ellipse"}; drag inside to move it, drag a corner to resize.</p>
      )}
      <SliderField label="Blur strength" min={BLUR_RADIUS_MIN} max={BLUR_RADIUS_MAX} value={radius} onChange={setRadius} />
      <SliderField label="Feather" min={0} max={BLUR_FEATHER_MAX} value={feather} onChange={setFeather} />
      <label className="flex items-center gap-2 text-sm text-neutral-800">
        <input type="checkbox" checked={docNow.invert} onChange={(e) => setDoc({ ...hist.present, invert: e.target.checked })} className="h-4 w-4 accent-violet-600" />
        Invert mask (blur everything else)
      </label>
      {selected !== null && docNow.shapes[selected] && (
        <button
          type="button"
          onClick={() => {
            const shapes = hist.present.shapes.filter((_, i) => i !== selected);
            setSelected(null);
            setDoc({ ...hist.present, shapes });
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-300 py-1.5 text-xs font-medium hover:bg-neutral-50"
        >
          <Trash2 size={13} aria-hidden /> Delete selected shape
        </button>
      )}
    </ImageEditWorkspace>
  );
}

// ---------------------------------------------------------------- BG Remover › Refine edges

/** Restore (layer 0) / Erase (layer 1) strokes → keep / drop masks; each stroke also clears the other mask. */
export function overrideMasks(strokes: StrokeRec[], w: number, h: number, scale: number): { keep: Uint8ClampedArray; drop: Uint8ClampedArray } {
  const keep = new Uint8ClampedArray(w * h);
  const drop = new Uint8ClampedArray(w * h);
  for (const s of strokes) {
    const restore = (s.layer ?? 0) === 0;
    new StrokePainter(restore ? keep : drop, w, h, { ...s, mode: "add" }, scale).add(s.points);
    new StrokePainter(restore ? drop : keep, w, h, { ...s, mode: "sub" }, scale).add(s.points);
  }
  return { keep, drop };
}

interface RefineSession {
  key: string;
  /** Original colours + base matte at the cut-out resolution (≤ 2560). */
  orig: Rgba;
  base: Float32Array;
  /** Working copies (≤ 1024 for a live preview). */
  wOrig: Rgba;
  wBase: Float32Array;
  k: number;
  before: HTMLCanvasElement;
  after: HTMLCanvasElement;
  out: Rgba;
}

const REFINE_WORK_EDGE = 1024;

/** Instant (approximate) preview of a Restore / Erase stroke in `out`; the worker then computes the exact matte. */
function paintRefinePreview(out: Rgba, orig: Rgba, mask: Uint8ClampedArray, dirty: DirtyRect, restore: boolean) {
  const W = out.width;
  const o = out.data;
  const src = orig.data;
  for (let y = dirty.y0; y <= dirty.y1; y++)
    for (let x = dirty.x0; x <= dirty.x1; x++) {
      const p = y * W + x;
      const v = mask[p];
      if (!v) continue;
      const i = p * 4;
      if (restore) {
        if (v > 127) {
          o[i] = src[i];
          o[i + 1] = src[i + 1];
          o[i + 2] = src[i + 2];
        }
        o[i + 3] = Math.max(o[i + 3], Math.round((src[i + 3] * v) / 255));
      } else o[i + 3] = Math.min(o[i + 3], Math.round((src[i + 3] * (255 - v)) / 255));
    }
}

export function BgRefineStudio({ el, onClose }: { el: ImageElement; onClose: () => void }) {
  const originalSrc = el.originalSrc ?? el.src;
  const key = `${el.src}|${originalSrc}`;
  const [state, setState] = useState<{ key: string; s?: RefineSession; error?: string }>({ key });
  const [shift, setShift] = useState(0);
  const [feather, setFeather] = useState(0);
  const [decon, setDecon] = useState(Math.round(DEFAULT_DECONTAMINATE * 100));
  const [mode, setMode] = useState<"restore" | "erase">("restore");
  const [size, setSize] = useState(40);
  const [hardness, setHardness] = useState(70);
  const [hist, setHist] = useState<History<StrokeRec[]>>(() => historyOf([]));
  const [version, setVersion] = useState(0);
  const job = useStudioJob();
  const live = useRef<{ stroke: StrokeRec; painter: StrokePainter; mask: Uint8ClampedArray; dirty: DirtyRect | null } | null>(null);
  const s = state.key === key ? state.s : undefined;
  const loadError = state.key === key ? state.error : undefined;

  useEffect(() => {
    const c = new AbortController();
    (async () => {
      const orig = await loadRgba(originalSrc, { maxEdge: BG_CUTOUT_EDGE, signal: c.signal });
      const cut = await loadExact(el.src, orig.width, orig.height, c.signal);
      const base = cutoutMatte(orig, cut);
      const d = workDims(orig.width, orig.height, REFINE_WORK_EDGE);
      const wOrig = d.k < 1 ? downscaleRgba(orig, d.width, d.height) : cloneRgba(orig);
      const wCut = d.k < 1 ? downscaleRgba(cut, d.width, d.height) : cut;
      const wBase = cutoutMatte(wOrig, wCut);
      const out = cloneRgba(wCut);
      return { key, orig, base, wOrig, wBase, k: wOrig.width / orig.width, before: rgbaToCanvas(wCut), after: rgbaToCanvas(wCut), out };
    })().then(
      (sess) => !c.signal.aborted && setState({ key, s: sess }),
      (e) => !c.signal.aborted && !isAbort(e) && setState({ key, error: toolErrorMessage(e) }),
    );
    return () => c.abort();
  }, [key, originalSrc, el.src]);

  // Exact preview through the worker (debounced), whenever a setting or the strokes change.
  const [previewKey, setPreviewKey] = useState(0);
  useEffect(() => {
    if (!s) return;
    const c = new AbortController();
    const t = setTimeout(() => {
      const { keep, drop } = overrideMasks(hist.present, s.wOrig.width, s.wOrig.height, s.k);
      runImageOp({ op: "matte", img: s.wOrig, alpha: s.wBase, options: { shift: shift * s.k, feather: feather * s.k, decontaminate: decon / 100, guidedRadius: 0 }, keep, drop }, c.signal).then(
        (out) => {
          if (c.signal.aborted) return;
          s.out.data.set(out.data);
          blit(s.after, s.out);
          setVersion((v) => v + 1);
        },
        () => {},
      );
    }, 110);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [s, shift, feather, decon, hist, previewKey]);

  // Instant feedback while a refine stroke is being painted (exact result follows on release).
  const paint = (pts: StudioPoint[]) => {
    const l = live.current;
    if (!l || !s) return;
    const dirty = l.painter.add(pts);
    if (!dirty) return;
    l.dirty = unionRect(l.dirty, dirty);
    paintRefinePreview(s.out, s.wOrig, l.mask, dirty, (l.stroke.layer ?? 0) === 0);
    blit(s.after, s.out, dirty);
    setVersion((v) => v + 1);
  };
  const pointer = s
    ? {
        down: (p: StudioPoint, vp: Viewport) => {
          const stroke: StrokeRec = { mode: "add", layer: mode === "restore" ? 0 : 1, radius: size / 2 / vp.scale, hardness: hardness / 100, strength: 1, points: [p] };
          const mask = new Uint8ClampedArray(s.out.width * s.out.height);
          live.current = { stroke, mask, painter: new StrokePainter(mask, s.out.width, s.out.height, stroke, s.k), dirty: null };
          paint([p]);
        },
        move: (p: StudioPoint, _vp: Viewport, dragging: boolean) => {
          if (!dragging || !live.current) return;
          live.current.stroke.points.push(p);
          paint([p]);
        },
        up: () => {
          const l = live.current;
          live.current = null;
          if (l) setHist((h) => pushHistory(h, [...h.present, l.stroke]));
        },
      }
    : undefined;
  const apply = () =>
    job.run("Refining edges at full resolution…", async (signal, progress) => {
      if (!s) return;
      const from = el.src;
      const { keep, drop } = overrideMasks(hist.present, s.orig.width, s.orig.height, 1);
      const out = await runImageOp({ op: "matte", img: s.orig, alpha: s.base, options: { shift, feather, decontaminate: decon / 100, guidedRadius: 0 }, keep, drop }, signal, progress);
      progress(1, "Saving…");
      const enc = encodeRgba(out);
      if (signal.aborted) return;
      if (!commitImagePixels(el.id, from, enc)) throw new Error("The image changed meanwhile; nothing was applied.");
      onClose();
    });
  return (
    <ImageEditWorkspace
      title="Refine edges"
      tool="bg-refine"
      ready={!!s}
      iw={s?.orig.width ?? el.naturalWidth ?? 1}
      ih={s?.orig.height ?? el.naturalHeight ?? 1}
      before={s?.before ?? null}
      after={s?.after ?? null}
      version={version}
      brushPx={s ? size : null}
      pointer={pointer}
      canUndo={hist.past.length > 0}
      canRedo={hist.future.length > 0}
      onUndo={() => setHist(undoHistory(hist))}
      onRedo={() => setHist(redoHistory(hist))}
      onReset={() => {
        setShift(0);
        setFeather(0);
        setDecon(Math.round(DEFAULT_DECONTAMINATE * 100));
        setHist((h) => pushHistory(h, []));
        setPreviewKey((k) => k + 1);
      }}
      onCancel={onClose}
      onApply={apply}
      applyDisabled={!s}
      busy={job.busy}
      onCancelBusy={job.cancel}
      error={job.error}
    >
      {!s && <Loading error={loadError} />}
      <SliderField label="Edge shift" min={-3} max={3} step={0.5} value={shift} onChange={setShift} />
      <SliderField label="Feather / Smooth" min={0} max={4} step={0.5} value={feather} onChange={setFeather} />
      <SliderField label="Decontaminate colors" min={0} max={100} value={decon} onChange={setDecon} />
      <Segmented label="Refine brush" value={mode} options={[["restore", "Restore"], ["erase", "Erase"]]} onChange={setMode} />
      <SliderField label="Brush size" min={4} max={160} value={size} onChange={setSize} />
      <SliderField label="Hardness" min={0} max={100} value={hardness} onChange={setHardness} />
      <p className="text-xs text-neutral-500">Edge shift chokes (−) or grows (+) the cut-out edge. Decontaminate removes the old background&apos;s colour halo from soft edges and hair.</p>
    </ImageEditWorkspace>
  );
}

// ---------------------------------------------------------------- Upscale › compare

export function UpscaleCompareStudio({
  el,
  factor,
  detail,
  denoise,
  onClose,
  onApplied,
}: {
  el: ImageElement;
  factor: 2 | 4;
  detail: number;
  denoise: number;
  onClose: () => void;
  onApplied: (msg: string) => void;
}) {
  const [state, setState] = useState<{ key: string; native?: Rgba; before?: HTMLCanvasElement; error?: string }>({ key: el.src });
  const [result, setResult] = useState<{ key: string; img: Rgba; canvas: HTMLCanvasElement } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const job = useStudioJob();
  const { setError } = job;
  const native = state.key === el.src ? state.native : undefined;
  const rKey = `${el.src}|${factor}|${detail}|${denoise}`;
  const res = result?.key === rKey ? result : null;

  useEffect(() => {
    const c = new AbortController();
    loadRgba(el.src, { maxEdge: 4096, signal: c.signal }).then(
      (img) => !c.signal.aborted && setState({ key: el.src, native: img, before: rgbaToCanvas(img) }),
      (e) => !c.signal.aborted && !isAbort(e) && setState({ key: el.src, error: toolErrorMessage(e) }),
    );
    return () => c.abort();
  }, [el.src]);

  useEffect(() => {
    if (!native) return;
    const c = new AbortController();
    const t = setTimeout(() => {
      setProgress(0);
      runImageOp({ op: "upscale", img: native, scale: factor, detail, denoise }, c.signal, (f) => setProgress(f)).then(
        (img) => {
          if (c.signal.aborted) return;
          setResult({ key: `${el.src}|${factor}|${detail}|${denoise}`, img, canvas: rgbaToCanvas(img) });
          setProgress(null);
        },
        (e) => {
          if (c.signal.aborted || isAbort(e)) return;
          setProgress(null);
          setError(toolErrorMessage(e));
        },
      );
    }, 250);
    return () => {
      clearTimeout(t);
      c.abort();
    };
  }, [native, factor, detail, denoise, el.src, setError]);

  const plan = native ? upscalePlanFor(native.width, native.height, { scale: factor }) : null;
  const apply = () =>
    job.run("Saving the upscaled image…", async (signal) => {
      if (!res) return;
      const from = el.src;
      const enc = encodeRgba(res.img);
      if (signal.aborted) return;
      if (!commitImagePixels(el.id, from, enc)) throw new Error("The image changed meanwhile; nothing was applied.");
      onApplied(`Upscaled to ${enc.width} × ${enc.height} px. Same size on the page, more detail.`);
      onClose();
    });
  return (
    <ImageEditWorkspace
      title="Upscale: compare"
      tool="upscale"
      ready={!!res}
      iw={native?.width ?? 1}
      ih={native?.height ?? 1}
      before={state.before ?? null}
      after={res?.canvas ?? null}
      version={res ? 1 : 0}
      loupe
      compareDefault
      onCancel={onClose}
      onApply={apply}
      applyDisabled={!res}
      busy={job.busy ?? (progress !== null ? { label: `Upscaling on this device… ${Math.round(progress * 100)}%`, progress } : null)}
      onCancelBusy={job.busy ? job.cancel : onClose}
      error={job.error ?? (state.key === el.src ? state.error : null)}
    >
      <p data-upscale-compare-readout className="rounded-lg bg-neutral-50 px-3 py-2 text-sm tabular-nums text-neutral-800">
        {plan && native ? `Original: ${native.width} × ${native.height} px → Upscaled: ${plan.width} × ${plan.height} px` : "Reading image…"}
      </p>
      <p className="text-xs text-neutral-500">Drag the divider to compare. The loupe shows the upscaled pixels at 100 %. Detail {detail} %, denoise {denoise} %.</p>
    </ImageEditWorkspace>
  );
}

export { DEFAULT_DENOISE, DEFAULT_DETAIL };
