"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { showToast } from "@/store/app";
import { saveAsTemplate, useSavedTemplates } from "@/store/savedTemplates";
import { SAVED_TEMPLATE_CATEGORIES } from "@/lib/savedTemplates";
import type { EditorDocument } from "@/lib/schema";

/**
 * Batch 7T: File › Save as template… (and Projects › … › Save as template).
 * Title, category and "Mark as Brand Template"; captures a small preview of
 * page 1 and freezes the whole design (schemaVersion 1) as a template.
 */

const THUMB_TIMEOUT_MS = 8000;

/** Page 1 as a ~240 px JPEG data URL (best effort; null when rendering isn't possible). */
export async function captureTemplateThumb(doc: EditorDocument): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const render = async () => {
    const { renderPageToCanvas, canvasToBytes } = await import("@/lib/render");
    const { width, height } = doc.size;
    const canvas = await renderPageToCanvas(doc.pages[0], width, height, { scale: 240 / Math.max(width, height), matte: "#ffffff" });
    const bytes = await canvasToBytes(canvas, "image/jpeg", 0.82);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/jpeg;base64,${btoa(bin)}`;
  };
  try {
    return await Promise.race([render(), new Promise<null>((r) => (timer = setTimeout(() => r(null), THUMB_TIMEOUT_MS)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function Dialog({ fileId, name, onClose }: { fileId?: string; name?: string; onClose: () => void }) {
  const docTitle = useEditor((s) => s.doc.title);
  const [title, setTitle] = useState(name ?? docTitle ?? "");
  const [category, setCategory] = useState<string>(SAVED_TEMPLATE_CATEGORIES[0]);
  const [brand, setBrand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = useDrive((s) => s.status === "signedIn");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLInputElement>("input")?.select();
  }, []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      let doc = useEditor.getState().doc;
      if (fileId) {
        const { getRepo } = await import("./drive/driveRuntime");
        doc = (await getRepo().openDesign(fileId)).doc;
      }
      const thumb = await captureTemplateThumb(doc);
      const t = await saveAsTemplate(doc, { title, category, brand, thumb });
      showToast(`Saved “${t.title}” to Brand / Saved templates`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the template.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30"
      onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !busy) onClose();
      }}
    >
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Save as template" className="w-[400px] rounded-xl bg-white p-4 text-neutral-900 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">Save as template</h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
            <X size={16} />
          </button>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim() && !busy) void submit();
          }}
        >
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Template title</span>
            <input aria-label="Template title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className="h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-violet-500" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Category</span>
            <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="h-9 w-full rounded-lg border border-neutral-300 px-2 text-sm">
              {SAVED_TEMPLATE_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={brand} onChange={(e) => setBrand(e.target.checked)} className="h-4 w-4 accent-violet-600" />
            Mark as Brand Template
          </label>
          <p className="text-xs text-neutral-500">{signedIn ? "Saved to Google Drive (Easel Designs › .easel › templates)." : "Saved in this browser. Sign in to keep templates in Google Drive."} Using it always makes a fresh copy.</p>
          {error && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="h-9 rounded-lg px-3 text-sm font-medium hover:bg-neutral-100">
              Cancel
            </button>
            <button type="submit" disabled={busy || !title.trim()} className="h-9 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
              {busy ? "Saving…" : "Save template"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function SaveTemplateDialogHost() {
  const d = useSavedTemplates((s) => s.dialog);
  if (!d) return null;
  return <Dialog fileId={d.fileId} name={d.name} onClose={() => useSavedTemplates.getState().set({ dialog: null })} />;
}
