"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/** Batch 26: seconds before the 404 page goes to Kanvas Home on its own. */
export const NOT_FOUND_REDIRECT_SECONDS = 3;

/**
 * The 404 page's controls: a visible countdown, then `router.replace("/")` (no extra
 * history entry). "Go to Kanvas Home" goes at once, "Stay here" stops the countdown,
 * "Go back" returns to the previous page (or Home when there is none).
 */
export function NotFoundRedirect({ seconds = NOT_FOUND_REDIRECT_SECONDS }: { seconds?: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(seconds);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    if (cancelled) return;
    if (left <= 0) {
      router.replace("/");
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left, cancelled, router]);

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.replace("/");
  };

  return (
    <div className="mt-5">
      <p role="status" aria-live="polite" data-not-found-countdown={cancelled ? "cancelled" : left} className="text-sm text-neutral-500">
        {cancelled ? "Redirect cancelled. You can stay on this page." : left > 0 ? `Redirecting to Kanvas Home in ${left}s…` : "Redirecting to Kanvas Home…"}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => router.replace("/")} className="inline-flex h-10 items-center rounded-lg bg-gradient-to-r from-violet-700 to-indigo-600 px-4 text-sm font-semibold text-white shadow-sm hover:from-violet-800 hover:to-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600">
          Go to Kanvas Home
        </button>
        {!cancelled && (
          <button type="button" onClick={() => setCancelled(true)} className="inline-flex h-10 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
            Stay here
          </button>
        )}
        <button type="button" onClick={goBack} className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-medium text-violet-700 hover:bg-violet-50">
          Go back
        </button>
      </div>
    </div>
  );
}
