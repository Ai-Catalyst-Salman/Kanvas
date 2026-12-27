"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { create } from "zustand";
import { Cloud, CloudOff, Loader2, LogOut, Users } from "lucide-react";
import { useDrive } from "@/store/drive";
import { releaseHistoryGuard } from "@/lib/historyGuard";
import { signOut, switchAccount } from "./driveRuntime";

/**
 * Batch 19: "Sign out of Kanvas?" confirmation (account card on the editor
 * and on Home). Nothing happens until the destructive button is pressed:
 * Cancel, Esc or a click on the backdrop keep the session. The confirm
 * releases the back/forward lock, revokes the token and clears the session
 * (driveRuntime.signOut), then `router.replace("/login?signedOut=1")`.
 * "Use another account" with unsaved Drive changes asks the same way first.
 * Centered, max-w-[calc(100vw-24px)], backdrop blur, focus trapped inside and
 * returned to where it was (or to the account button) on close.
 */

type Mode = "signout" | "switch";
export const useSignOutDialog = create<{ mode: Mode | null; open: (m: Mode) => void; close: () => void }>((set) => ({
  mode: null,
  open: (mode) => set({ mode }),
  close: () => set({ mode: null }),
}));

/** True when the open design has edits Google Drive doesn't have yet. */
export const hasUnsavedDriveChanges = (sync = useDrive.getState().sync) => sync === "saving" || sync === "error" || sync === "offline";

export const SIGN_OUT_TITLE = "Sign out of Kanvas?";
export const SAVED_TEXT = "All changes are saved to Google Drive.";
export const UNSAVED_TEXT = "You have unsaved changes — signing out now will save or discard pending edits.";

export function SignOutDialogHost() {
  const mode = useSignOutDialog((s) => s.mode);
  return mode ? <SignOutDialog mode={mode} /> : null;
}

function SignOutDialog({ mode }: { mode: Mode }) {
  const router = useRouter();
  const close = useSignOutDialog((s) => s.close);
  const email = useDrive((s) => s.user?.emailAddress ?? s.hint?.email ?? null);
  const sync = useDrive((s) => s.sync);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const unsaved = hasUnsavedDriveChanges(sync);
  const switching = mode === "switch";

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => {
      const back = before && before !== document.body && before.isConnected ? before : document.querySelector<HTMLElement>('[aria-label^="Google account"], [aria-label^="Account"]');
      back?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) close();
        return;
      }
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !ref.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !ref.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, close]);

  const confirm = () => {
    if (busy) return;
    if (switching) {
      // The account chooser opens on this click's tick (no await before it).
      const pending = switchAccount();
      close();
      void pending;
      return;
    }
    setBusy(true);
    releaseHistoryGuard();
    void signOut()
      .then((r) => router.replace(r.saved ? "/login?signedOut=1" : "/login?signedOut=1&unsaved=1"))
      .finally(() => close());
  };

  return createPortal(
    <div
      data-signout-backdrop=""
      className="fixed inset-0 z-[120] flex items-center justify-center bg-neutral-950/40 p-3 backdrop-blur-sm"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="signout-title"
        aria-describedby="signout-desc"
        data-signout-dialog={mode}
        className="w-[26rem] max-w-[calc(100vw-24px)] rounded-2xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-2xl"
      >
        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-600">{switching ? <Users size={20} /> : <LogOut size={20} />}</span>
        <h2 id="signout-title" className="text-lg font-semibold">
          {switching ? "Use another account?" : SIGN_OUT_TITLE}
        </h2>
        <div id="signout-desc" className="mt-2 space-y-2 text-sm text-neutral-600">
          {email && (
            <p className="truncate">
              Signed in as <span className="font-medium text-neutral-900" data-signout-email="">{email}</span>
            </p>
          )}
          <p data-signout-sync={unsaved ? "unsaved" : "saved"} className={`flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-xs ${unsaved ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
            {unsaved ? <CloudOff size={14} className="mt-px shrink-0" /> : <Cloud size={14} className="mt-px shrink-0" />}
            <span>{unsaved ? UNSAVED_TEXT : SAVED_TEXT}</span>
          </p>
          {unsaved && <p className="text-xs">Kanvas tries one last save first; anything it can’t save stays in this browser.</p>}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button ref={cancelRef} type="button" disabled={busy} onClick={close} className="h-10 rounded-lg border border-neutral-300 px-4 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            data-signout-confirm=""
            disabled={busy}
            onClick={confirm}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {busy && <Loader2 size={15} className="animate-spin" />} {switching ? "Choose account" : busy ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
