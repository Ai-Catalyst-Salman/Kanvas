import type { ReactNode } from "react";

/**
 * Batch 24: the /view chrome in the Kanvas editor's own light studio look (no
 * client hooks, so the route's server-rendered Suspense fallback uses it too).
 * Tokens are the editor's, copied from TopBar / Stage / BottomBar / PageStrip:
 * - top bar: `h-14 bg-gradient-to-r from-violet-700 to-indigo-600 text-white`,
 *   translucent `bg-white/15 hover:bg-white/25` buttons, white primary with violet text;
 * - stage: `bg-neutral-200/70`, page `bg-white shadow-[0_2px_12px_rgba(0,0,0,0.12)]`;
 * - bottom bar: `h-11 border-t border-neutral-200 bg-white`, icon buttons
 *   `h-8 rounded-md`, active `bg-violet-100 text-violet-700`, slider `accent-violet-600`;
 * - page strip: white, 72 px thumbs, `border-2` with `border-violet-600` on the current page.
 * ViewerSkeleton: the loading state (same bars, shimmering page). ViewerCard:
 * sign-in / scope / no access / error on the light studio canvas.
 */

export const VIEWER_LOGO = "/brand/kanvas-logo.png";

/** Editor TopBar tokens (exported for the viewer and SharedDesignView). */
export const TOPBAR = "flex h-14 shrink-0 items-center gap-1 bg-gradient-to-r from-violet-700 to-indigo-600 px-2 text-white sm:px-3";
export const barBtn = "inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-white/15 px-2 text-sm font-medium text-white hover:bg-white/25 disabled:opacity-50 lg:px-3";
export const barPrimary = "inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-white px-2 text-sm font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-60 lg:px-3";
/** Editor Stage / BottomBar tokens. */
export const STAGE_BG = "bg-neutral-200/70";
export const BOTTOMBAR = "relative flex h-11 shrink-0 items-center gap-1 border-t border-neutral-200 bg-white px-2 text-sm text-neutral-700 sm:px-3";
/** `display` lets a control hide responsively without two display utilities fighting (e.g. "hidden sm:inline-flex"). */
export const iconBtn = (active = false, display = "inline-flex") =>
  `${display} h-8 min-w-8 shrink-0 items-center justify-center rounded-md px-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${active ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100"}`;

export function ViewerSkeleton({ label = "Loading design…" }: { label?: string }) {
  return (
    <div data-viewer-loading="" aria-busy="true" className="flex h-dvh flex-col overflow-hidden bg-white">
      <div className={TOPBAR}>
        <span className="mr-2 select-none font-semibold tracking-tight">Kanvas</span>
        <span className="flex flex-1 justify-center">
          <span className="kv-view-shimmer h-3 w-32 rounded-full bg-white/20 sm:w-48" />
        </span>
        <span className="kv-view-shimmer h-9 w-9 rounded-md bg-white/15 sm:w-24" />
        <span className="kv-view-shimmer h-9 w-9 rounded-md bg-white/30 sm:w-28" />
      </div>
      <div className={`flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 ${STAGE_BG}`}>
        <div className="kv-view-shimmer aspect-video w-full max-w-3xl bg-white shadow-[0_2px_12px_rgba(0,0,0,0.12)]" />
        <p role="status" className="text-sm text-neutral-500">
          {label}
        </p>
      </div>
      <div className={BOTTOMBAR}>
        <span className="kv-view-shimmer h-3 w-24 rounded-full bg-neutral-200" />
      </div>
    </div>
  );
}

export function ViewerCard({ gate, icon, title, text, notice, children }: { gate?: string; icon: ReactNode; title: string; text: string; notice: string | null; children?: ReactNode }) {
  return (
    <main data-view-gate={gate ?? "error"} className="flex min-h-dvh items-center justify-center bg-[#f4f5f8] p-4 text-neutral-900">
      <section aria-labelledby="view-gate-title" data-view-card="" className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white text-center shadow-[0_12px_40px_-12px_rgba(15,23,42,0.25)]">
        <div aria-hidden="true" className="h-1.5 bg-gradient-to-r from-violet-700 to-indigo-600" />
        <div className="p-6 sm:p-8">
          <div className="mx-auto mb-5 flex items-center justify-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={VIEWER_LOGO} alt="" width={32} height={32} className="h-8 w-8 rounded-md object-contain" draggable={false} />
            <span className="text-lg font-semibold tracking-tight">Kanvas</span>
            <span className="rounded-md bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700">Shared design</span>
          </div>
          <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-violet-50 text-violet-700">{icon}</span>
          <h1 id="view-gate-title" className="text-xl font-semibold tracking-tight text-neutral-900">
            {title}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-600">{text}</p>
          {children && <div className="mt-6 grid gap-2.5">{children}</div>}
          <p role="alert" className="mt-3 min-h-4 text-xs text-red-600">
            {notice}
          </p>
        </div>
      </section>
    </main>
  );
}

/** Buttons on a ViewerCard: the Kanvas violet primary (Google sign-in keeps its mark on a white chip), white secondary. */
export const cardGoogle =
  "relative flex h-11 w-full items-center justify-center gap-2.5 rounded-lg bg-violet-600 px-4 text-[15px] font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-60 [&>svg:first-child]:rounded-sm [&>svg:first-child]:bg-white [&>svg:first-child]:p-0.5";
export const cardPrimary = "flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-60";
export const cardSecondary =
  "flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-center text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60";
