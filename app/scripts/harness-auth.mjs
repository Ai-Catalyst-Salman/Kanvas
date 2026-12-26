// Batch 17 test harness: Kanvas opens only for a signed-in @workspace account, so the Playwright
// probes (smoke, drawer-jitter) sign in exactly like a user does: through /login, with Google
// Identity Services and Drive routed to the in-memory fake (scripts/fake-drive.mjs). Nothing here
// touches the app's code paths: there is no test-only flag, query parameter or header in production.
import { FAKE_API_KEY, FAKE_CLIENT_ID, FAKE_GIS_SCRIPT } from "./fake-drive.mjs";

/** The fake account is test.user@example.com, so the harness Workspace is example.com. */
export const HARNESS_DOMAIN = "example.com";

/** Route GIS + the Google APIs of a context to a fake Drive (`getDrive()` is read per request, so it can be swapped). */
export async function routeFakeGoogle(ctx, getDrive) {
  await ctx.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({ status: 200, headers: { "content-type": "text/javascript" }, body: FAKE_GIS_SCRIPT }));
  await ctx.route("https://www.googleapis.com/**", async (route) => {
    const req = route.request();
    const buf = req.postDataBuffer();
    const drive = getDrive();
    const r = drive.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: buf ? new Uint8Array(buf) : null });
    return route.fulfill({ status: r.status, headers: { ...r.headers, ...drive.CORS }, body: typeof r.body === "string" ? r.body : Buffer.from(r.body) });
  });
}

/** Runtime Google config for every page of the context (fake OAuth client, API key, Workspace domain). */
export const configureFakeGoogle = (ctx, domain = HARNESS_DOMAIN) =>
  ctx.addInitScript(([clientId, apiKey, d]) => (window.__EASEL_GOOGLE__ = { clientId, apiKey, domain: d }), [FAKE_CLIENT_ID, FAKE_API_KEY, domain]);

/**
 * Wait for /login (the auth gate redirects there), click "Sign in with Google" once GIS has loaded,
 * and wait until the app has navigated back to `next`. Returns the URL it landed on.
 */
export async function signInThroughLogin(page, { timeout = 20000 } = {}) {
  await page.waitForURL((u) => u.pathname === "/login", { timeout });
  const btn = page.getByRole("button", { name: "Sign in with Google" });
  await btn.waitFor({ timeout });
  await page.waitForFunction(() => {
    const b = [...document.querySelectorAll("button")].find((x) => /Sign in with Google/.test(x.textContent ?? ""));
    return !!b && !b.disabled;
  }, null, { timeout });
  await btn.click();
  await page.waitForURL((u) => u.pathname !== "/login", { timeout });
  return page.url();
}

/** Open a gated URL (e.g. `${BASE}/?view=editor`) and sign in on the /login page it redirects to. */
export async function gotoSignedIn(page, url, o) {
  await page.goto(url);
  return signInThroughLogin(page, o);
}

/** Reload a gated page: the in-memory token is gone, so sign in again through /login. */
export async function reloadSignedIn(page, o) {
  await page.reload();
  return signInThroughLogin(page, o);
}
