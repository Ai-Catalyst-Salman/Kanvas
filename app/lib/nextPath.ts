/**
 * Batch 8 / 17: the `?next=` sanitiser on its own (tiny), so the `/` auth gate
 * can use it without loading the rest of lib/security. Re-exported there.
 */
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The `?next=` target after sign-in: a same-origin relative path only.
 * Anything else (`//evil.com`, `/\evil.com`, `https:`, `javascript:`, encoded
 * variants, control characters) becomes "/".
 */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return fallback;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  for (const v of [raw, decoded]) {
    if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\") || CONTROL.test(v)) return fallback;
  }
  try {
    const base = "https://easel.invalid";
    const u = new URL(raw, base);
    if (u.origin !== base) return fallback;
    const out = `${u.pathname}${u.search}${u.hash}`;
    // Never bounce back into the login page itself.
    return out.startsWith("/login") ? fallback : out;
  } catch {
    return fallback;
  }
}

/** Batch 35: the name the post-login guards use (same rules: one leading `/`, same origin, never /login). */
export const sanitizeNextPath = safeNextPath;

/**
 * Batch 35: how a signed-in tab leaves a /login page restored from the back/forward cache: `location.replace`, so
 * the stale /login entry is swapped (never stacked) and Back can't return to it. Kept here (not in LoginScreen,
 * whose own navigation stays router.replace-only); jsdom tests replace it to observe the target.
 */
export const loginNav = { replace: (url: string) => window.location.replace(url) };
