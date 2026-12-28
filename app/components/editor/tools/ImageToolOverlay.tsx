"use client";

import { useActivePage, useEditor } from "@/store/editor";
import { useImageTools } from "@/store/imageTools";
import { sourceToLocal } from "@/lib/imageTools/geometry";
import type { ImageElement } from "@/lib/schema";

/**
 * Batch 9: stage overlay for Grab Text (detected line boxes). It sits exactly
 * over the image element, rotated with it. Loaded lazily (only while the tool
 * is open). Batch 29: Magic Eraser brushes inside its own studio workspace
 * (zoom / pan / Before-After), so it no longer paints on the stage.
 */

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
  if (view === "grabtext") return <GrabTextLayer el={el} zoom={zoom} />;
  return null;
}
