"use client";

import { useEffect, useRef } from "react";
import { Keyboard, X } from "lucide-react";

/** Batch 34 (lazy: loaded on the first Help › Keyboard shortcuts or "?"): the editor's keyboard shortcuts. */
const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: "Essentials",
    keys: [
      ["Ctrl+S", "Save"],
      ["Ctrl+Z", "Undo"],
      ["Ctrl+Shift+Z", "Redo"],
      ["Ctrl+F", "Find and replace text"],
      ["Ctrl+H", "Replace"],
      ["?", "Keyboard shortcuts"],
    ],
  },
  {
    title: "Elements",
    keys: [
      ["Ctrl+C / Ctrl+V", "Copy / paste"],
      ["Ctrl+D", "Duplicate"],
      ["Delete", "Delete selection"],
      ["Arrow keys", "Nudge (Shift: 10 px)"],
      ["Ctrl+] / Ctrl+[", "Bring forward / send backward"],
      ["Esc", "Deselect / leave a mode"],
    ],
  },
  {
    title: "View",
    keys: [
      ["Shift+R", "Show rulers"],
      ["Alt (while dragging)", "Don't snap"],
      ["P", "Presenter view (while presenting)"],
    ],
  },
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/30 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" data-shortcuts-modal="" onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()} className="flex max-h-[calc(100dvh-2rem)] w-[min(36rem,100%)] flex-col overflow-hidden rounded-2xl bg-white text-neutral-900 shadow-2xl">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-neutral-100 px-4">
          <Keyboard size={18} className="text-violet-600" />
          <h2 className="flex-1 text-sm font-semibold">Keyboard shortcuts</h2>
          <button type="button" aria-label="Close keyboard shortcuts" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
            <X size={16} />
          </button>
        </div>
        <div className="grid gap-5 overflow-y-auto p-4 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">{g.title}</h3>
              <dl className="space-y-1.5">
                {g.keys.map(([k, what]) => (
                  <div key={k} className="flex items-center justify-between gap-3 text-sm">
                    <dt className="text-neutral-700">{what}</dt>
                    <dd>
                      <kbd className="whitespace-nowrap rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-sans text-xs text-neutral-600">{k}</kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
