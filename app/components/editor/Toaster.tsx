"use client";

import { useEffect } from "react";
import { CheckCircle2 } from "lucide-react";
import { useApp } from "@/store/app";

/** One toast at a time, bottom centre; announced politely; disappears after 2.6 s. */
export function Toaster() {
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => {
      if (useApp.getState().toast?.id === toast.id) useApp.getState().set({ toast: null });
    }, 2600);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[95] flex justify-center">
      {toast && (
        <span key={toast.id} data-toast className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2.5 text-sm text-white shadow-2xl">
          <CheckCircle2 size={16} className="text-emerald-400" /> {toast.text}
        </span>
      )}
    </div>
  );
}
