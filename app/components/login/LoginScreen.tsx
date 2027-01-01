"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Cloud, Layers, Loader2, RefreshCw, ShieldCheck, TriangleAlert, WifiOff } from "lucide-react";
import { useDrive } from "@/store/drive";
import { googleConfig } from "@/lib/drive/config";
import { gisReady, loadGis } from "@/lib/drive/auth";
import { clearRedirectCallback, redirectUriFor, startRedirectSignIn, takeRedirectCallback } from "@/lib/drive/redirect";
import { clearSessionHint, readSessionHint } from "@/lib/drive/persist";
import { safeNextPath } from "@/lib/security";
import { loginNav } from "@/lib/nextPath";
import { initDrive, restorePersistedSession, signIn, signInWithSession } from "@/components/editor/drive/driveRuntime";
import { GoogleMark } from "./GoogleMark";
import { lockHistory } from "@/lib/historyGuard";

/** How long the Google Sign-In script may take before "Retry" is offered. */
export const GIS_LOAD_TIMEOUT_MS = 12_000;
export const OFFLINE_MESSAGE = "You're offline. Connect to the internet and sign in with your @kahanievents.in account to open Kanvas.";
export const FALLBACK_LABEL = "Pop-up blocked on laptop? Sign in in this tab";
/** Max pointer tilt of the 3D studio scene, in degrees. */
export const MAX_TILT_DEG = 8;

/**
 * Batch 8 / 17 / 18: the sign-in page, the only way into Kanvas.
 *
 * - Google Identity Services is loaded as soon as the page mounts; the button
 *   reads "Loading Google Sign-In…" (disabled) until it is ready, and offers
 *   "Retry" if it fails or times out.
 * - The click calls `signIn()` with nothing awaited first, so GIS opens its
 *   popup on the click's own tick.
 * - Batch 18: when the browser still refuses the popup (`popup_failed_to_open`:
 *   desktop extensions, profile policy, pop-up blockers), or the user picks
 *   "Sign in in this tab", the same-tab OAuth redirect takes over
 *   (lib/drive/redirect.ts: state nonce, fragment scrubbed before hydration,
 *   same identity checks, memory-only token).
 * - The token stays in memory; on success the page moves on with a client-side
 *   `router.replace(next)` (`next` is a same-origin path, lib/security safeNextPath).
 *   An already signed-in tab is sent on at once.
 * - Offline: a banner, and both sign-in actions stay disabled until the browser is back online.
 * - There is no offline / guest way in.
 * - The studio scene on the left is pure CSS 3D (globals.css `.kv-*`): no 3D
 *   library; pointer tilt is rAF-throttled and off for reduced motion / touch.
 */
export default function LoginScreen() {
  const router = useRouter();
  const status = useDrive((s) => s.status);
  const authError = useDrive((s) => s.authError);
  // The router's view of the URL: after a client navigation (sign-out → /login?signedOut=1) the page can
  // render before window.location is updated.
  const params = useSearchParams();
  // Batch 18: a same-tab sign-in that just came back (already scrubbed from the URL and state-checked).
  const [ret] = useState(() => takeRedirectCallback());
  // Batch 26: a silent refresh sign-in that Google declined keeps its destination for the normal sign-in.
  const next = ret.kind === "token" ? ret.next : ret.kind === "error" && ret.next ? ret.next : safeNextPath(params.get("next"));
  const signedOut = params.get("signedOut") === "1";
  const unsaved = params.get("unsaved") === "1";
  // Batch 35: `?switch=1` (Use another account) never restores the kept session automatically.
  const switching = params.get("switch") === "1";
  const autoRestore = ret.kind === "none" && !signedOut && !switching;
  // A tab that signed in before (token-free hint) shows "Opening Kanvas…" while the kept session is checked: no form flash.
  const [checking, setChecking] = useState(() => autoRestore && !!readSessionHint());
  const [cfg] = useState(() => googleConfig());
  const [busy, setBusy] = useState(ret.kind === "token");
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(ret.kind === "error" && ret.reason !== "silent" ? ret.message : null);
  const [leaving, setLeaving] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [gis, setGis] = useState<"loading" | "ready" | "failed">(() => (gisReady() ? "ready" : "loading"));
  const origin = window.location.origin;
  const configured = !!cfg.clientId;

  useEffect(() => {
    void initDrive();
  }, []);

  // Batch 18: finish a same-tab sign-in through the same connect() checks as the popup.
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || ret.kind === "none") return;
    handled.current = true;
    clearRedirectCallback();
    if (ret.kind === "error" && ret.reason === "silent") clearSessionHint(); // Google has no session: plain sign-in, no retry loop
    if (ret.kind !== "token") return;
    void signInWithSession(ret.session).then(() => {
      if (useDrive.getState().status === "signedIn") return; // the effect below moves on
      setFailed(true);
      setBusy(false);
    });
  }, [ret]);

  // Already signed in (this tab): go straight on.
  useEffect(() => {
    if (status === "signedIn") router.replace(next);
  }, [status, next, router]);

  // Batch 35: /login reached with a kept session (Back into a fresh /login document, a bookmarked /login, a second
  // tab): the HttpOnly cookie is checked once (every identity check re-runs) and a signed-in @kahanievents.in account
  // goes straight on with router.replace (no history entry). Skipped after sign-out, for Use another account and for a
  // same-tab sign-in that is just coming back.
  useEffect(() => {
    if (!autoRestore) return;
    let alive = true;
    void restorePersistedSession().then(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
  }, [autoRestore]);

  // Batch 19: a signed-in tab that reaches /login through Back / Forward (or a back/forward-cache restore)
  // never shows the form: it goes straight back on, replacing this entry.
  useEffect(() => {
    const bounce = () => {
      if (useDrive.getState().status === "signedIn") router.replace(next);
    };
    // Batch 35: a page restored from the back/forward cache re-checks the session (in memory, else the kept cookie)
    // and a signed-in tab leaves /login with loginNav (a history swap): this entry is swapped, never stacked.
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return bounce();
      if (useDrive.getState().status === "signedIn") return loginNav.replace(next);
      if (signedOut || switching) return;
      void restorePersistedSession().then((ok) => ok && loginNav.replace(next));
    };
    window.addEventListener("popstate", bounce);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("popstate", bounce);
      window.removeEventListener("pageshow", onShow);
    };
  }, [next, router, signedOut, switching]);

  // Batch 19: after sign-out, Back stays on /login (never back into the editor's history).
  const authed = status === "signedIn";
  useEffect(() => (signedOut && !authed ? lockHistory() : undefined), [signedOut, authed]);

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

  /** Same-tab OAuth (no popup). Only `{ state, next, ts }` is stored for the hop; never a token. */
  function signInHere() {
    if (!online || !configured || leaving) return;
    setNotice(null);
    setFailed(false);
    if (
      startRedirectSignIn(next, {
        clientId: cfg.clientId,
        domain: cfg.domain,
        hint: useDrive.getState().hint?.email,
      })
    )
      setLeaving(true);
    else setNotice("This browser blocks session storage, so the in-tab sign-in can't be verified. Allow site data for this site and try again.");
  }

  /** Synchronous on purpose: no await before signIn() reaches requestAccessToken. */
  function onSignIn() {
    if (!online || gis !== "ready") return;
    const pending = signIn();
    setBusy(true);
    setFailed(false);
    setNotice(null);
    void pending.then((kind) => {
      if (useDrive.getState().status === "signedIn") {
        router.replace(next);
        return;
      }
      setBusy(false);
      // The popup was refused by this browser: continue in this tab instead (no pop-up needed).
      if (kind === "popup_blocked") {
        setNotice("This browser blocked the Google pop-up. Continuing sign-in in this tab…");
        signInHere();
        return;
      }
      setFailed(true);
    });
  }

  const showDiagnostics = !configured || failed || gis === "failed";
  const loadingGis = configured && online && gis === "loading";
  const working = busy || leaving || status === "connecting" || status === "signedIn";
  const message =
    notice ??
    (failed ? (authError ?? "Google sign-in didn't complete.") : gis === "failed" && online ? "Google Sign-In couldn't load. Check your connection, then Retry, or sign in in this tab." : "");

  if (authed || checking)
    return (
      <main data-login-bounce={authed ? "" : undefined} data-login-checking={authed ? undefined : ""} aria-busy="true" className="kv-login relative flex min-h-dvh items-center justify-center gap-2 text-sm text-violet-100">
        <Loader2 size={16} className="animate-spin" /> Opening Kanvas…
      </main>
    );

  return (
    <main data-login-screen="" className="kv-login relative min-h-dvh overflow-x-clip text-white">
      <div aria-hidden="true" className="kv-aurora" />
      <div className="relative z-10 mx-auto grid min-h-dvh w-full max-w-[1480px] grid-cols-1 lg:grid-cols-[54fr_46fr]">
        <section aria-label="Kanvas studio" className="relative flex min-w-0 flex-col px-5 pt-5 sm:px-8 sm:pt-7 lg:px-12 lg:py-10">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/kanvas-logo.png" alt="" width={40} height={36} data-login-logo="" className="h-9 w-10 object-contain" draggable={false} />
            <div className="leading-tight">
              <span className="block text-xl font-semibold tracking-tight">Kanvas</span>
              <span className="block text-xs text-violet-200/70">Kahani Events Creative Studio</span>
            </div>
          </div>
          <StudioScene />
          <p className="hidden max-w-md pb-2 text-sm text-neutral-400 lg:block">Pitch decks, posters and event stories, designed together and saved straight to your Google Drive.</p>
        </section>

        <section className="flex min-w-0 flex-col items-center justify-start px-4 pb-8 pt-2 sm:justify-center sm:px-8 sm:py-6 lg:px-10">
          <section aria-labelledby="login-title" data-login-card="" className="kv-card w-full max-w-[440px] rounded-3xl p-6 sm:p-8">
            <div className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/kanvas-logo.png" alt="" width={32} height={29} className="h-7 w-8 object-contain" draggable={false} />
              <span className="text-sm font-medium text-violet-100/80">Kanvas</span>
            </div>
            <h1 id="login-title" className="mt-5 text-2xl font-semibold tracking-tight">
              Sign in to Kanvas
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-neutral-300">
              Use your{" "}
              <strong data-login-domain={cfg.domain} className="font-semibold text-[#e9cf7a]">
                @{cfg.domain}
              </strong>{" "}
              Google account. Designs sync directly to your Google Drive.
            </p>

            {/* Fixed slot: the banner never shifts the card. */}
            <div className="mt-4 min-h-[44px]">
              {!online ? (
                <p role="status" data-login-offline="" className="flex items-center gap-2 rounded-xl bg-amber-400/10 px-3 py-2 text-sm text-amber-100 ring-1 ring-amber-300/30">
                  <WifiOff size={16} className="shrink-0" /> {OFFLINE_MESSAGE}
                </p>
              ) : signedOut ? (
                <p role="status" data-signed-out="" className="flex items-center gap-2 rounded-xl bg-emerald-400/10 px-3 py-2 text-sm text-emerald-100 ring-1 ring-emerald-300/30">
                  <CheckCircle2 size={16} className="shrink-0" /> Signed out securely.
                  {unsaved ? " Your latest edits are kept in this browser." : ""}
                </p>
              ) : null}
            </div>

            <div className="mt-2 space-y-3">
              <button
                type="button"
                onClick={onSignIn}
                disabled={!configured || !online || gis !== "ready" || working}
                data-gis={gis}
                className="kv-google relative flex h-12 w-full items-center justify-center gap-2.5 overflow-hidden rounded-xl bg-white text-[15px] font-semibold text-neutral-900 shadow-[0_10px_30px_-10px_rgba(124,58,237,0.7)] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingGis ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Loading Google Sign-In…
                  </>
                ) : (
                  <>{working ? <Loader2 size={18} className="animate-spin" /> : <GoogleMark />} Sign in with Google</>
                )}
              </button>
              {configured && online && gis === "failed" && (
                <button
                  type="button"
                  onClick={retryGis}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/20 text-sm font-medium text-white hover:bg-white/10"
                >
                  <RefreshCw size={16} /> Retry
                </button>
              )}
              <button
                type="button"
                onClick={signInHere}
                disabled={!configured || !online || working}
                data-login-redirect=""
                className="mx-auto block rounded-md px-2 py-1 text-center text-[13px] font-medium text-violet-200 underline-offset-4 hover:text-white hover:underline disabled:cursor-not-allowed disabled:opacity-50"
              >
                {leaving ? "Opening Google sign-in in this tab…" : FALLBACK_LABEL}
              </button>
              <p className="min-h-5 text-sm text-rose-300" role="alert">
                {message}
              </p>
            </div>

            <p className="mt-3 flex items-center gap-1.5 border-t border-white/10 pt-4 text-xs text-neutral-400">
              <ShieldCheck size={14} className="shrink-0 text-[#d4af37]" />
              Memory-only session · Drive files private to your Workspace
            </p>
          </section>

          {showDiagnostics && <Diagnostics configured={configured} origin={origin} domain={cfg.domain} />}
        </section>
      </div>
    </main>
  );
}

function Diagnostics({ configured, origin, domain }: { configured: boolean; origin: string; domain: string }) {
  return (
    <section aria-label="Sign-in troubleshooting" data-login-diagnostics="" className="kv-card mt-4 w-full max-w-[440px] rounded-2xl p-5 text-sm">
      <h2 className="flex items-center gap-2 font-semibold text-amber-200">
        <TriangleAlert size={16} /> {configured ? "Sign-in didn't complete" : "Google sign-in isn't set up for this site"}
      </h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-neutral-300">
        {!configured && <li>The OAuth client id (NEXT_PUBLIC_GOOGLE_CLIENT_ID) is missing or invalid. Kanvas can&apos;t be opened until it is set.</li>}
        <li>
          If Google showed <code className="rounded bg-white/10 px-1">Error 400: origin_mismatch</code>, add this exact origin to the OAuth client&apos;s
          <em> Authorized JavaScript origins</em> in Google Cloud Console:
          <code data-login-origin="" className="mt-1 block select-all break-all rounded bg-white/10 px-2 py-1 text-white">
            {origin}
          </code>
        </li>
        <li>
          For <code className="rounded bg-white/10 px-1">Error 400: redirect_uri_mismatch</code> (sign in in this tab), add this under <em>Authorised redirect URIs</em>:
          <code data-login-redirect-uri="" className="mt-1 block select-all break-all rounded bg-white/10 px-2 py-1 text-white">
            {redirectUriFor(origin)}
          </code>
        </li>
        <li>If nothing opened, use &ldquo;Sign in in this tab&rdquo; (no pop-up needed), or allow pop-ups for this site.</li>
        <li>Only verified @{domain} accounts can sign in.</li>
      </ul>
    </section>
  );
}

/**
 * Decorative "Floating 3D Design Studio": CSS 3D only (perspective, preserve-3d,
 * translateZ layers, transform-only keyframes). Pointer tilt writes two CSS
 * variables once per animation frame; off for reduced motion, coarse pointers
 * and narrow layouts. Fixed-size box: no layout shift.
 */
function StudioScene() {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const mq = (q: string) => window.matchMedia?.(q).matches ?? false;
    if (mq("(prefers-reduced-motion: reduce)") || mq("(pointer: coarse)")) return;
    let raf = 0;
    let px = 0;
    let py = 0;
    const apply = () => {
      raf = 0;
      el.style.setProperty("--kv-px", px.toFixed(3));
      el.style.setProperty("--kv-py", py.toFixed(3));
    };
    const queue = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || window.innerWidth < 1024) return;
      const r = el.getBoundingClientRect();
      px = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      py = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      queue();
    };
    const leave = () => {
      px = 0;
      py = 0;
      queue();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, []);

  return (
    <div ref={stage} data-login-stage="" aria-hidden="true" className="kv-stage" style={{ ["--kv-tilt" as string]: `${MAX_TILT_DEG}deg` }}>
      <div className="kv-fit">
        <div className="kv-scene">
          <div className="kv-floor" />
          <div className="kv-layer kv-l-artboard">
            <div className="kv-float kv-f1">
              <div className="kv-artboard">
                <div className="kv-art-sun" />
                <div className="kv-art-arch" />
                <p className="kv-art-kicker">KAHANI EVENTS</p>
                <p className="kv-art-title">
                  An Evening
                  <br />
                  of Quiet Luxury
                </p>
                <p className="kv-art-meta">Gala Night — Udaipur</p>
                <div className="kv-art-bars">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
          </div>
          <div className="kv-layer kv-l-palette">
            <div className="kv-float kv-f2 kv-glass kv-palette">
              <span style={{ background: "#7c3aed" }} />
              <span style={{ background: "#d4af37" }} />
              <span style={{ background: "#111022" }} />
              <span style={{ background: "#f8f5ee" }} />
            </div>
          </div>
          <div className="kv-layer kv-l-type">
            <div className="kv-float kv-f3 kv-glass kv-type">
              <span className="kv-type-aa">Aa</span>
              <span className="kv-type-cap">Display</span>
            </div>
          </div>
          <div className="kv-layer kv-l-sync">
            <div className="kv-float kv-f4 kv-glass kv-sync">
              <Cloud size={14} className="text-[#e9cf7a]" />
              Drive Sync · 87 Studio Templates
              <Layers size={14} className="text-violet-200" />
            </div>
          </div>
          <div className="kv-layer kv-l-cursor">
            <div className="kv-cursor">
              <svg width="22" height="22" viewBox="0 0 24 24">
                <path d="M4 2l16 9.5-7 1.6-3.4 6.9z" fill="#d4af37" stroke="#09090f" strokeWidth="1.2" strokeLinejoin="round" />
              </svg>
              <span>Designing</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
