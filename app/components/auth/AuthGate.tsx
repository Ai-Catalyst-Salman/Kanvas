"use client";

import { useEffect, useReducer, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useDrive } from "@/store/drive";
import { readSession } from "@/lib/drive/session";
import { isAllowedWorkspaceEmail } from "@/lib/drive/config";
import { safeNextPath } from "@/lib/nextPath";
import { lockHistory } from "@/lib/historyGuard";

const noSubscribe = () => () => {};

/**
 * Batch 17: the editor is for signed-in @workspace accounts only.
 *
 * - Server render and the hydration render are a neutral shell: nothing of the
 *   editor (or of a design kept in this browser) is in the HTML, and the
 *   editor's code is not even requested until the gate opens.
 * - The gate opens only for a live in-memory session whose identity was
 *   verified (Drive status "signedIn" is set by driveRuntime.connect after the
 *   userinfo check). There is no other way in: no query flag, header, storage
 *   flag or "offline" mode.
 * - Otherwise: `router.replace("/login?next=<this path>")` (client navigation;
 *   `next` is re-validated by /login).
 * - Signed in, then the token expired: the editor stays (edits kept in this
 *   browser) behind "Reconnect". A sign-out or a refused account closes the
 *   gate at once: the editor unmounts, the in-memory design is wiped, /login.
 * - A page restored from the back/forward cache re-checks the session.
 * - Batch 20 invariant: the gate opens only for an @kahanievents.in identity.
 *   The live session (guarded saveSession) and the signed-in Drive user must
 *   both be the same company address; a lost session may stay open only for a
 *   company account. Anything else renders the closed shell and goes to /login,
 *   whatever the Drive store says.
 * - Batch 19: while open, Back / Forward stay on / (lib/historyGuard): the tab
 *   never walks back to /login or Google's sign-in pages. The lock is released
 *   as soon as the gate closes (sign-out), before it navigates to /login.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const status = useDrive((s) => s.status);
  const sessionLost = useDrive((s) => s.sessionLost);
  const userEmail = useDrive((s) => s.user?.emailAddress ?? null);
  const hintEmail = useDrive((s) => s.hint?.email ?? null);
  const [, recheck] = useReducer((n: number) => n + 1, 0);
  const wasOpen = useRef(false);
  // readSession() reads the clock: only once signed in (never during the server / prerender pass).
  const stored = status === "signedIn" ? readSession() : null;
  const live = !!stored && isAllowedWorkspaceEmail(userEmail) && stored.email === userEmail?.toLowerCase();
  // sessionLost is set only when a verified session of this page expired (driveRuntime.expire).
  const lost = (status === "expired" || status === "connecting") && sessionLost && isAllowedWorkspaceEmail(userEmail ?? hintEmail);
  const open = hydrated && (live || lost);

  useEffect(() => {
    if (!hydrated) return;
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      router.replace("/login?signedOut=1");
      void import("@/store/editor").then(({ useEditor }) => useEditor.getState().newDocument());
      return;
    }
    const here = safeNextPath(window.location.pathname + window.location.search);
    router.replace(here === "/" ? "/login" : `/login?next=${encodeURIComponent(here)}`);
  }, [hydrated, open, router]);

  useEffect(() => (open ? lockHistory() : undefined), [open]);

  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      const d = useDrive.getState();
      if (!e.persisted || (d.status === "signedIn" && readSession()?.email === d.user?.emailAddress?.toLowerCase() && isAllowedWorkspaceEmail(d.user?.emailAddress))) return;
      recheck();
      router.replace("/login");
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [router]);

  if (!open) return <div data-auth-gate="" className="h-dvh bg-neutral-100" aria-busy="true" />;
  return <>{children}</>;
}
