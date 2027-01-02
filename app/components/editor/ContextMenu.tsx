"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useEditor, getActivePage } from "@/store/editor";
import { useApp, showToast } from "@/store/app";
import { getPageSize, type EditorElement, type ImageElement } from "@/lib/schema";
import { CLIPBOARD_TEXT_PREFIX } from "@/lib/io";
import { renderElementToCanvas, renderSelectionToCanvas } from "@/lib/render";
import { exportFilename } from "@/lib/security";
import { downloadBlob } from "@/lib/export";
import { reportActivity } from "@/lib/activity";
import { applyPaletteToPage, backgroundImageOf, contextMenuModel, extractPalette, imageAsBackground, imageSource, normalizeLink, pageContextMenuModel, placeMenu, type CtxActionId, type PageCtxActionId } from "@/lib/contextMenu";
import { openCommentComposer } from "./ProButtons";
import { cx } from "./ui";

/**
 * Batch 5B: right-click menu for canvas elements. Every canvas change it makes
 * is one store update (one undo step); UI-only actions add none.
 */

/** Typing targets keep the browser's own menu (spell check, paste as plain text…). */
const NATIVE_MENU = "[data-text-editor],[data-cell-editor],input,textarea,select,[contenteditable='true'],[contenteditable='plaintext-only']";

/**
 * Stage `onContextMenu` (the page and the grey pasteboard around it). An element under the pointer → select it and
 * open the element menu. Batch 32: anywhere else on the canvas the browser menu never opens: the Page menu does.
 * Inputs, text areas and the text being edited keep the native menu.
 */
export function openElementMenu(e: React.MouseEvent) {
  const s = useEditor.getState();
  const t = e.target as HTMLElement;
  if (t.closest(NATIVE_MENU)) return;
  if (s.crop || s.drawing || s.presenting) return;
  const hit = document.elementsFromPoint(e.clientX, e.clientY).find((n) => (n as HTMLElement).dataset?.elementId) as HTMLElement | undefined;
  const id = hit?.dataset.elementId ?? t.closest<HTMLElement>("[data-element-id]")?.dataset.elementId;
  e.preventDefault();
  e.stopPropagation();
  if (s.styleSource) s.cancelCopyStyle();
  if (s.editingId) (document.activeElement as HTMLElement | null)?.blur();
  if (id && getActivePage().elements.some((el) => el.id === id)) {
    if (!s.selectedIds.includes(id)) s.select([id]);
    useApp.getState().set({ ctxMenu: { x: e.clientX, y: e.clientY } });
    return;
  }
  useApp.getState().set({ ctxMenu: { x: e.clientX, y: e.clientY, kind: "page" } });
}

/** Lowest top a menu may have: below the editor's top bar (+ 8 px). */
const menuMinTop = () => Math.max(8, Math.round((document.querySelector("[data-kv-topbar]")?.getBoundingClientRect().bottom ?? 0) + 8));

const closeMenu = () => useApp.getState().set({ ctxMenu: null });

function selection(): EditorElement[] {
  const ids = new Set(useEditor.getState().selectedIds);
  return getActivePage().elements.filter((e) => ids.has(e.id));
}

export type DialogKind = { kind: "link" | "alt" | "info"; id: string } | null;

async function imagePixels(el: ImageElement): Promise<Uint8ClampedArray> {
  const scale = Math.min(1, 96 / Math.max(el.width, el.height));
  const c = await renderElementToCanvas(el, 0, scale);
  return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
}

/** Run one menu action on the current selection (exported for tests). */
export async function runContextAction(id: CtxActionId, openDialog: (d: DialogKind) => void = () => {}) {
  const s = useEditor.getState();
  const sel = selection();
  const one = sel.length === 1 ? sel[0] : null;
  const pageId = s.activePageId;
  switch (id) {
    case "copy": {
      const els = s.copySelected();
      if (!els.length) return;
      try {
        await navigator.clipboard.writeText(CLIPBOARD_TEXT_PREFIX + JSON.stringify(els));
      } catch {
        /* the in-app clipboard still works for Paste */
      }
      showToast(els.length === 1 ? "Copied" : `Copied ${els.length} elements`);
      return;
    }
    case "copyStyle":
      if (s.armCopyStyle()) showToast("Style copied: click an element to paste it");
      return;
    case "paste":
      return s.pasteElements();
    case "duplicate":
      return s.duplicateSelected();
    case "delete":
      return s.deleteSelected();
    case "deleteImage":
      if (one?.type === "frame") s.clearFrameImage(one.id);
      return;
    case "detachImage":
      if (one?.type === "frame") s.detachFrameImage(one.id);
      return;
    case "forward":
    case "backward":
    case "front":
    case "back":
      return s.reorderSelected(id);
    case "lock": {
      const lock = !sel.every((e) => e.locked);
      s.updateElements(
        sel.map((e) => e.id),
        { locked: lock },
      );
      return;
    }
    case "link":
    case "alt":
    case "info":
      if (one) openDialog({ kind: id, id: one.id });
      return;
    case "comment":
      return openCommentComposer();
    case "timing":
      s.openAnimate();
      useEditor.getState().setAnimateTab("element");
      return;
    case "asBackground":
      if (one?.type === "image") s.editPage(pageId, (p) => imageAsBackground(p, one.id, getPageSize(s.doc, p)));
      return;
    case "applyColours": {
      if (one?.type !== "image") return;
      try {
        const palette = extractPalette(await imagePixels(one), 5);
        if (!palette.length) throw new Error("empty");
        useEditor.getState().editPage(pageId, (p) => applyPaletteToPage(p, palette, one.id));
        showToast("Colours applied to the page");
      } catch {
        showToast("Couldn't read this image's colours");
      }
      return;
    }
    case "download": {
      if (!sel.length) return;
      try {
        // Batch 8: tight bounds around just the selection, crisp 2× (never a small picture on a blank page).
        const c = await renderSelectionToCanvas(sel, 2);
        const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
        if (!blob) throw new Error("encode");
        downloadBlob(exportFilename(one ? one.name || one.type : "selection", "png"), blob);
        reportActivity("design_exported", useEditor.getState().doc.title, { format: "png" });
        showToast("Downloading selection");
      } catch {
        showToast("Couldn't download this element");
      }
      return;
    }
  }
}

/** Batch 32: one Page-menu action (each canvas change is one store update: one undo step). Exported for tests. */
export function runPageAction(id: PageCtxActionId) {
  const s = useEditor.getState();
  const page = getActivePage();
  switch (id) {
    case "paste":
      return s.pasteElements();
    case "selectAll":
      return s.select(page.elements.filter((el) => el.visible !== false).map((el) => el.id));
    case "addPage":
      return s.addPage(page.id);
    case "duplicatePage":
      return s.duplicatePage(page.id);
    case "deletePage":
      if (s.doc.pages.length > 1) s.deletePage(page.id);
      return;
    case "pageColour":
      s.select([]);
      requestAnimationFrame(() => {
        const b = document.querySelector<HTMLElement>('[aria-label="Page background"]');
        b?.focus();
        b?.click();
      });
      return;
    case "detachBg": {
      const bg = backgroundImageOf(page, getPageSize(s.doc, page));
      if (!bg) return;
      s.updateElements([bg.id], { locked: false, name: bg.name === "Background image" ? "Image" : bg.name });
      s.select([bg.id]);
      return;
    }
    case "toggleRulers":
      return s.setView({ rulers: !s.view.rulers });
  }
}

export function ElementContextMenu() {
  const at = useApp((s) => s.ctxMenu);
  const [dialog, setDialog] = useState<DialogKind>(null);
  return (
    <>
      {at && (at.kind === "page" ? <PageMenu key={`p${at.x},${at.y}`} x={at.x} y={at.y} /> : <ElementMenu key={`${at.x},${at.y}`} x={at.x} y={at.y} onDialog={setDialog} />)}
      {dialog && <ElementDialog d={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function ElementMenu({ x, y, onDialog }: { x: number; y: number; onDialog: (d: DialogKind) => void }) {
  const selectedIds = useEditor((s) => s.selectedIds);
  const canPaste = useEditor((s) => s.clipboard.length > 0);
  const doc = useEditor((s) => s.doc);
  const page = doc.pages.find((p) => p.id === useEditor.getState().activePageId);
  const sel = (page?.elements ?? []).filter((e) => selectedIds.includes(e.id));
  if (!sel.length) return null;
  return <MenuSurface x={x} y={y} label="Element actions" groups={contextMenuModel(sel, { canPaste, mac: isMac() })} onRun={(id) => void runContextAction(id as CtxActionId, onDialog)} closeOnEmptySelection />;
}

function PageMenu({ x, y }: { x: number; y: number }) {
  const canPaste = useEditor((s) => s.clipboard.length > 0);
  const pageCount = useEditor((s) => s.doc.pages.length);
  const rulers = useEditor((s) => s.view.rulers);
  const doc = useEditor((s) => s.doc);
  const page = doc.pages.find((p) => p.id === useEditor.getState().activePageId) ?? doc.pages[0];
  const groups = pageContextMenuModel({ canPaste, pageCount, rulers, hasBackgroundImage: !!backgroundImageOf(page, getPageSize(doc, page)), mac: isMac() });
  return <MenuSurface x={x} y={y} label="Page actions" groups={groups} onRun={(id) => runPageAction(id as PageCtxActionId)} page />;
}

type SurfaceItem = { id: string; label: string; shortcut?: string; keys?: string; disabled?: boolean; danger?: boolean; checked?: boolean };

function MenuSurface({ x, y, label, groups, onRun, page, closeOnEmptySelection }: { x: number; y: number; label: string; groups: { id: string; label: string; items: SurfaceItem[] }[]; onRun: (id: string) => void; page?: boolean; closeOnEmptySelection?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  // Measure, then flip / clamp into the viewport below the top bar (style set directly: no extra render, no layout shift).
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const r = placeMenu(x, y, m.offsetWidth, m.offsetHeight, window.innerWidth, window.innerHeight, 8, menuMinTop());
    Object.assign(m.style, { left: `${r.left}px`, top: `${r.top}px`, visibility: "visible" });
    m.dataset.flipX = String(r.flipX);
    m.dataset.flipY = String(r.flipY);
    m.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')?.focus({ preventScroll: true });
  }, [x, y]);

  // Close: outside press, Escape, wheel / scroll / zoom / resize, page switch, empty selection.
  useEffect(() => {
    const inside = (t: EventTarget | null) => t instanceof Node && !!ref.current?.contains(t);
    const onDown = (e: PointerEvent) => !inside(e.target) && closeMenu();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        return;
      }
      if (e.key === "Tab") e.preventDefault();
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? []);
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next].focus();
    };
    const onScroll = (e: Event) => !inside(e.target) && closeMenu();
    const unsub = useEditor.subscribe((s, p) => {
      if (s.zoom !== p.zoom || s.activePageId !== p.activePageId || s.presenting || (closeOnEmptySelection && !s.selectedIds.length && p.selectedIds.length)) closeMenu();
    });
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onScroll, { capture: true, passive: true });
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", closeMenu);
    window.addEventListener("blur", closeMenu);
    return () => {
      unsub();
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onScroll, { capture: true });
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("blur", closeMenu);
    };
  }, [closeOnEmptySelection]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-context-menu
      data-page-menu={page ? "" : undefined}
      onContextMenu={(e) => e.preventDefault()}
      style={{ position: "fixed", left: x, top: y, visibility: "hidden" }}
      className="z-[75] w-64 rounded-xl border border-neutral-200 bg-white py-1.5 text-sm text-neutral-800 shadow-2xl"
    >
      {groups.map((g, gi) => (
        <div key={g.id} role="group" aria-label={g.label} className={cx(gi > 0 && "mt-1.5 border-t border-neutral-100 pt-1.5")}>
          {g.items.map((it) => (
            <div
              key={it.id}
              role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={it.checked === undefined ? undefined : it.checked}
              aria-label={it.label}
              tabIndex={-1}
              aria-disabled={it.disabled || undefined}
              aria-keyshortcuts={it.keys}
              data-action={it.id}
              onClick={() => {
                if (it.disabled) return;
                closeMenu();
                onRun(it.id);
              }}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !it.disabled) {
                  e.preventDefault();
                  closeMenu();
                  onRun(it.id);
                }
              }}
              className={cx(
                "mx-1.5 flex h-8 cursor-default select-none items-center justify-between gap-3 rounded-md px-2.5 outline-none",
                it.disabled ? "text-neutral-400" : "hover:bg-neutral-100 focus:bg-neutral-100",
                it.danger && !it.disabled && "text-red-700",
              )}
            >
              <span className="truncate">
                {it.checked !== undefined && <span aria-hidden className="mr-1.5 inline-block w-3 text-violet-700">{it.checked ? "✓" : ""}</span>}
                {it.label}
              </span>
              {it.shortcut && <kbd className="shrink-0 font-sans text-xs text-neutral-400">{it.shortcut}</kbd>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Link / Alternative text / Info

function ElementDialog({ d, onClose }: { d: NonNullable<DialogKind>; onClose: () => void }) {
  const el = getActivePage().elements.find((e) => e.id === d.id);
  const [value, setValue] = useState(() => (d.kind === "link" ? (el?.link ?? "") : d.kind === "alt" ? (el?.alt ?? "") : ""));
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boxRef.current?.querySelector<HTMLElement>("input,textarea,button[data-primary]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  if (!el) return null;

  const title = d.kind === "link" ? "Link" : d.kind === "alt" ? "Alternative text" : "Image info";
  const save = () => {
    if (d.kind === "link") {
      const v = normalizeLink(value);
      if (v === undefined) {
        setError("Enter a web address (https://…), an email (mailto:) or a phone number (tel:).");
        return;
      }
      if ((v ?? undefined) !== el.link) useEditor.getState().updateElements([el.id], { link: v ?? undefined });
      showToast(v ? "Link added" : "Link removed");
    } else if (d.kind === "alt") {
      const v = value.trim().slice(0, 1000) || undefined;
      if (v !== el.alt) useEditor.getState().updateElements([el.id], { alt: v });
    }
    onClose();
  };
  const img = el.type === "image" ? el : null;
  const rows: [string, string][] = img
    ? [
        ["Name", img.name || "Image"],
        ["Original size", img.naturalWidth && img.naturalHeight ? `${img.naturalWidth} × ${img.naturalHeight} px` : "Unknown"],
        ["On the page", `${Math.round(img.width)} × ${Math.round(img.height)} px`],
        ["Source", imageSource(img.src)],
        ...(img.credit ? ([["Credit", typeof img.credit === "string" ? img.credit : JSON.stringify(img.credit)]] as [string, string][]) : []),
        ["Alternative text", img.alt || "None"],
      ]
    : [];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} role="dialog" aria-modal="true" aria-label={title} className="w-[400px] max-w-[calc(100vw-32px)] rounded-xl bg-white p-5 text-neutral-900 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded p-1 text-neutral-500 hover:bg-neutral-100">
            <X size={16} />
          </button>
        </div>
        {d.kind === "info" ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm" data-image-info>
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-neutral-500">{k}</dt>
                <dd className="min-w-0 break-words">{v}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {d.kind === "link" ? (
              <label className="block text-sm">
                <span className="mb-1 block text-neutral-600">Web address, email or phone</span>
                <input
                  aria-label="Link address"
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    setError(null);
                  }}
                  placeholder="https://example.com"
                  className="h-9 w-full rounded-md border border-neutral-300 px-2.5 outline-none focus:border-violet-500"
                />
              </label>
            ) : (
              <label className="block text-sm">
                <span className="mb-1 block text-neutral-600">Describe this element for people using screen readers</span>
                <textarea aria-label="Alternative text" value={value} maxLength={1000} rows={3} onChange={(e) => setValue(e.target.value)} className="w-full rounded-md border border-neutral-300 px-2.5 py-2 outline-none focus:border-violet-500" />
              </label>
            )}
            {error && (
              <p role="alert" className="mt-2 text-xs text-red-600">
                {error}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              {d.kind === "link" && el.link && (
                <button
                  type="button"
                  onClick={() => {
                    useEditor.getState().updateElements([el.id], { link: undefined });
                    showToast("Link removed");
                    onClose();
                  }}
                  className="mr-auto rounded-md px-3 py-1.5 text-sm text-red-700 hover:bg-red-50">
                  Remove link
                </button>
              )}
              <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm hover:bg-neutral-100">
                Cancel
              </button>
              <button type="submit" data-primary className="rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700">
                Save
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
