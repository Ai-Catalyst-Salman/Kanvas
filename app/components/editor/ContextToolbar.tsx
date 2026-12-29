"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  BringToFront,
  Copy,
  Italic,
  List,
  ListOrdered,
  Lock,
  CaseUpper,
  CaseSensitive,
  Minus,
  Plus,
  Strikethrough,
  Sparkles,
  ChevronDown,
  MoveVertical,
  SendToBack,
  Trash2,
  Underline,
  Unlock,
  Braces,
} from "lucide-react";
import { useActivePage, useEditor } from "@/store/editor";
import type { EditorElement, ShapeElement, TextElement } from "@/lib/schema";
import { GraphicColors, GraphicFlip , ThreeDTint } from "./GraphicToolbar";
import { displayName, hasBold, hasItalic, nearestWeight } from "@/lib/fonts";
import { isLineLike } from "@/lib/shapes";
import { applyList, applySelectedTextCase, sliderGesture, stepSelectedFontSize } from "./actions";
import { ColorButton as ColorSwatch, Divider, IconButton, Popover, SliderField, cx } from "./ui";
import { FrameToolbar, ImageToolbar, PositionControl, TransparencyControl } from "./ImageToolbar";
import { LineToolbar, ShapeToolbar } from "./ShapeToolbar";
import { ChartToolbar, GridToolbar, TableToolbar } from "./DataToolbars";
import { AnimateButton, CommentButton, CopyStyleButton, ShadowsButton } from "./ProButtons";
import { LayersButton } from "./panels/LayersPanel";
import { toolbarInsets } from "@/lib/toolbarSafeArea";
import { placeMenu } from "@/lib/contextMenu";

function NumberField({ label, short, value, min, max, step = 1, onChange, suffix }: { label: string; short?: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <label className="inline-flex items-center gap-1 text-xs text-neutral-500" title={label}>
      {short ? <span aria-hidden>{short}</span> : <span className="sr-only">{label}</span>}
      <input
        type="number"
        aria-label={label}
        value={Math.round(value * 10) / 10}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className="h-8 w-16 rounded-md border border-neutral-300 px-1.5 text-sm text-neutral-800 outline-none focus:border-violet-500"
      />
      {suffix}
    </label>
  );
}

export function ContextToolbar() {
  const page = useActivePage();
  const selectedIds = useEditor((s) => s.selectedIds);
  const editingId = useEditor((s) => s.editingId);
  const selected = page.elements.filter((e) => selectedIds.includes(e.id));
  const s = useEditor.getState;
  const ids = selected.map((e) => e.id);
  const update = (patch: Partial<EditorElement>, coalesce?: string) => s().updateElements(ids, patch, { coalesce });
  const sidePanel = useEditor((st) => st.sidePanel);
  const cropping = useEditor((st) => st.crop !== null);

  if (!selected.length) {
    return (
      <Shell>
        <span className="px-2 text-xs text-neutral-500">Page</span>
        <ColorSwatch label="Page background" value={page.background} onChange={(v) => s().updatePage(page.id, { background: v }, { coalesce: "bg" })} />
        <AnimateButton />
        <span className="px-2 text-xs text-neutral-400">Select an element to edit it</span>
      </Shell>
    );
  }

  const first = selected[0];
  const allType = selected.every((e) => e.type === first.type) ? first.type : null;
  const locked = selected.every((e) => e.locked);
  const editing = editingId !== null;

  // Batch 10: a form: builder, accent, schema JSON (visual / printable; nothing is submitted).
  if (selected.length === 1 && first.type === "form") {
    const f = first;
    return (
      <Shell>
        <button
          type="button"
          aria-pressed={sidePanel === "form"}
          data-open-form-builder=""
          title="Edit fields, layout and colours"
          onClick={() => s().setSidePanel(sidePanel === "form" ? null : "form")}
          className={sidePanel === "form" ? "h-8 shrink-0 rounded-md bg-violet-100 px-2 text-xs font-semibold text-violet-900" : "h-8 shrink-0 rounded-md px-2 text-xs font-semibold text-neutral-800 hover:bg-neutral-100"}
        >
          Edit form
        </button>
        <ColorSwatch label="Accent colour" value={f.accentColor} onChange={(v) => void import("./panels/FormPanel").then((m) => m.editForm(f, { accentColor: v }, `form-accent-${f.id}`))} />
        <IconButton label="Copy Form Schema (JSON)" onClick={() => void import("./panels/FormPanel").then((m) => m.copyFormSchema(f))}>
          <Braces size={16} />
        </IconButton>
        <TransparencyControl el={first} update={update} />
        <PositionControl />
        <ShadowsButton />
        <AnimateButton />
        <LayersButton />
        <IconButton label={locked ? "Unlock" : "Lock"} active={locked} onClick={() => update({ locked: !locked })}>
          {locked ? <Lock size={16} /> : <Unlock size={16} />}
        </IconButton>
        <IconButton label="Duplicate (Ctrl+D)" onClick={() => s().duplicateSelected()}><Copy size={16} /></IconButton>
        <IconButton label="Delete (Del)" onClick={() => s().deleteSelected()}><Trash2 size={16} /></IconButton>
        <CommentButton />
      </Shell>
    );
  }

  // Batch 4B: tables, photo grids and charts get their own toolbars.
  if (selected.length === 1 && (first.type === "table" || first.type === "grid" || first.type === "chart")) {
    return (
      <Shell>
        {first.type === "table" && <TableToolbar el={first} update={update} />}
        {first.type === "grid" && <GridToolbar el={first} update={update} />}
        {first.type === "chart" && <ChartToolbar el={first} open={sidePanel === "chart"} />}
        <TransparencyControl el={first} update={update} />
        <PositionControl />
        <ShadowsButton />
        <CopyStyleButton />
        <AnimateButton />
        <LayersButton />
        <IconButton label={locked ? "Unlock" : "Lock"} active={locked} onClick={() => update({ locked: !locked })}>
          {locked ? <Lock size={16} /> : <Unlock size={16} />}
        </IconButton>
        <IconButton label="Duplicate (Ctrl+D)" onClick={() => s().duplicateSelected()}><Copy size={16} /></IconButton>
        <IconButton label="Delete (Del)" onClick={() => s().deleteSelected()}><Trash2 size={16} /></IconButton>
        <CommentButton />
      </Shell>
    );
  }

  // Batch 3: images and frames get the captured image toolbar (Transparency and Position live in popovers).
  if (selected.length === 1 && (first.type === "image" || first.type === "frame")) {
    if (cropping) return null; // crop mode hides the floating toolbar (parity §3)
    return (
      <Shell>
        {first.type === "image" ? (
          <ImageToolbar el={first} update={update} editOpen={sidePanel === "image"} />
        ) : (
          <FrameToolbar el={first} update={update} editOpen={sidePanel === "image"} />
        )}
        {first.type === "frame" && (
          <>
            <ShadowsButton />
            <CopyStyleButton />
            <AnimateButton />
            <IconButton label={first.lockAspect ? "Aspect ratio locked" : "Aspect ratio free"} active={first.lockAspect} onClick={() => update({ lockAspect: !first.lockAspect })}>
              <span className="text-xs">1:1</span>
            </IconButton>
          </>
        )}
        <LayersButton />
        <IconButton label={locked ? "Unlock" : "Lock"} active={locked} onClick={() => update({ locked: !locked })}>
          {locked ? <Lock size={16} /> : <Unlock size={16} />}
        </IconButton>
        <IconButton label="Duplicate (Ctrl+D)" onClick={() => s().duplicateSelected()}><Copy size={16} /></IconButton>
        <DeleteButton el={first} />
        <CommentButton />
      </Shell>
    );
  }

  return (
    <Shell>
      {allType === "text" && <TextControls el={first as TextElement} editing={editing} update={update} effectsOpen={sidePanel === "effects"} fontOpen={sidePanel === "font"} />}

      {allType === "shape" && first.type === "shape" && (
        // Batch 6S: Shape toolbar (switcher, fill, border, text, flip) or Line toolbar (colour, style, ends, type, label).
        selected.every((e) => e.type === "shape" && isLineLike(e.shape)) ? (
          <LineToolbar els={selected as ShapeElement[]} editing={editing} />
        ) : (
          <ShapeToolbar els={(selected as ShapeElement[]).filter((e) => !isLineLike(e.shape))} editing={editing} />
        )
      )}

      {allType === "svg" && first.type === "svg" && (
        <>
          {first.recolor && <ColorSwatch label="Graphic colour" value={first.color} onChange={(v) => update({ color: v }, "color")} />}
          {!first.recolor && selected.length === 1 && first.material3d && <ThreeDTint el={first} />}
          {!first.recolor && selected.length === 1 && <GraphicColors el={first} />}
          <NumberField label="Line weight" short="Weight" value={first.strokeWidth} min={0} max={16} step={0.5} onChange={(v) => update({ strokeWidth: v }, "sw")} />
          <GraphicFlip ids={ids} el={first} />
          <Divider />
        </>
      )}

      {allType === "path" && first.type === "path" && (
        <>
          <ColorSwatch label="Stroke colour" value={first.stroke} onChange={(v) => update({ stroke: v }, "stroke")} />
          <NumberField label="Stroke width" short="Weight" value={first.strokeWidth} min={0.5} max={400} onChange={(v) => update({ strokeWidth: v }, "sw")} />
          <Divider />
        </>
      )}


      {allType !== "text" && !selected.some((e) => e.type === "text") && <ShadowsButton />}
      {selected.length === 1 && <CopyStyleButton />}
      <AnimateButton />
      {allType === "shape" && <PositionControl />}
      {allType !== "text" && (
        <IconButton label={first.lockAspect ? "Aspect ratio locked" : "Aspect ratio free"} active={first.lockAspect} onClick={() => update({ lockAspect: !first.lockAspect })}>
          <span className="text-xs">1:1</span>
        </IconButton>
      )}

      <label className="inline-flex items-center gap-1 px-1 text-xs text-neutral-500" title="Transparency">
        <span>Opacity</span>
        <input
          type="range"
          aria-label="Opacity"
          min={0}
          max={100}
          value={Math.round(first.opacity * 100)}
          onPointerDown={() => sliderGesture("begin")}
          onChange={(e) => update({ opacity: Number(e.target.value) / 100 }, "opacity")}
          onKeyDown={(e) => e.stopPropagation()}
          className="w-20 accent-violet-600"
        />
      </label>
      <Divider />
      <IconButton label="Bring forward (Ctrl+])" onClick={() => s().reorderSelected("forward")}><ArrowUp size={16} /></IconButton>
      <IconButton label="Send backward (Ctrl+[)" onClick={() => s().reorderSelected("backward")}><ArrowDown size={16} /></IconButton>
      <IconButton label="Bring to front" onClick={() => s().reorderSelected("front")}><BringToFront size={16} /></IconButton>
      <IconButton label="Send to back" onClick={() => s().reorderSelected("back")}><SendToBack size={16} /></IconButton>
      <Divider />
      <LayersButton />
      <IconButton label={locked ? "Unlock" : "Lock"} active={locked} onClick={() => update({ locked: !locked })}>
        {locked ? <Lock size={16} /> : <Unlock size={16} />}
      </IconButton>
      <IconButton label="Duplicate (Ctrl+D)" onClick={() => s().duplicateSelected()}><Copy size={16} /></IconButton>
      <IconButton label="Delete (Del)" onClick={() => s().deleteSelected()}><Trash2 size={16} /></IconButton>
      {selected.length === 1 && <CommentButton />}
    </Shell>
  );
}

/**
 * Batch 30: the host keeps clear of a rail panel floating over the stage (768–1023 px) instead of sliding the
 * toolbar under it, and the toolbar is clamped to the host (100% − 24 px). Controls never shrink (a label is never
 * cut to "Lay…"); when a row is full the next control wraps, so Layers / Lock / Duplicate / Delete stay one click
 * away at every width. Popovers open from inside the toolbar, so it must not become an overflow scroller.
 */
function useOverlayInsets(host: React.RefObject<HTMLDivElement | null>) {
  const sidePanel = useEditor((st) => st.sidePanel);
  const railTab = useEditor((st) => st.railTab);
  const drawer = useEditor((st) => st.drawerOpen);
  const [insets, setInsets] = useState({ left: 0, right: 0 });
  // A press inside the toolbar can close a floating panel (outside-press): the toolbar must not move under the
  // pointer before the click lands, so re-measuring waits until the press is over.
  const press = useRef({ down: false, pending: false, measure: null as null | (() => void) });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Node && el.contains(e.target)) press.current.down = true;
    };
    const up = () => {
      if (!press.current.down) return;
      // The click is dispatched in the same task as pointerup: release after it.
      setTimeout(() => {
        press.current.down = false;
        if (press.current.pending) {
          press.current.pending = false;
          press.current.measure?.();
        }
      }, 0);
    };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, [host]);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      if (press.current.down) {
        press.current.pending = true;
        return;
      }
      const h = el.getBoundingClientRect();
      const panels = [...document.querySelectorAll<HTMLElement>("[data-kv-panel]")]
        .filter((p) => {
          const pos = getComputedStyle(p).position;
          return pos === "absolute" || pos === "fixed";
        })
        .map((p) => p.getBoundingClientRect());
      const next = toolbarInsets({ left: h.left, right: h.right }, panels);
      setInsets((cur) => (cur.left === next.left && cur.right === next.right ? cur : next));
    };
    press.current.measure = measure;
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    document.querySelectorAll("[data-kv-panel]").forEach((p) => ro?.observe(p));
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [host, sidePanel, railTab, drawer]);
  return insets;
}

function Shell({ children }: { children: React.ReactNode }) {
  const rulers = useEditor((st) => st.view.rulers);
  const hostRef = useRef<HTMLDivElement>(null);
  const insets = useOverlayInsets(hostRef);
  return (
    <div
      ref={hostRef}
      data-tb-insets={`${insets.left},${insets.right}`}
      style={insets.left || insets.right ? { paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right } : undefined}
      className={cx("easel-tb-host pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4", rulers ? "top-8" : "top-3")}
    >
      <div role="toolbar" aria-label="Selection toolbar" className="pointer-events-auto flex min-w-0 max-w-[calc(100%-24px)] flex-wrap items-center gap-0.5 rounded-xl border border-neutral-200 bg-white px-2 py-1 shadow-lg [&>*]:shrink-0">
        {children}
      </div>
    </div>
  );
}

const ALIGN_CYCLE = [
  { v: "left", Icon: AlignLeft },
  { v: "center", Icon: AlignCenter },
  { v: "right", Icon: AlignRight },
  { v: "justify", Icon: AlignJustify },
] as const;

function TextControls({
  el,
  editing,
  update,
  effectsOpen,
  fontOpen,
}: {
  el: TextElement;
  editing: boolean;
  update: (p: Partial<EditorElement>, c?: string) => void;
  effectsOpen: boolean;
  fontOpen: boolean;
}) {
  // While editing, B/I/U/S apply to the selected characters; otherwise to the whole element.
  const inline = (cmd: "bold" | "italic" | "underline" | "strikeThrough") => {
    document.execCommand(cmd);
  };
  const canBold = hasBold(el.fontFamily);
  const canItalic = hasItalic(el.fontFamily);
  const name = displayName(el.fontFamily);
  const alignIdx = ALIGN_CYCLE.findIndex((a) => a.v === el.align);
  const AlignIcon = ALIGN_CYCLE[Math.max(0, alignIdx)].Icon;
  const nextAlign = ALIGN_CYCLE[(alignIdx + 1) % ALIGN_CYCLE.length].v;
  const sidePanel = (p: "font" | "effects") => {
    const st = useEditor.getState();
    st.setSidePanel(st.sidePanel === p ? null : p);
  };
  return (
    <>
      <button
        type="button"
        aria-label={`Toggle font selector, current font: ${name}`}
        aria-pressed={fontOpen}
        title="Font"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => sidePanel("font")}
        className={cx(
          "flex h-8 w-36 items-center justify-between gap-1 rounded-md border px-2 text-sm",
          fontOpen ? "border-violet-500 bg-violet-50" : "border-neutral-300 hover:bg-neutral-50",
        )}
      >
        <span className="truncate" style={{ fontFamily: el.fontFamily }}>
          {name}
        </span>
        <ChevronDown size={14} className="shrink-0 text-neutral-500" />
      </button>
      {/* Batch 4E-2: −/+ steppers (one undo step per click) around the typed size. */}
      <div role="group" aria-label="Font size" className="inline-flex items-center">
        <IconButton keepFocus label="Decrease font size" disabled={el.fontSize <= 1} onClick={() => stepSelectedFontSize(-1)}>
          <Minus size={14} />
        </IconButton>
        <NumberField label="Font size" value={el.fontSize} min={1} max={1000} onChange={(v) => update({ fontSize: v }, "fontSize")} />
        <IconButton keepFocus label="Increase font size" disabled={el.fontSize >= 1000} onClick={() => stepSelectedFontSize(1)}>
          <Plus size={14} />
        </IconButton>
      </div>
      <ColorSwatch label="Text colour" value={el.color} onChange={(v) => update({ color: v }, "color")} />
      <Divider />
      <IconButton
        keepFocus
        label="Bold"
        disabled={!canBold && el.fontWeight < 600}
        active={!editing && el.fontWeight >= 600}
        onClick={() => (editing ? inline("bold") : update({ fontWeight: el.fontWeight >= 600 ? nearestWeight(el.fontFamily, 400) : nearestWeight(el.fontFamily, 700) }))}
      >
        <Bold size={16} />
      </IconButton>
      <IconButton keepFocus label="Italic" disabled={!canItalic && !el.italic} active={!editing && el.italic} onClick={() => (editing ? inline("italic") : update({ italic: !el.italic }))}>
        <Italic size={16} />
      </IconButton>
      <IconButton keepFocus label="Underline" active={!editing && el.underline} onClick={() => (editing ? inline("underline") : update({ underline: !el.underline }))}>
        <Underline size={16} />
      </IconButton>
      <IconButton keepFocus label="Strikethrough" active={!editing && el.strike} onClick={() => (editing ? inline("strikeThrough") : update({ strike: !el.strike }))}>
        <Strikethrough size={16} />
      </IconButton>
      <IconButton keepFocus label="Uppercase" active={el.uppercase} onClick={() => update({ uppercase: !el.uppercase })}>
        <CaseUpper size={16} />
      </IconButton>
      <Popover label="Text case" trigger={<CaseSensitive size={16} />} panelClassName="w-44">
        <div className="flex flex-col" role="group" aria-label="Change text case">
          {(
            [
              ["lower", "lowercase"],
              ["sentence", "Sentence case"],
              ["title", "Title Case"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              disabled={editing}
              onClick={() => applySelectedTextCase(mode)}
              className="rounded-md px-2 py-1.5 text-left text-sm hover:bg-neutral-100 disabled:opacity-40"
            >
              {label}
            </button>
          ))}
        </div>
      </Popover>
      <Divider />
      <IconButton keepFocus label={`Alignment: ${el.align}`} onClick={() => update({ align: nextAlign })}>
        <AlignIcon size={16} />
      </IconButton>
      <IconButton keepFocus label="Bulleted list" disabled={editing} active={el.listType === "bullet"} onClick={() => applyList(el.listType === "bullet" ? "none" : "bullet")}>
        <List size={16} />
      </IconButton>
      <IconButton keepFocus label="Numbered list" disabled={editing} active={el.listType === "number"} onClick={() => applyList(el.listType === "number" ? "none" : "number")}>
        <ListOrdered size={16} />
      </IconButton>
      <Popover label="Spacing" trigger={<MoveVertical size={16} />}>
        <div className="space-y-3">
          <SliderField
            label="Letter spacing"
            min={-20}
            max={200}
            value={el.letterSpacing}
            onGesture={sliderGesture}
            onChange={(v) => update({ letterSpacing: v }, "letterSpacing")}
          />
          <SliderField
            label="Line spacing"
            min={0.5}
            max={2.5}
            step={0.05}
            value={el.lineHeight}
            onGesture={sliderGesture}
            onChange={(v) => update({ lineHeight: v }, "lineHeight")}
          />
        </div>
      </Popover>
      <Divider />
      <button
        type="button"
        aria-label="Effects"
        aria-pressed={effectsOpen}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => sidePanel("effects")}
        className={cx("inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm", effectsOpen ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100")}
      >
        <Sparkles size={15} /> Effects
      </button>
      <Divider />
    </>
  );
}

/** Batch 4E-1: one swatch per palette colour of a multi-colour graphic (each pick = one undo step). */

/**
 * Batch 32: Trash. On a filled, unlocked frame it opens a small menu (Delete image keeps the empty frame, Delete
 * frame removes it), clamped inside the viewport below the top bar; anything else is deleted at once as before.
 */
function DeleteButton({ el }: { el: EditorElement }) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const filled = el.type === "frame" && !!el.image && !el.locked;
  useLayoutEffect(() => {
    const m = menuRef.current;
    if (!open || !m) return;
    const minTop = (document.querySelector("[data-kv-topbar]")?.getBoundingClientRect().bottom ?? 0) + 8;
    const r = placeMenu(open.left, open.bottom + 4, m.offsetWidth, m.offsetHeight, window.innerWidth, window.innerHeight, 8, minTop);
    Object.assign(m.style, { left: `${r.left}px`, top: `${r.top}px`, visibility: "visible" });
    m.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onDown = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && !btnRef.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
        btnRef.current?.focus();
      }
    };
    const unsub = useEditor.subscribe((st, p) => st.selectedIds !== p.selectedIds && close());
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    return () => {
      unsub();
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  if (!filled)
    return (
      <IconButton label="Delete (Del)" onClick={() => useEditor.getState().deleteSelected()}>
        <Trash2 size={16} />
      </IconButton>
    );
  const item = "flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm outline-none hover:bg-neutral-100 focus:bg-neutral-100";
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label="Delete (Del)"
        title="Delete"
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={() => setOpen((o) => (o ? null : (btnRef.current?.getBoundingClientRect() ?? null)))}
        className={cx("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md", open ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100")}
      >
        <Trash2 size={16} />
      </button>
      {open &&
        createPortal(
          <div ref={menuRef} role="menu" aria-label="Delete options" data-frame-delete-menu="" style={{ position: "fixed", left: open.left, top: open.bottom + 4, visibility: "hidden" }} className="z-[75] w-52 rounded-xl border border-neutral-200 bg-white p-1.5 text-neutral-800 shadow-2xl">
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(null);
                useEditor.getState().clearFrameImage(el.id);
              }}
            >
              Delete image
            </button>
            <button
              type="button"
              role="menuitem"
              className={cx(item, "text-red-700")}
              onClick={() => {
                setOpen(null);
                useEditor.getState().deleteSelected();
              }}
            >
              Delete frame
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
