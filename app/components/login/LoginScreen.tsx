"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Cloud, Loader2, RefreshCw, ShieldCheck, TriangleAlert, WifiOff } from "lucide-react";
import { useDrive } from "@/store/drive";
import { googleConfig } from "@/lib/drive/config";
import { gisReady, loadGis } from "@/lib/drive/auth";
import { safeNextPath } from "@/lib/security";
import { initDrive, signIn } from "@/components/editor/drive/driveRuntime";

/** How long the Google Sign-In script may take before "Retry" is offered. */
export const GIS_LOAD_TIMEOUT_MS = 12_000;
export const OFFLINE_MESSAGE = "You're offline. Connect to the internet and sign in with your @kahanievents.in account to open Kanvas.";

/**
 * Batch 8 / 17: the sign-in page, the only way into Kanvas.
 *
 * - Google Identity Services is loaded as soon as the page mounts; the button
 *   reads "Loading Google Sign-In…" (disabled) until it is ready, and offers
 *   "Retry" if it fails or times out.
 * - The click calls `signIn()` with nothing awaited first, so GIS opens its
 *   popup on the click's own tick (no "[GSI_LOGGER] Failed to open popup").
 * - The token stays in memory; on success the page moves on with a client-side
 *   `router.replace(next)` (`next` is a same-origin path, lib/security safeNextPath).
 *   An already signed-in tab is sent on at once.
 * - Offline: a banner, and Sign in stays disabled until the browser is back online.
 * - There is no offline / guest way in.
 */
export default function LoginScreen() {
  const router = useRouter();
  const status = useDrive((s) => s.status);
  const authError = useDrive((s) => s.authError);
  // The router's view of the URL: after a client navigation (sign-out → /login?signedOut=1) the page can
  // render before window.location is updated.
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const signedOut = params.get("signedOut") === "1";
  const unsaved = params.get("unsaved") === "1";
  const [cfg] = useState(() => googleConfig());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [gis, setGis] = useState<"loading" | "ready" | "failed">(() => (gisReady() ? "ready" : "loading"));
  const origin = window.location.origin;
  const configured = !!cfg.clientId;

  useEffect(() => {
    void initDrive();
  }, []);

  // Already signed in (this tab): go straight on.
  useEffect(() => {
    if (status === "signedIn") router.replace(next);
  }, [status, next, router]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const [gisTry, setGisTry] = useState(0);
  const retryGis = useCallback(() => {
    setGis("loading");
    setGisTry((n) => n + 1);
  }, []);

  // Preload GIS on mount (again on Retry, and when the connection comes back).
  useEffect(() => {
    if (!configured || !online) return;
    let alive = true;
    loadGis(GIS_LOAD_TIMEOUT_MS).then(
      () => alive && setGis("ready"),
      () => alive && setGis("failed"),
    );
    return () => {
      alive = false;
    };
  }, [configured, online, gisTry]);

  /** Synchronous on purpose: no await before signIn() reaches requestAccessToken. */
  function onSignIn() {
    if (!online || gis !== "ready") return;
    const pending = signIn();
    setBusy(true);
    setFailed(false);
    void pending.then(() => {
      if (useDrive.getState().status === "signedIn") {
        router.replace(next);
        return;
      }
      setFailed(true);
      setBusy(false);
    });
  }

  const showDiagnostics = !configured || failed || gis === "failed";
  const loadingGis = configured && online && gis === "loading";
  const working = busy || status === "connecting" || status === "signedIn";

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(circle_at_20%_10%,#ede9fe,transparent_45%),radial-gradient(circle_at_85%_90%,#e0f2fe,transparent_40%)] bg-neutral-50 px-4 py-10 text-neutral-900">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex items-center justify-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/kanvas-logo.png" alt="" width={40} height={36} data-login-logo="" className="h-9 w-10 object-contain" draggable={false} />
          <span className="text-2xl font-semibold tracking-tight">Kanvas</span>
        </div>

        <section aria-labelledby="login-title" className="rounded-2xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.08)] ring-1 ring-neutral-200">
          {/* Fixed slot: the banner never shifts the card. */}
          <div className="min-h-[44px]">
            {!online ? (
              <p role="status" data-login-offline="" className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
                <WifiOff size={16} className="shrink-0" /> {OFFLINE_MESSAGE}
              </p>
            ) : signedOut ? (
              <p role="status" data-signed-out="" className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">
                <CheckCircle2 size={16} className="shrink-0" /> Signed out securely.{unsaved ? " Your latest edits are kept in this browser." : ""}
              </p>
            ) : null}
          </div>
          <h1 id="login-title" className="mt-2 text-xl font-semibold">
            Sign in to Kanvas
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            Use your <strong data-login-domain={cfg.domain}>@{cfg.domain}</strong> Google account. Designs are saved to your Google Drive.
          </p>

          <div className="mt-5 space-y-3">
            <button
              type="button"
              onClick={onSignIn}
              disabled={!configured || !online || gis !== "ready" || working}
              data-gis={gis}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
            >
              {loadingGis ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Loading Google Sign-In…
                </>
              ) : (
                <>
                  {working ? <Loader2 size={16} className="animate-spin" /> : <Cloud size={16} />} Sign in with Google
                </>
              )}
            </button>
            {configured && online && gis === "failed" && (
              <button type="button" onClick={retryGis} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 text-sm font-medium hover:bg-neutral-50">
                <RefreshCw size={16} /> Retry
              </button>
            )}
            <p className="min-h-5 text-sm text-red-700" role="alert">
              {failed ? (authError ?? "Google sign-in didn't complete.") : gis === "failed" && online ? "Google Sign-In couldn't load. Check your connection, then Retry." : ""}
            </p>
          </div>

          <p className="mt-2 flex items-start gap-1.5 text-xs text-neutral-500">
            <ShieldCheck size={14} className="mt-px shrink-0" />
            Kanvas only sees the files it creates in your Drive. Your sign-in stays in this tab&apos;s memory and is revoked when you sign out.
          </p>
        </section>

        {showDiagnostics && (
          <section aria-label="Sign-in troubleshooting" data-login-diagnostics="" className="mt-4 rounded-2xl bg-white p-5 text-sm shadow-sm ring-1 ring-amber-200">
            <h2 className="flex items-center gap-2 font-semibold text-amber-900">
              <TriangleAlert size={16} /> {configured ? "Sign-in didn't complete" : "Google sign-in isn't set up for this site"}
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-neutral-700">
              {!configured && <li>The OAuth client id (NEXT_PUBLIC_GOOGLE_CLIENT_ID) is missing or invalid. Kanvas can&apos;t be opened until it is set.</li>}
              <li>
                If Google showed <code className="rounded bg-neutral-100 px-1">Error 400: origin_mismatch</code>, add this exact origin to the OAuth client&apos;s
                <em> Authorized JavaScript origins</em> in Google Cloud Console:
                <code data-login-origin="" className="mt-1 block select-all break-all rounded bg-neutral-100 px-2 py-1 text-neutral-900">
                  {origin}
                </code>
              </li>
              <li>If nothing opened, allow pop-ups for this site and try again.</li>
              <li>Only verified @{cfg.domain} accounts can sign in.</li>
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
