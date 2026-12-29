import { create } from "zustand";
import type { BrushStroke, OcrLine } from "@/lib/imageTools/geometry";

/**
 * Batch 9: UI state of the Tools panel (which tool view is open, Magic Eraser
 * strokes, Grab Text results). Not part of the document and not in undo
 * history: tools only touch the document on Apply, as one step.
 */

export type Tier2Id = "magic-edit" | "image-to-video" | "bg-generator" | "magic-expand" | "magic-layers";

export type ToolView =
  | "root"
  | "adjust"
  | "shadows"
  | "blur"
  | "duotone"
  | "upscale"
  | "bg-remover"
  | "autofocus"
  | "retouch"
  | "eraser"
  | "pixel-eraser"
  | "portion-blur"
  | "grab"
  | "grabtext"
  | { info: Tier2Id };

export interface OcrResult {
  targetId: string;
  fromSrc: string;
  natW: number;
  natH: number;
  /** Batch 29: `align` from the paragraph layout; `text` is editable before converting. */
  lines: (OcrLine & { on: boolean; align?: "left" | "center" | "right" })[];
  /** Batch 30: which engine read the text (Gemini / OCR.space / local), for the honest badge. */
  engine?: { engine: "cloud" | "local"; providerLabel: string; fallbackReason?: string };
}

interface ImageToolsState {
  view: ToolView;
  /** Element the open raster tool works on (switching selection closes the tool). */
  targetId: string | null;
  brushPx: number;
  brushMode: "erase" | "restore";
  strokes: BrushStroke[];
  ocr: OcrResult | null;
  setView: (view: ToolView, targetId?: string | null) => void;
  setBrush: (px: number) => void;
  setBrushMode: (m: "erase" | "restore") => void;
  addStroke: (s: BrushStroke) => void;
  extendStroke: (p: { x: number; y: number }) => void;
  undoStroke: () => void;
  clearStrokes: () => void;
  setOcr: (r: OcrResult | null) => void;
  toggleLine: (i: number) => void;
  setAllLines: (on: boolean) => void;
  setLineText: (i: number, text: string) => void;
  reset: () => void;
}

export const useImageTools = create<ImageToolsState>((set) => ({
  view: "root",
  targetId: null,
  brushPx: 40,
  brushMode: "erase",
  strokes: [],
  ocr: null,
  setView: (view, targetId) => set((s) => ({ view, targetId: targetId === undefined ? s.targetId : targetId, strokes: [], ocr: null })),
  setBrush: (brushPx) => set({ brushPx: Math.min(120, Math.max(5, Math.round(brushPx))) }),
  setBrushMode: (brushMode) => set({ brushMode }),
  addStroke: (s) => set((st) => ({ strokes: [...st.strokes, s] })),
  extendStroke: (p) =>
    set((st) => {
      const last = st.strokes.at(-1);
      if (!last) return {};
      return { strokes: [...st.strokes.slice(0, -1), { ...last, points: [...last.points, p] }] };
    }),
  undoStroke: () => set((st) => ({ strokes: st.strokes.slice(0, -1) })),
  clearStrokes: () => set({ strokes: [] }),
  setOcr: (ocr) => set({ ocr }),
  toggleLine: (i) => set((st) => (st.ocr ? { ocr: { ...st.ocr, lines: st.ocr.lines.map((l, j) => (j === i ? { ...l, on: !l.on } : l)) } } : {})),
  setAllLines: (on) => set((st) => (st.ocr ? { ocr: { ...st.ocr, lines: st.ocr.lines.map((l) => ({ ...l, on })) } } : {})),
  setLineText: (i, text) => set((st) => (st.ocr ? { ocr: { ...st.ocr, lines: st.ocr.lines.map((l, j) => (j === i ? { ...l, text: text.slice(0, 500) } : l)) } } : {})),
  reset: () => set({ view: "root", targetId: null, strokes: [], ocr: null }),
}));

/** Views that edit pixels of one image element (closed when the selection changes). */
export const isRasterView = (v: ToolView) => typeof v === "string" && ["upscale", "bg-remover", "autofocus", "retouch", "eraser", "pixel-eraser", "portion-blur", "grab", "grabtext"].includes(v);
