"use client";

import { useEffect, useRef, useState } from "react";
import { Cloud, CloudOff, Copy, FolderOpen, Home, Link2, Loader2, LogOut, RefreshCw, User, Users } from "lucide-react";
import { useDrive } from "@/store/drive";
import { showToast } from "@/store/app";
import { ROOT_FOLDER_NAME, viewUrl } from "@/lib/drive/config";
import { describeDriveError } from "@/lib/drive/client";
import { accountStatus, initials } from "@/lib/home";
import { cx } from "../ui";
import { ensureSavedForSharing, signIn, switchAccount } from "./driveRuntime";
import { hasUnsavedDriveChanges, useSignOutDialog } from "./SignOutDialog";

/** Copy text and confirm with a toast; clipboard failures are reported, not thrown. */
export async function copyWithToast(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(done);
    return true;
  } catch {
    showToast("Couldn't copy: the browser blocked clipboard access");
    return false;
  }
}

/** View-only link of the open design; saves it to Drive first when it has no file yet. */
export async function copyDesignLink() {
  try {
    const id = useDrive.getState().fileId ?? (await ensureSavedForSharing());
    return copyWithToast(viewUrl(id), "View-only link copied");
  } catch (e) {
    showToast(describeDriveError(e));
    return false;
  }
}

/** Close a popover on outside pointer-down or Escape. */
export function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, ref, close]);
}

const row = "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/**
 * Account card (editor badge and Home avatar): who is signed in, Drive sync
 * state, Copy email / Copy view-only link (toasts), Reconnect, Sign out.
 */
export function AccountPopover({ onClose, className, onNavigate }: { onClose: () => void; className?: string; onNavigate?: { label: string; run: () => void; icon: "home" | "projects" } }) {
  const status = useDrive((s) => s.status);
  const sync = useDrive((s) => s.sync);
  const user = useDrive((s) => s.user);
  const hint = useDrive((s) => s.hint);
  const domain = useDrive((s) => s.domain);
  const authError = useDrive((s) => s.authError);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, []);

  const signedIn = status === "signedIn" && !!user;
  const name = signedIn ? user.displayName || user.emailAddress : (hint?.name ?? "Not signed in");
  const email = signedIn ? user.emailAddress : (hint?.email ?? null);
  const st = accountStatus(status, sync, ROOT_FOLDER_NAME);
  const NavIcon = onNavigate?.icon === "home" ? Home : FolderOpen;

  return (
    <div ref={ref} role="dialog" aria-label="Google account" data-account-popover data-kv-popover="" className={cx("absolute z-[85] w-80 rounded-xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-2xl", className)}>
      <div className="flex items-center gap-3">
        <span className={cx("flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold", email ? "bg-amber-300 text-neutral-900" : "bg-neutral-200 text-neutral-600")}>
          {email ? initials(name) : <User size={20} />}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold" data-account-name>
            {name}
          </p>
          <p className="truncate text-xs text-neutral-500" data-account-email>
            {email ?? (domain ? `Use your @${domain} Google account` : "Sign in with Google to sync")}
          </p>
        </div>
      </div>
      <p
        data-drive-sync={st.tone}
        className={cx(
          "mt-3 flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs",
          st.tone === "ok" ? "bg-emerald-50 text-emerald-800" : st.tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-neutral-50 text-neutral-600",
        )}
      >
        {st.tone === "ok" ? <Cloud size={14} /> : <CloudOff size={14} />}
        <span className="truncate">{st.text}</span>
      </p>
      {authError && !signedIn && <p className="mt-2 text-xs text-red-600">{authError}</p>}

      <div className="mt-3 grid gap-0.5">
        <button type="button" className={row} disabled={!email} onClick={() => email && void copyWithToast(email, "Email copied")}>
          <Copy size={15} /> Copy email
        </button>
        <button
          type="button"
          className={row}
          disabled={!signedIn || busy}
          title={signedIn ? undefined : "Sign in to share a Google Drive link"}
          onClick={() => {
            setBusy(true);
            void copyDesignLink().finally(() => setBusy(false));
          }}
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />} Copy view-only link
        </button>
        {onNavigate && (
          <button
            type="button"
            className={row}
            onClick={() => {
              onClose();
              onNavigate.run();
            }}
          >
            <NavIcon size={15} /> {onNavigate.label}
          </button>
        )}
        {(status === "expired" || status === "signedOut") && (
          <button
            type="button"
            className={cx(row, "font-medium text-violet-700")}
            onClick={() => {
              onClose();
              void signIn();
            }}
          >
            {status === "expired" ? <RefreshCw size={15} /> : <Cloud size={15} />} {status === "expired" ? "Reconnect" : "Sign in with Google"}
          </button>
        )}
        {signedIn && (
          <button
            type="button"
            className={row}
            onClick={() => {
              // Batch 19: unsaved Drive changes are never dropped silently: confirm first.
              if (hasUnsavedDriveChanges()) {
                onClose();
                useSignOutDialog.getState().open("switch");
                return;
              }
              void switchAccount();
            }}
          >
            <Users size={15} /> Use another account
          </button>
        )}
        {(signedIn || status === "expired") && (
          <button
            type="button"
            className={cx(row, "text-red-700 hover:bg-red-50")}
            onClick={() => {
              // Batch 19: nothing is signed out here: "Sign out of Kanvas?" (SignOutDialog) confirms first.
              onClose();
              useSignOutDialog.getState().open("signout");
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        )}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-neutral-500">{signedIn ? "Signing out keeps unsaved changes in this browser." : "Designs are saved in this browser until you sign in."}</p>
    </div>
  );
}
