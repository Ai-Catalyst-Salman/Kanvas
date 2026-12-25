"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Cloud, HardDrive, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { useDrive } from "@/store/drive";
import { googleConfig } from "@/lib/drive/config";
import { safeNextPath } from "@/lib/security";
import { initDrive, signIn } from "@/components/editor/drive/driveRuntime";

/**
 * Batch 8: the dedicated sign-in page.
 *
 * - "Sign in with Google" runs the same GIS token flow as the editor (drive.file
 *   only, Workspace `hd` hint, the account's domain checked after sign-in). The
 *   token stays in memory, so the page moves on with a client-side navigation.
 * - `?next=` is a same-origin relative path only (lib/security safeNextPath).
 * - "Continue offline" opens the editor with browser-only storage.
 * - Failures show a troubleshooting card with the exact origin to authorise in
 *   Google Cloud (never a secret: the client id is public, no secret exists).
 */
export default function LoginScreen() {
  const router = useRouter();
  const status = useDrive((s) => s.status);
  const user = useDrive((s) => s.user);
  const authError = useDrive((s) => s.authError);
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const next = safeNextPath(params.get("next"));
  const signedOut = params.get("signedOut") === "1";
  const unsaved = params.get("unsaved") === "1";
  const [cfg] = useState(() => googleConfig());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const origin = window.location.origin;

  useEffect(() => {
    void initDrive();
  }, []);

  async function onSignIn() {
    setBusy(true);
    setFailed(false);
    await signIn();
    if (useDrive.getState().status === "signedIn") {
      router.replace(next);
      return;
    }
    setFailed(true);
    setBusy(false);
  }

  const configured = !!cfg.clientId;
  const showDiagnostics = !configured || failed;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(circle_at_20%_10%,#ede9fe,transparent_45%),radial-gradient(circle_at_85%_90%,#e0f2fe,transparent_40%)] bg-neutral-50 px-4 py-10 text-neutral-900">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex items-center justify-center gap-2">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-600 text-lg font-bold text-white shadow-sm">E</span>
          <span className="text-2xl font-semibold tracking-tight">Kanvas</span>
        </div>

        <section aria-labelledby="login-title" className="rounded-2xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.08)] ring-1 ring-neutral-200">
          {/* Fixed slot: the banner never shifts the card. */}
          <div className="min-h-[44px]">
            {signedOut && (
              <p role="status" data-signed-out="" className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">
                <CheckCircle2 size={16} className="shrink-0" /> Signed out securely.{unsaved ? " Your latest edits are kept in this browser." : ""}
              </p>
            )}
          </div>
          <h1 id="login-title" className="mt-2 text-xl font-semibold">
            Sign in to Kanvas
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            {cfg.domain ? (
              <>
                Use your <strong data-login-domain={cfg.domain}>@{cfg.domain}</strong> Google account. Designs are saved to your Google Drive.
              </>
            ) : (
              "Use your Google account. Designs are saved to your Google Drive."
            )}
          </p>

          {status === "signedIn" && user ? (
            <div className="mt-5 space-y-3">
              <p className="text-sm">
                Signed in as <strong>{user.emailAddress}</strong>.
              </p>
              <button type="button" onClick={() => router.replace(next)} className="flex h-11 w-full items-center justify-center rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">
                Continue to Kanvas
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              <button
                type="button"
                onClick={() => void onSignIn()}
                disabled={!configured || busy || status === "connecting"}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                {busy || status === "connecting" ? <Loader2 size={16} className="animate-spin" /> : <Cloud size={16} />} Sign in with Google
              </button>
              <button
                type="button"
                onClick={() => router.push(next)}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 text-sm font-medium hover:bg-neutral-50"
              >
                <HardDrive size={16} /> Continue offline (browser only)
              </button>
              <p className="min-h-5 text-sm text-red-700" role="alert">
                {failed ? authError ?? "Google sign-in didn't complete." : ""}
              </p>
            </div>
          )}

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
              {!configured && <li>The OAuth client id (NEXT_PUBLIC_GOOGLE_CLIENT_ID) is missing. You can still continue offline.</li>}
              <li>
                If Google showed <code className="rounded bg-neutral-100 px-1">Error 400: origin_mismatch</code>, add this exact origin to the OAuth client&apos;s
                <em> Authorized JavaScript origins</em> in Google Cloud Console:
                <code data-login-origin="" className="mt-1 block select-all break-all rounded bg-neutral-100 px-2 py-1 text-neutral-900">
                  {origin}
                </code>
              </li>
              <li>If nothing opened, allow pop-ups for this site and try again.</li>
              {cfg.domain && <li>Only @{cfg.domain} accounts can sign in.</li>}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
