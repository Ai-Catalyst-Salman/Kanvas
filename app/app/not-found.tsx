import type { Metadata } from "next";
import { NotFoundRedirect } from "@/components/NotFoundRedirect";

/**
 * Batch 26: Kanvas's own 404 (instead of Next.js's default screen), in the light
 * studio look: a white card under the Kanvas violet → indigo bar. After 3 seconds
 * it goes to `/` (AuthGate then shows the editor when signed in, or /login); "Go to
 * Kanvas Home" goes now, "Stay here" cancels, "Go back" returns. HTTP status stays 404.
 */
export const metadata: Metadata = { title: "Page not found · Kanvas", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <main data-not-found="" className="flex min-h-dvh items-center justify-center bg-[#f4f5f8] px-4 py-10">
      <section aria-labelledby="nf-title" className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-[0_8px_30px_rgba(15,23,42,0.10)] ring-1 ring-neutral-200">
        <div className="flex h-14 items-center gap-2 bg-gradient-to-r from-violet-700 to-indigo-600 px-5 text-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/kanvas-logo.png" alt="Kanvas" width={28} height={28} className="h-7 w-7 rounded-md bg-white/15 object-contain" />
          <span className="text-base font-semibold tracking-tight">Kanvas</span>
        </div>
        <div className="px-6 pb-6 pt-7 sm:px-8">
          <span className="inline-flex h-6 items-center rounded-full bg-violet-100 px-2.5 text-xs font-semibold text-violet-700">404</span>
          <h1 id="nf-title" className="mt-3 text-xl font-semibold text-neutral-900">
            This page doesn&apos;t exist
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-600">The link may be mistyped, or the page was moved. Your designs are safe in Kanvas.</p>
          <NotFoundRedirect />
        </div>
      </section>
    </main>
  );
}
