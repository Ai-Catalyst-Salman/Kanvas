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
