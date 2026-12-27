/**
 * Batch 19: back / forward lock.
 *
 * While the signed-in editor (/) is open, the current history entry gets a
 * same-URL guard entry on top of it. Back (or a history.go(-n) that lands on
 * the base entry) fires `popstate` and the guard is pushed again at once, so
 * the tab stays on / and never walks back to /login or to Google's
 * accounts.google.com sign-in pages. Forward has nothing to go to (each
 * re-push clears it). After sign-out, /login holds the same lock, so Back
 * stays on /login (B17's back/forward-cache protection still applies).
 *
 * The guard state copies the router's own history state (Next.js App Router
 * `__NA` entries), so Next treats the guard as one of its entries and simply
 * restores the same route. In-app navigation is unaffected: Home / editor
 * switches are app state, and sign-out releases the lock before it navigates.
 */

export const GUARD_KEY = "__kvGuard";

let release: (() => void) | null = null;

type Win = Pick<Window, "history" | "location" | "addEventListener" | "removeEventListener">;

function pushGuard(win: Win) {
  try {
    const st = win.history.state;
    win.history.pushState({ ...(st && typeof st === "object" ? st : {}), [GUARD_KEY]: 1 }, "", win.location.href);
  } catch {
    /* history unavailable (sandboxed frame): nothing to guard */
  }
}

/** Install the lock (replacing any earlier one); returns its release function. */
export function lockHistory(win: Win = window): () => void {
  releaseHistoryGuard();
  const st = win.history.state as Record<string, unknown> | null;
  if (!st || st[GUARD_KEY] !== 1) pushGuard(win);
  const onPop = () => pushGuard(win);
  win.addEventListener("popstate", onPop);
  const done = () => {
    win.removeEventListener("popstate", onPop);
    if (release === done) release = null;
  };
  release = done;
  return done;
}

/** Drop the lock (sign-out does this before `router.replace("/login")`). */
export function releaseHistoryGuard() {
  release?.();
}

export const historyLocked = () => release !== null;
