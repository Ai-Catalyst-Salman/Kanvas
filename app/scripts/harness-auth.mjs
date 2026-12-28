// Batch 17 test harness: Kanvas opens only for a signed-in @workspace account, so the Playwright
// probes (smoke, drawer-jitter) sign in exactly like a user does: through /login, with Google
// Identity Services and Drive routed to the in-memory fake (scripts/fake-drive.mjs). Nothing here
// touches the app's code paths: there is no test-only flag, query parameter or header in production.
import { FAKE_API_KEY, FAKE_CLIENT_ID, FAKE_GIS_SCRIPT, FAKE_TOKEN } from "./fake-drive.mjs";

/** The fake account is test.user@kahanievents.in: Batch 20 locks Kanvas to the kahanievents.in Workspace. */
export const HARNESS_DOMAIN = "kahanievents.in";

/** Route GIS + the Google APIs of a context to a fake Drive (`getDrive()` is read per request, so it can be swapped). */
export async function routeFakeGoogle(ctx, getDrive) {
  // Batch 26: the same-tab OAuth endpoint never reaches Google from a probe. A silent restore (prompt=none)
  // answers like Google does without a usable session (interaction_required); any other same-tab sign-in is
  // refused here unless the probe routes it itself (routeFakeOAuthRedirect, registered later, wins).
  await ctx.route("https://accounts.google.com/o/oauth2/v2/auth**", (route) => {
    const q = new URL(route.request().url()).searchParams;
    const frag = new URLSearchParams({ error: q.get("prompt") === "none" ? "interaction_required" : "access_denied", state: q.get("state") ?? "" });
    return route.fulfill({ status: 302, headers: { location: `${q.get("redirect_uri")}#${frag}` } });
  });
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
 * Batch 26: a page whose session was restored from the HttpOnly cookie opens without /login;
 * then this returns as soon as the gate has opened (nothing to click).
 */
export async function signInThroughLogin(page, { timeout = 20000, file = null } = {}) {
  const where = await page
    .waitForFunction(() => (location.pathname === "/login" ? "login" : document.readyState === "complete" && !document.querySelector("[data-auth-gate]") && document.querySelector("main, #canvas, [data-home]") ? "open" : false), null, { timeout })
    .then((h) => h.jsonValue());
  if (where === "open") {
    // Restored: a /?file=<id> address reopens that Drive design; wait until it has (the URL names it again, saved).
    if (file) await page.waitForFunction((id) => new URLSearchParams(location.search).get("file") === id && document.querySelector("[data-sync]")?.getAttribute("data-sync") === "saved", file, { timeout });
    return page.url();
  }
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
  return signInThroughLogin(page, { file: new URL(url, "http://x").searchParams.get("file"), ...o });
}

/** Reload a gated page. Batch 26: the cookie restores the session (no /login); otherwise sign in through /login. */
export async function reloadSignedIn(page, o) {
  const file = new URL(page.url()).searchParams.get("file");
  await page.reload();
  return signInThroughLogin(page, { file, ...o });
}

/**
 * Batch 18: Google's OAuth 2.0 authorization endpoint for the same-tab (redirect) sign-in, faked:
 * answers like Google does after the account chooser, with a 302 back to `redirect_uri` and the token
 * in the fragment (`#access_token=…&state=…`). `log` receives every request's query parameters.
 * `respond(params)` may override the fragment (e.g. a wrong state or an error).
 */
export async function routeFakeOAuthRedirect(ctx, { token = FAKE_TOKEN, log = [], respond } = {}) {
  await ctx.route("https://accounts.google.com/o/oauth2/v2/auth**", (route) => {
    const q = Object.fromEntries(new URL(route.request().url()).searchParams);
    log.push(q);
    const frag = respond?.(q) ?? new URLSearchParams({ access_token: token, token_type: "Bearer", expires_in: "3599", scope: `${q.scope}`, state: q.state ?? "" }).toString();
    return route.fulfill({ status: 302, headers: { location: `${q.redirect_uri}#${frag}` } });
  });
  // Revocation without the GIS script goes to Google's revoke endpoint: keep it local too.
  await ctx.route("https://oauth2.googleapis.com/revoke", (route) => {
    log.revoked = [...(log.revoked ?? []), new URLSearchParams(route.request().postData() ?? "").get("token")];
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "" });
  });
  return log;
}
