"use client";

import { isPixabayUrl, resolvePixabayUrls } from "@/lib/pixabay";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useActivePage, useEditor, getActivePage, getActivePageSize, useActivePageSize, fillFromImage } from "@/store/editor";
import { getPrefs } from "@/store/workspace";
import { openElementMenu } from "./ContextMenu";
import { PageView } from "./PageView";
import { SelectionOverlay } from "./SelectionOverlay";
import { stageApi } from "./stageApi";
import { aabb, snapMove, unionAABB, type AABB } from "@/lib/geometry";
import { CHART_THEMES, chartPreset } from "@/lib/chartCatalog";
import { createChart, createChartFromPreset, createFrame, createGrid, createImage, createPairing, createShape, createSvg, createTable, createText, type TextPreset } from "@/lib/factory";
import { TABLE_PRESETS } from "@/lib/table";
import { loadModulePresets } from "@/lib/moduleCatalog";
import { gridLayout, slotBoxes } from "@/lib/grid";
import { CHART_TYPES } from "@/lib/chart";
import { enterSlotPan, fillSlot, gridSlotAt, startCellEdit, tableCellAt } from "./dataActions";
import { isImageSrcAllowed, sanitizeElements } from "@/lib/io";
import { getMediaStore } from "@/lib/media";
import { ElementAnimationSchema, MediaCreditSchema, ShapeElementSchema, type AnimationKindName, type ChartTypeName, type FrameElement, type FrameMaskKind, type ImageFill, type MediaCredit, type ShapeElement } from "@/lib/schema";
import { frameLayoutFor } from "@/lib/frames";
import { chartPresetsPack, framePacks, gridLayoutsPack } from "@/lib/lazyPacks";
import { panFocus } from "@/lib/imageFilters";
import { enterPan, fillFrame, frameAt, startCrop } from "./imageActions";
import { CropOverlay } from "./CropOverlay";
import { sanitizeSvg } from "@/lib/sanitize";
import { FONT_PAIRINGS, loadFont } from "@/lib/fonts";
import { DrawLayer } from "./DrawLayer";
import { CommentMarkers, CopyStyleChip, GuidesLayer, MarginBleed, RULER, Rulers } from "./CanvasOverlays";
import dynamic from "next/dynamic";
import { useImageTools } from "@/store/imageTools";

/** Batch 9: Magic Eraser / Grab Text overlay, loaded only while one of those tools is open. */
const ImageToolOverlay = dynamic(() => import("./tools/ImageToolOverlay"), { ssr: false });

export const DND_MIME = "application/x-easel-insert+json";
/** Batch 32: an image dragged from a panel also travels as `{ src, name, width, height }`. */
export const KANVAS_IMAGE_MIME = "application/x-kanvas-image";
/** Batch 32: the panel item being dragged in this window (drag data can't be read during dragover). */
export const panelDrag: { payload: InsertPayload | null } = { payload: null };

/** Top-most visible, unlocked frame under a page point (Batch 32 drop target). */
export function frameDropTarget(x: number, y: number): FrameElement | null {
  const els = getActivePage().elements;
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e.type !== "frame" || e.locked || e.visible === false) continue;
    const b = aabb(e);
    if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) return e;
  }
  return null;
}

export type InsertPayload =
  | { kind: "shape"; shape: ShapeElement["shape"]; props?: Partial<ShapeElement> }
  | { kind: "text"; preset: TextPreset; family?: string; text?: string }
  | { kind: "pairing"; id: string }
  | {
      kind: "svg";
      markup: string;
      name?: string;
      strokeWidth?: number;
      recolor?: boolean;
      /** Batch 4E-1: width / height of the artwork (graphics are not all square). */
      aspect?: number;
      /** Batch 4E-1: stickers insert with an element animation. */
      animation?: AnimationKindName;
      /** Batch 6B: tint for single-colour icons (the Graphics colour filter). */
      color?: string;
      /** Batch 11: procedural 3D (one-click tint). */
      material3d?: boolean;
    }
  | {
      kind: "image";
      src: string;
      width: number;
      height: number;
      name?: string;
      credit?: MediaCredit;
      /** Batch 8: full-resolution Pixabay source(s) for a drag preview (the tile is 340 px); fetched before placing. */
      hiRes?: string[];
      /** Batch 8: keep alpha when materializing hiRes (illustrations / vectors). */
      alpha?: boolean;
    }
  | { kind: "frame"; mask: FrameMaskKind; /** Batch 11: a frame / mockup from the lazy frame packs. */ shapeId?: string }
  | { kind: "table"; preset: string }
  /** Batch 10: a Sheets / Forms catalogue preset (lazy catalogue). */
  | { kind: "sheet"; preset: string }
  | { kind: "form"; preset: string }
  | { kind: "grid"; layout: string }
  | { kind: "chart"; chartType: ChartTypeName; preset?: string; theme?: string };

const PAD = 48;

/** A sanitized graphic as an embedded SVG picture (for frames and grid slots). */
function svgImagePayload(markup: string, aspect = 1, name?: string): Extract<InsertPayload, { kind: "image" }> {
  const a = Math.min(8, Math.max(0.125, aspect || 1));
  const width = a >= 1 ? 800 : Math.round(800 * a);
  const height = a >= 1 ? Math.round(800 / a) : 800;
  const sized = markup.replace(/^<svg\b/, `<svg width="${width}" height="${height}"`);
  const doc = sized.includes("xmlns=") ? sized : sized.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { kind: "image", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(doc)}`, width, height, name };
}

/**
 * Insert a panel item centred at (cx, cy) as one history step. Text in a web
 * font waits for the face to load (document.fonts.ready) so the first render
 * and auto-height measure use the real metrics.
 */
export async function insertPayloadAt(payload: InsertPayload, cx: number, cy: number, opts: { drop?: boolean } = {}): Promise<void> {
  const { addElement, addElements } = useEditor.getState();
  const pageSize = getActivePageSize();
  switch (payload.kind) {
    case "shape": {
      // Batch 16: drop payloads can come from another tab (cross-origin drag data): `props` may not
      // retype the element, and any rich text it carries goes through DOMPurify like an import.
      // Schema-parsed (unknown keys dropped, invalid shapes refused), then sanitized.
      const parsed = ShapeElementSchema.safeParse({ ...createShape(payload.shape, cx, cy, payload.props), type: "shape" });
      if (parsed.success) addElement(sanitizeElements([parsed.data as ShapeElement])[0]);
      return;
    }
    case "text": {
      const el = createText(payload.preset, cx, cy, payload.text, payload.family);
      if (payload.family) await loadFont(el.fontFamily, el.fontWeight);
      addElement(el);
      return;
    }
    case "pairing": {
      const p = FONT_PAIRINGS.find((x) => x.id === payload.id);
      if (!p) return;
      const els = createPairing(p, cx, cy);
      await Promise.all(els.map((e) => loadFont(e.fontFamily, e.fontWeight)));
      addElements(els);
      return;
    }
    case "svg": {
      const markup = sanitizeSvg(payload.markup);
      if (!markup) return;
      // Batch 4E-1: a (static) multi-colour graphic *dropped* on a grid slot or frame fills it as a
      // picture; click-to-add always adds a graphic, even over a frame.
      if (opts.drop && payload.recolor === false && !payload.animation) {
        const target = gridSlotAt(cx, cy) ? "slot" : frameAt(cx, cy) ? "frame" : null;
        if (target) {
          const img = svgImagePayload(markup, payload.aspect, payload.name);
          void insertPayloadAt(img, cx, cy);
          return;
        }
      }
      const el = createSvg(markup, cx, cy, { name: payload.name, strokeWidth: payload.strokeWidth, recolor: payload.recolor, aspect: payload.aspect, color: payload.color });
      const anim = payload.animation ? ElementAnimationSchema.safeParse({ kind: payload.animation }) : null;
      const el3 = payload.material3d ? { ...el, material3d: true } : el;
      addElement(anim?.success && anim.data.kind !== "none" ? { ...el3, animation: anim.data } : el3);
      return;
    }
    case "table": {
      const preset = TABLE_PRESETS.find((p) => p.id === payload.preset);
      if (preset) {
        addElement(createTable(preset, cx, cy, pageSize.width, pageSize.height));
        return;
      }
      // Batch 10: the rich table catalogue (lazy chunk; usually already loaded by the panel).
      const mp = await loadModulePresets();
      const rich = mp.richTable(payload.preset);
      if (rich) useEditor.getState().addElement(mp.createRichTable(rich, cx, cy, pageSize.width, pageSize.height));
      return;
    }
    case "sheet": {
      const mp = await loadModulePresets();
      const p = mp.sheetPreset(payload.preset);
      if (p) useEditor.getState().addElement(mp.createSheet(p, cx, cy, pageSize.width, pageSize.height));
      return;
    }
    case "form": {
      const mp = await loadModulePresets();
      const p = mp.formPreset(payload.preset);
      if (p) useEditor.getState().addElement(mp.createForm(p, cx, cy, pageSize.width, pageSize.height));
      return;
    }
    case "grid": {
      // A new grid fills the page, as observed (parity §2). Batch 11: lazy layout pack as fallback.
      const layout = gridLayout(payload.layout) ?? (await gridLayoutsPack.load().catch(() => null))?.packGridLayout(payload.layout);
      if (layout) addElement(createGrid(layout, { x: 0, y: 0, width: pageSize.width, height: pageSize.height }));
      return;
    }
    case "chart": {
      const preset = payload.preset ? (chartPreset(payload.preset) ?? (payload.preset.startsWith("b11-") ? (await chartPresetsPack.load().catch(() => null))?.packChartPreset(payload.preset) : undefined)) : undefined;
      if (preset) addElement(createChartFromPreset(preset, cx, cy, payload.theme && CHART_THEMES.some((t) => t.id === payload.theme) ? payload.theme : "classic"));
      else if (CHART_TYPES.some((t) => t.type === payload.chartType)) addElement(createChart(payload.chartType, cx, cy));
      return;
    }
    case "image": {
      // Batch 8: a dragged Pixabay tile carries its full-size URLs: place the full image, not the 340 px preview.
      if (payload.hiRes?.length) {
        const urls = payload.hiRes.filter((u) => typeof u === "string" && isPixabayUrl(u)).slice(0, 2);
        const { hiRes: _drop, alpha, ...rest } = payload;
        void _drop;
        if (urls.length) {
          try {
            const full = await resolvePixabayUrls(urls, { alpha: !!alpha });
            return insertPayloadAt({ ...rest, ...full }, cx, cy, opts);
          } catch {
            /* offline / blocked: fall back to the preview snapshot */
          }
        }
        return insertPayloadAt(rest, cx, cy, opts);
      }
      if (!isImageSrcAllowed(payload.src)) return;
      // Payloads can come from drag & drop data: keep only a valid credit.
      const credit: MediaCredit | undefined = payload.credit ? MediaCreditSchema.safeParse(payload.credit).data : undefined;
      // Dropping an image on a grid slot fills that slot.
      const slot = gridSlotAt(cx, cy);
      if (slot) {
        fillSlot(slot.id, slot.index, { ...payload, credit });
        useEditor.getState().select([slot.id]);
        useEditor.getState().setSlotSel({ id: slot.id, index: slot.index });
        return;
      }
      // Dropping an image on a frame fills the frame instead of adding a new element.
      const frame = frameAt(cx, cy);
      if (frame) {
        fillFrame(frame.id, { ...payload, credit });
        useEditor.getState().select([frame.id]);
        return;
      }
      const img = createImage(payload.src, payload.width, payload.height, cx, cy, pageSize.width, pageSize.height);
      addElement({ ...img, ...(payload.name ? { name: payload.name.slice(0, 200) } : {}), ...(credit ? { credit } : {}) });
      return;
    }
    case "frame": {
      if (payload.mask === "custom") {
        // Batch 11: pack frame / mockup: its geometry is stored on the element (rendering never needs the pack).
        const fr = payload.shapeId ? (await framePacks.load().catch(() => null))?.byId.get(payload.shapeId) : undefined;
        if (!fr) return;
        addElement(
          createFrame("custom", cx, cy, {
            width: fr.width,
            height: fr.height,
            name: fr.chip === "mockups" ? `${fr.label} mockup` : `${fr.label} frame`,
            framePath: fr.path,
            frameShapeId: fr.id,
            frameCategory: fr.chip,
            ...(fr.chrome ? { frameChrome: structuredClone(fr.chrome), mockupId: fr.id } : {}),
          }),
        );
        return;
      }
      addElement(createFrame(payload.mask, cx, cy));
    }
  }
}

export function Stage() {
  const page = useActivePage();
  const size = useActivePageSize();
  const zoom = useEditor((s) => s.zoom);
  const editingId = useEditor((s) => s.editingId);
  const drawing = useEditor((s) => s.drawing);
  const cropping = useEditor((s) => s.crop !== null);
  const pageIndex = useEditor((s) => s.doc.pages.findIndex((p) => p.id === s.activePageId));
  const showRulers = useEditor((s) => s.view.rulers);
  const painting = useEditor((s) => s.styleSource !== null);
  const toolOverlay = useImageTools((s) => s.view === "grabtext");
  const wrapRef = useRef<HTMLDivElement>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<AABB | null>(null);
  /** Batch 32: the frame an image would drop into (purple ring + "Drop into frame"). */
  const [dropFrameId, setDropFrameId] = useState<string | null>(null);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });

  const toPage = useCallback((clientX: number, clientY: number): [number, number] => {
    const rect = pageRef.current!.getBoundingClientRect();
    const z = useEditor.getState().zoom;
    return [(clientX - rect.left) / z, (clientY - rect.top) / z];
  }, []);

  // ---- Fit to screen + viewport tracking ----
  const fit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { width, height } = getActivePageSize();
    const z = Math.min((el.clientWidth - PAD * 2) / width, (el.clientHeight - PAD * 2) / height);
    useEditor.getState().setZoom(Math.max(0.05, Math.floor(z * 100) / 100));
  }, []);

  // Batch 18: below 1280 px (phones, tablets, small laptops) a window resize or rotation re-fits the page.
  // Desktop keeps its zoom on resize exactly as before.
  useEffect(() => {
    let raf = 0;
    const onResize = () => {
      if (window.innerWidth >= 1280) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fit());
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [fit]);

  // The viewport size only feeds the rulers: the page backdrop is sized in CSS
  // (min 100%), so a drawer open/close re-centres the page in the same layout
  // pass with no observer round-trip. Unchanged sizes are ignored, and a real
  // change commits before paint so the rulers never lag the page by a frame.
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const read = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setViewport((v) => (v.w === w && v.h === h ? v : { w, h }));
    };
    const ro = new ResizeObserver(() => flushSync(read));
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);

  // Page origin relative to the stage wrapper (rulers track scroll and zoom).
  const measureOrigin = useCallback(() => {
    const p = pageRef.current?.getBoundingClientRect();
    const w = wrapRef.current?.getBoundingClientRect();
    if (p && w) setOrigin((o) => (Math.abs(o.x - (p.left - w.left)) < 0.5 && Math.abs(o.y - (p.top - w.top)) < 0.5 ? o : { x: p.left - w.left, y: p.top - w.top }));
  }, []);
  useLayoutEffect(() => {
    if (!showRulers) return;
    measureOrigin();
    const el = scrollRef.current!;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measureOrigin);
    };
    el.addEventListener("scroll", on, { passive: true });
    return () => {
      el.removeEventListener("scroll", on);
      cancelAnimationFrame(raf);
    };
  }, [showRulers, measureOrigin, zoom, viewport.w, viewport.h, size.width, size.height]);

  const zoomAt = useCallback(
    (zoom: number, clientX: number, clientY: number) => {
      const el = scrollRef.current;
      if (!el || !pageRef.current) return;
      const [lx, ly] = toPage(clientX, clientY);
      useEditor.getState().setZoom(zoom);
      requestAnimationFrame(() => {
        const rect = pageRef.current!.getBoundingClientRect();
        const z = useEditor.getState().zoom;
        el.scrollLeft += rect.left + lx * z - clientX;
        el.scrollTop += rect.top + ly * z - clientY;
      });
    },
    [toPage],
  );

  useEffect(() => {
    stageApi.fit = fit;
    stageApi.zoomTo = (zoom) => {
      const r = scrollRef.current?.getBoundingClientRect();
      if (r) zoomAt(zoom, r.left + r.width / 2, r.top + r.height / 2);
    };
    stageApi.visibleCenter = () => {
      const el = scrollRef.current;
      if (!el || !pageRef.current) return null;
      const r = el.getBoundingClientRect();
      const { width, height } = getActivePageSize();
      const [x, y] = toPage(r.left + r.width / 2, r.top + r.height / 2);
      return [Math.min(width, Math.max(0, x)), Math.min(height, Math.max(0, y))];
    };
  }, [fit, toPage, zoomAt]);

  useEffect(() => {
    fit();
  }, [fit, size.width, size.height]);

  // ---- Ctrl/Cmd + wheel zoom anchored at the cursor ----
  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      zoomAt(useEditor.getState().zoom * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // ---- Pointer: select, move (with snapping), marquee ----
  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-text-editor]") || target.closest("[data-handle]")) return;
    // Batch 32: pressing / dragging on the canvas never leaves the browser's blue text highlight on other layers.
    if (!target.closest("input,textarea,[contenteditable='true']")) window.getSelection()?.removeAllRanges();
    const store = useEditor.getState();
    const elNode = target.closest<HTMLElement>("[data-element-id]");
    const [sx, sy] = toPage(e.clientX, e.clientY);
    const captureTarget = e.currentTarget as HTMLElement;

    // Copy style armed: the next click pastes the style (one undo step) or cancels on empty canvas.
    if (store.styleSource) {
      e.preventDefault();
      if (elNode) store.applyCopiedStyle(elNode.dataset.elementId!);
      else store.cancelCopyStyle();
      return;
    }

    if (store.editingId) {
      (document.activeElement as HTMLElement | null)?.blur();
    }

    if (!elNode) {
      // Empty canvas: start marquee selection.
      if (!e.shiftKey) store.select([]);
      const base = e.shiftKey ? [...store.selectedIds] : [];
      captureTarget.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const [px, py] = toPage(ev.clientX, ev.clientY);
        const box = { minX: Math.min(sx, px), minY: Math.min(sy, py), maxX: Math.max(sx, px), maxY: Math.max(sy, py) };
        setMarquee(box);
        const hits = getActivePage()
          .elements.filter((el) => {
            if (el.visible === false) return false; // Batch 27: hidden layers are not selectable on the canvas
            const b = aabb(el);
            return b.minX < box.maxX && b.maxX > box.minX && b.minY < box.maxY && b.maxY > box.minY;
          })
          .map((el) => el.id);
        useEditor.getState().select([...new Set([...base, ...hits])]);
      };
      const up = () => {
        captureTarget.removeEventListener("pointermove", move);
        captureTarget.removeEventListener("pointerup", up);
        captureTarget.removeEventListener("pointercancel", up);
        setMarquee(null);
      };
      captureTarget.addEventListener("pointermove", move);
      captureTarget.addEventListener("pointerup", up);
      captureTarget.addEventListener("pointercancel", up);
      return;
    }

    const id = elNode.dataset.elementId!;
    if (store.panId === id && !e.shiftKey) {
      startPan(e, id);
      return;
    }
    if ((e.target as HTMLElement).closest("[data-cell-editor]")) return;

    // Batch 4B: in a selected table, press/drag selects cells (Shift extends) instead of moving.
    const hitEl = getActivePage().elements.find((x) => x.id === id);
    if (hitEl?.type === "table" && !hitEl.locked && store.selectedIds.length === 1 && store.selectedIds[0] === id) {
      const cell = tableCellAt(hitEl, sx, sy);
      if (cell) {
        e.preventDefault();
        const prev = store.cellSel?.id === id ? store.cellSel.range : null;
        const anchor = e.shiftKey && prev ? { r: prev.r0, c: prev.c0 } : cell;
        store.setCellEdit(null);
        store.setCellSel({ id, range: { r0: anchor.r, c0: anchor.c, r1: cell.r, c1: cell.c } });
        const move = (ev: PointerEvent) => {
          const [px, py] = toPage(ev.clientX, ev.clientY);
          const t = getActivePage().elements.find((x) => x.id === id);
          if (t?.type !== "table") return;
          const c2 = tableCellAt(t, px, py);
          if (c2) useEditor.getState().setCellSel({ id, range: { r0: anchor.r, c0: anchor.c, r1: c2.r, c1: c2.c } });
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        return;
      }
    }
    if (e.shiftKey) {
      store.toggleSelect(id);
      return;
    }
    if (!store.selectedIds.includes(id)) store.select([id]);
    if (hitEl?.type === "grid") {
      const hit = gridSlotAt(sx, sy);
      const index = hit && hit.id === id ? hit.index : null;
      useEditor.getState().setSlotSel(index === null ? null : { id, index });
    }

    const pageNow = getActivePage();
    const selIds = new Set(useEditor.getState().selectedIds);
    const moving = pageNow.elements.filter((el) => selIds.has(el.id) && !el.locked);
    if (!moving.length) return;
    const starts = new Map(moving.map((el) => [el.id, { x: el.x, y: el.y }]));
    const startBox = unionAABB(moving.map(aabb))!;
    const targets = pageNow.elements.filter((el) => !selIds.has(el.id) && el.visible !== false).map(aabb);
    const { width, height } = getActivePageSize();
    const rulerGuides = useEditor.getState().view.rulers ? (pageNow.guides ?? []) : [];
    const extra = { x: rulerGuides.filter((g) => g.axis === "x").map((g) => g.pos), y: rulerGuides.filter((g) => g.axis === "y").map((g) => g.pos) };
    let started = false;
    const pointerId = e.pointerId;
    // Batch 32: one image dragged over a frame previews inside it (history is paused during the gesture) and drops into it.
    const dragImg = moving.length === 1 && moving[0].type === "image" ? moving[0] : null;
    const imgNode = dragImg ? pageRef.current?.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(dragImg.id)}"]`) : null;
    let drop: { id: string; original: ImageFill | undefined } | null = null;
    const setDrop = (fid: string | null) => {
      if ((drop?.id ?? null) === fid) return;
      const st = useEditor.getState();
      if (drop) {
        const restore = drop.original;
        st.updateElements([drop.id], (cur) => (cur.type === "frame" ? { image: restore } : {}));
      }
      drop = null;
      const fr = fid ? getActivePage().elements.find((x) => x.id === fid) : null;
      const img = dragImg ? getActivePage().elements.find((x) => x.id === dragImg.id) : null;
      if (fr?.type === "frame" && img?.type === "image") {
        drop = { id: fr.id, original: fr.image };
        const preview = fillFromImage(img);
        st.updateElements([fr.id], (cur) => (cur.type === "frame" ? { image: preview } : {}));
      }
      if (imgNode) imgNode.style.opacity = drop ? "0.35" : "";
      setDropFrameId(drop?.id ?? null);
    };

    // Capture only once a drag starts: capturing on pointerdown would retarget
    // click/dblclick events to the page container.
    const move = (ev: PointerEvent) => {
      const [px, py] = toPage(ev.clientX, ev.clientY);
      let dx = px - sx;
      let dy = py - sy;
      const z = useEditor.getState().zoom;
      if (!started) {
        if (Math.hypot(dx * z, dy * z) < 3) return;
        started = true;
        captureTarget.setPointerCapture(pointerId);
        useEditor.getState().beginGesture();
      }
      // Batch 34: File › Settings › Snap to guides (Alt still skips snapping for one drag).
      if (!ev.altKey && getPrefs().snap) {
        const snap = snapMove(
          { minX: startBox.minX + dx, maxX: startBox.maxX + dx, minY: startBox.minY + dy, maxY: startBox.maxY + dy },
          targets,
          { width, height },
          6 / z,
          extra,
        );
        dx += snap.dx;
        dy += snap.dy;
        useEditor.getState().setGuides(snap.guides);
      } else useEditor.getState().setGuides([]);
      useEditor.getState().updateElements([...starts.keys()], (el) => {
        const s0 = starts.get(el.id)!;
        return { x: Math.round((s0.x + dx) * 100) / 100, y: Math.round((s0.y + dy) * 100) / 100 };
      });
      if (dragImg) setDrop(frameDropTarget(px, py)?.id ?? null);
    };
    // Listen on window: before capture starts, the pointer may leave the page.
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!started) return;
      if (dragImg && drop && ev.type === "pointerup") {
        // Drop into the frame: the gesture (move + preview) is discarded and the fill is ONE undo step
        // (one Ctrl+Z brings back the standalone image where it was and the frame as it was).
        const frameId = drop.id;
        drop = null;
        if (imgNode) imgNode.style.opacity = "";
        setDropFrameId(null);
        const st = useEditor.getState();
        st.cancelGesture();
        st.dropImageIntoFrame(dragImg.id, frameId);
        return;
      }
      if (dragImg) setDrop(null);
      useEditor.getState().endGesture();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** Frame pan mode: drag moves the image inside its mask (one undo step per drag). */
  function startPan(e: React.PointerEvent, id: string) {
    const el = getActivePage().elements.find((x) => x.id === id);
    // Grids pan the selected slot's picture; frames their single image.
    const slotIndex = el?.type === "grid" ? (useEditor.getState().slotSel?.id === id ? useEditor.getState().slotSel!.index : -1) : -1;
    const img = el?.type === "frame" ? el.image : el?.type === "grid" ? el.slots[slotIndex] : undefined;
    if (!el || !img) return;
    const captureTarget = e.currentTarget as HTMLElement;
    captureTarget.setPointerCapture(e.pointerId);
    useEditor.getState().beginGesture();
    const hole = el.type === "frame" ? frameLayoutFor(el).hole : slotBoxes(el as Extract<typeof el, { type: "grid" }>)[slotIndex];
    const a = (el.rotation * Math.PI) / 180;
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev: PointerEvent) => {
      const z = useEditor.getState().zoom;
      const gx = (ev.clientX - sx) / z;
      const gy = (ev.clientY - sy) / z;
      const dx = gx * Math.cos(a) + gy * Math.sin(a);
      const dy = -gx * Math.sin(a) + gy * Math.cos(a);
      const f = panFocus(img.naturalWidth, img.naturalHeight, hole, img.scale, img.focusX, img.focusY, img.flipX ? -dx : dx, img.flipY ? -dy : dy);
      useEditor.getState().updateElements([id], (cur) => {
        if (cur.type === "frame" && cur.image) return { image: { ...cur.image, ...f } };
        if (cur.type === "grid" && cur.slots[slotIndex]) return { slots: cur.slots.map((sl, i) => (i === slotIndex && sl ? { ...sl, ...f } : sl)) };
        return {};
      });
    };
    const up = () => {
      captureTarget.removeEventListener("pointermove", move);
      captureTarget.removeEventListener("pointerup", up);
      captureTarget.removeEventListener("pointercancel", up);
      useEditor.getState().endGesture();
    };
    captureTarget.addEventListener("pointermove", move);
    captureTarget.addEventListener("pointerup", up);
    captureTarget.addEventListener("pointercancel", up);
  }

  function onDoubleClick(e: React.MouseEvent) {
    const hit = document.elementsFromPoint(e.clientX, e.clientY).find((n) => (n as HTMLElement).dataset?.elementId);
    const elNode = (hit as HTMLElement | undefined) ?? (e.target as HTMLElement).closest<HTMLElement>("[data-element-id]");
    if (!elNode) return;
    const el = getActivePage().elements.find((x) => x.id === elNode.dataset.elementId);
    if (!el || el.locked) return;
    if ((e.target as HTMLElement).closest("[data-cell-editor]")) return;
    const [px, py] = toPage(e.clientX, e.clientY);
    if (el.type === "text") useEditor.getState().setEditing(el.id);
    // Batch 6S: type inside a shape, or add / edit a line's label.
    else if (el.type === "shape" && el.shape !== "divider") {
      useEditor.getState().select([el.id]);
      useEditor.getState().setEditing(el.id);
    } else if (el.type === "image") void startCrop(el.id);
    else if (el.type === "frame" && el.image) enterPan(el.id);
    else if (el.type === "table") {
      const cell = tableCellAt(el, px, py);
      if (cell) startCellEdit(el.id, cell.r, cell.c);
    } else if (el.type === "grid") {
      const hit = gridSlotAt(px, py);
      if (hit && hit.id === el.id) {
        if (el.slots[hit.index]) enterSlotPan(el.id, hit.index);
        else useEditor.getState().setSlotSel(hit);
      }
    } else if (el.type === "form") {
      // Batch 10: double-click opens the form builder.
      useEditor.getState().select([el.id]);
      useEditor.getState().setSidePanel("form");
    } else if (el.type === "chart") {
      useEditor.getState().select([el.id]);
      useEditor.getState().setSidePanel("chart");
    }
  }

  // ---- Drag & drop: from side panel or from the OS ----
  function onDragOver(e: React.DragEvent) {
    const types = e.dataTransfer.types;
    if (types.includes(DND_MIME) || types.includes(KANVAS_IMAGE_MIME) || types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      // Batch 32: a picture (panel image, a multi-colour graphic, or files) over a frame lights the frame up.
      const p = panelDrag.payload;
      const picture = types.includes("Files") || types.includes(KANVAS_IMAGE_MIME) || p?.kind === "image" || (p?.kind === "svg" && p.recolor === false && !p.animation);
      const [x, y] = toPage(e.clientX, e.clientY);
      setDropFrameId(picture ? (frameDropTarget(x, y)?.id ?? null) : null);
    }
  }
  function onDragLeave(e: React.DragEvent) {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDropFrameId(null);
  }
  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDropFrameId(null);
    const [x, y] = toPage(e.clientX, e.clientY);
    const raw = e.dataTransfer.getData(DND_MIME);
    if (raw) {
      try {
        void insertPayloadAt(JSON.parse(raw) as InsertPayload, x, y, { drop: true });
      } catch {
        /* ignore malformed payload */
      }
      return;
    }
    const kimg = e.dataTransfer.getData(KANVAS_IMAGE_MIME);
    if (kimg) {
      try {
        const v = JSON.parse(kimg) as { src?: unknown; name?: unknown; width?: unknown; height?: unknown };
        const w = Number(v.width);
        const h = Number(v.height);
        if (typeof v.src === "string" && w > 0 && h > 0) void insertPayloadAt({ kind: "image", src: v.src, width: w, height: h, name: typeof v.name === "string" ? v.name : undefined }, x, y, { drop: true });
      } catch {
        /* ignore malformed payload */
      }
      return;
    }
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
    for (const [i, f] of files.entries()) {
      try {
        const asset = await getMediaStore().put(f);
        useEditor.getState().addUpload(asset);
        void insertPayloadAt({ kind: "image", src: asset.src, width: asset.width, height: asset.height }, x + i * 24, y + i * 24);
      } catch {
        /* skip unreadable files */
      }
    }
  }

  const scaledW = size.width * zoom;
  const scaledH = size.height * zoom;
  const dropFrame = dropFrameId ? page.elements.find((el) => el.id === dropFrameId) : undefined;
  const dropBox = dropFrame ? aabb(dropFrame) : null;

  return (
    <div ref={wrapRef} className="relative flex min-h-0 flex-1 flex-col">
      {showRulers && <Rulers zoom={zoom} origin={origin} viewport={{ w: viewport.w + RULER, h: viewport.h + RULER }} toPage={toPage} />}
      <CopyStyleChip />
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 select-none overflow-auto bg-neutral-200/70 [overflow-anchor:none] [&_[contenteditable=true]]:select-text [&_input]:select-text [&_textarea]:select-text"
        style={showRulers ? { marginLeft: RULER, marginTop: RULER } : undefined}
        data-stage-scroll=""
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onContextMenu={openElementMenu}
        onPointerDown={(e) => {
          // Clicking the grey area outside the page clears the selection.
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.stageBackdrop) {
            window.getSelection()?.removeAllRanges();
            useEditor.getState().cancelCopyStyle();
            useEditor.getState().select([]);
            (document.activeElement as HTMLElement | null)?.blur();
          }
        }}
      >
        <div data-stage-backdrop="1" className="flex items-center justify-center" style={{ width: scaledW + PAD * 2, height: scaledH + PAD * 2, minWidth: "100%", minHeight: "100%" }}>
          <div
            ref={pageRef}
            role="group"
            aria-label={`Page ${Math.max(0, pageIndex) + 1}`}
            data-print-page=""
            className="relative shrink-0 bg-white shadow-[0_2px_12px_rgba(0,0,0,0.12)]"
            style={{ width: scaledW, height: scaledH, touchAction: "none" }}
            data-painting={painting ? "1" : undefined}
            onPointerDown={onPointerDown}
            onDoubleClick={onDoubleClick}
          >
            <div style={{ width: size.width, height: size.height, transform: `scale(${zoom})`, transformOrigin: "0 0" }}>
              <PageView page={page} width={size.width} height={size.height} interactive editingId={editingId} />
            </div>
            <MarginBleed zoom={zoom} width={size.width} height={size.height} />
            {showRulers && !drawing && <GuidesLayer zoom={zoom} toPage={toPage} />}
            {!drawing && !cropping && !painting && <SelectionOverlay zoom={zoom} toPage={toPage} />}
            {!drawing && !cropping && <CommentMarkers zoom={zoom} />}
            {cropping && <CropOverlay zoom={zoom} />}
            {toolOverlay && !drawing && !cropping && <ImageToolOverlay zoom={zoom} />}
            {drawing && <DrawLayer zoom={zoom} width={size.width} height={size.height} toPage={toPage} />}
            {dropBox && (
              <div
                data-frame-drop-target={dropFrameId ?? ""}
                className="pointer-events-none absolute rounded-sm outline outline-[3px] outline-offset-2 outline-violet-600"
                style={{ left: dropBox.minX * zoom, top: dropBox.minY * zoom, width: (dropBox.maxX - dropBox.minX) * zoom, height: (dropBox.maxY - dropBox.minY) * zoom }}
              >
                <span className="absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-violet-600 px-2 py-0.5 text-xs font-medium text-white shadow">Drop into frame</span>
              </div>
            )}
            {marquee && (
              <div
                className="pointer-events-none absolute border border-violet-500 bg-violet-500/10"
                style={{
                  left: marquee.minX * zoom,
                  top: marquee.minY * zoom,
                  width: (marquee.maxX - marquee.minX) * zoom,
                  height: (marquee.maxY - marquee.minY) * zoom,
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
