import type { ReactNode } from "react";

/**
 * Batch 22: Kanvas Studio Viewer chrome shared by every /view state (no client
 * hooks, so the route's server-rendered Suspense fallback uses it too).
 * - ViewerSkeleton: branded loading state (obsidian header, shimmering artboard), no white flash;
 * - ViewerCard: the /login obsidian + violet/gold frosted-glass card for sign-in, no access and errors.
 */

export const VIEWER_LOGO = "/brand/kanvas-logo.png";

export function ViewerSkeleton({ label = "Loading design…" }: { label?: string }) {
  return (
    <div data-viewer-loading="" aria-busy="true" className="kv-view flex h-dvh flex-col overflow-hidden text-white">
      <div className="kv-view-bar flex h-14 shrink-0 items-center gap-3 px-3 sm:px-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={VIEWER_LOGO} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-md object-contain" draggable={false} />
        <span className="kv-view-shimmer h-3 w-28 rounded-full sm:w-44" />
        <span className="ml-auto flex gap-2">
          <span className="kv-view-shimmer h-9 w-9 rounded-[10px] sm:w-24" />
          <span className="kv-view-shimmer h-9 w-9 rounded-[10px] sm:w-28" />
        </span>
      </div>
      <div className="kv-view-stage flex min-h-0 flex-1 flex-col items-center justify-center gap-5 p-6">
        <div className="kv-view-shimmer aspect-video w-full max-w-3xl rounded-md" />
        <p role="status" className="text-sm text-white/60">
          {label}
        </p>
      </div>
    </div>
  );
}

export function ViewerCard({ gate, icon, title, text, notice, children }: { gate?: string; icon: ReactNode; title: string; text: string; notice: string | null; children?: ReactNode }) {
  return (
    <main data-view-gate={gate ?? "error"} className="kv-login relative flex min-h-dvh items-center justify-center overflow-hidden p-4 text-white">
      <div aria-hidden="true" className="kv-aurora" />
      <section aria-labelledby="view-gate-title" data-view-card="" className="kv-card relative w-full max-w-md rounded-3xl p-6 text-center sm:p-8">
        <div className="mx-auto mb-5 flex items-center justify-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={VIEWER_LOGO} alt="" width={32} height={32} className="h-8 w-8 rounded-md object-contain" draggable={false} />
          <span className="text-lg font-semibold tracking-tight">Kanvas</span>
          <span className="rounded-full border border-[#e9cf7a]/40 px-2 py-0.5 text-[11px] font-medium text-[#e9cf7a]">Shared design</span>
        </div>
        <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-200 ring-1 ring-[#d4af37]/30">{icon}</span>
        <h1 id="view-gate-title" className="text-xl font-semibold tracking-tight">
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-white/70">{text}</p>
        {children && <div className="mt-6 grid gap-2.5">{children}</div>}
        <p role="alert" className="mt-3 min-h-4 text-xs text-red-300">
          {notice}
        </p>
      </section>
    </main>
  );
}

/** Buttons on a ViewerCard. */
export const cardGoogle =
  "kv-google relative flex h-12 w-full items-center justify-center gap-2.5 overflow-hidden rounded-xl bg-white text-[15px] font-semibold text-neutral-900 shadow-[0_10px_30px_-10px_rgba(124,58,237,0.7)] disabled:opacity-60";
export const cardPrimary = "kv-view-primary flex h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm disabled:opacity-60";
export const cardSecondary =
  "flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-center text-sm font-medium text-white hover:bg-white/10 disabled:opacity-60";
