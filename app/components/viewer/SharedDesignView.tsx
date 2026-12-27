"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, LockKeyhole, PenLine, RefreshCw, ShieldCheck, UserRound } from "lucide-react";
import { useDrive } from "@/store/drive";
import { DRIVE_FULL_SCOPE, DRIVE_READONLY_SCOPE, googleConfig } from "@/lib/drive/config";
import { gisReady, loadGis } from "@/lib/drive/auth";
import { startRedirectSignIn } from "@/lib/drive/redirect";
import { describeDriveError } from "@/lib/drive/client";
import { loadSharedDesign, type SharedLoad } from "@/lib/sharedDesign";
import type { ViewSource } from "@/lib/viewSource";
import { grantScopes, hasSessionScope, initDrive, saveCopyToDrive, sessionClient, signIn, switchAccount } from "@/components/editor/drive/driveRuntime";
import { GoogleMark } from "@/components/login/GoogleMark";
import Viewer from "./Viewer";

/**
 * Batch 19: /view/<fileId> end to end.
 * A. signed in (this tab): the design with the viewer's own token and role;
 * B. signed out: the public link (API key, else the /api/share/view proxy), no sign-in;
 * C. not public: "Sign in to view this shared design" (popup on the click's tick,
 *    same-tab fallback that returns to /view/<fileId>);
 * D. signed in without access: who is signed in, Switch account, Open Kanvas;
 * E. Can edit: "Edit in Kanvas" (asks for `drive` on that click, then /?file=<id>);
 *    Can view: read-only, "Make a copy to my Drive".
 */

export const SIGNIN_TITLE = "Sign in to view this shared design";
export const SIGNIN_SUBTITLE = "This design is private. Sign in with your @kahanievents.in Google account that has access.";
export const REDIRECT_LABEL = "Pop-up blocked on laptop? Sign in in this tab";
const GIS_TIMEOUT_MS = 12_000;

type State = SharedLoad | { kind: "loading" };

export default function SharedDesignView({ fileId }: { fileId: string }) {
  const router = useRouter();
  const status = useDrive((s) => s.status);
  const email = useDrive((s) => s.user?.emailAddress ?? null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; r: SharedLoad } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [gis, setGis] = useState<"loading" | "ready" | "failed">(() => (gisReady() ? "ready" : "loading"));
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const signedIn = status === "signedIn";
  const next = `/view/${encodeURIComponent(fileId)}`;

  useEffect(() => {
    void initDrive().finally(() => setReady(true));
    let alive = true;
    loadGis(GIS_TIMEOUT_MS).then(
      () => alive && setGis("ready"),
      () => alive && setGis("failed"),
    );
    return () => {
      alive = false;
    };
  }, []);

  // One load per (file, sign-in state, retry); a result for an older key reads as "loading".
  const key = `${fileId}|${signedIn ? "in" : "out"}|${attempt}`;
  useEffect(() => {
    if (!ready || status === "connecting") return;
    let alive = true;
    void loadSharedDesign(fileId, { client: signedIn ? sessionClient() : null, canReadShared: hasSessionScope(DRIVE_READONLY_SCOPE), apiKey: googleConfig().apiKey }).then((r) => alive && setLoaded({ key, r }));
    return () => {
      alive = false;
    };
  }, [ready, status, signedIn, fileId, key]);
  const state = useMemo<State>(() => (loaded && loaded.key === key && status !== "connecting" ? loaded.r : { kind: "loading" }), [loaded, key, status]);

  const source = useMemo<ViewSource | null>(() => (state.kind === "doc" ? { id: `drive:${fileId}`, label: "shared design", load: async () => state.doc } : null), [state, fileId]);

  /** Same-tab sign-in: only `{ state, next, ts }` is kept for the hop; the token comes back to /login and on to `next`. */
  function signInHere() {
    const cfg = googleConfig();
    setNotice(null);
    if (startRedirectSignIn(next, { clientId: cfg.clientId, domain: cfg.domain, hint: useDrive.getState().hint?.email, scopes: [DRIVE_READONLY_SCOPE] })) setBusy("leaving");
    else setNotice("This browser blocks session storage, so the in-tab sign-in can't be verified. Allow site data for this site and try again.");
  }

  /** Synchronous on purpose: nothing is awaited before the GIS popup opens. */
  function onSignIn() {
    if (gis !== "ready" || busy) return;
    const pending = signIn({ scopes: [DRIVE_READONLY_SCOPE] });
    setBusy("signin");
    setNotice(null);
    void pending.then((kind) => {
      setBusy(null);
      if (useDrive.getState().status === "signedIn") return; // the load effect runs again
      if (kind === "popup_blocked") {
        setNotice("This browser blocked the Google pop-up. Continuing sign-in in this tab…");
        signInHere();
        return;
      }
      setNotice(useDrive.getState().authError ?? "Google sign-in didn't complete.");
    });
  }

  /** Incremental consent for the account already signed in (popup on this click). */
  function onGrant(scopes: string[], then: () => void) {
    if (busy) return;
    const pending = grantScopes(scopes);
    setBusy("grant");
    setNotice(null);
    void pending.then((r) => {
      setBusy(null);
      if (r === null) return then();
      if (r === "popup_blocked") return signInHere();
      setNotice(r === "account" ? "Use the same Google account you're signed in with." : "Google didn't grant the access Kanvas asked for, so nothing changed.");
    });
  }

  function onSwitch() {
    if (busy) return;
    const pending = switchAccount({ scopes: [DRIVE_READONLY_SCOPE] });
    setBusy("switch");
    void pending.finally(() => {
      setBusy(null);
      setAttempt((n) => n + 1);
    });
  }

  if (state.kind === "doc" && source) {
    const canEdit = state.via === "token" && state.canEdit;
    const actions = signedIn ? (
      <>
        {canEdit ? (
          <button
            type="button"
            data-view-edit=""
            disabled={!!busy}
            onClick={() => {
              const open = () => router.push(`/?file=${encodeURIComponent(fileId)}`);
              if (hasSessionScope(DRIVE_FULL_SCOPE)) open();
              else onGrant([DRIVE_FULL_SCOPE], open);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-violet-300 bg-violet-50 px-2.5 text-sm font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-60 sm:px-3"
          >
            {busy === "grant" ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />} Edit in Kanvas
          </button>
        ) : (
          <button
            type="button"
            data-view-copy=""
            disabled={!!busy}
            onClick={() => {
              setBusy("copy");
              setNotice(null);
              saveCopyToDrive(state.doc)
                .then((id) => router.push(`/?file=${encodeURIComponent(id)}`))
                .catch((e) => {
                  setBusy(null);
                  setNotice(describeDriveError(e));
                });
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-neutral-300 px-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60 sm:px-3"
          >
            {busy === "copy" ? <Loader2 size={15} className="animate-spin" /> : <Copy size={15} />} <span className="hidden sm:inline">Make a copy to my Drive</span>
            <span className="sm:hidden">Copy</span>
          </button>
        )}
      </>
    ) : null;
    return (
      <>
        <Viewer source={source} actions={actions} />
        {notice && (
          <p role="alert" data-view-notice="" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-lg bg-neutral-900 px-4 py-2.5 text-center text-sm text-white shadow-lg">
            {notice}
          </p>
        )}
      </>
    );
  }

  if (state.kind === "loading" || !ready)
    return (
      <main className="flex h-dvh items-center justify-center bg-neutral-100 text-sm text-neutral-500">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading design…
      </main>
    );

  if (state.kind === "error")
    return (
      <GateCard icon={<RefreshCw size={22} />} title="This design can’t be shown" text={state.message} notice={notice}>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className={primary}>
          <RefreshCw size={16} /> Try again
        </button>
      </GateCard>
    );

  if (state.kind === "noAccess" || state.kind === "needScope") {
    const needScope = state.kind === "needScope";
    return (
      <GateCard
        gate={needScope ? "scope" : "no-access"}
        icon={<UserRound size={22} />}
        title={needScope ? "Allow Kanvas to open designs shared with you" : "You don’t have access to this design"}
        text={
          needScope
            ? `Signed in as ${email ?? "your account"}. Kanvas needs one-time permission to read Drive files people share with you.`
            : `Signed in as ${email ?? "your account"} — ask the owner to share this design with you, or switch accounts.`
        }
        notice={notice}
      >
        {needScope && (
          <button type="button" disabled={!!busy} onClick={() => onGrant([DRIVE_READONLY_SCOPE], () => setAttempt((n) => n + 1))} className={primary}>
            {busy === "grant" ? <Loader2 size={16} className="animate-spin" /> : <GoogleMark />} Continue with Google
          </button>
        )}
        <button type="button" disabled={!!busy} onClick={onSwitch} className={needScope ? secondary : primary}>
          {busy === "switch" ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Switch account
        </button>
        <button type="button" onClick={() => router.push("/")} className={secondary}>
          Open Kanvas
        </button>
      </GateCard>
    );
  }

  // C. Not public and not signed in.
  const tooLarge = state.kind === "signin" && state.reason === "tooLarge";
  return (
    <GateCard
      gate="signin"
      icon={<LockKeyhole size={22} />}
      title={SIGNIN_TITLE}
      text={tooLarge ? "This design is too large for the public link viewer. Sign in with your @kahanievents.in Google account that has access." : SIGNIN_SUBTITLE}
      notice={notice}
    >
      <button type="button" data-view-signin="" disabled={gis !== "ready" || !!busy} onClick={onSignIn} className={primary}>
        {busy === "signin" || busy === "leaving" ? <Loader2 size={16} className="animate-spin" /> : <GoogleMark />} {gis === "loading" ? "Loading Google Sign-In…" : "Sign in with Google"}
      </button>
      <button type="button" data-view-redirect="" disabled={!!busy} onClick={signInHere} className={secondary}>
        {REDIRECT_LABEL}
      </button>
      <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-neutral-500">
        <ShieldCheck size={13} /> Your Google token stays in this tab’s memory only.
      </p>
    </GateCard>
  );
}

const primary = "flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-60";
const secondary = "flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-neutral-300 bg-white px-4 py-2 text-center text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-60";

function GateCard({ gate, icon, title, text, notice, children }: { gate?: string; icon: React.ReactNode; title: string; text: string; notice: string | null; children: React.ReactNode }) {
  return (
    <main data-view-gate={gate ?? "error"} className="flex min-h-dvh items-center justify-center bg-gradient-to-br from-violet-50 via-neutral-100 to-amber-50 p-4">
      <section aria-labelledby="view-gate-title" className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-xl sm:p-8">
        <div className="mx-auto mb-4 flex items-center justify-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/kanvas-logo.png" alt="" width={32} height={29} className="h-7 w-8 object-contain" draggable={false} />
          <span className="text-lg font-semibold tracking-tight text-neutral-900">Kanvas</span>
        </div>
        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-violet-100 text-violet-700">{icon}</span>
        <h1 id="view-gate-title" className="text-lg font-semibold text-neutral-900">
          {title}
        </h1>
        <p className="mt-2 text-sm text-neutral-600">{text}</p>
        <div className="mt-5 grid gap-2.5">{children}</div>
        <p role="alert" className="mt-3 min-h-4 text-xs text-red-600">
          {notice}
        </p>
      </section>
    </main>
  );
}
