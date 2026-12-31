"use client";

import { useEffect, useRef, useState } from "react";
import { History, Loader2, RotateCcw, X } from "lucide-react";
import { useEditor } from "@/store/editor";
import { showToast } from "@/store/app";
import { parseDocument } from "@/lib/io";
import { relativeTime } from "@/lib/comments";
import { VERSION_LIMIT, listVersions, saveVersion, type DesignVersion } from "@/lib/versionHistory";

/**
 * Batch 34 (lazy: loaded on the first File › Version history): up to 20 timestamped snapshots of the open
 * design, kept in this browser. "Save version now" adds one; "Restore" replaces the design with a snapshot as a
 * single undoable step (Ctrl+Z brings the current state back).
 */
export function VersionHistoryDrawer({ onClose }: { onClose: () => void }) {
  const docId = useEditor((s) => s.doc.id);
  const [list, setList] = useState<DesignVersion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void listVersions(docId).then((l) => alive && setList(l));
    return () => {
      alive = false;
    };
  }, [docId]);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const saveNow = async () => {
    setBusy(true);
    try {
      setList(await saveVersion(useEditor.getState().doc, "Saved version"));
      showToast("Version saved");
    } finally {
      setBusy(false);
    }
  };
  const restore = async (v: DesignVersion) => {
    const r = parseDocument(v.json);
    if (!r.ok) return showToast("That version couldn't be read.");
    // Keep the current state as a version too, so a restore is never a dead end.
    setList(await saveVersion(useEditor.getState().doc, "Before restore"));
    useEditor.getState().restoreVersion(r.doc);
    showToast(`Restored the version from ${new Date(v.at).toLocaleString()} · Ctrl+Z to undo`);
  };

  return (
    <aside
      ref={ref}
      role="dialog"
      aria-label="Version history"
      data-version-history=""
      onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
      className="fixed bottom-0 right-0 top-14 z-[88] flex w-[min(22rem,100vw)] flex-col border-l border-neutral-200 bg-white text-neutral-900 shadow-2xl"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-neutral-100 px-4">
        <History size={18} className="text-violet-600" />
        <h2 className="flex-1 text-sm font-semibold">Version history</h2>
        <button type="button" aria-label="Close version history" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
          <X size={16} />
        </button>
      </div>
      <div className="shrink-0 space-y-2 border-b border-neutral-100 p-4">
        <button type="button" disabled={busy} onClick={() => void saveNow()} className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-60">
          {busy && <Loader2 size={15} className="animate-spin" />} Save version now
        </button>
        <p className="text-xs text-neutral-500">Up to {VERSION_LIMIT} versions are kept in this browser. Saving (Ctrl+S) also adds one.</p>
      </div>
      <ol aria-label="Saved versions" className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {list === null ? (
          <li className="flex h-12 items-center gap-2 px-2 text-sm text-neutral-500">
            <Loader2 size={15} className="animate-spin" /> Loading…
          </li>
        ) : list.length === 0 ? (
          <li className="px-2 py-3 text-sm text-neutral-500">No versions yet. Save one to come back to it later.</li>
        ) : (
          list.map((v) => (
            <li key={v.id} data-version={v.id} className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-neutral-50">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{new Date(v.at).toLocaleString()}</span>
                <span className="block truncate text-xs text-neutral-500">
                  {v.label} · {v.title || "Untitled design"} · {v.pageCount} page{v.pageCount === 1 ? "" : "s"} · {relativeTime(new Date(v.at).toISOString())}
                </span>
              </span>
              <button type="button" aria-label={`Restore version from ${new Date(v.at).toLocaleString()}`} onClick={() => void restore(v)} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-neutral-300 px-2 text-xs font-medium hover:bg-neutral-100">
                <RotateCcw size={13} /> Restore
              </button>
            </li>
          ))
        )}
      </ol>
    </aside>
  );
}
