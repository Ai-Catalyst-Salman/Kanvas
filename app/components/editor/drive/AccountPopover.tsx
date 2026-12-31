"use client";

import { useEffect, useRef } from "react";
import { Cloud, CloudOff, LogOut, RefreshCw, User, Users } from "lucide-react";
import { useDrive } from "@/store/drive";
import { showToast } from "@/store/app";
import { viewUrl } from "@/lib/drive/config";
import { describeDriveError } from "@/lib/drive/client";
import { accountStatus, initials } from "@/lib/home";
import { cx } from "../ui";
import { ensureSavedForSharing, signIn, switchAccount } from "./driveRuntime";
import { AdminLink } from "../../admin/AdminLink";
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
 * Account card, the same one in the editor (top-right badge) and on Home (rail avatar). Batch 34: a clean
 * profile card: avatar, name, @kahanievents.in email, the Kanvas Drive status pill, Admin Dashboard (admins
 * only), Use another account, Sign out (or Sign in / Reconnect) and one helper line. Nothing else.
 */
export function AccountPopover({ onClose, className, style }: { onClose: () => void; className?: string; style?: React.CSSProperties }) {
  const status = useDrive((s) => s.status);
  const sync = useDrive((s) => s.sync);
  const user = useDrive((s) => s.user);
  const hint = useDrive((s) => s.hint);
  const domain = useDrive((s) => s.domain);
  const authError = useDrive((s) => s.authError);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("a[href],button:not(:disabled)")?.focus();
  }, []);

  const signedIn = status === "signedIn" && !!user;
  const name = signedIn ? user.displayName || user.emailAddress : (hint?.name ?? "Not signed in");
  const email = signedIn ? user.emailAddress : (hint?.email ?? null);
  const st = accountStatus(status, sync);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Google account"
      data-account-popover
      data-kv-popover=""
      style={style}
      className={cx("absolute z-[85] max-h-[calc(100dvh-5rem)] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-2xl", className)}
    >
      <div className="flex items-center gap-3">
        <span className={cx("flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-semibold", email ? "bg-amber-300 text-neutral-900" : "bg-neutral-200 text-neutral-600")}>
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
          "mt-3 inline-flex h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs font-medium",
          st.tone === "ok" ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : st.tone === "warn" ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-neutral-50 text-neutral-600 ring-1 ring-neutral-200",
        )}
      >
        {st.tone === "ok" ? <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" /> : <CloudOff size={13} className="shrink-0" />}
        <span className="truncate">{st.text}</span>
      </p>
      {authError && !signedIn && <p className="mt-2 text-xs text-red-600">{authError}</p>}

      <div className="mt-3 grid gap-0.5 border-t border-neutral-100 pt-2">
        <AdminLink variant="menu" />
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
