"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, BringToFront, ChevronDown, ChevronUp, Copy, Eye, EyeOff, Layers, Lock, SendToBack, Trash2, Unlock } from "lucide-react";
import type { EditorElement } from "@/lib/schema";
import { arrangeBounds, layerLabel, layersTopFirst, overlappingLayers, stackIndexOf } from "@/lib/layers";
import { useActivePage, useEditor } from "@/store/editor";
import { ScaledPage } from "../PageView";
import { ColorButton, IconButton, cx } from "../ui";

const LAYER_DND = "application/x-kanvas-layer";
const THUMB = 36;

/** Batch 27: the selection toolbar's "Layers" button (opens / closes the Layers manager in the drawer slot). */
export function LayersButton() {
  const open = useEditor((s) => s.sidePanel === "layers");
  return (
    <IconButton label="Layers" active={open} onClick={() => useEditor.getState().setSidePanel(open ? null : "layers")}>
      <Layers size={16} />
      <span className="easel-tb-label ml-1 text-sm">Layers</span>
    </IconButton>
  );
}

/** A layer's own artwork, scaled into a small square (hidden layers still show it). */
function LayerThumb({ el, background }: { el: EditorElement; background: string }) {
  const w = Math.max(1, el.width);
  const h = Math.max(1, el.height);
  const box = w >= h ? THUMB : Math.max(6, Math.round((THUMB * w) / h));
  const page = useMemo(
    () => ({ id: `thumb-${el.id}`, title: "", background, notes: "", guides: [], comments: [], elements: [{ ...el, x: 0, y: 0, rotation: 0, visible: undefined } as EditorElement] }),
    [el, background],
  );
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-neutral-200 bg-neutral-50">
      <ScaledPage page={page} width={w} height={h} boxWidth={box} />
    </span>
  );
}

/**
 * Batch 27: Canva-style Layers manager. Tabs All (N) / Overlapping (M: layers
 * whose bounds meet the selected layer), an Arrange bar (Forward, Backward,
 * To front, To back), and the stack top-first: click selects (Shift+Click adds),
 * double-click renames, drag (or Move up / Move down) reorders, and each row has
 * Lock, Hide, Duplicate and Delete. Every change is one undo step. The page
 * background sits at the bottom and does not move.
 */
export function LayersPanel() {
  const page = useActivePage();
  const selectedIds = useEditor((s) => s.selectedIds);
  const [tab, setTab] = useState<"all" | "overlap">("all");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over: number | null } | null>(null);
  const st = useEditor.getState;
  const els = page.elements;
  const primary = selectedIds.length ? selectedIds[selectedIds.length - 1] : null;
  const overlap = useMemo(() => overlappingLayers(els, primary), [els, primary]);
  const shown = layersTopFirst(tab === "all" ? els : overlap);
  const { canForward, canBackward } = arrangeBounds(els, primary);
  const primaryLocked = !!els.find((e) => e.id === primary)?.locked;

  const select = (el: EditorElement, additive: boolean) => {
    if (el.visible === false) return; // hidden layers are shown again first
    if (additive) st().toggleSelect(el.id);
    else st().select([el.id]);
  };
  // Drop at display slot `slot` (0 = above the top layer) of the full stack.
  const dropAt = (id: string, slot: number) => {
    const from = els.findIndex((e) => e.id === id);
    if (from < 0) return;
    const fromDisplay = els.length - 1 - from;
    const targetDisplay = slot > fromDisplay ? slot - 1 : slot;
    st().reorderLayer(from, stackIndexOf(targetDisplay, els.length));
  };

  const arrange = [
    ["forward", "Forward", ArrowUp, canForward],
    ["backward", "Backward", ArrowDown, canBackward],
    ["front", "To front", BringToFront, canForward],
    ["back", "To back", SendToBack, canBackward],
  ] as const;

  return (
    <div className="space-y-3" data-layers-panel="">
      <div role="tablist" aria-label="Layer list" className="flex gap-1 rounded-lg bg-neutral-100 p-1">
        {(
          [
            ["all", `All (${els.length})`],
            ["overlap", `Overlapping (${overlap.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            data-layers-tab={id}
            onClick={() => setTab(id)}
            className={cx("flex-1 rounded-md py-1.5 text-xs", tab === id ? "bg-white font-semibold text-violet-800 shadow-sm" : "text-neutral-600 hover:bg-white/70")}
          >
            {label}
          </button>
        ))}
      </div>

      <div role="group" aria-label="Arrange" className="grid grid-cols-4 gap-1">
        {arrange.map(([dir, label, Icon, ok]) => (
          <button
            key={dir}
            type="button"
            disabled={!primary || !ok}
            onClick={() => primary && st().arrangeLayer(primary, dir)}
            className="flex flex-col items-center gap-0.5 rounded-md border border-neutral-200 px-1 py-1.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {tab === "overlap" && !primary && <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">Select an element to see the layers that overlap it.</p>}
      {tab === "all" && !els.length && <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">This page has no layers yet. Add an element from the Elements tab.</p>}

      <ol aria-label="Layers" className="space-y-1" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrag((d) => (d ? { ...d, over: null } : d))}>
        {shown.map((el, di) => {
          const selected = selectedIds.includes(el.id);
          const hidden = el.visible === false;
          const name = layerLabel(el);
          const stack = els.findIndex((e) => e.id === el.id);
          // In the Overlapping tab drag-and-drop still works on the full stack positions.
          const slotOf = (top: boolean) => els.length - 1 - stack + (top ? 0 : 1);
          return (
            <li
              key={el.id}
              data-layer-id={el.id}
              data-layer-selected={selected ? "1" : undefined}
              draggable={renaming !== el.id}
              onDragStart={(e) => {
                e.dataTransfer.setData(LAYER_DND, el.id);
                e.dataTransfer.effectAllowed = "move";
                setDrag({ id: el.id, over: null });
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(LAYER_DND)) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const over = slotOf(e.clientY < r.top + r.height / 2);
                setDrag((d) => (d && d.over === over ? d : { id: d?.id ?? "", over }));
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData(LAYER_DND);
                if (id && drag?.over != null) dropAt(id, drag.over);
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
              className={cx(
                "group relative flex items-center gap-2 rounded-lg border px-1.5 py-1",
                selected ? "border-violet-600 bg-violet-50/60" : "border-neutral-200 hover:border-neutral-300",
                hidden && "opacity-60",
              )}
            >
              {drag && drag.over === slotOf(true) && <span aria-hidden className="absolute -top-[3px] left-0 right-0 h-0.5 rounded bg-violet-600" />}
              {drag && drag.over === slotOf(false) && di === shown.length - 1 && <span aria-hidden className="absolute -bottom-[3px] left-0 right-0 h-0.5 rounded bg-violet-600" />}
              <button
                type="button"
                aria-label={`Select layer ${name}`}
                aria-pressed={selected}
                title={hidden ? "Show this layer to select it" : "Click to select, Shift+Click to add"}
                onClick={(e) => select(el, e.shiftKey)}
                onDoubleClick={() => setRenaming(el.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <LayerThumb el={el} background={page.background} />
                {renaming === el.id ? null : <span className="min-w-0 flex-1 truncate text-xs text-neutral-800">{name}</span>}
              </button>
              {renaming === el.id && (
                <input
                  autoFocus
                  aria-label="Layer name"
                  defaultValue={el.name ?? name}
                  maxLength={200}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = el.name ?? name;
                      setRenaming(null);
                    }
                  }}
                  onBlur={(e) => {
                    if (renaming === el.id) st().renameLayer(el.id, e.currentTarget.value === name && !el.name ? "" : e.currentTarget.value);
                    setRenaming(null);
                  }}
                  className="absolute left-12 right-[132px] h-7 rounded border border-violet-500 px-1.5 text-xs outline-none"
                />
              )}
              <div className="flex shrink-0 items-center">
                <button type="button" aria-label={`Move ${name} up`} title="Move up" disabled={stack >= els.length - 1} onClick={() => st().arrangeLayer(el.id, "forward")} className="flex h-6 w-5 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 disabled:opacity-30">
                  <ChevronUp size={13} />
                </button>
                <button type="button" aria-label={`Move ${name} down`} title="Move down" disabled={stack <= 0} onClick={() => st().arrangeLayer(el.id, "backward")} className="flex h-6 w-5 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 disabled:opacity-30">
                  <ChevronDown size={13} />
                </button>
                <button type="button" aria-label={el.locked ? `Unlock ${name}` : `Lock ${name}`} aria-pressed={el.locked} title={el.locked ? "Unlock" : "Lock"} onClick={() => st().toggleLayerLock(el.id)} className={cx("flex h-7 w-7 items-center justify-center rounded hover:bg-neutral-100", el.locked ? "text-violet-700" : "text-neutral-500")}>
                  {el.locked ? <Lock size={14} /> : <Unlock size={14} />}
                </button>
                <button type="button" aria-label={hidden ? `Show ${name}` : `Hide ${name}`} aria-pressed={hidden} title={hidden ? "Show" : "Hide"} onClick={() => st().toggleLayerVisibility(el.id)} className={cx("flex h-7 w-7 items-center justify-center rounded hover:bg-neutral-100", hidden ? "text-violet-700" : "text-neutral-500")}>
                  {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button type="button" aria-label={`Duplicate ${name}`} title="Duplicate" onClick={() => st().duplicateElement(el.id)} className="flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100">
                  <Copy size={14} />
                </button>
                <button type="button" aria-label={`Delete ${name}`} title={el.locked ? "Unlock to delete" : "Delete"} disabled={el.locked} onClick={() => st().deleteElement(el.id)} className="flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-red-600 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-neutral-500">
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      <div data-layers-background="" className="flex items-center gap-2 rounded-lg border border-dashed border-neutral-300 px-1.5 py-1">
        <span className="h-9 w-9 shrink-0 rounded border border-neutral-200" style={{ background: page.background }} />
        <span className="min-w-0 flex-1 text-xs text-neutral-700">
          Background <span className="text-neutral-400">· {page.background}</span>
        </span>
        <ColorButton label="Background colour" value={page.background} onChange={(v) => st().updatePage(page.id, { background: v }, { coalesce: "bg" })} />
      </div>
      {primaryLocked && <p className="text-[11px] text-neutral-500">The selected layer is locked: unlock it to move, resize, edit or delete it.</p>}
    </div>
  );
}
