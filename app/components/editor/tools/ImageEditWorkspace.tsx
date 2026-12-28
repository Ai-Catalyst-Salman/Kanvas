"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Hand, Loader2, Maximize, Minus, Plus, Redo2, RotateCcw, SplitSquareHorizontal, Undo2, X } from "lucide-react";
import { fitViewport, imageOrigin, screenToImagePx, zoomAround, type StudioPoint, type Viewport } from "@/lib/image/studioCore";
import { cx } from "../ui";

/**
 * Batch 28: the shared Image Studio workspace (Pixel Eraser, Portion Blur, BG Remover › Refine edges,
 * Upscale compare). A modal on top of the editor, lazy-loaded with the tool views.
 *
 * - Image space is the tool's NATIVE pixel grid (iw × ih). `before` / `after` sources may have any
 *   resolution (working copies); they are drawn stretched over the same native rectangle.
 * - Pointer → image px goes through studioCore.screenToImagePx (container rect, pan, zoom); the
 *   canvas backing store is sized × devicePixelRatio, which never enters the mapping.
 * - Zoom −/Fit/%/+ and the wheel (anchored at the pointer), pan with Space-drag, the Hand tool or the
 *   middle button, checkerboard under transparency, circular brush cursor, split-curtain Before /
 *   After, an optional 100 % loupe, Undo / Redo (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z), Reset, Cancel
 *   (Esc), Apply.
 * - While open, a window capture-phase key handler owns the keyboard, so editor shortcuts (undo,
 *   delete, arrows…) never reach the document behind the modal.
 */

export interface PointerHandlers {
  down?: (p: StudioPoint, vp: Viewport, e: React.PointerEvent) => void;
  /** `dragging` is false for hover moves (no button down). */
  move?: (p: StudioPoint, vp: Viewport, dragging: boolean) => void;
  up?: (p: StudioPoint, vp: Viewport) => void;
}

export interface WorkspaceProps {
  title: string;
  /** data-studio attribute (tests). */
  tool: string;
  /** Native image size: the coordinate system of every pointer callback. */
  iw: number;
  ih: number;
  before: CanvasImageSource | null;
  after: CanvasImageSource | null;
  /** Bump to redraw after `after` changed in place. */
  version: number;
  /** Brush cursor diameter in CSS px (null = no brush cursor). */
  brushPx?: number | null;
  /** Pointer callbacks (image px); not called while panning. */
  pointer?: PointerHandlers;
  /** Extra overlay (shapes, handles) drawn above the image: receives the live viewport. */
  overlay?: (vp: Viewport) => ReactNode;
  /** Side panel controls. */
  children: ReactNode;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onReset?: () => void;
  onCancel: () => void;
  onApply: () => void;
  applyLabel?: string;
  applyDisabled?: boolean;
  /** Busy state: label + optional 0..1 progress; Cancel aborts. */
  busy?: { label: string; progress?: number } | null;
  onCancelBusy?: () => void;
  error?: string | null;
  /** Show a 1:1 loupe of `after` (its own pixels) under the pointer. */
  loupe?: boolean;
  /** Start in split-curtain compare mode. */
  compareDefault?: boolean;
  /** The tool has loaded its pixels and accepts input (data-ready, for tests and assistive status). */
  ready?: boolean;
}

const LOUPE = 168;

let checkerTile: HTMLCanvasElement | null = null;
function checker(ctx: CanvasRenderingContext2D) {
  if (!checkerTile) {
    checkerTile = document.createElement("canvas");
    checkerTile.width = checkerTile.height = 16;
    const t = checkerTile.getContext("2d")!;
    t.fillStyle = "#ffffff";
    t.fillRect(0, 0, 16, 16);
    t.fillStyle = "#e5e5e5";
    t.fillRect(0, 0, 8, 8);
    t.fillRect(8, 8, 8, 8);
  }
  return ctx.createPattern(checkerTile, "repeat");
}

const srcSize = (s: CanvasImageSource): { w: number; h: number } => {
  const o = s as { width?: number | SVGAnimatedLength; height?: number | SVGAnimatedLength };
  return { w: typeof o.width === "number" ? o.width : 0, h: typeof o.height === "number" ? o.height : 0 };
};

export default function ImageEditWorkspace(p: WorkspaceProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [vp, setVp] = useState<Viewport | null>(null);
  const [compare, setCompare] = useState(!!p.compareDefault);
  const [split, setSplit] = useState(0.5);
  const [hand, setHand] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ kind: "pan" | "tool" | "split"; x: number; y: number; tx: number; ty: number } | null>(null);
  const props = useRef(p);
  useEffect(() => {
    props.current = p;
  });

  // ---- container size → viewport (fit on first layout, keep zoom / pan on resize)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => {
      const r = box.getBoundingClientRect();
      setVp((v) => {
        const base = { cw: Math.max(1, r.width), ch: Math.max(1, r.height), iw: props.current.iw, ih: props.current.ih };
        return v && v.iw === base.iw && v.ih === base.ih ? { ...v, cw: base.cw, ch: base.ch } : fitViewport({ ...base, scale: 1, tx: 0, ty: 0 });
      });
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [p.iw, p.ih]);

  // ---- draw
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !vp) return;
    const id = requestAnimationFrame(() => {
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const W = Math.round(vp.cw * dpr);
      const H = Math.round(vp.ch * dpr);
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const o = imageOrigin(vp);
      const dw = vp.iw * vp.scale;
      const dh = vp.ih * vp.scale;
      const pat = checker(ctx);
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(o.x, o.y, dw, dh);
      }
      const draw = (s: CanvasImageSource | null, clipX0: number, clipX1: number) => {
        if (!s) return;
        const { w } = srcSize(s);
        // Pixel-peeping: nearest-neighbour once a source pixel covers 2+ CSS px.
        ctx.imageSmoothingEnabled = !(w && dw / w >= 2);
        ctx.imageSmoothingQuality = "high";
        ctx.save();
        ctx.beginPath();
        ctx.rect(clipX0, o.y, Math.max(0, clipX1 - clipX0), dh);
        ctx.clip();
        ctx.drawImage(s, o.x, o.y, dw, dh);
        ctx.restore();
      };
      const after = p.after ?? p.before;
      if (compare && p.before && after) {
        const sx = o.x + dw * split;
        draw(p.before, o.x, sx);
        draw(after, sx, o.x + dw);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(sx - 1, o.y, 2, dh);
      } else draw(after, o.x, o.x + dw);
      // Loupe: the result's own pixels at 1:1 (one source pixel = one device pixel).
      if (p.loupe && cursor && after && !drag.current) {
        const { w, h } = srcSize(after);
        const ix = (cursor.x - o.x) / dw;
        const iy = (cursor.y - o.y) / dh;
        if (w && ix >= 0 && ix <= 1 && iy >= 0 && iy <= 1) {
          const r = LOUPE / 2;
          const span = LOUPE * dpr;
          const lx = Math.min(vp.cw - LOUPE - 8, cursor.x + 24);
          const ly = Math.max(8, cursor.y - LOUPE - 24);
          ctx.save();
          ctx.beginPath();
          ctx.arc(lx + r, ly + r, r, 0, Math.PI * 2);
          ctx.clip();
          if (pat) {
            ctx.fillStyle = pat;
            ctx.fillRect(lx, ly, LOUPE, LOUPE);
          }
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(after, ix * w - span / 2, iy * h - span / 2, span, span, lx, ly, LOUPE, LOUPE);
          ctx.restore();
          ctx.strokeStyle = "rgba(124,58,237,.9)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(lx + r, ly + r, r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    });
    return () => cancelAnimationFrame(id);
  }, [vp, p.before, p.after, p.version, compare, split, cursor, p.loupe]);

  // ---- keyboard (capture phase: the document behind never sees these keys)
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
    const onDown = (e: KeyboardEvent) => {
      const q = props.current;
      e.stopPropagation();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z" && !e.shiftKey) {
        e.preventDefault();
        if (!q.busy && q.canUndo) q.onUndo?.();
      } else if (mod && (k === "y" || (k === "z" && e.shiftKey))) {
        e.preventDefault();
        if (!q.busy && q.canRedo) q.onRedo?.();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (q.busy) q.onCancelBusy?.();
        else q.onCancel();
      } else if (e.key === " " && !isField(e.target) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setSpaceDown(true);
      } else if (!mod && !isField(e.target) && (e.key === "+" || e.key === "=")) {
        setVp((v) => (v ? zoomAround(v, v.scale * 1.25, v.cw / 2, v.ch / 2) : v));
      } else if (!mod && !isField(e.target) && e.key === "-") {
        setVp((v) => (v ? zoomAround(v, v.scale / 1.25, v.cw / 2, v.ch / 2) : v));
      } else if (!mod && !isField(e.target) && e.key === "0") {
        setVp((v) => (v ? fitViewport(v) : v));
      }
    };
    const onUp = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === " ") setSpaceDown(false);
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
    };
  }, []);

  // ---- wheel zoom (non-passive so the page never scrolls)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const f = Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300);
      setVp((v) => (v ? zoomAround(v, v.scale * f, e.clientX - r.left, e.clientY - r.top) : v));
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, []);

  const toImage = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const box = boxRef.current;
      if (!box || !vp) return null;
      return screenToImagePx(e.clientX, e.clientY, box.getBoundingClientRect(), vp);
    },
    [vp],
  );

  const panning = hand || spaceDown;
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!vp || p.busy) return;
    const box = boxRef.current!;
    const r = box.getBoundingClientRect();
    box.setPointerCapture(e.pointerId);
    if (compare && !panning && e.button === 0) {
      const o = imageOrigin(vp);
      const sx = o.x + vp.iw * vp.scale * split;
      if (Math.abs(e.clientX - r.left - sx) <= 10) {
        drag.current = { kind: "split", x: e.clientX, y: e.clientY, tx: 0, ty: 0 };
        return;
      }
    }
    if (panning || e.button === 1 || !p.pointer) {
      drag.current = { kind: "pan", x: e.clientX, y: e.clientY, tx: vp.tx, ty: vp.ty };
      return;
    }
    if (e.button !== 0) return;
    const pt = toImage(e);
    if (!pt) return;
    drag.current = { kind: "tool", x: e.clientX, y: e.clientY, tx: 0, ty: 0 };
    p.pointer.down?.(pt, vp, e);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = boxRef.current;
    if (!box || !vp) return;
    const r = box.getBoundingClientRect();
    setCursor({ x: e.clientX - r.left, y: e.clientY - r.top });
    const d = drag.current;
    if (!d) {
      const pt = toImage(e);
      if (pt && !panning) p.pointer?.move?.(pt, vp, false);
      return;
    }
    if (d.kind === "pan") setVp({ ...vp, tx: d.tx + e.clientX - d.x, ty: d.ty + e.clientY - d.y });
    else if (d.kind === "split") {
      const o = imageOrigin(vp);
      setSplit(Math.min(1, Math.max(0, (e.clientX - r.left - o.x) / (vp.iw * vp.scale))));
    } else {
      // Coalesced events: every intermediate sample of a fast drag reaches the brush.
      const evs = typeof e.nativeEvent.getCoalescedEvents === "function" ? e.nativeEvent.getCoalescedEvents() : [];
      for (const ce of evs.length ? evs : [e]) {
        const pt = toImage(ce);
        if (pt) p.pointer?.move?.(pt, vp, true);
      }
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "tool") {
      const pt = toImage(e);
      if (pt && vp) p.pointer?.up?.(pt, vp);
    }
  };

  const zoomBy = (f: number) => setVp((v) => (v ? zoomAround(v, v.scale * f, v.cw / 2, v.ch / 2) : v));
  const pct = vp ? Math.round(vp.scale * 100) : 100;
  const showBrush = !!p.brushPx && !panning && cursor && !compare;
  const iconBtn = "flex h-8 w-8 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100 disabled:opacity-35";

  const dialog = (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-3" data-studio-backdrop>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={p.title}
        data-studio={p.tool}
        data-ready={p.ready ? "true" : "false"}
        aria-busy={!p.ready || !!p.busy}
        className="flex h-[90dvh] max-h-[90dvh] w-[1280px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1 border-b border-neutral-200 px-3 py-2">
          <h2 className="mr-auto min-w-0 truncate text-sm font-semibold text-neutral-900">{p.title}</h2>
          <div className="flex items-center gap-0.5" role="group" aria-label="Zoom">
            <button type="button" aria-label="Zoom out" className={iconBtn} onClick={() => zoomBy(1 / 1.25)}>
              <Minus size={15} />
            </button>
            <button type="button" aria-label="Fit to screen" className="h-8 rounded-md px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-100" onClick={() => setVp((v) => (v ? fitViewport(v) : v))}>
              <Maximize size={13} className="mr-1 inline" aria-hidden />
              Fit
            </button>
            <span data-studio-zoom className="w-12 text-center text-xs tabular-nums text-neutral-600">
              {pct}%
            </span>
            <button type="button" aria-label="Zoom in" className={iconBtn} onClick={() => zoomBy(1.25)}>
              <Plus size={15} />
            </button>
          </div>
          <button type="button" aria-label="Hand (pan)" aria-pressed={hand} title="Pan (hold Space)" className={cx(iconBtn, hand && "bg-violet-100 text-violet-700")} onClick={() => setHand((h) => !h)}>
            <Hand size={15} />
          </button>
          <button type="button" aria-label="Before / After" aria-pressed={compare} title="Split-view compare" className={cx(iconBtn, compare && "bg-violet-100 text-violet-700")} onClick={() => setCompare((c) => !c)}>
            <SplitSquareHorizontal size={15} />
          </button>
          {p.onUndo && (
            <>
              <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" className={iconBtn} disabled={!p.canUndo || !!p.busy} onClick={p.onUndo}>
                <Undo2 size={15} />
              </button>
              <button type="button" aria-label="Redo" title="Redo (Ctrl+Y)" className={iconBtn} disabled={!p.canRedo || !!p.busy} onClick={p.onRedo}>
                <Redo2 size={15} />
              </button>
            </>
          )}
          <button type="button" aria-label="Close" className={iconBtn} onClick={p.busy ? p.onCancelBusy : p.onCancel}>
            <X size={16} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div
            ref={boxRef}
            data-studio-canvas
            className={cx("relative min-h-[180px] min-w-0 flex-1 touch-none select-none overflow-hidden bg-neutral-200", panning ? "cursor-grab" : p.brushPx && !compare ? "cursor-none" : p.pointer ? "cursor-crosshair" : "cursor-grab")}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => setCursor(null)}
          >
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-label={`${p.title} canvas`} />
            {vp && p.overlay?.(vp)}
            {showBrush && (
              <div
                aria-hidden
                data-studio-brush
                className="pointer-events-none absolute rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,.65)]"
                style={{ left: cursor.x - p.brushPx! / 2, top: cursor.y - p.brushPx! / 2, width: p.brushPx!, height: p.brushPx! }}
              />
            )}
            {compare && (
              <>
                <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">Before</span>
                <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">After</span>
              </>
            )}
            {p.busy && (
              <div role="status" aria-live="polite" data-studio-busy className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-white/95 px-3 py-2 text-xs font-medium text-violet-800">
                <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{p.busy.label}</span>
                {p.busy.progress !== undefined && (
                  <span className="h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-violet-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.busy.progress * 100)}>
                    <span className="block h-full bg-violet-600 transition-[width]" style={{ width: `${Math.round(p.busy.progress * 100)}%` }} />
                  </span>
                )}
                <button type="button" aria-label="Stop processing" onClick={p.onCancelBusy} className="shrink-0 rounded border border-violet-300 bg-white px-2 py-0.5 hover:bg-violet-50">
                  Stop
                </button>
              </div>
            )}
          </div>
          <div className="flex max-h-[42%] min-w-0 shrink-0 flex-col border-t border-neutral-200 md:max-h-none md:w-72 md:border-l md:border-t-0">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4">
              {p.children}
              {p.error && (
                <p role="alert" data-tool-error className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {p.error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-2 border-t border-neutral-200 p-3">
              {p.onReset && (
                <button type="button" aria-label="Reset" title="Reset all edits" disabled={!!p.busy} onClick={p.onReset} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-300 hover:bg-neutral-50 disabled:opacity-40">
                  <RotateCcw size={15} />
                </button>
              )}
              <button type="button" onClick={p.busy ? p.onCancelBusy : p.onCancel} className="flex-1 rounded-lg border border-neutral-300 py-2 text-sm font-medium hover:bg-neutral-50">
                Cancel
              </button>
              <button type="button" disabled={p.applyDisabled || !!p.busy} onClick={p.onApply} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40">
                {p.applyLabel ?? "Apply"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
  return typeof document === "undefined" ? null : createPortal(dialog, document.body);
}
