"use client";

import { useEffect, useRef, useState } from "react";
import { useActivePage, useEditor } from "@/store/editor";
import { useImageTools } from "@/store/imageTools";
import { pageDeltaToLocal, sourceToLocal } from "@/lib/imageTools/geometry";
import type { ImageElement } from "@/lib/schema";

/**
 * Batch 9: stage overlay for Magic Eraser (brush mask) and Grab Text
 * (detected line boxes). It sits exactly over the image element, rotated with
 * it; pointer positions are mapped back through zoom and rotation into the
 * element's local page units, so strokes stay aligned at any zoom or angle.
 * Loaded lazily (only while one of those tools is open).
 */

function EraserLayer({ el, zoom }: { el: ImageElement; zoom: number }) {
  const { strokes, brushPx, brushMode, addStroke, extendStroke } = useImageTools();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const W = Math.max(1, Math.round(el.width * zoom));
  const H = Math.max(1, Math.round(el.height * zoom));

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const x = c.getContext("2d");
    if (!x) return;
    x.clearRect(0, 0, c.width, c.height);
    for (const s of strokes) {
      x.globalCompositeOperation = s.mode === "erase" ? "source-over" : "destination-out";
      x.strokeStyle = "rgba(139, 92, 246, 0.55)";
      x.fillStyle = "rgba(139, 92, 246, 0.55)";
      x.lineCap = "round";
      x.lineJoin = "round";
      x.lineWidth = s.size * zoom;
      const pts = s.points;
      if (pts.length === 1) {
        x.beginPath();
        x.arc(pts[0].x * zoom, pts[0].y * zoom, (s.size * zoom) / 2, 0, Math.PI * 2);
        x.fill();
      } else {
        x.beginPath();
        pts.forEach((p, i) => (i ? x.lineTo(p.x * zoom, p.y * zoom) : x.moveTo(p.x * zoom, p.y * zoom)));
        x.stroke();
      }
    }
    x.globalCompositeOperation = "source-over";
  }, [strokes, zoom, W, H]);

  /** Client point -> element-local page units (inverse of zoom and rotation). */
  const toLocal = (clientX: number, clientY: number) => {
    const r = hostRef.current!.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return pageDeltaToLocal(el, (clientX - cx) / zoom, (clientY - cy) / zoom);
  };

  return (
    <div
      ref={hostRef}
      role="application"
      aria-label="Magic Eraser brush area"
      data-eraser-overlay
      className="absolute"
      style={{ left: el.x * zoom, top: el.y * zoom, width: W, height: H, transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined, cursor: "none", touchAction: "none" }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const p = toLocal(e.clientX, e.clientY);
        addStroke({ mode: brushMode, size: brushPx / zoom, points: [p] });
      }}
      onPointerMove={(e) => {
        const p = toLocal(e.clientX, e.clientY);
        setCursor(p);
        if (e.buttons & 1 && (e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) extendStroke(p);
      }}
      onPointerLeave={() => setCursor(null)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="pointer-events-none absolute inset-0 outline outline-2 outline-violet-500/70" />
      <canvas ref={canvasRef} width={W} height={H} className="pointer-events-none absolute inset-0 h-full w-full" />
      {cursor && (
        <div
          className="pointer-events-none absolute rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
          style={{ left: cursor.x * zoom - brushPx / 2, top: cursor.y * zoom - brushPx / 2, width: brushPx, height: brushPx, background: brushMode === "erase" ? "rgba(139,92,246,0.25)" : "rgba(255,255,255,0.25)" }}
        />
      )}
    </div>
  );
}

function GrabTextLayer({ el, zoom }: { el: ImageElement; zoom: number }) {
  const { ocr, toggleLine } = useImageTools();
  if (!ocr || ocr.targetId !== el.id || ocr.fromSrc !== el.src) return null;
  return (
    <div
      data-grabtext-overlay
      className="pointer-events-none absolute"
      style={{ left: el.x * zoom, top: el.y * zoom, width: el.width * zoom, height: el.height * zoom, transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined }}
    >
      {ocr.lines.map((l, i) => {
        const a = sourceToLocal(el, ocr.natW, ocr.natH, l.bbox.x0, l.bbox.y0);
        const b = sourceToLocal(el, ocr.natW, ocr.natH, l.bbox.x1, l.bbox.y1);
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        return (
          <button
            key={i}
            type="button"
            aria-pressed={l.on}
            aria-label={`Text line ${i + 1}: ${l.text.trim().slice(0, 60)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => toggleLine(i)}
            className={`pointer-events-auto absolute rounded-sm border-2 ${l.on ? "border-violet-600 bg-violet-500/20" : "border-dashed border-neutral-400 bg-white/10"}`}
            style={{ left: x * zoom, top: y * zoom, width: Math.abs(b.x - a.x) * zoom, height: Math.abs(b.y - a.y) * zoom }}
          />
        );
      })}
    </div>
  );
}

export default function ImageToolOverlay({ zoom }: { zoom: number }) {
  const view = useImageTools((s) => s.view);
  const targetId = useImageTools((s) => s.targetId);
  const page = useActivePage();
  const sidePanel = useEditor((s) => s.sidePanel);
  const el = page.elements.find((e) => e.id === targetId);
  if (sidePanel !== "image" || !el || el.type !== "image") return null;
  if (view === "eraser") return <EraserLayer el={el} zoom={zoom} />;
  if (view === "grabtext") return <GrabTextLayer el={el} zoom={zoom} />;
  return null;
}
