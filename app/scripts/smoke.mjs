// Browser smoke test for Milestone 1 + Batch 2 (left-rail creative tools) + Batch 3 (images, frames, templates) + Batch 4 (export, present, view-only) + 4A (pro canvas) + 4B (tables, grids, charts) + 4C (animations, transitions) + 4D (find & replace, stock media, presenter view, SVG / GIF export) + 4E-1 (Elements pills, graphics library, stickers, recents) + 4E-2/4E-3 (font drawer, extended Google Fonts catalogue). Usage: node scripts/smoke.mjs [baseUrl]
// Uses the locally installed Google Chrome (channel "chrome") with a throwaway profile.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { join } from "node:path";
import { createFakeDrive, FAKE_API_KEY, FAKE_CLIENT_ID, FAKE_TOKEN } from "./fake-drive.mjs";
import { configureFakeGoogle, gotoSignedIn, reloadSignedIn, routeFakeGoogle, routeFakeOAuthRedirect, signInThroughLogin } from "./harness-auth.mjs";

const BASE = process.argv[2] ?? "http://localhost:3100";
const OUT = join(process.cwd(), ".smoke");
mkdirSync(OUT, { recursive: true });

const results = [];
/** Batch 26: a design's editable JSON lives in <folder>/.easel/ (hidden) and shows in <folder>. */
const inFolder26 = (drv, f, folderId) => !!f && f.appProperties?.kanvasFolder === folderId && drv.files.get(f.parents?.[0])?.name === ".easel" && drv.files.get(f.parents[0]).parents?.[0] === folderId;
/** Batch 19: the account card's "Sign out" asks "Sign out of Kanvas?" first; confirm it. */
const confirmSignOut = (pg) => pg.getByRole("dialog", { name: "Sign out of Kanvas?" }).getByRole("button", { name: "Sign out" }).click();
/**
 * Batch 35: Home opens designs / templates / new designs in a new tab (noopener). A pre-B35 section that keeps working in
 * its one tab takes the blocked-pop-up fallback (window.open → null: the same tab navigates to the launch URL), so every
 * assertion after it is unchanged; the new-tab path itself is checked in the Batch 35 section (B35-3).
 */
const sameTabLaunch = (pg) => pg.evaluate(() => (window.open = () => null));
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
// The build may carry a real NEXT_PUBLIC_GOOGLE_CLIENT_ID (.env.local). Smoke stays hermetic: every context starts
// "not configured" (runtime config replaces build-time values); the Batch 5 section opts in with the fake ids.
{
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts = {}) => {
    // Batch 32: Uploads opens on the shared "Kahani Team" library by default; the pre-B32 sections test the personal
    // "My Drive" uploads, so their contexts keep that tab (a remembered choice); B32 contexts pass teamTab: true.
    const { teamTab = false, ...rest } = opts;
    const ctx = await newContext(rest);
    if (!teamTab) await ctx.addInitScript(() => localStorage.getItem("kanvas.uploads.tab") || localStorage.setItem("kanvas.uploads.tab", "mine"));
    await ctx.addInitScript(() => {
      window.__EASEL_GOOGLE__ ??= {};
      // Batch 0: every unhandled promise rejection is recorded (and must stay at zero).
      window.__unhandled = [];
      window.addEventListener("unhandledrejection", (e) => window.__unhandled.push(String(e.reason?.stack ?? e.reason)));
    });
    return ctx;
  };
}
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });

// Batch 4D: the stock providers are routed to local fixtures, so the run is hermetic (no real Openverse / Iconify calls).
function makePng(w, h, [r, g, b]) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b, 255], y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const FOX_PNG = makePng(320, 200, [249, 115, 22]);
const CORS = { "access-control-allow-origin": "*" };
const stockHits = { openverse: 0, iconify: 0, iconSets: 0, iconSvgs: 0 };
// Batch 0: switches for the stock fixtures (a 429 from the icon search, a slow icon search for the abort storm).
const stockFault = { iconify429: false, iconifyDelayMs: 0 };
await context.route("https://api.openverse.org/**", (route) => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith("/thumb/")) return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "image/png" }, body: FOX_PNG });
  stockHits.openverse++;
  const q = url.searchParams.get("q") ?? "";
  const results =
    q === "fox"
      ? [{ id: "fox-1", title: "Red fox", url: "https://images.fixture.test/fox.png", thumbnail: "https://api.openverse.org/v1/images/fox-1/thumb/", width: 1600, height: 1000, creator: "Ana", license: "by", license_version: "2.0", license_url: "https://creativecommons.org/licenses/by/2.0/", foreign_landing_url: "https://www.flickr.com/photos/example/1" }]
      : [];
  return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ result_count: results.length, page_count: results.length ? 1 : 0, results }) });
});
await context.route("https://images.fixture.test/**", (route) => route.fulfill({ status: 200, headers: { ...CORS, "content-type": "image/png" }, body: FOX_PNG }));
await context.route("https://api.iconify.design/**", async (route) => {
  const url = new URL(route.request().url());
  // Batch 6P: the designer-set search (prefixes=) and the curated 3D / full-colour shelves (other icon sets) have their own fixtures.
  if (url.pathname === "/search" && url.searchParams.get("prefixes")) {
    stockHits.designerSearch = (stockHits.designerSearch ?? 0) + 1;
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ icons: ["fluent-emoji:sparkles"], total: 1, collections: { "fluent-emoji": { name: "Fluent Emoji", license: { title: "MIT" } } } }) }).catch(() => undefined);
  }
  if (/^\/[a-z0-9-]+\.json$/.test(url.pathname) && url.pathname !== "/mdi.json") {
    const prefix = url.pathname.slice(1, -5);
    stockHits.designerSets = [...(stockHits.designerSets ?? []), prefix];
    const multi = '<defs><linearGradient id="g"><stop stop-color="#ffb02e"/><stop offset="1" stop-color="#f8312f"/></linearGradient></defs><path fill="url(#g)" d="M2 2h28v28H2z"/><circle cx="16" cy="16" r="6" fill="#00a6ed" onload="alert(1)"/>';
    const mono = '<path fill="currentColor" opacity=".5" d="M2 2h20v20H2z"/><path fill="currentColor" d="M6 6h12v12H6z"/>';
    const body = ["solar", "ph"].includes(prefix) ? mono : multi;
    const icons = Object.fromEntries((url.searchParams.get("icons") ?? "").split(",").filter(Boolean).map((n) => [n, { body }]));
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ prefix, width: 32, height: 32, icons }) }).catch(() => undefined);
  }
  if (url.pathname === "/search") {
    stockHits.iconify++;
    // Like the real service: the 429 page is text/plain without CORS headers.
    if (stockFault.iconify429) return route.fulfill({ status: 429, headers: { "content-type": "text/plain" }, body: "Too Many Requests" });
    if (stockFault.iconifyDelayMs) {
      await new Promise((r) => setTimeout(r, stockFault.iconifyDelayMs));
      if (url.searchParams.get("query") !== "home") return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ icons: [], total: 0 }) }).catch(() => undefined);
    }
    // (.catch: in the abort storm the page may already have cancelled the request.)
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ icons: ["mdi:home", "mdi:star"], total: 2, collections: { mdi: { name: "Material Design Icons", license: { title: "Apache 2.0" } } } }) }).catch(() => undefined);
  }
  // Batch 0: icon markup arrives batched per icon set (one request), with a hostile body the sanitizer must clean.
  if (url.pathname === "/mdi.json") {
    stockHits.iconSets++;
    const body = '<path onload="alert(1)" fill="currentColor" d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/><script>alert(1)</script>';
    const icons = Object.fromEntries((url.searchParams.get("icons") ?? "").split(",").filter(Boolean).map((n) => [n, { body }]));
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ prefix: "mdi", width: 24, height: 24, icons }) });
  }
  stockHits.iconSvgs++;
  return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "image/svg+xml" }, body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)"><path fill="currentColor" d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>' });
});

// Batch 6P: our own Pixabay routes are mocked in the browser (no real Pixabay call, no key involved). Until the 6P
// section flips `pxMock.configured`, the server answers "not configured" so the earlier sections keep the Openverse +
// curated behaviour. The proxy serves fixtures: transparent artwork for illustrations, an opaque framed photo.
function makeFramedPng(w, h, bg, fg, bgAlpha) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inside = x > w * 0.3 && x < w * 0.7 && y > h * 0.25 && y < h * 0.75;
      raw.set(inside ? [...fg, 255] : [...bg, bgAlpha], y * (w * 4 + 1) + 1 + x * 4);
    }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PX_ART = makeFramedPng(200, 200, [0, 0, 0], [212, 175, 55], 0);
const PX_PHOTO = makeFramedPng(320, 200, [30, 144, 255], [249, 115, 22], 255);
const pxMock = { configured: false, searches: [], proxied: [], direct: [] };
await context.route((u) => u.pathname === "/api/stock/pixabay", (route) => {
  const sp = new URL(route.request().url()).searchParams;
  if (sp.get("probe") === "1" || !pxMock.configured) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: pxMock.configured, hits: [], totalHits: 0 }) });
  pxMock.searches.push(Object.fromEntries(sp));
  const kind = sp.get("image_type") === "photo" ? "photo" : "illu";
  const page = Number(sp.get("page") ?? 1);
  const per = Number(sp.get("per_page") ?? 24);
  const seed = [...`${sp.get("q")}|${sp.get("category")}|${sp.get("editors_choice")}`].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 100000;
  const hits = Array.from({ length: per }, (_, i) => {
    const id = seed * 1000 + (page - 1) * per + i + 1;
    return { id, pageURL: `https://pixabay.com/${kind}/fixture-${id}/`, type: kind === "photo" ? "photo" : sp.get("image_type"), tags: `${sp.get("q") || sp.get("category") || "trending"} ${i + 1}, fixture`, previewURL: `https://cdn.pixabay.com/photo/2026/01/01/${kind}-${id}_150.png`, webformatURL: `https://cdn.pixabay.com/photo/2026/01/01/${kind}-${id}_640.png`, largeImageURL: `https://pixabay.com/get/${kind}-${id}_1280.png`, width: kind === "photo" ? 320 : 200, height: 200, user: "Kai", userProfileURL: "https://pixabay.com/users/kai-1/" };
  });
  return route.fulfill({ status: 200, contentType: "application/json", headers: { "cache-control": "public, max-age=86400" }, body: JSON.stringify({ configured: true, totalHits: 100, hits }) });
});
await context.route((u) => u.pathname === "/api/stock/proxy", (route) => {
  const target = new URL(route.request().url()).searchParams.get("url") ?? "";
  pxMock.proxied.push(target);
  if (!/^https:\/\/(cdn\.)?pixabay\.com\//.test(target)) return route.fulfill({ status: 403, contentType: "application/json", body: '{"error":"host_not_allowed"}' });
  return route.fulfill({ status: 200, contentType: "image/png", body: /\/photo-\d+/.test(target) ? PX_PHOTO : PX_ART });
});
// Nothing may reach Pixabay directly from the browser (no hotlinks, no key).
await context.route(/^https:\/\/(cdn\.)?pixabay\.com\//, (route) => {
  pxMock.direct.push(route.request().url());
  return route.fulfill({ status: 404, body: "" });
});
// Batch 8: every Content-Security-Policy violation is recorded (and also logged by Chrome as a console error).
await context.addInitScript(() => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} @ ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`));
});
// Batch 6P: the BG Remover runs its deterministic stand-in (no model download in smoke).
await context.addInitScript(() => {
  window.__EASEL_BG_REMOVER__ = "mock";
});
const imglyHits = [];
await context.route(/staticimgly\.com|background-removal-data/, (route) => {
  imglyHits.push(route.request().url());
  return route.fulfill({ status: 404, body: "" });
});

// Batch 5: Google Identity Services and the Drive v3 API are routed to an in-memory fake (scripts/fake-drive.mjs).
// Nothing reaches Google.
// Batch 17: Kanvas opens only for a signed-in @workspace account, so the main page signs in through /login like a
// user (scripts/harness-auth.mjs; no production bypass exists). The sections before Batch 5 use their own fake
// Drive; Batch 5 switches to a fresh one, so its Drive assertions start from an empty Drive.
const drive = createFakeDrive();
const drive0 = createFakeDrive();
let activeDrive = drive0;
const routeDrive = (ctx) => routeFakeGoogle(ctx, () => activeDrive);
await routeDrive(context);
await configureFakeGoogle(context);
// Batch 17: signed in, Drive requests add resource-timing entries; keep them all (P10 counts preview CSS loads).
await context.addInitScript(() => performance.setResourceTimingBufferSize(20000));
/**
 * Batch 17: signed in, "Copy view-only link" gives the Drive viewer link (/view/<fileId>). A separate signed-out
 * viewer context opens it with the API key once the fake Drive file is link-shared and holds the latest autosave.
 */
async function prepareDriveView(ctx, url) {
  await routeDrive(ctx);
  await configureFakeGoogle(ctx);
  const id = decodeURIComponent(new URL(url).pathname.split("/view/")[1] ?? "");
  const f = activeDrive.files.get(id);
  if (f && !f.permissions.some((x) => x.type === "anyone")) f.permissions.push({ id: "anyoneWithLink", type: "anyone", role: "reader" });
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    const local = await page.evaluate(() => localStorage.getItem("easel:document:v1"));
    const remote = activeDrive.files.has(id) ? activeDrive.text(id) : "";
    if (local && remote && JSON.parse(local).updatedAt === JSON.parse(remote).updatedAt) return;
    await page.waitForTimeout(150);
  }
}

// Batch 7T: imported Figma templates are served from a fixture built by the real converter (lib/figma/convert.ts) from a
// synthetic Figma frame, so the run is hermetic whatever the importer has fetched so far (the real index is unit-tested).
const T7 = await (async () => {
  const { convertFrame, resolveFigmaFont } = await import(new URL("../lib/figma/convert.ts", import.meta.url).href);
  const fonts = await import(new URL("../lib/fonts.ts", import.meta.url).href);
  const cat = { findFont: fonts.findFont, fontStack: fonts.fontStack, nearestWeight: fonts.nearestWeight };
  const c = (r, g, b) => ({ r, g, b, a: 1 });
  const txt = (id, s, x, y, w, size, family, color = c(0.1, 0.1, 0.12), align = "CENTER") => ({ id, name: s, type: "TEXT", characters: s, absoluteBoundingBox: { x, y, width: w, height: size * 1.3 }, fills: [{ type: "SOLID", color }], style: { fontFamily: family, fontWeight: 600, fontSize: size, textAlignHorizontal: align, lineHeightPx: size * 1.2 } });
  let n = 0;
  const ctx = { image: () => null, render: () => null, font: (f, w, i) => resolveFigmaFont(f, w, i, cat), id: () => `sm_${n++}` };
  const wedding = convertFrame({ id: "9:1", name: "Fixture Wedding Card", type: "FRAME", absoluteBoundingBox: { x: 0, y: 0, width: 1050, height: 1500 }, fills: [{ type: "SOLID", color: c(0.98, 0.95, 0.9) }], children: [
    { id: "9:2", name: "Border", type: "RECTANGLE", absoluteBoundingBox: { x: 60, y: 60, width: 930, height: 1380 }, fills: [], strokes: [{ type: "SOLID", color: c(0.75, 0.6, 0.35) }], strokeWeight: 3, cornerRadius: 12 },
    txt("9:3", "Amelia & Rowan", 125, 520, 800, 96, "Playfair Display"),
    txt("9:4", "SAVE THE DATE", 225, 380, 600, 36, "Montserrat SemiBold"),
    { id: "9:5", name: "Seal", type: "ELLIPSE", absoluteBoundingBox: { x: 450, y: 1100, width: 150, height: 150 }, fills: [{ type: "SOLID", color: c(0.75, 0.6, 0.35) }] },
  ] }, ctx);
  const slide = (i, title) => convertFrame({ id: `9:${10 + i}`, name: title, type: "FRAME", absoluteBoundingBox: { x: 0, y: 0, width: 1920, height: 1080 }, fills: [{ type: "SOLID", color: c(0.07, 0.07, 0.1) }], children: [
    txt(`9:${20 + i}`, title, 140, 420, 1200, 110, "Inter", c(1, 1, 1), "LEFT"),
    { id: `9:${30 + i}`, name: "Accent", type: "RECTANGLE", absoluteBoundingBox: { x: 140, y: 380, width: 160, height: 12 }, fills: [{ type: "SOLID", color: c(0.49, 0.36, 0.99) }] },
  ] }, ctx);
  const deck = [slide(1, "Seed Round Pitch"), slide(2, "Traction & Revenue")];
  const entry = (id, title, category, r, pages) => ({ id, title, category, tags: ["figma", "fixture"], width: r.width, height: r.height, pageCount: pages, thumbUrl: `/templates/assets/smoke/thumbs/${id}.jpg`, packFile: `/templates/packs/${id}.json`, source: { fileKey: "smoke", name: "Smoke fixture", url: "https://www.figma.com/design/smoke" } });
  const manifest = { version: 1, generated: "smoke", sources: [], templates: [entry("fig-smoke-wedding", "Fixture Wedding Card", "Events & Wedding", wedding, 1), entry("fig-smoke-deck", "Fixture Pitch Deck", "Presentations", deck[0], 2)] };
  const packs = { "fig-smoke-wedding": { version: 1, id: "fig-smoke-wedding", width: 1050, height: 1500, pages: [wedding.page] }, "fig-smoke-deck": { version: 1, id: "fig-smoke-deck", width: 1920, height: 1080, pages: deck.map((d) => d.page) } };
  return { manifest, packs, hits: { templates: 0, packs: 0, d3: 0 } };
})();
await context.route((u) => u.pathname === "/templates/templates-v1.json", (route) => {
  T7.hits.templates++;
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(T7.manifest) });
});
await context.route((u) => u.pathname.startsWith("/templates/packs/fig-smoke-"), (route) => {
  T7.hits.packs++;
  const id = new URL(route.request().url()).pathname.split("/").pop().replace(/\.json$/, "");
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(T7.packs[id]) });
});
await context.route((u) => u.pathname.startsWith("/templates/assets/smoke/"), (route) => route.fulfill({ status: 200, contentType: "image/png", body: FOX_PNG }));
const page = await context.newPage();
// Batch 9: say why a run stops early (renderer crash vs. browser exit) instead of a bare "Target closed".
page.on("crash", () => console.log("DIAG renderer process crashed (out of memory?)"));
let closingBrowser = false;
browser.on("disconnected", () => !closingBrowser && console.log("DIAG browser disconnected"));
page.on("request", (r) => /\/3d\/3d-v1\.json$/.test(r.url()) && T7.hits.d3++);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
// Drive error statuses (401 / 403 / 404) are injected on purpose in the Batch 5 section; the browser logs those loads.
// Batch 0: J6c injects a real-world Iconify 429 (text/plain, no CORS headers); the browser logs that blocked load too.
// Batch 23: fixtures for the server-side fake Google (merged into KANVAS_FAKE_SHARE_FIXTURES) and the loopback SMTP sink's log.
const shareFx = (o) => {
  const f = process.env.KANVAS_FAKE_SHARE_FIXTURES;
  if (!f) return;
  let cur = {};
  try {
    cur = JSON.parse(readFileSync(f, "utf8"));
  } catch {}
  const next = { ...cur, ...o, __files__: { ...(cur.__files__ ?? {}), ...(o.__files__ ?? {}) } };
  if (o.__userinfo__ === null) delete next.__userinfo__;
  writeFileSync(f, JSON.stringify(next));
};
const smtpLog = () => {
  try {
    return readFileSync(process.env.KANVAS_FAKE_SMTP_LOG ?? "", "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const injectedStockFailure = (m) => /Failed to load resource|blocked by CORS policy/.test(m.text()) && /^https:\/\/api\.iconify\.design\//.test(m.location()?.url || (m.text().match(/https:\/\/\S+/)?.[0] ?? ""));
page.on("console", (m) => m.type() === "error" && !(/Failed to load resource/.test(m.text()) && (m.location()?.url ?? "").startsWith("https://www.googleapis.com/")) && !injectedStockFailure(m) && errors.push(`${m.text()}${m.location()?.url ? ` @ ${m.location().url.slice(0, 160)}` : ""}`));
const failedRequests = [];
page.on("requestfailed", (r) => failedRequests.push(`${r.failure()?.errorText} ${r.url().slice(0, 120)}`));

const els = () => page.locator("[data-element-id]");
const style = async (loc) =>
  loc.evaluate((n) => ({ left: parseFloat(n.style.left), top: parseFloat(n.style.top), width: parseFloat(n.style.width), transform: n.style.transform }));
const box = (loc) => loc.boundingBox();

await page.goto(`${BASE}/login`);
await page.evaluate(() => localStorage.clear());
await gotoSignedIn(page, `${BASE}/?view=editor`);
await page.getByRole("banner").waitFor();
await page.waitForTimeout(600);
check("7T startup fetches neither the Templates index nor the 3D index", T7.hits.templates === 0 && T7.hits.packs === 0 && T7.hits.d3 === 0, JSON.stringify(T7.hits));

// Batch 6A / 6R / 10 / 11: Elements categories are drill-downs opened from the "Browse categories" grid of 13 parents
// (3D, Sheets and Forms top-level since Batch 10, Animations since Batch 11); Mockups through Frames' "See all Mockups".
const NESTED_IN = { Mockups: "Frames" };
async function elementsHome() {
  for (let i = 0; i < 3; i++) {
    const back = page.getByRole("button", { name: /^Back to (all elements|Graphics|Tables|Frames|Shapes)$/ }); // 6S: Shapes "See all"
    if (!(await back.count())) return;
    await back.click();
  }
}
async function openElementCategory(name) {
  await elementsHome();
  const parent = NESTED_IN[name];
  await page.getByRole("region", { name: "Browse categories" }).getByRole("button", { name: parent ?? name, exact: true }).click();
  if (parent) await page.getByRole("button", { name: `See all ${name}`, exact: true }).click();
  await page.locator(parent ? "[data-drilldown][data-parent]" : "[data-drilldown]").waitFor();
}
// Batch 6R: the landing view has no tiles; insert one from its category drill-down, then return to the landing.
async function addFromElements(category, name) {
  const tab = page.getByRole("tab", { name: "Elements" });
  if ((await tab.getAttribute("aria-selected")) !== "true" || (await page.getByRole("tabpanel", { name: "Elements" }).count()) === 0) await tab.click();
  await openElementCategory(category);
  await page.getByRole("tabpanel", { name: "Elements" }).getByRole("button", { name, exact: true }).first().click();
  await elementsHome();
}

// 1. Shell
check("4 landmarks", (await page.getByRole("banner").count()) === 1 && (await page.getByRole("complementary").count()) === 1 && (await page.getByRole("main").count()) === 1 && (await page.getByRole("contentinfo").count()) === 1);
check("9 rail tabs", (await page.getByRole("tablist", { name: "Side Panel" }).getByRole("tab").count()) === 9);
await page.getByRole("tab", { name: "Elements" }).click(); // toggles closed (default tab)
check("drawer collapses", (await page.getByRole("tabpanel").count()) === 0);
await page.getByRole("tab", { name: "Elements" }).click();
check("drawer reopens", (await page.getByRole("tabpanel").count()) === 1);

// 2. Shapes
await addFromElements("Shapes", "Add Square graphic to the canvas");
check("square added", (await els().count()) === 1);
const rect = els().first();
const s0 = await style(rect);

// 3. Drag with snapping
const b0 = await box(rect);
await page.mouse.move(b0.x + 20, b0.y + 20);
await page.mouse.down();
await page.mouse.move(b0.x + 120, b0.y + 70, { steps: 8 });
const guidesDuring = await page.locator(".bg-pink-500").count();
await page.mouse.up();
const s1 = await style(rect);
check("drag moves element", s1.left > s0.left + 50 && s1.top > s0.top + 20, `${s0.left},${s0.top} -> ${s1.left},${s1.top}`);
// Drag back near centre to trigger page-centre snapping
const b1 = await box(rect);
await page.mouse.move(b1.x + 20, b1.y + 20);
await page.mouse.down();
await page.mouse.move(b0.x + 22, b0.y + 21, { steps: 8 });
const guidesAtCentre = await page.locator(".bg-pink-500").count();
await page.mouse.up();
check("snap guides shown near page centre", guidesAtCentre > 0, `guides=${guidesAtCentre}, earlier=${guidesDuring}`);

// 4. Resize (SE handle) and aspect lock with Shift
const se = page.locator('[data-handle="se"]');
const hb = await box(se);
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(hb.x + 80, hb.y + 10, { steps: 6 });
await page.mouse.up();
const s2 = await style(rect);
check("resize via SE handle", s2.width > s1.width, `${s1.width} -> ${s2.width}`);

// 5. Rotate
const rot = page.locator('[data-handle="rotate"]');
const rb = await box(rot);
const eb = await box(rect);
await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
await page.mouse.down();
await page.mouse.move(eb.x + eb.width + 120, eb.y + eb.height / 2, { steps: 10 });
await page.mouse.up();
const s3 = await style(rect);
check("rotation applied", /rotate\(/.test(s3.transform), s3.transform);

// 6. Undo / redo
await page.keyboard.press("Control+z");
const sUndo = await style(rect);
check("Ctrl+Z undoes rotation in one step", !sUndo.transform, sUndo.transform || "no transform");
await page.keyboard.press("Control+Shift+z");
check("Ctrl+Shift+Z redoes", /rotate\(/.test((await style(rect)).transform));

// 7. Nudge
const n0 = await style(rect);
await page.keyboard.press("ArrowRight");
await page.keyboard.press("Shift+ArrowDown");
const n1 = await style(rect);
check("arrow nudge 1px / shift 10px", Math.abs(n1.left - n0.left - 1) < 0.01 && Math.abs(n1.top - n0.top - 10) < 0.01, `${n1.left - n0.left}, ${n1.top - n0.top}`);

// 8. Duplicate, copy/paste, delete
await page.keyboard.press("Control+d");
check("Ctrl+D duplicates", (await els().count()) === 2);
await page.keyboard.press("Control+c");
await page.keyboard.press("Control+v");
check("Ctrl+C / Ctrl+V pastes", (await els().count()) === 3);
await page.keyboard.press("Delete");
check("Delete removes selection", (await els().count()) === 2);

// 9. Text add + inline edit
await page.getByRole("tab", { name: "Text" }).click();
await page.getByRole("button", { name: "Add a heading" }).click();
check("heading added", (await els().count()) === 3);
const text = els().last();
await text.dblclick();
await page.keyboard.type("Hello Easel");
await page.keyboard.press("Escape");
check("inline text edit committed", (await text.innerText()).includes("Hello Easel"), await text.innerText());

// 10. Shift multi-select + layer order
await page.keyboard.press("Escape");
const first = els().first();
await first.click({ position: { x: 10, y: 10 }, force: true });
await text.click({ modifiers: ["Shift"], force: true });
check("shift multi-select (2 outlines + group bounds)", (await page.locator(".border-2.border-violet-500").count()) === 3, String(await page.locator(".border-2.border-violet-500").count()));
await page.keyboard.press("Escape");
await text.click({ force: true });
const orderBefore = await els().evaluateAll((n) => n.map((x) => x.dataset.elementId));
await page.getByRole("button", { name: "Send to back" }).click();
const orderAfter = await els().evaluateAll((n) => n.map((x) => x.dataset.elementId));
check("send to back reorders z-index", orderAfter[0] === orderBefore[orderBefore.length - 1]);

// 11. Image upload (local preview)
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEIGBmhNAMDAwA7aQQBkTtF3QAAAABJRU5ErkJggg==", "base64");
const pngPath = join(OUT, "tiny.png");
writeFileSync(pngPath, png);
await page.getByRole("tab", { name: "Uploads" }).click();
await page.locator('input[type="file"]').setInputFiles(pngPath);
await page.getByRole("button", { name: /tiny\.png/ }).click();
check("image block added", (await page.locator("[data-element-id] img").count()) === 1);

// 12. Pages + bottom bar
await page.getByRole("button", { name: "Add page" }).click();
check("page added, counter updates", (await page.getByText("Page 2 / 2").count()) === 1);
await page.getByRole("button", { name: /^Page 1/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await page.getByRole("slider", { name: "Zoom" }).fill("100");
check("zoom slider sets 100%", (await page.getByRole("combobox", { name: "Zoom options" }).inputValue()) === "" && (await page.locator("option[hidden]").innerText()) === "100%");

await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const centreInPage = await page.evaluate(() => {
  const main = document.querySelector("main .overflow-auto").getBoundingClientRect();
  const pg = document.querySelector('main [role="group"]').getBoundingClientRect();
  const cx = main.left + main.width / 2, cy = main.top + main.height / 2;
  const pcx = pg.left + pg.width / 2, pcy = pg.top + pg.height / 2;
  return Math.abs(cx - pcx) < 40 && Math.abs(cy - pcy) < 40;
});
check("slider zoom stays centred on the view", centreInPage);
await page.screenshot({ path: join(OUT, "editor.png") });

// 13. Export / import JSON
await page.getByRole("tab", { name: "Tools" }).click();
const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export JSON" }).click()]);
const exportPath = join(OUT, "export.json");
await download.saveAs(exportPath);
const exported = JSON.parse(readFileSync(exportPath, "utf8"));
check("export JSON is Document -> pages -> elements", exported.schemaVersion === 1 && exported.pages.length === 2 && exported.pages[0].elements.length === 4, `pages=${exported.pages.length}, els=${exported.pages[0].elements.length}`);
page.once("dialog", (d) => d.accept());
const chooserP = page.waitForEvent("filechooser");
await page.getByRole("button", { name: "Import JSON…" }).click();
await (await chooserP).setFiles(exportPath);
await page.waitForTimeout(300);
check("import JSON restores the design", (await els().count()) === 4 && (await page.getByText("Page 1 / 2").count()) === 1);

// 14. Autosave survives reload
await page.waitForTimeout(900);
await reloadSignedIn(page);
await page.getByRole("banner").waitFor();
check("autosave restores after reload", (await els().count()) === 4);

// Templates + present mode
check("7T Templates index is fetched only when Templates opens", T7.hits.templates === 0 && T7.hits.packs === 0, JSON.stringify(T7.hits));
await page.getByRole("tab", { name: "Templates" }).click();
await page.getByRole("button", { name: "Open template Quarterly Business Review" }).click();
await page.getByRole("button", { name: "Apply page 1 of Quarterly Business Review" }).click();
await page.getByText("Page 2 / 3").waitFor({ timeout: 10000 }).catch(() => {});
check("template adds a page", (await page.getByText("Page 2 / 3").count()) === 1);
await page.getByRole("button", { name: "Go back" }).click();
await page.getByRole("menuitem", { name: "Present", exact: true }).click();
const presenting = await page.getByRole("dialog", { name: "Presentation" }).count();
await page.keyboard.press("ArrowRight");
const slideLabel = await page.getByRole("dialog").innerText();
await page.keyboard.press("Escape");
check("present mode opens, pages and exits", presenting === 1 && slideLabel.includes("3 / 3") && (await page.getByRole("dialog").count()) === 0, slideLabel.trim());
await page.getByRole("button", { name: /^Page 1/ }).click();

await page.getByRole("button", { name: "Fit to screen" }).click();
await els().nth(1).click({ force: true });
await page.screenshot({ path: join(OUT, "selected.png") });

// ================= Batch 2: Elements, Text effects, Fonts, Draw, Brand Kit =================
await page.getByRole("button", { name: "Fit to screen" }).click();
const count = () => els().count();
const pressUndo = () => page.keyboard.press("Control+z");
const openTab = async (name) => {
  const t = page.getByRole("tab", { name });
  if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
};
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await page.keyboard.press("Escape");

// Batch 6A / 6R: Elements drill-down helpers (openElementCategory, elementsHome, addFromElements) are defined before "// 1. Shell".

// B1. Elements search with result tabs + star preset
await openTab("Elements");
await page.getByRole("searchbox", { name: "Search elements" }).fill("star");
const tabNames = await page.getByRole("tablist", { name: "Result type" }).getByRole("tab").allInnerTexts();
check("B1 elements search shows the category pills as result tabs", tabNames.join(",") === "All,Graphics,Photos,Shapes,Lines,Frames,Grids,Charts,Stickers", tabNames.join(","));
let c0 = await count();
await page.getByRole("button", { name: "Add 5-Point Star graphic to the canvas" }).first().click();
check("B1 star preset inserted as SVG path", (await count()) === c0 + 1 && (await els().last().locator("svg path").count()) === 1);

// B2. Lucide icon picker inserts sanitized inline SVG
await page.getByRole("button", { name: "Clear" }).click();
await openElementCategory("Graphics"); // batch 4E-1: icons live under Graphics (6A: the Graphics drill-down)
await page.getByRole("button", { name: "See all icons" }).click();
await page.getByRole("searchbox", { name: "Search icons" }).fill("heart");
const heartBtn = page.getByRole("button", { name: "Add Heart icon to the canvas" });
await heartBtn.waitFor({ timeout: 10000 });
c0 = await count();
await heartBtn.click();
const iconEl = els().last();
check("B2 icon inserted as inline svg element", (await count()) === c0 + 1 && (await iconEl.locator(".easel-svg > svg").count()) === 1);
check("B2 icon markup is sanitized (no script/handlers)", await iconEl.evaluate((n) => !/<script|on\w+=/i.test(n.innerHTML)));
await page.getByRole("button", { name: "Go back" }).click();
await page.getByRole("button", { name: "Back to all elements" }).click();

// B3. Text box + Effects panel (one undo step), curve
await openTab("Text");
c0 = await count();
await page.getByRole("button", { name: "Add a text box" }).click();
check("B3 text box added", (await count()) === c0 + 1);
const tb = els().last();
await page.getByRole("button", { name: "Effects" }).click();
check("B3 effects panel opens in the drawer", (await page.getByRole("region", { name: "Effects", exact: true }).count()) === 1);
await page.getByRole("button", { name: "Shadow", exact: true }).click();
const shadow = await tb.locator(".easel-text").evaluate((n) => getComputedStyle(n).textShadow);
check("B3 shadow effect renders text-shadow", shadow && shadow !== "none", shadow);
check("B3 shadow params expanded (Offset/Direction/Blur/Transparency)", (await page.getByRole("slider", { name: "Blur" }).count()) === 1 && (await page.getByRole("slider", { name: "Direction" }).count()) === 1);
await pressUndo();
check("B3 Ctrl+Z removes effect in one step", (await tb.locator(".easel-text").evaluate((n) => getComputedStyle(n).textShadow)) === "none");
await page.keyboard.press("Control+Shift+z");
await page.getByRole("button", { name: "Curve", exact: true }).click();
check("B3 curve renders SVG textPath", (await tb.locator("textPath").count()) === 1);
await pressUndo();
check("B3 curve undo restores straight text", (await tb.locator("textPath").count()) === 0);

// B4. Font picker loads a Google font and awaits document.fonts
await page.getByRole("button", { name: /^Toggle font selector, current font: / }).click();
check("B4 font panel opens", (await page.getByRole("region", { name: "Font", exact: true }).count()) === 1);
await page.getByRole("searchbox", { name: "Search fonts" }).fill("Lobster");
await page.getByRole("button", { name: "Lobster", exact: true }).click();
await page.waitForFunction(() => document.fonts.check('32px "Lobster"'), null, { timeout: 15000 }).catch(() => {});
// applyFont awaits its own font load before committing. Batch 4E-2: hovering the row already
// previews Lobster on the canvas, so wait for the committed font (toolbar), not the rendering.
await page.getByRole("button", { name: "Toggle font selector, current font: Lobster" }).waitFor({ timeout: 15000 }).catch(() => {});
for (let i = 0; i < 60 && !(await tb.locator(".easel-text").evaluate((n) => getComputedStyle(n).fontFamily)).includes("Lobster"); i++) await page.waitForTimeout(250);
const fam = await tb.locator(".easel-text").evaluate((n) => getComputedStyle(n).fontFamily);
const loaded = await page.evaluate(() => document.fonts.check('32px "Lobster"'));
check("B4 Lobster applied and loaded via document.fonts", fam.includes("Lobster") && loaded, `${fam} loaded=${loaded}`);
check("B4 Bold disabled for single-weight font", await page.getByRole("button", { name: "Bold" }).isDisabled());
check("B4 toolbar shows current font", (await page.getByRole("button", { name: "Toggle font selector, current font: Lobster" }).count()) === 1);
await page.getByRole("button", { name: "Close font panel" }).click();

// B5. Lists + letter spacing
await page.getByRole("button", { name: "Bulleted list" }).click();
check("B5 bulleted list wraps text in <ul>", (await tb.locator(".easel-text ul li").count()) >= 1);
await pressUndo();
check("B5 list undo in one step", (await tb.locator(".easel-text ul").count()) === 0);

// B6. Font combination inserts 3 elements as one step
await openTab("Text");
c0 = await count();
await page.getByRole("button", { name: /^Add font combination / }).first().click();
await page.waitForFunction((n) => document.querySelectorAll("[data-element-id]").length === n + 3, c0, { timeout: 15000 }).catch(() => {});
check("B6 font combination adds 3 text elements", (await count()) === c0 + 3);
await pressUndo();
check("B6 combination undone in one step", (await count()) === c0);

// B7. Freehand drawing: pen stroke, eraser, undo
await page.keyboard.press("Escape");
await openTab("Tools");
await page.getByRole("button", { name: "Pen" }).click();
check("B7 draw dock appears and drawer collapses", (await page.getByRole("toolbar", { name: "Draw tools" }).count()) === 1 && (await page.getByRole("tabpanel").count()) === 0);
const surface = page.locator("[data-draw-layer]");
const sb = await surface.boundingBox();
c0 = await count();
await page.mouse.move(sb.x + sb.width * 0.2, sb.y + sb.height * 0.8);
await page.mouse.down();
for (let i = 1; i <= 20; i++) await page.mouse.move(sb.x + sb.width * (0.2 + i * 0.02), sb.y + sb.height * (0.8 - Math.sin(i / 3) * 0.05));
await page.mouse.up();
check("B7 pen stroke commits one path element", (await count()) === c0 + 1 && (await page.locator("[data-element-id] svg path[stroke-linecap='round']").count()) >= 1);
await pressUndo();
check("B7 stroke undo in one step", (await count()) === c0);
await page.keyboard.press("Control+Shift+z");
await page.getByRole("button", { name: "Eraser" }).click();
await page.mouse.move(sb.x + sb.width * 0.3, sb.y + sb.height * 0.6);
await page.mouse.down();
await page.mouse.move(sb.x + sb.width * 0.3, sb.y + sb.height * 0.95, { steps: 15 });
await page.mouse.up();
check("B7 eraser removes the stroke", (await count()) === c0);
await pressUndo();
check("B7 erase undo restores the stroke", (await count()) === c0 + 1);
await page.keyboard.press("Escape");
check("B7 Esc exits draw mode", (await page.getByRole("toolbar", { name: "Draw tools" }).count()) === 0);

// B8. Brand Kit: wide two-pane drawer, add colour, 1-click apply, persistence
await page.getByRole("tab", { name: "Brand" }).click();
const bw = (await page.getByRole("tabpanel", { name: "Brand" }).boundingBox()).width;
check("B8 brand drawer widens to ~560px", Math.abs(bw - 560) < 4, String(bw));
await page.getByRole("textbox", { name: "New brand colour hex" }).fill("#13a5c8");
await page.getByRole("button", { name: "Add colour" }).click();
await els().first().click({ position: { x: 10, y: 10 }, force: true });
await page.getByRole("button", { name: "Apply colour #13a5c8" }).click();
const filled = await els().first().evaluate(
  (n) =>
    [...n.querySelectorAll("rect,path,ellipse")].some((x) => x.getAttribute("fill") === "#13a5c8") ||
    [...n.querySelectorAll(".easel-text")].some((x) => getComputedStyle(x).color === "rgb(19, 165, 200)"),
);
check("B8 brand colour applied to selection", filled);
await page.getByRole("combobox", { name: "Brand heading font" }).selectOption("Playfair Display");
await page.waitForTimeout(900);
await reloadSignedIn(page);
await page.getByRole("banner").waitFor();
await page.getByRole("tab", { name: "Brand" }).click();
check(
  "B8 brand kit persists across reload",
  (await page.getByRole("button", { name: "Apply colour #13a5c8" }).count()) === 1 &&
    (await page.getByRole("combobox", { name: "Brand heading font" }).inputValue()) === "Playfair Display",
);
await settle();
await page.screenshot({ path: join(OUT, "batch2.png") });

// ================= Batch 3: Image tools, Crop, Frames, Templates =================
const toolbar = () => page.getByRole("toolbar", { name: "Selection toolbar" });
const pageTotal = async () => Number((await page.getByText(/^Page \d+ \/ \d+$/).first().innerText()).split("/")[1]);
const cssFilter = (loc) => loc.evaluate((n) => [...n.querySelectorAll("*")].map((x) => getComputedStyle(x).filter).find((f) => f && f !== "none") ?? "none");
const flipped = (loc) => loc.evaluate((n) => [...n.querySelectorAll("*")].some((x) => getComputedStyle(x).transform.startsWith("matrix(-1")));

await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Add page" }).click();
await settle();
check("C0 blank page for batch 3", (await count()) === 0);

// C1. Upload (file picker) through the media store, then add
const svgPath = join(OUT, "photo.svg");
writeFileSync(
  svgPath,
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200" onload="alert(1)"><rect width="400" height="200" fill="#38bdf8"/><circle cx="300" cy="70" r="40" fill="#fde047"/><path d="M0 200 L150 80 L280 200Z" fill="#15803d"/></svg>',
);
await openTab("Uploads");
await page.locator('input[type="file"]').setInputFiles(svgPath);
await page.getByRole("button", { name: /photo\.svg/ }).click();
const imgEl = els().last();
check("C1 uploaded image added and selected", (await count()) === 1 && (await toolbar().getByRole("button", { name: "Edit", exact: true }).count()) === 1);
check("C1 uploaded SVG sanitized (no handlers)", await imgEl.locator("img").evaluate((n) => !decodeURIComponent(n.src).includes("onload")));

// C2. Edit image panel + filter preset (one step)
await toolbar().getByRole("button", { name: "Edit", exact: true }).click();
check("C2 edit image panel opens", (await page.getByRole("region", { name: "Edit image", exact: true }).count()) === 1);
await page.getByRole("button", { name: /^Filter, current: / }).click(); // Batch 4F: filters sit in a dropdown
await page.getByRole("button", { name: "Filter Noir" }).click();
const noir = await cssFilter(imgEl);
check("C2 Noir preset renders a CSS filter", noir.includes("grayscale(1)"), noir);
await pressUndo();
check("C2 preset undone in one step", (await cssFilter(imgEl)) === "none");

// C3. Adjust slider
await page.getByRole("region", { name: "Edit image", exact: true }).getByRole("button", { name: "Adjust", exact: true }).click();
await page.getByRole("slider", { name: "Brightness" }).fill("40");
const bright = await cssFilter(imgEl);
check("C3 brightness slider updates the filter", bright.includes("brightness(1.4)"), bright);
check("C3 reset adjustments enabled", await page.getByRole("button", { name: "Reset adjustments" }).isEnabled());
await page.evaluate(() => document.activeElement?.blur()); // shortcuts are ignored while a slider has focus
await pressUndo();
check("C3 slider change undone in one step", (await cssFilter(imgEl)) === "none");
await page.getByRole("button", { name: "Go back" }).click();

// ================= Batch 4F: Image Edit (Tools, Filter dropdown + intensity, Duotone + Custom) =================
const editRegion = () => page.getByRole("region", { name: "Edit image", exact: true });
const imgState = async () => { await page.waitForTimeout(800); return page.evaluate((id) => JSON.parse(localStorage.getItem("easel:document:v1")).pages.flatMap((p) => p.elements).find((e) => e.id === id), imgId); };
const imgId = await imgEl.getAttribute("data-element-id");
const filterUrl = (loc) => loc.evaluate((n) => [...n.querySelectorAll("*")].map((x) => getComputedStyle(x).filter).find((f) => f.includes("url(")) ?? "none");
// IE1. Tools (Batch 9 layout): Enhance keeps Adjust / Blur; Auto enhance, Crop, Flip H, Flip V, Shadows live under Edit & Effects
const toolNames = async (group) => (await editRegion().getByRole("group", { name: group, exact: true }).locator("[data-tool-tile]").evaluateAll((n) => n.map((x) => x.getAttribute("data-tool-tile")))).join(",");
check("IE1 Tools: Enhance and Edit & Effects groups", (await toolNames("Enhance")) === "Adjust,Upscale,BG Remover,Magic Eraser,Pixel Eraser,Blur,Portion Blur,Auto Focus,Face Retouch" && (await toolNames("Edit & Effects")) === "Auto enhance,Crop,Flip H,Flip V,Shadows", `${await toolNames("Enhance")} | ${await toolNames("Edit & Effects")}`);
// IE2. Filter dropdown: preset, intensity drag = one step, Reset
const filterBtn = () => editRegion().getByRole("button", { name: /^Filter, current: / });
if ((await filterBtn().getAttribute("aria-expanded")) !== "true") await filterBtn().click();
await editRegion().getByRole("button", { name: "Filter Retro" }).click();
check("IE2 Filter dropdown shows the current filter", (await filterBtn().getAttribute("aria-label")) === "Filter, current: Retro");
const fiSlider = editRegion().getByRole("slider", { name: "Filter intensity" });
check("IE2 intensity slider at 100 after choosing a filter", (await fiSlider.inputValue()) === "100");
await fiSlider.fill("50");
const retroHalf = await cssFilter(imgEl);
check("IE2 intensity 50 halves the preset (sepia 0.225)", retroHalf.includes("sepia(0.225)"), retroHalf);
await page.evaluate(() => document.activeElement?.blur());
await pressUndo();
check("IE2 intensity change undone in one step (back to 100)", (await cssFilter(imgEl)).includes("sepia(0.45)") && (await imgState()).filterIntensity === 100, await cssFilter(imgEl));
await editRegion().getByRole("button", { name: "Reset filter" }).click();
check("IE2 Reset filter clears the look", (await cssFilter(imgEl)) === "none" && (await imgState()).filter === "none");
await pressUndo();
check("IE2 reset undone in one step", (await imgState()).filter === "retro");
await editRegion().getByRole("button", { name: "Reset filter" }).click();
// IE3. Duotone preset: inline SVG filter, one step
await editRegion().getByRole("button", { name: "Duotone Lagoon" }).click();
const lagoonF = await filterUrl(imgEl);
check("IE3 duotone preset renders an inline SVG filter", lagoonF.includes("easel-duo-1e3a8a-a5f3fc-100") && (await imgEl.locator("filter[data-duotone='lagoon']").count()) === 1, lagoonF);
await pressUndo();
check("IE3 duotone undone in one step", (await filterUrl(imgEl)) === "none" && !(await imgState()).duotone);
// IE4. Duotone → Custom: Highlights / Shadows pickers and intensity; each change one step
await editRegion().getByRole("button", { name: "Duotone Custom" }).click();
check("IE4 Custom view with Highlights and Shadows pickers", (await editRegion().locator("[data-duotone-custom]").count()) === 1 && (await editRegion().getByLabel("Highlights colour").count()) === 1 && (await editRegion().getByLabel("Shadows colour").count()) === 1);
await editRegion().getByLabel("Highlights colour").fill("#ff0000");
await editRegion().getByLabel("Shadows colour").fill("#0000ff");
await editRegion().getByRole("slider", { name: "Duotone intensity" }).fill("60");
await page.evaluate(() => document.activeElement?.blur());
const duo4 = (await imgState()).duotone;
check("IE4 custom duotone stored (red highlights, blue shadows, 60%)", duo4?.preset === "custom" && duo4.highlight === "#ff0000" && duo4.shadow === "#0000ff" && duo4.intensity === 60, JSON.stringify(duo4));
await pressUndo();
const duo4u = (await imgState()).duotone;
check("IE4 intensity undone in one step; colours kept", duo4u?.intensity === 100 && duo4u.highlight === "#ff0000" && duo4u.shadow === "#0000ff", JSON.stringify(duo4u));
await pressUndo();
check("IE4 shadow colour undone in one step", (await imgState()).duotone?.shadow !== "#0000ff");
await editRegion().getByRole("button", { name: "Remove duotone" }).click();
await editRegion().getByRole("button", { name: "Go back" }).click();
check("IE4 Remove duotone clears it", !(await imgState()).duotone && (await filterUrl(imgEl)) === "none");

// C4. Crop mode with 1:1 ratio
const ib = await box(imgEl);
await toolbar().getByRole("button", { name: "Crop", exact: true }).click();
check("C4 crop mode shows the crop box and hides the toolbar", (await page.getByRole("region", { name: "Crop area" }).count()) === 1 && (await toolbar().count()) === 0);
await page.getByRole("button", { name: "Aspect ratio 1:1" }).click();
await page.getByRole("button", { name: "Done", exact: true }).click();
await settle();
const cb = await box(imgEl);
check("C4 1:1 crop applied", Math.abs(cb.width - cb.height) < 2 && Math.abs(ib.width / ib.height - 2) < 0.05, `${ib.width}x${ib.height} -> ${cb.width}x${cb.height}`);
await pressUndo();
await settle();
const ub = await box(imgEl);
check("C4 crop undone in one step", Math.abs(ub.width - ib.width) < 2);
await page.keyboard.press("Escape");

// C5. Flip menu
await imgEl.click({ force: true });
await toolbar().getByRole("button", { name: "Flip", exact: true }).click();
await page.getByRole("menuitem", { name: "Flip horizontal" }).click();
check("C5 flip horizontal mirrors the image", await flipped(imgEl));
await pressUndo();
check("C5 flip undone", !(await flipped(imgEl)));
await page.keyboard.press("Escape");

// C6. Frames: insert, fill from uploads, undo, pan mode
await addFromElements("Frames", "Add Circle frame to the canvas");
const frameEl = els().last();
check("C6 circle frame inserted with clipPath", (await count()) === 2 && (await frameEl.locator("clipPath").count()) === 1 && (await frameEl.locator('[data-frame="empty"]').count()) === 1);
await openTab("Uploads");
await page.getByRole("button", { name: /photo\.svg/ }).click();
check("C6 upload fills the selected frame", (await count()) === 2 && (await frameEl.locator('[data-frame="filled"]').count()) === 1 && (await frameEl.locator("image").count()) >= 1);
await pressUndo();
check("C6 fill undone in one step", (await frameEl.locator('[data-frame="empty"]').count()) === 1);
await page.keyboard.press("Control+Shift+z");
await frameEl.dblclick({ force: true });
check("C6 double-click enters image position mode", (await page.getByRole("button", { name: "Done adjusting position" }).count()) === 1);
await page.keyboard.press("Escape");
check("C6 Esc leaves position mode", (await page.getByRole("button", { name: "Adjust position" }).count()) === 1);
await settle();
await page.screenshot({ path: join(OUT, "batch3-images.png") });

// C7. Templates drawer: search, categories, apply all pages (one step)
await page.keyboard.press("Escape");
await openTab("Templates");
await page.getByRole("searchbox", { name: "Search templates" }).fill("event");
check(
  "C7 template search filters",
  (await page.getByRole("button", { name: "Open template Luxury Event Pitch Deck" }).count()) === 1 && (await page.getByRole("button", { name: "Open template Modern Resume" }).count()) === 0,
);
await page.getByRole("searchbox", { name: "Search templates" }).fill("");
// Batch 15: 8 studio categories (Business = Modern Resume + 12 studio templates).
await page.getByRole("button", { name: "Business", exact: true }).click();
check("C7 category pill filters", (await page.getByRole("button", { name: /^Open template / }).count()) === 13 && (await page.getByRole("button", { name: "Open template Modern Resume" }).count()) === 1);
await page.getByRole("button", { name: "All", exact: true }).click();
{
  const BUILTIN = ["Luxury Event Pitch Deck", "Moodboard & Decor Concept", "Corporate Event Proposal", "Grand Opening Social Post", "Save the Date Story", "Jazz Night Poster", "Harvest Market Flyer", "Quarterly Business Review", "Modern Resume", "Classic Wedding Invitation"];
  let builtins = 0;
  for (const n of BUILTIN) builtins += await page.getByRole("button", { name: `Open template ${n}`, exact: true }).count();
  await page.getByRole("button", { name: "Open template Fixture Pitch Deck" }).waitFor({ timeout: 8000 }).catch(() => {});
  const total = await page.getByRole("button", { name: /^Open template / }).count();
  check("C7 ten built-ins + 77 studio templates listed (+ the imported ones)", builtins === 10 && total === 10 + 77 + T7.manifest.templates.length, `${builtins} built-in, ${total} total`);
}
await page.getByRole("button", { name: "Open template Luxury Event Pitch Deck" }).click();
const before = await pageTotal();
check("C7 preview shows Apply all 5 pages + page grid", (await page.getByRole("button", { name: "Apply all 5 pages" }).count()) === 1 && (await page.getByRole("button", { name: /^Apply page \d of Luxury/ }).count()) === 5);
await page.getByRole("button", { name: "Apply page 2 of Luxury Event Pitch Deck" }).click();
await page.waitForFunction((n) => /\/ (\d+)/.exec(document.body.innerText.match(/Page \d+ \/ \d+/)?.[0] ?? "")?.[1] == n + 1, before, { timeout: 10000 }).catch(() => {});
check("C7 single page inserted", (await pageTotal()) === before + 1);
await pressUndo();
await page.getByRole("button", { name: "Apply all 5 pages" }).click();
await page.getByText("Page 1 / 5").waitFor({ timeout: 10000 }).catch(() => {});
check("C7 apply all pages replaces the design", (await pageTotal()) === 5 && (await page.getByText("Page 1 / 5").count()) === 1);
await settle();
await page.screenshot({ path: join(OUT, "batch3-template.png") });
await pressUndo();
await settle();
check("C7 apply all undone in one step", (await pageTotal()) === before, `${await pageTotal()} vs ${before}`);

// ================= Batch 4: Share, Download (PNG/JPG/PDF/PPTX/JSON), Present, View-only =================
const sniff = (b) =>
  b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpg" : b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 ? "pdf" : b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 ? "zip" : "?";
const docSize = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:document:v1")).size);
await page.keyboard.press("Escape");
await page.getByRole("button", { name: /^Page 1/ }).click();
await settle();
const total = await pageTotal();
const shareDialog = () => page.getByRole("dialog", { name: "Share design" });
const dlDialog = () => page.getByRole("dialog", { name: "Download" });
async function openDownload(type) {
  if (!(await dlDialog().count())) {
    if (!(await shareDialog().count())) await page.getByRole("menuitem", { name: "Share" }).click();
    await shareDialog().getByRole("button", { name: "Download", exact: true }).click();
  }
  await dlDialog().getByRole("combobox", { name: "File type" }).click();
  await page.getByRole("option", { name: new RegExp(`^${type}\\b`) }).click();
}
let sawProgress = false;
async function runDownload() {
  const watch = dlDialog()
    .getByRole("progressbar", { name: "Export progress" })
    .waitFor({ timeout: 8000 })
    .then(() => (sawProgress = true))
    .catch(() => {});
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), dlDialog().getByRole("button", { name: "Download", exact: true }).click()]);
  await watch;
  const path = join(OUT, dl.suggestedFilename());
  await dl.saveAs(path);
  return { name: dl.suggestedFilename(), bytes: new Uint8Array(readFileSync(path)), path };
}

// D1. Share popover geometry + actions
await page.getByRole("menuitem", { name: "Share" }).click();
const sb4 = await shareDialog().boundingBox();
// Batch 5: the Google account badge sits right of Share, so the popover is right-aligned to the Share button (not the viewport).
const shareBtnBox = await page.getByRole("menuitem", { name: "Share" }).boundingBox();
check("D1 share popover opens right-aligned under Share (~440px)", sb4 && Math.abs(sb4.width - 440) < 3 && Math.abs(sb4.x + sb4.width - (shareBtnBox.x + shareBtnBox.width)) < 2 && sb4.x + sb4.width <= 1600, sb4 && `${sb4.x},${sb4.width} btn→${shareBtnBox.x + shareBtnBox.width}`);
const tileNames = await shareDialog().locator(".grid button").allInnerTexts();
check("D1 action grid: Download, Present, View-only link, PowerPoint, Backup JSON, Import JSON", tileNames.map((t) => t.trim()).join("|") === "Download|Present|View-only link|PowerPoint|Backup JSON|Import JSON", tileNames.join("|"));
await page.keyboard.press("Escape");
check("D1 Esc closes the popover", (await shareDialog().count()) === 0);

// D2. Download view + file type listbox
await page.getByRole("menuitem", { name: "Share" }).click();
await shareDialog().getByRole("button", { name: "Download", exact: true }).click();
check("D2 download view with Back + File type (PDF suggested)", (await dlDialog().getByRole("button", { name: "Back" }).count()) === 1 && (await dlDialog().getByRole("combobox", { name: "File type" }).innerText()).includes("PDF"));
await dlDialog().getByRole("combobox", { name: "File type" }).click();
const optNames = await page.getByRole("listbox", { name: "File type" }).getByRole("option").allInnerTexts();
check("D2 file types: PDF, PPTX, PNG, JPG, SVG, GIF, JSON", optNames.map((t) => t.split("\n")[0].trim()).join(",") === "PDF,PPTX,PNG,JPG,SVG,GIF,JSON", optNames.map((t) => t.split("\n")[0]).join(","));
await page.keyboard.press("Escape");
check("D2 Esc closes only the listbox", (await page.getByRole("listbox").count()) === 0 && (await dlDialog().count()) === 1);

// D3. PNG: one page, 2x, transparent
await openDownload("PNG");
await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: "2×" }).click();
await dlDialog().getByRole("switch", { name: "Transparent background" }).click();
await dlDialog().getByRole("button", { name: "Select pages" }).click();
await dlDialog().getByRole("checkbox", { name: /^All pages/ }).uncheck();
await dlDialog().getByRole("checkbox", { name: "Page 1", exact: true }).check();
check("D3 page selector summary", (await dlDialog().getByRole("button", { name: "Select pages" }).innerText()).includes("Page 1"));
await dlDialog().getByRole("button", { name: "Done" }).click();
const png1 = await runDownload();
const ihdr = new DataView(png1.bytes.buffer, png1.bytes.byteOffset);
check("D3 PNG bytes, 2x size, RGBA", sniff(png1.bytes) === "png" && ihdr.getUint32(16) === docSize.width * 2 && ihdr.getUint32(20) === docSize.height * 2 && png1.bytes[25] === 6, `${png1.name} ${ihdr.getUint32(16)}x${ihdr.getUint32(20)} type=${png1.bytes[25]}`);
const alpha0 = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let clear = 0;
  for (let i = 3; i < d.length; i += 4 * 97) if (d[i] === 0) clear++;
  return clear;
}, Buffer.from(png1.bytes).toString("base64"));
check("D3 transparent background has clear pixels", alpha0 > 100, String(alpha0));

// D4. JPG: all pages -> zip
await openDownload("JPG");
await dlDialog().getByRole("slider", { name: "Quality" }).fill("60");
await dlDialog().getByRole("button", { name: "Select pages" }).click();
await dlDialog().getByRole("checkbox", { name: /^All pages/ }).check();
await dlDialog().getByRole("button", { name: "Done" }).click();
const jz = await runDownload();
const JSZip = (await import("jszip")).default;
const jzip = await JSZip.loadAsync(jz.bytes);
const jpgs = Object.values(jzip.files).filter((f) => !f.dir);
const jpgHeads = await Promise.all(jpgs.map(async (f) => sniff(await f.async("uint8array"))));
check("D4 multi-page JPG zip with valid JPEGs", sniff(jz.bytes) === "zip" && jpgs.length === total && jpgHeads.every((h) => h === "jpg"), `${jz.name} ${jpgs.length}/${total}`);
check("D4 progress indicator shown during multi-page export", sawProgress);

// D5. PDF compressed vs high quality
const { PDFDocument } = await import("pdf-lib");
await openDownload("PDF");
await dlDialog().getByRole("radio", { name: "Compressed" }).click();
const pdfC = await runDownload();
const pdfDoc = await PDFDocument.load(pdfC.bytes);
check("D5 compressed PDF: header, all pages, px*0.75 pt", sniff(pdfC.bytes) === "pdf" && pdfDoc.getPageCount() === total && Math.round(pdfDoc.getPage(0).getWidth()) === Math.round(docSize.width * 0.75), `${pdfC.bytes.length} bytes`);
await dlDialog().getByRole("radio", { name: "High quality" }).click();
const pdfP = await runDownload();
check("D5 print PDF larger than compressed", sniff(pdfP.bytes) === "pdf" && pdfP.bytes.length > pdfC.bytes.length * 1.3, `${pdfC.bytes.length} < ${pdfP.bytes.length}`);

// D6. PPTX
await openDownload("PPTX");
const ppt = await runDownload();
const pzip = await JSZip.loadAsync(ppt.bytes);
const slides = Object.keys(pzip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
const slideXml = (await Promise.all(slides.map((n) => pzip.file(n).async("string")))).join("");
check("D6 PPTX package with one slide per page", sniff(ppt.bytes) === "zip" && !!pzip.file("ppt/presentation.xml") && slides.length === total, `${slides.length}/${total}`);
check("D6 PPTX keeps editable text boxes", (slideXml.match(/<a:t>[^<]+<\/a:t>/g) ?? []).length >= 3 && slideXml.includes("txBox=\"1\""));

// D7. JSON backup via the share grid
await dlDialog().getByRole("button", { name: "Back" }).click();
await shareDialog().getByRole("button", { name: "Backup JSON" }).click();
const js = await runDownload();
const backup = JSON.parse(Buffer.from(js.bytes).toString("utf8"));
check("D7 JSON backup is the full document", backup.schemaVersion === 1 && backup.pages.length === total && js.name.endsWith(".json"));
await page.keyboard.press("Escape");

// D8. Pixel accuracy: export vs the live 1:1 render in the viewer
await page.getByRole("menuitem", { name: "Share" }).click();
await shareDialog().getByRole("button", { name: "Copy view-only link" }).click();
const copiedUrl = await page.evaluate(() => navigator.clipboard.readText());
check("D8 view-only link copied (Drive viewer link while signed in)", /\/view\/[A-Za-z0-9_-]+$/.test(copiedUrl), copiedUrl);
await page.keyboard.press("Escape");
const vctx = await browser.newContext({ viewport: { width: docSize.width + 120, height: docSize.height + 200 }, acceptDownloads: true });
await prepareDriveView(vctx, copiedUrl);
const view = await vctx.newPage();
const verrors = [];
view.on("pageerror", (e) => verrors.push(String(e)));
// Share wrote the snapshot into the editor context's storage: copy it across.
const snap = await page.evaluate(() => localStorage.getItem("easel:preview:v1"));
await view.goto(BASE + "/view");
await view.evaluate((s) => localStorage.setItem("easel:preview:v1", s), snap);
await view.goto(copiedUrl.replace(/^https?:\/\/[^/]+/, BASE));
await view.getByText(/^Page 1 \/ \d+$/).waitFor();
check("D8 viewer has no editor chrome", (await view.getByRole("menubar").count()) === 0 && (await view.getByText("View only").count()) === 1 && (await view.getByRole("button", { name: "Download PDF" }).count()) === 1);
await view.getByRole("combobox", { name: "Zoom level" }).selectOption("1");
await view.evaluate(() => document.fonts.ready);
await view.waitForTimeout(400);
const shot = await view.getByRole("img", { name: /^Page 1/ }).screenshot();
const pngFull = (await (async () => {
  await openDownload("PNG");
  await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: "1×" }).click();
  const t = dlDialog().getByRole("switch", { name: "Transparent background" });
  if ((await t.getAttribute("aria-checked")) === "true") await t.click();
  await dlDialog().getByRole("button", { name: "Select pages" }).click();
  await dlDialog().getByRole("checkbox", { name: /^All pages/ }).uncheck();
  await dlDialog().getByRole("checkbox", { name: "Page 1", exact: true }).check();
  await dlDialog().getByRole("button", { name: "Done" }).click();
  return runDownload();
})()).bytes;
await page.keyboard.press("Escape");
const diff = await view.evaluate(
  async ([a, b]) => {
    const load = async (s) => {
      const i = new Image();
      i.src = `data:image/png;base64,${s}`;
      await i.decode();
      return i;
    };
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const w = Math.min(ia.width, ib.width);
    const h = Math.min(ia.height, ib.height);
    const px = (img) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const da = px(ia);
    const db = px(ib);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < da.length; i += 4 * 13) {
      sum += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
      n += 3;
    }
    return { mean: sum / n, w, h, wa: ia.width, wb: ib.width };
  },
  [Buffer.from(shot).toString("base64"), Buffer.from(pngFull).toString("base64")],
);
check("D8 exported PNG matches the on-screen render (mean diff < 4/255)", diff.mean < 4 && Math.abs(diff.wa - diff.wb) <= 1, JSON.stringify(diff));

// D9. Viewer navigation + Download PDF
await view.getByRole("button", { name: "Next page" }).click();
check("D9 viewer page switcher", (await view.getByText(`Page 2 / ${total}`).count()) === 1 && (await view.getByRole("list", { name: "Page thumbnails" }).getByRole("button").count()) === total);
await view.keyboard.press("ArrowLeft");
check("D9 viewer keyboard navigation", (await view.getByText(`Page 1 / ${total}`).count()) === 1);
const [vdl] = await Promise.all([view.waitForEvent("download", { timeout: 120000 }), view.getByRole("button", { name: "Download PDF" }).click()]);
const vpdf = join(OUT, "viewer-" + vdl.suggestedFilename());
await vdl.saveAs(vpdf);
check("D9 viewer Download PDF", sniff(new Uint8Array(readFileSync(vpdf))) === "pdf");
await view.screenshot({ path: join(OUT, "batch4-view.png") });
check("D9 viewer without errors", verrors.length === 0, verrors.join(" | "));
const empty = await (await browser.newContext()).newPage();
await empty.goto(BASE + "/view?preview=1");
// (Next.js also renders an empty role="alert" route announcer, so match by text.)
const friendly = empty.getByRole("alert").filter({ hasText: "No shared preview" });
await friendly.waitFor({ timeout: 10000 }).catch(() => {});
check("D9 missing preview shows a friendly error", (await friendly.count()) === 1 && (await empty.getByRole("heading", { name: "This design can’t be shown" }).count()) === 1);
await vctx.close();

// D10. Present split menu + full-screen controls
await page.getByRole("menuitem", { name: "All present modes" }).click();
const modeNames = await page.getByRole("menu", { name: "Present modes" }).getByRole("menuitem").allInnerTexts();
check("D10 present modes menu: Full screen, Presenter view, Client view", modeNames.map((t) => t.split("\n")[0]).join(",") === "Full screen,Presenter view,Client view", modeNames.join(","));
await page.getByRole("menuitem", { name: /^Full screen/ }).click();
const pres = page.getByRole("dialog", { name: "Presentation" });
await pres.waitFor();
const counter = () => pres.getByLabel("Slide counter").innerText();
await page.keyboard.press(" ");
const c2 = await counter();
await page.keyboard.press("ArrowLeft");
const c1 = await counter();
await page.keyboard.press("End");
const cEnd = await counter();
check("D10 Space / ArrowLeft / End navigate", c2.startsWith("2 /") && c1.startsWith("1 /") && cEnd === `${total} / ${total}`, `${c2} ${c1} ${cEnd}`);
await page.mouse.move(400, 400);
const visible = (await pres.getByRole("toolbar", { name: "Presentation controls" }).getAttribute("data-idle")) === "false";
await page.waitForTimeout(3000);
const hidden = (await pres.getByRole("toolbar", { name: "Presentation controls" }).getAttribute("data-idle")) === "true";
await page.mouse.move(500, 500);
check("D10 hover controls show on move and fade when idle", visible && hidden && (await pres.getByRole("toolbar", { name: "Presentation controls" }).getAttribute("data-idle")) === "false");
await pres.getByRole("button", { name: "Previous slide" }).click();
check("D10 on-screen previous button", (await counter()).startsWith(`${total - 1} /`));
await page.keyboard.press("Escape");
check("D10 Esc exits the presentation", (await pres.count()) === 0);
await page.screenshot({ path: join(OUT, "batch4-editor.png") });

// ================= Batch 4A: rulers/guides, resize, shadows, copy style, comments, notes, timer, grid =================
const savedDoc = async () => {
  await page.waitForTimeout(800);
  return page.evaluate(() => JSON.parse(localStorage.getItem("easel:document:v1")));
};
page.once("dialog", (d) => d.accept().catch(() => {})); // an earlier once-handler may also be pending
await page.getByRole("menuitem", { name: "File" }).click();
// Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
await page.getByRole("menuitem", { name: "Create new design" }).hover();
await page.getByRole("menuitem", { name: /^Presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();

// E1. Rulers (Shift+R), File > Rulers and guides submenu, unit switch
await page.locator("#canvas").click({ position: { x: 5, y: 300 } });
await page.keyboard.press("Shift+R");
check("E1 Shift+R shows rulers", (await page.locator('[data-ruler="x"]').count()) === 1 && (await page.locator('[data-ruler="y"]').count()) === 1);
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: "Rulers and guides" }).hover();
const rgItems = await page.getByRole("menu", { name: "Rulers and guides" }).locator('[role^="menuitem"]').allInnerTexts();
const rulerCb = page.getByRole("menuitemcheckbox", { name: /^Show rulers/ });
// Batch 34: Show rulers / Show guides / Add guides / Show margins / Show print bleed / Lock guides / Clear guides.
check("E1 submenu: Show rulers (checked, Shift+R) / Show guides / Add guides / Show margins / Show print bleed / Lock guides / Clear guides",
  rgItems.length === 7 && (await rulerCb.getAttribute("aria-checked")) === "true" && rgItems[0].includes("Shift+R") && /Show guides/.test(rgItems[1]) && /Add guides/.test(rgItems[2]) && /Show margins/.test(rgItems[3]) && /Show print bleed/.test(rgItems[4]) && /Lock guides/.test(rgItems[5]) && /Clear guides/.test(rgItems[6]), rgItems.join(" | "));
await page.getByRole("menuitemcheckbox", { name: "Show margins" }).click();
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: "Rulers and guides" }).hover();
await page.getByRole("menuitemcheckbox", { name: "Show print bleed" }).click();
check("E1 margins and bleed overlays", (await page.locator('[data-overlay="margins"]').count()) === 1 && (await page.locator('[data-overlay="bleed"]').count()) === 1);
await page.getByRole("button", { name: /^Ruler units: px/ }).click();
check("E1 ruler unit cycles px -> in", (await page.getByRole("button", { name: /^Ruler units: in/ }).count()) === 1);
await page.getByRole("button", { name: /^Ruler units: in/ }).click();
await page.getByRole("button", { name: /^Ruler units: mm/ }).click();
await page.getByRole("button", { name: /^Ruler units: cm/ }).click();

// E2. Drag a guide out of the ruler; double-click deletes; drag off page deletes; each one undo step
const pageBox = await page.locator("[data-painting], [data-stage-page]").first().boundingBox().catch(() => null);
const hr = await page.locator('[data-ruler="x"]').boundingBox();
const canvasBox = await page.locator("#canvas").boundingBox();
const midX = canvasBox.x + canvasBox.width / 2;
await page.mouse.move(midX, hr.y + 10);
await page.mouse.down();
await page.mouse.move(midX, hr.y + 120, { steps: 6 });
await page.mouse.move(midX, hr.y + 200, { steps: 6 });
await page.mouse.up();
check("E2 dragging from the top ruler creates a horizontal guide", (await page.locator('[data-guide="y"]').count()) === 1, String(pageBox));
const g1 = (await savedDoc()).pages[0].guides;
check("E2 guide stored on the page", g1.length === 1 && g1[0].axis === "y" && g1[0].pos > 0, JSON.stringify(g1));
await page.locator('[data-guide="y"]').dblclick();
check("E2 double-click deletes the guide", (await page.locator('[data-guide="y"]').count()) === 0);
await pressUndo();
check("E2 undo restores it (one step)", (await page.locator('[data-guide="y"]').count()) === 1);
const gb = await page.locator('[data-guide="y"]').boundingBox();
await page.mouse.move(midX, gb.y + gb.height / 2);
await page.mouse.down();
await page.mouse.move(midX, hr.y + 5, { steps: 8 });
await page.mouse.up();
check("E2 dragging a guide off the page deletes it", (await page.locator('[data-guide="y"]').count()) === 0);
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: "Rulers and guides" }).hover();
await page.getByRole("menuitem", { name: "Add guides…" }).click();
const gd = page.getByRole("dialog", { name: "Add guides" });
await gd.getByRole("button", { name: "3 columns" }).click();
await gd.getByRole("button", { name: "Add guides" }).click();
check("E2 Add guides: 3 columns -> 2 vertical guides", (await page.locator('[data-guide="x"]').count()) === 2);
await pressUndo();
check("E2 Add guides undone in one step", (await page.locator('[data-guide="x"]').count()) === 0);

// E3. Resize popover: preset + custom, each one undo step, content scaled
const openElements = async () => {
  const tab = page.getByRole("tab", { name: "Elements" });
  if ((await tab.getAttribute("aria-selected")) !== "true" || (await page.getByRole("tabpanel").count()) === 0) await tab.click();
};
await openElements();
await addFromElements("Shapes", "Add Square graphic to the canvas");
const before3 = (await savedDoc()).pages[0].elements[0];
await page.getByRole("menuitem", { name: "Resize" }).click();
const rz = page.getByRole("region", { name: "Resize options" });
check("E3 Resize options popover with search + presets", (await rz.getByRole("searchbox", { name: "Search resize options" }).count()) === 1 && (await rz.getByRole("button", { name: /Instagram Post/ }).count()) === 1);
await rz.getByRole("searchbox").fill("story");
check("E3 search filters presets", (await rz.getByRole("list", { name: "Resize presets" }).getByRole("button").count()) === 2);
await rz.getByRole("searchbox").fill("");
await rz.getByRole("button", { name: /Instagram Post/ }).click();
const d3 = await savedDoc();
const after3 = d3.pages[0].elements[0];
check("E3 preset resizes to 1080x1080 and scales content", d3.size.width === 1080 && d3.size.height === 1080 && Math.abs(after3.width - before3.width * (1080 / 1920)) < 0.5, `${JSON.stringify(d3.size)} w ${before3.width}->${after3.width}`);
await pressUndo();
check("E3 resize undone in one step", (await savedDoc()).size.width === 1920);
await page.getByRole("menuitem", { name: "Resize" }).click();
await rz.getByRole("button", { name: /^Custom size/ }).click();
await rz.getByRole("spinbutton", { name: "Width" }).fill("1000");
await rz.getByRole("spinbutton", { name: "Height" }).fill("500");
check("E3 custom size: units, lock and orientation controls", (await rz.getByRole("combobox", { name: "Units" }).count()) === 1 && (await rz.getByRole("button", { name: "Lock the aspect ratio" }).count()) === 1 && (await rz.getByRole("group", { name: "Orientation" }).getByRole("button").count()) === 3);
await rz.getByRole("button", { name: "Resize", exact: true }).click();
const d3b = await savedDoc();
check("E3 custom resize 1000x500", d3b.size.width === 1000 && d3b.size.height === 500, JSON.stringify(d3b.size));
await pressUndo();
await page.getByRole("button", { name: "Fit to screen" }).click();

// E4. Shadows (Drop) on canvas
await els().first().click();
await page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: "Shadows" }).click();
const shp = page.getByRole("group", { name: "Shadow effects" });
check("E4 Shadows panel tiles", (await shp.getByRole("button").count()) === 5);
await shp.getByRole("button", { name: "Drop" }).click();
check("E4 drop shadow rendered on canvas", (await els().first().locator('[data-shadow="drop"]').count()) === 1 && /drop-shadow/.test(await els().first().locator('[data-shadow="drop"]').evaluate((n) => n.style.filter)));
check("E4 Drop controls: Blur amount, Angle, Distance, Intensity, Colour",
  (await page.getByRole("slider", { name: "Blur amount" }).count()) === 1 && (await page.getByRole("slider", { name: "Angle" }).count()) === 1 && (await page.getByRole("slider", { name: "Distance" }).count()) === 1 && (await page.getByRole("slider", { name: "Intensity" }).count()) === 1 && (await page.getByLabel("Shadow colour").count()) === 1);
await page.getByRole("slider", { name: "Distance" }).fill("100");
await page.getByRole("slider", { name: "Intensity" }).fill("100");
await shp.getByRole("button", { name: "Outline" }).click();
check("E4 outline swaps the effect", (await els().first().locator('[data-shadow="outline"]').count()) === 1 && (await page.getByRole("slider", { name: "Size" }).count()) === 1);
await pressUndo();
check("E4 undo returns to Drop", (await els().first().locator('[data-shadow="drop"]').count()) === 1);

// E5. Shadow in exported PNG (pixel check) with margins/bleed/guides visible on canvas
const sd = await savedDoc();
const sel = sd.pages[0].elements[0];
const pngShadow = (await (async () => {
  await openDownload("PNG");
  await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: "1×" }).click();
  const t = dlDialog().getByRole("switch", { name: "Transparent background" });
  if ((await t.getAttribute("aria-checked")) === "true") await t.click();
  return runDownload();
})()).bytes;
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");
const px = await page.evaluate(
  async ([b64, pts]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${b64}`;
    await i.decode();
    const c = document.createElement("canvas");
    c.width = i.width;
    c.height = i.height;
    const x = c.getContext("2d");
    x.drawImage(i, 0, 0);
    return { w: i.width, v: pts.map(([px, py]) => Array.from(x.getImageData(Math.round(px), Math.round(py), 1, 1).data).slice(0, 3)) };
  },
  [Buffer.from(pngShadow).toString("base64"), [[sel.x + sel.width + 6, sel.y + sel.height + 6], [sel.x - 6, sel.y - 6], [41, 300]]],
);
const lum = (c) => (c[0] + c[1] + c[2]) / 3;
check("E5 drop shadow present in exported PNG (down-right darker than up-left)", px.w === 1920 && lum(px.v[0]) < 200 && lum(px.v[1]) > 245, JSON.stringify(px));
check("E5 margins/bleed overlays excluded from export", lum(px.v[2]) > 245, JSON.stringify(px.v[2]));

// E6. Copy style (format painter)
await els().first().click();
await page.keyboard.press("Control+d");
await settle();
for (let k = 0; k < 40; k++) await page.keyboard.press("Shift+ArrowRight");
const ids6 = await els().evaluateAll((n) => n.map((x) => x.dataset.elementId));
const target6 = els().nth(ids6.length - 1);
await target6.click();
await page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: "Shadows" }).click();
await page.getByRole("group", { name: "Shadow effects" }).getByRole("button", { name: "None" }).click();
await page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: "Shadows" }).click();
check("E6 second element has no shadow", (await target6.locator("[data-shadow]").count()) === 0);
await els().first().click();
await page.getByRole("button", { name: "Copy style" }).click();
check("E6 Style button pressed + status chip", (await page.getByRole("button", { name: "Copy style" }).getAttribute("aria-pressed")) === "true" && (await page.getByRole("status").filter({ hasText: "paste its style" }).count()) === 1);
await target6.click();
check("E6 next click pastes the style (shadow + fill) and disarms", (await target6.locator('[data-shadow="drop"]').count()) === 1 && (await page.getByRole("status").filter({ hasText: "paste its style" }).count()) === 0);
await pressUndo();
check("E6 paste undone in one step", (await target6.locator("[data-shadow]").count()) === 0);
await els().first().click();
await page.keyboard.press("Control+Alt+c");
check("E6 Ctrl+Alt+C arms", (await page.getByRole("status").filter({ hasText: "paste its style" }).count()) === 1);
await page.keyboard.press("Escape");
check("E6 Esc cancels", (await page.getByRole("status").filter({ hasText: "paste its style" }).count()) === 0);

// E7. Comments: add, marker, reply, resolve, delete
await els().first().click();
await page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: "Comment" }).click();
const cc = page.getByRole("region", { name: "Comments" });
await cc.getByRole("textbox", { name: "Comment" }).fill("Please <b>check</b> the colour");
await cc.getByRole("button", { name: "Comment", exact: true }).click();
check("E7 thread created as plain text + marker", (await cc.getByText("Please <b>check</b> the colour").count()) === 1 && (await page.locator("[data-comment-marker]").count()) === 1 && (await cc.locator("b").count()) === 0);
check("E7 thread nav 1 / 1 and Submit reply disabled when empty", (await cc.getByText("1 / 1").count()) === 1 && (await cc.getByRole("button", { name: "Submit reply" }).isDisabled()));
await cc.getByRole("textbox", { name: "Reply" }).fill("Fixed");
await cc.getByRole("button", { name: "Submit reply" }).click();
check("E7 reply added", (await cc.getByRole("list", { name: "Replies" }).getByText("Fixed").count()) === 1);
const d7 = await savedDoc();
check("E7 comments stored in the document", d7.pages[0].comments.length === 1 && d7.pages[0].comments[0].replies.length === 1 && d7.pages[0].comments[0].elementId === sel.id, JSON.stringify(d7.pages[0].comments).slice(0, 200));
check("E7 top bar badge counts open threads", (await page.getByRole("menuitem", { name: "View all comments" }).innerText()).includes("1"));
await cc.getByRole("button", { name: "Resolve" }).click();
check("E7 resolve closes the card and hides the marker", (await cc.count()) === 0 && (await page.locator("[data-comment-marker]").count()) === 0);
await pressUndo();
check("E7 resolve undone in one step", (await page.locator("[data-comment-marker]").count()) === 1);
await page.locator("[data-comment-marker]").click();
await cc.getByRole("button", { name: "Delete thread" }).click();
check("E7 delete thread", (await page.locator("[data-comment-marker]").count()) === 0 && (await savedDoc()).pages[0].comments.length === 0);
await els().first().click();
await page.keyboard.press("Control+Alt+n");
check("E7 Ctrl+Alt+N opens the composer", (await cc.getByRole("textbox", { name: "Comment" }).count()) === 1);
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");

// E8. Notes drawer + Present notes (N)
await page.getByRole("button", { name: "Notes", exact: true }).click();
await page.getByRole("textbox", { name: "Notes" }).fill("Welcome everyone to the quarterly review");
check("E8 notes panel: page time + character count", (await page.getByText("40 out of 5,000 characters used").count()) === 1 && (await page.getByText(/^Page time: \d+s$/).count()) === 1);
check("E8 Download notes enabled", !(await page.getByRole("button", { name: "Download notes" }).isDisabled()));
check("E8 notes stored on the page", (await savedDoc()).pages[0].notes === "Welcome everyone to the quarterly review");
await page.getByRole("button", { name: "Notes", exact: true }).click();
await page.getByRole("menuitem", { name: "Present", exact: true }).click();
const pres8 = page.getByRole("dialog", { name: "Presentation" });
await pres8.waitFor();
await page.keyboard.press("n");
check("E8 N shows speaker notes in Present", (await pres8.getByRole("complementary", { name: "Speaker notes" }).getByText("Welcome everyone").count()) === 1);
await page.keyboard.press("Escape");

// E9. Timer
await page.getByRole("button", { name: "Show timer" }).click();
const tm = page.getByRole("region", { name: "Timer" });
check("E9 timer shows 05:00 with +/- 1 min", (await tm.getByRole("textbox", { name: "Edit minutes" }).inputValue()) === "05" && (await tm.getByRole("textbox", { name: "Edit seconds" }).inputValue()) === "00" && (await tm.getByRole("button", { name: "Add 1 minute" }).count()) === 1);
await tm.getByRole("button", { name: "Start timer" }).click();
await page.waitForTimeout(1600);
const running = await tm.getByRole("textbox", { name: "Edit seconds" }).inputValue();
await tm.getByRole("button", { name: "Pause timer" }).click();
check("E9 countdown runs and pauses", running !== "00" && (await tm.getByRole("button", { name: "Start timer" }).count()) === 1, running);
await tm.getByRole("button", { name: "Reset timer" }).click();
check("E9 reset returns to 05:00", (await tm.getByRole("textbox", { name: "Edit minutes" }).inputValue()) === "05" && (await tm.getByRole("textbox", { name: "Edit seconds" }).inputValue()) === "00");
await tm.getByRole("button", { name: "Hide timer" }).click();

// E10. Grid view: add / duplicate / delete / reorder / Esc
await page.getByRole("button", { name: "Grid view" }).click();
const gv = page.getByRole("region", { name: "Grid view" });
const tiles = () => gv.locator("[data-grid-tile]");
check("E10 grid view replaces the canvas", (await gv.count()) === 1 && (await page.locator('[data-ruler="x"]').count()) === 0 && (await tiles().count()) === 1);
await gv.getByRole("button", { name: "Add page", exact: true }).click();
await gv.getByRole("button", { name: "Duplicate page" }).click();
check("E10 add + duplicate", (await tiles().count()) === 3);
await gv.getByRole("button", { name: "Delete page" }).click();
check("E10 delete", (await tiles().count()) === 2);
const order0 = (await savedDoc()).pages.map((p) => p.id);
await tiles().nth(1).dragTo(tiles().nth(0), { targetPosition: { x: 10, y: 40 } });
const order1 = (await savedDoc()).pages.map((p) => p.id);
check("E10 drag reorders pages", order1[0] === order0[1] && order1[1] === order0[0], `${order0} -> ${order1}`);
await pressUndo();
check("E10 reorder undone in one step", (await savedDoc()).pages.map((p) => p.id).join() === order0.join());
await page.keyboard.press("Escape");
check("E10 Esc closes grid view", (await gv.count()) === 0 && (await page.locator('[data-ruler="x"]').count()) === 1);

// E11. View prefs persist across reload
await page.waitForTimeout(800);
await reloadSignedIn(page);
await page.getByRole("banner").waitFor();
check("E11 rulers/margins persist after reload", (await page.locator('[data-ruler="x"]').count()) === 1 && (await page.locator('[data-overlay="margins"]').count()) === 1);
await page.screenshot({ path: join(OUT, "batch4a-editor.png") });
await page.keyboard.press("Shift+R");

// ================= Batch 4B: tables, photo grids, charts =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
// Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
await page.getByRole("menuitem", { name: "Create new design" }).hover();
await page.getByRole("menuitem", { name: /^Presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
// Batch 6R: Tables, Grids and Charts are drill-downs (the landing view is the 3 x 3 grid only).
const openElements4b = async (cat = "Tables") => {
  await page.getByRole("tab", { name: "Elements" }).click();
  if (!(await page.getByRole("tabpanel", { name: "Elements" }).count())) await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByRole("region", { name: "Browse categories" }).waitFor();
  await openElementCategory(cat);
};
await openElements4b("Tables");

// F1. Elements: Tables / Charts / Grids drill-downs
await page.locator('[data-drilldown="tables"] [data-module-section^="tables:"]').first().waitFor({ timeout: 10000 }); // B10: lazy catalogue
const f1t = await page.locator('[data-drilldown="tables"] [data-table]').count();
const f1ts = await page.locator('[data-drilldown="tables"] [data-module-section^="tables:"]').count();
await openElementCategory("Charts");
const f1c = await page.locator('[data-drilldown="charts"]').getByRole("region", { name: / charts$/ }).count();
await openElementCategory("Grids");
await page.locator('[data-drilldown="grids"] [data-pack-section]').first().waitFor({ timeout: 10000 }); // B11: lazy layout pack
const f1g = await page.locator('[data-drilldown="grids"]').getByRole("button", { name: /^Grid, \d+ cells?$/ }).count();
const f1gs = await page.locator('[data-drilldown="grids"] [data-pack-section]').count();
// Batch 10: Tables is a real catalogue (29 presets in 5 chip sections, up to 6 tiles each on its home).
// Batch 11: Grids home = 6 chip sections (up to 6 layouts each, 78 layouts in all).
check("F1 Elements drill-downs: ≥ 24 tables in 5 sections, grids in 6 sections, 8 chart categories", f1t >= 24 && f1ts === 5 && f1g >= 24 && f1gs === 6 && f1c === 8, `${f1t}/${f1ts},${f1g}/${f1gs},${f1c}`);

// F2. Grid: insert fills the page; click-to-assign and drop into slots; spacing; pan mode
await page.locator('[data-layout="2-cols"]').click();
const gridEl = page.locator("[data-element-id]").filter({ has: page.locator("[data-slot]") });
check("F2 grid inserted with 2 empty slots", (await gridEl.count()) === 1 && (await gridEl.locator('[data-slot-state="empty"]').count()) === 2);
const redPath = join(OUT, "red.png");
writeFileSync(redPath, Buffer.from((await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 64; c.height = 48; const x = c.getContext("2d"); x.fillStyle = "#ff0000"; x.fillRect(0, 0, 64, 48); return c.toDataURL("image/png"); })).split(",")[1], "base64"));
await page.getByRole("tab", { name: "Uploads" }).click();
await page.locator('input[type="file"]').setInputFiles(redPath);
const redBtn = page.getByRole("button", { name: /red\.png/ }).first();
await redBtn.waitFor();
await redBtn.click();
check("F2 click-to-add fills the first empty slot", (await gridEl.locator('[data-slot="0"][data-slot-state="filled"]').count()) === 1);
const steps0 = (await savedDoc()).pages[0].elements.length;
await redBtn.dragTo(gridEl.locator('[data-slot="1"]'));
await settle();
check("F2 drop onto a slot fills it (no new element)", (await gridEl.locator('[data-slot-state="filled"]').count()) === 2 && (await savedDoc()).pages[0].elements.length === steps0);
await gridEl.locator('[data-slot="0"]').click();
await page.getByRole("button", { name: /^Spacing, / }).click();
await page.getByRole("spinbutton", { name: "Grid spacing" }).fill("30");
const gdoc = (await savedDoc()).pages[0].elements.find((e) => e.type === "grid");
check("F2 grid spacing = 30, page-filling layout", gdoc?.gap === 30 && gdoc.width === docSize.width && gdoc.height === docSize.height, `gap ${gdoc?.gap}`);
await page.keyboard.press("Escape");
await gridEl.locator('[data-slot="0"]').dblclick();
check("F2 double-click a filled slot enters pan/zoom", (await page.getByRole("slider", { name: "Image zoom" }).count()) === 1);
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");

// F3. Table: insert, double-click edit, Tab moves, merge, add row, undo
await openElements4b();
await page.getByRole("button", { name: "Add 3 columns × 4 rows to the canvas" }).click();
const tbl = page.locator("[data-element-id]").filter({ has: page.getByRole("table") });
check("F3 table inserted (3 × 4 cells)", (await tbl.count()) === 1 && (await tbl.locator("[data-cell]").count()) === 12);
await tbl.locator('[data-cell="1,0"]').dblclick();
await page.locator("[data-cell-editor]").waitFor();
await page.keyboard.type("Alpha");
await page.keyboard.press("Tab");
await page.keyboard.type("Beta");
await page.keyboard.press("Escape");
const tdoc = () => savedDoc().then((d) => d.pages[0].elements.find((e) => e.type === "table"));
let t3 = await tdoc();
check("F3 cell edit + Tab to next cell", t3.cells[1][0].text === "Alpha" && t3.cells[1][1].text === "Beta", `${t3.cells[1][0].text}|${t3.cells[1][1].text}`);
await tbl.locator('[data-cell="0,0"]').click();
await tbl.locator('[data-cell="0,1"]').click({ modifiers: ["Shift"] });
await page.getByRole("menuitem", { name: "Table options" }).click();
await page.getByRole("menuitem", { name: "Merge cells", exact: true }).click();
t3 = await tdoc();
check("F3 merge cells", t3.merges.length === 1 && t3.merges[0].cs === 2 && (await tbl.locator("[data-cell]").count()) === 11);
await page.getByRole("menuitem", { name: "Table options" }).click();
await page.getByRole("menuitem", { name: "Add row below" }).click();
check("F3 add row", (await tdoc()).cells.length === 5);
await pressUndo();
t3 = await tdoc();
check("F3 undo removes the row in one step (merge kept)", t3.cells.length === 4 && t3.merges.length === 1);

// F4. Border popover: scope + pattern + weight
await page.getByRole("button", { name: "Border", exact: true }).click();
const bpop = page.getByRole("dialog", { name: "Border" });
check("F4 border popover: 9 scopes, 5 patterns, weight 0-10", (await bpop.getByRole("radiogroup", { name: "Border scope" }).getByRole("radio").count()) === 9 && (await bpop.getByRole("radiogroup", { name: "Border style" }).getByRole("radio").count()) === 5 && (await bpop.getByRole("slider", { name: "Border weight" }).getAttribute("max")) === "10");
await bpop.getByRole("radio", { name: "Outer borders" }).click();
await bpop.getByRole("radio", { name: "Long dashes" }).click();
await bpop.getByRole("spinbutton", { name: "Border weight" }).fill("6");
t3 = await tdoc();
check("F4 outer borders dashed, 6 px; inner unchanged", t3.borders.top.style === "long-dash" && t3.borders.left.width === 6 && t3.borders.innerH.style === "solid", JSON.stringify(t3.borders.top));
// Close via the trigger: number fields stop key propagation, so Esc stays in the field.
await page.getByRole("button", { name: "Border", exact: true }).click();
check("F4 popover closes; focus leaves the field", (await bpop.count()) === 0 && (await page.evaluate(() => document.activeElement?.tagName)) !== "INPUT");

// F5. Drag a column line (one undo step)
const handle5 = tbl.locator('[data-track-handle="col"]').first();
const hb5 = await handle5.boundingBox();
const before5 = (await tdoc()).colWidths[0];
await page.mouse.move(hb5.x + hb5.width / 2, hb5.y + 30);
await page.mouse.down();
await page.mouse.move(hb5.x + hb5.width / 2 + 40, hb5.y + 30, { steps: 6 });
await page.mouse.up();
const after5 = (await tdoc()).colWidths[0];
await pressUndo();
const undone5 = (await tdoc()).colWidths[0];
check("F5 column resize by dragging; undone in one step", after5 > before5 + 0.02 && Math.abs(undone5 - before5) < 1e-9, `${before5.toFixed(3)} -> ${after5.toFixed(3)} -> ${undone5.toFixed(3)}`);
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");

// F6. Chart: insert, edit data, switch type, paste CSV, settings
await openElements4b("Charts");
await page.locator('[data-drilldown="charts"] [data-chart-preset="bar"]').first().click();
check("F6 bar chart inserted as SVG", (await page.locator('[data-element-id] [data-chart="bar"]').count()) === 1);
await page.getByRole("button", { name: "Edit chart" }).click();
const cpanel = page.getByRole("region", { name: "Chart" });
await cpanel.getByRole("textbox", { name: "Sales, Number of employees" }).fill("120");
const cdoc = () => savedDoc().then((d) => d.pages[0].elements.find((e) => e.type === "chart"));
check("F6 Data tab edits a value", (await cdoc()).data.rows[0].values[0] === 120);
await cpanel.getByRole("combobox", { name: "Select chart type" }).selectOption("donut");
check("F6 type switcher -> donut", (await page.locator('[data-element-id] [data-chart="donut"]').count()) === 1 && (await page.locator('[data-element-id] [data-chart="bar"]').count()) === 0);
await cpanel.getByRole("button", { name: "Paste CSV/TSV" }).click();
await cpanel.getByRole("textbox", { name: "Paste CSV or TSV data" }).fill("Fruit,Sold\nApples,30\nPears,20\nPlums,10");
await cpanel.getByRole("button", { name: "Import pasted data" }).click();
let c6 = await cdoc();
check("F6 CSV import replaces data", c6.data.rows.length === 3 && c6.data.labelHeader === "Fruit" && c6.data.rows[2].values[0] === 10);
await cpanel.getByRole("tab", { name: "Settings" }).click();
await cpanel.getByRole("switch", { name: "Legend" }).check();
c6 = await cdoc();
check("F6 Settings: legend on", c6.legend === true);
await page.keyboard.press("Escape");

// F7. Exports: PNG pixels (grid slot, table border, donut), PPTX native table
await openDownload("PNG");
await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: "1×" }).click();
const t7 = dlDialog().getByRole("switch", { name: "Transparent background" });
if ((await t7.getAttribute("aria-checked")) === "true") await t7.click();
const png7 = await runDownload();
const doc7 = await savedDoc();
const tb7 = doc7.pages[0].elements.find((e) => e.type === "table");
const ch7 = doc7.pages[0].elements.find((e) => e.type === "chart");
const px7 = await page.evaluate(
  async ([b64, size, tb, ch]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${b64}`;
    await i.decode();
    const c = document.createElement("canvas");
    c.width = i.width;
    c.height = i.height;
    const x = c.getContext("2d");
    x.drawImage(i, 0, 0);
    const k = i.width / size.width;
    const at = (px, py) => Array.from(x.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data);
    let blue = 0;
    const d = x.getImageData(Math.round(ch.x * k), Math.round(ch.y * k), Math.round(ch.width * k), Math.round(ch.height * k)).data;
    for (let j = 0; j < d.length; j += 4) if (d[j + 2] > 200 && d[j] < 120) blue++;
    // Table edge pixels that are dark (#111827), not chart blue: scan the left border.
    let dark = 0;
    for (let yy = tb.y; yy < tb.y + tb.height; yy += 2) {
      const [r, g, b] = at(tb.x, yy);
      if (r < 90 && g < 90 && b < 90) dark++;
    }
    return { slot: at(size.width / 4, size.height / 2), dark, blue, w: i.width };
  },
  [Buffer.from(png7.bytes).toString("base64"), docSize, tb7, ch7],
);
check("F7 PNG: grid slot image, table border and donut slices render", px7.slot[0] > 200 && px7.slot[1] < 60 && px7.dark > 10 && px7.blue > 500, JSON.stringify(px7));
await openDownload("PPTX");
const ppt7 = await runDownload();
const pz7 = await JSZip.loadAsync(ppt7.bytes);
const sx7 = await pz7.file("ppt/slides/slide1.xml").async("string");
check("F7 PPTX: native table (merged span, cell text) + grid/chart pictures", sx7.includes("<a:tbl>") && /gridSpan="2"/.test(sx7) && sx7.includes(">Alpha<") && (sx7.match(/<p:pic>/g) ?? []).length >= 2);
await page.keyboard.press("Escape");

// F8. Present + view-only render all three
await page.getByRole("menuitem", { name: "Present", exact: true }).click();
const pres8b = page.getByRole("dialog", { name: "Presentation" });
await pres8b.waitFor();
check("F8 Present renders table, grid and chart", (await pres8b.getByRole("table").count()) === 1 && (await pres8b.locator('[data-slot-state="filled"]').count()) === 2 && (await pres8b.locator('[data-chart="donut"]').count()) === 1);
await page.keyboard.press("Escape");
await page.getByRole("menuitem", { name: "Share" }).click();
await shareDialog().getByRole("button", { name: "Copy view-only link" }).click();
const vurl = await page.evaluate(() => navigator.clipboard.readText());
await page.keyboard.press("Escape");
const snap8 = await page.evaluate(() => localStorage.getItem("easel:preview:v1"));
const vctx8 = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
await prepareDriveView(vctx8, vurl);
const v8 = await vctx8.newPage();
await v8.goto(BASE + "/view");
await v8.evaluate((s) => localStorage.setItem("easel:preview:v1", s), snap8);
await v8.goto(vurl.replace(/^https?:\/\/[^/]+/, BASE));
await v8.getByText(/^Page 1 \/ \d+$/).waitFor();
// The counter can paint before the page body: wait for the content, not a fixed moment.
await v8.waitForFunction(() => document.querySelectorAll("table").length === 1 && document.querySelectorAll('[data-slot-state="filled"]').length === 2, null, { timeout: 10000 }).catch(() => {});
const v8c = [await v8.getByRole("table").count(), await v8.locator('[data-slot-state="filled"]').count(), await v8.locator('[data-chart="donut"]').count(), await v8.locator("[data-track-handle]").count()];
check("F8 view-only renders table, grid and chart (no editing affordances)", v8c.join() === "1,2,1,0", v8c.join());
await vctx8.close();
await page.screenshot({ path: join(OUT, "batch4b-editor.png") });

// ================= Batch 4B-2: chart library, themes, type switching =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
// Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
await page.getByRole("menuitem", { name: "Create new design" }).hover();
await page.getByRole("menuitem", { name: /^Presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
await openElements4b("Charts");
const lib = page.getByRole("tabpanel");
await lib.getByRole("heading", { name: "Charts", exact: true }).waitFor();
const catNames = ["Bar charts", "Line charts", "Pie and donut charts", "Area charts", "Scatter and dot charts", "Hierarchy charts", "Infographic charts", "Other charts"];
const catCounts = [];
for (const n of catNames) catCounts.push(await lib.getByRole("region", { name: n }).locator("[data-chart-preset]").count());
check("G1 Charts library: back, search, Start with data, 8 categories", (await lib.getByRole("button", { name: "Back to all elements" }).count()) === 1 && (await lib.getByRole("searchbox", { name: "Search charts" }).or(lib.getByLabel("Search charts")).count()) === 1 && (await lib.getByRole("button", { name: "Start with data" }).count()) === 1 && catCounts.join() === "5,4,3,2,2,2,3,3", catCounts.join());
check("G1 thumbnails are SVG previews", (await lib.locator("[data-chart-preset] svg[data-chart]").count()) === 24);
await lib.getByRole("region", { name: "Pie and donut charts" }).getByRole("button", { name: "See all" }).click();
check("G2 See all adds themed design variants", (await lib.getByRole("region", { name: "Pie and donut charts" }).locator("[data-chart-preset]").count()) === 12);
await lib.getByRole("region", { name: "Pie and donut charts" }).getByRole("button", { name: "Show less" }).click();
await lib.getByLabel("Search charts").fill("gauge");
check("G3 search finds the gauge", (await lib.locator("[data-chart-preset]").count()) === 1 && (await lib.locator('[data-chart-preset="semi-donut"]').count()) === 1);
await lib.getByLabel("Search charts").fill("");

// G4. Start with data -> bar chart + chart panel on the Data tab
await lib.getByRole("button", { name: "Start with data" }).click();
const gpanel = page.getByRole("region", { name: "Chart" });
await gpanel.waitFor();
check("G4 Start with data inserts a chart and opens the Data tab", (await page.locator('[data-element-id] [data-chart="bar"]').count()) === 1 && (await gpanel.getByRole("tab", { name: "Data" }).getAttribute("aria-selected")) === "true" && (await gpanel.getByRole("table", { name: "Chart data" }).count()) === 1);
const chartsDoc = () => savedDoc().then((d) => d.pages[0].elements.filter((e) => e.type === "chart"));
const g4 = (await chartsDoc())[0];

// G5. Type switch keeps data; one undo step
const typeOptions = await gpanel.getByRole("combobox", { name: "Select chart type" }).locator("option").count();
await gpanel.getByRole("combobox", { name: "Select chart type" }).selectOption("radar");
let g5 = (await chartsDoc())[0];
check("G5 type dropdown lists every type (36 since Batch 11); switch to radar keeps the data", typeOptions === 36 && g5.chartType === "radar" && JSON.stringify(g5.data) === JSON.stringify(g4.data) && (await page.locator('[data-element-id] [data-chart="radar"]').count()) === 1, `${typeOptions} types`);
for (const t of ["treemap", "progress-ring", "funnel", "semi-donut", "bubble", "area-stacked", "bar-horizontal-stacked", "histogram"]) await gpanel.getByRole("combobox", { name: "Select chart type" }).selectOption(t);
check("G5 switching through 8 more types renders each", (await page.locator('[data-element-id] [data-chart="histogram"]').count()) === 1 && errors.length === 0);
// Undo shortcuts ignore keys typed into the <select>: move focus off it first (panel stays open).
await page.evaluate(() => document.activeElement?.blur());
await pressUndo();
g5 = (await chartsDoc())[0];
check("G5 undo steps back one type at a time", g5.chartType === "bar-horizontal-stacked", g5.chartType);

// G6. Settings: theme picker + fill style + point style
await gpanel.getByRole("tab", { name: "Settings" }).click();
const themes = gpanel.getByRole("radiogroup", { name: "Colour theme" }).getByRole("radio");
check("G6 10 colour themes (9 + Brand Kit, Batch 11)", (await themes.count()) === 10 && (await themes.filter({ hasText: "Brand Kit" }).count()) === 1);
await gpanel.getByRole("radio", { name: "Dark contrast" }).click();
let g6 = (await chartsDoc())[0];
check("G6 Dark contrast theme recolours data and background", g6.palette === "dark" && g6.background === "#0f172a" && g6.data.series[0].color === "#38bdf8");
await gpanel.getByRole("radiogroup", { name: "Fill" }).getByRole("radio", { name: "Gradient" }).click();
check("G6 gradient fill renders SVG gradients", (await page.locator("[data-element-id] [data-chart] linearGradient").count()) > 0 && (await chartsDoc())[0].fillStyle === "gradient");
await gpanel.getByRole("combobox", { name: "Select chart type" }).selectOption("line");
await gpanel.getByRole("radiogroup", { name: "Points" }).getByRole("radio", { name: "Outlined" }).click();
await gpanel.getByRole("radiogroup", { name: "Lines" }).getByRole("radio", { name: "Smooth" }).click();
g6 = (await chartsDoc())[0];
check("G6 line: outlined points + smooth", g6.pointStyle === "outlined" && g6.smooth === true && g6.chartType === "line");
await pressUndo();
check("G6 undo reverts only the last setting", (await chartsDoc())[0].smooth === false && (await chartsDoc())[0].pointStyle === "outlined");
await page.keyboard.press("Escape");

// G7. Insert one chart from each category (pie long labels too)
await openElements4b("Charts");
for (const id of ["pie", "progress-ring", "treemap", "bubble", "funnel"]) await lib.locator(`[data-chart-preset="${id}"][data-chart-theme="classic"]`).first().click();
const charts7 = await chartsDoc();
check("G7 inserts from the library (6 charts on the page)", charts7.length === 6 && ["pie", "progress-ring", "treemap", "bubble", "funnel"].every((t) => charts7.some((c) => c.chartType === t)));
// Pie labels stay inside the chart box on screen
const pieEl = page.locator("[data-element-id]").filter({ has: page.locator('[data-chart="pie"]') });
const pb = await pieEl.boundingBox();
const pieText = await pieEl.locator("text").evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect()).map((r) => ({ l: r.left, r: r.right })));
check("G7 pie labels inside the chart box", pieText.length > 0 && pieText.every((r) => r.l >= pb.x - 1 && r.r <= pb.x + pb.width + 1), JSON.stringify({ box: [Math.round(pb.x), Math.round(pb.x + pb.width)], min: Math.round(Math.min(...pieText.map((t) => t.l))), max: Math.round(Math.max(...pieText.map((t) => t.r))) }));
await page.keyboard.press("Escape");

// G8. Exports: PNG has the chart colours; PPTX has a picture with alt text per chart
await openDownload("PNG");
await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: "1×" }).click();
const png8 = await runDownload();
const colours8 = await page.evaluate(async (b64) => {
  const i = new Image();
  i.src = `data:image/png;base64,${b64}`;
  await i.decode();
  const c = document.createElement("canvas");
  c.width = i.width;
  c.height = i.height;
  const x = c.getContext("2d");
  x.drawImage(i, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const set = new Set();
  for (let j = 0; j < d.length; j += 4 * 97) set.add((d[j] >> 4) * 256 + (d[j + 1] >> 4) * 16 + (d[j + 2] >> 4));
  return set.size;
}, Buffer.from(png8.bytes).toString("base64"));
check("G8 PNG export draws the charts", colours8 > 20, `${colours8} colour buckets`);
await openDownload("PPTX");
const ppt8 = await runDownload();
const sx8 = await (await JSZip.loadAsync(ppt8.bytes)).file("ppt/slides/slide1.xml").async("string");
const alts = [...sx8.matchAll(/descr="([^"]*)"/g)].map((m) => m[1]);
check("G8 PPTX: one picture per chart with a data summary as alt text", (sx8.match(/<p:pic>/g) ?? []).length === 6 && alts.filter((a) => / chart of /.test(a)).length === 6, alts.slice(0, 2).join(" | "));
await page.keyboard.press("Escape");

// G9. Present + view-only render every chart
await page.getByRole("menuitem", { name: "Present", exact: true }).click();
const pres9 = page.getByRole("dialog", { name: "Presentation" });
await pres9.waitFor();
check("G9 Present renders all 6 charts", (await pres9.locator("[data-chart]").count()) === 6);
await page.keyboard.press("Escape");
await page.getByRole("menuitem", { name: "Share" }).click();
await shareDialog().getByRole("button", { name: "Copy view-only link" }).click();
const vurl9 = await page.evaluate(() => navigator.clipboard.readText());
await page.keyboard.press("Escape");
const snap9 = await page.evaluate(() => localStorage.getItem("easel:preview:v1"));
const vctx9 = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
await prepareDriveView(vctx9, vurl9);
const v9 = await vctx9.newPage();
await v9.goto(BASE + "/view");
await v9.evaluate((s) => localStorage.setItem("easel:preview:v1", s), snap9);
await v9.goto(vurl9.replace(/^https?:\/\/[^/]+/, BASE));
await v9.getByText(/^Page 1 \/ \d+$/).waitFor();
await v9.waitForFunction(() => document.querySelectorAll("[data-chart]").length === 6, null, { timeout: 10000 }).catch(() => {});
check("G9 view-only renders all 6 charts", (await v9.locator("[data-chart]").count()) === 6);
await vctx9.close();
await page.screenshot({ path: join(OUT, "batch4b2-editor.png") });

// ================= Batch 4C: element animations, page animations, transitions =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
// Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
await page.getByRole("menuitem", { name: "Create new design" }).hover();
await page.getByRole("menuitem", { name: /^Presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
await openTab("Text");
await page.getByRole("button", { name: "Add a heading" }).click();
await page.keyboard.press("Escape");
await addFromElements("Shapes", "Add Square graphic to the canvas");
await page.keyboard.press("Escape");
const h_heading = els().nth(0);
const h_selToolbar = () => page.getByRole("toolbar", { name: "Selection toolbar" });
const h_stageAnims = (loc) => loc.evaluate((n) => n.getAnimations().filter((a) => a.playState === "running" || a.playState === "pending").length);

// H1. Toolbar Animate opens the Animate panel (Page | Text tabs, Text + General tiles)
await h_heading.click({ position: { x: 8, y: 8 } });
await h_selToolbar().getByRole("button", { name: /^Animate/ }).click();
const h_anim = page.getByRole("region", { name: "Animate", exact: true });
await h_anim.waitFor();
await page.waitForTimeout(400); // drawer content slide-in (width itself switches at once)
const h_animBox = await h_anim.boundingBox();
check(
  "H1 Animate panel: Page | Text tabs, shared catalogue by chip (8 Text, 13 Basic, 6 chip sections), 340 px",
  (await h_anim.getByRole("tab", { name: "Page" }).count()) === 1 &&
    (await h_anim.getByRole("tab", { name: "Text" }).getAttribute("aria-selected")) === "true" &&
    (await h_anim.getByRole("region", { name: "Text animations" }).getByRole("switch").count()) === 8 &&
    (await h_anim.getByRole("region", { name: "Basic animations" }).getByRole("switch").count()) === 13 &&
    (await h_anim.locator("[data-animate-chip]").count()) === 6 &&
    Math.abs(h_animBox.width - 340) <= 2,
  `w=${Math.round(h_animBox.width)}`,
);

// H2. Hover preview animates the element on canvas without a document edit
const h_before2 = JSON.stringify((await savedDoc()).pages);
await h_anim.getByRole("switch", { name: "Pop", exact: true }).hover();
await page.waitForTimeout(120);
const h_running2 = await h_stageAnims(h_heading);
await h_anim.getByRole("button", { name: "Play page" }).hover();
await page.waitForTimeout(120);
const h_left2 = await h_stageAnims(h_heading);
const h_after2 = JSON.stringify((await savedDoc()).pages);
check("H2 hovering a tile previews it on canvas; leaving restores; no edit", h_running2 > 0 && h_left2 === 0 && h_after2 === h_before2, `running=${h_running2} left=${h_left2} edit=${h_after2 !== h_before2}`);

// H3. Apply Rise (one undo step) -> options inset
await h_anim.getByRole("switch", { name: "Rise", exact: true }).click();
let h_d3 = await savedDoc();
const h_opts = h_anim.getByRole("group", { name: "Rise options" });
check(
  "H3 Rise applied with options inset (Animate, Speed, Direction, Delay, Order, Reverse exit)",
  h_d3.pages[0].elements[0].animation?.kind === "rise" &&
    (await h_anim.getByRole("switch", { name: "Rise", exact: true }).getAttribute("aria-checked")) === "true" &&
    (await h_opts.getByRole("group", { name: "Animate", exact: true }).getByRole("button").count()) === 3 &&
    (await h_opts.getByRole("slider", { name: "Speed (seconds)" }).count()) === 1 &&
    (await h_opts.getByRole("group", { name: "Direction" }).getByRole("button").count()) === 2 &&
    (await h_opts.getByRole("slider", { name: "Delay (seconds)" }).count()) === 1 &&
    (await h_opts.getByRole("spinbutton", { name: "Order" }).count()) === 1 &&
    (await h_opts.getByRole("switch", { name: "Reverse exit animation" }).count()) === 1,
);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("Control+z");
h_d3 = await savedDoc();
const h_undone3 = !h_d3.pages[0].elements[0].animation;
await page.keyboard.press("Control+y");
h_d3 = await savedDoc();
check("H3 apply is one undo step (undo removes, redo restores)", h_undone3 && h_d3.pages[0].elements[0].animation?.kind === "rise");

// H4. Speed preset, direction, trigger; toolbar name; remove
await h_opts.getByRole("button", { name: "Fast" }).click();
await h_opts.getByRole("button", { name: "Down" }).click();
await h_opts.getByRole("button", { name: "On enter" }).click();
let h_a4 = (await savedDoc()).pages[0].elements[0].animation;
check("H4 Fast / Down / On enter saved", h_a4.speed === 0.45 && h_a4.direction === "down" && h_a4.trigger === "enter", JSON.stringify(h_a4));
check("H4 toolbar button reports the animation", (await h_selToolbar().getByRole("button", { name: "Animate (animation applied)" }).count()) === 1);
await h_anim.getByRole("button", { name: "Remove animation" }).click();
h_a4 = (await savedDoc()).pages[0].elements[0].animation;
check("H4 Remove animation clears it", h_a4 === undefined && (await h_anim.getByRole("button", { name: "Remove animation" }).isDisabled()));

// H5. Page Animations: preset animates every element; Apply to all pages
await page.getByRole("button", { name: "Add page" }).click();
await addFromElements("Shapes", "Add Square graphic to the canvas");
await page.getByRole("button", { name: /^Page 1/ }).click();
await settle();
await page.keyboard.press("Escape");
await page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: /^Animate/ }).click();
const h_pageAnim = page.getByRole("region", { name: "Page Animations", exact: true });
await h_pageAnim.waitFor();
check("H5 no selection shows Page Animations with 17 featured presets (16 Batch 11 combos + Chill)", (await h_pageAnim.getByRole("region", { name: "Featured page animations" }).getByRole("switch").count()) === 17 && (await h_pageAnim.getByRole("tab").count()) === 0);
await h_pageAnim.getByRole("switch", { name: "Simple", exact: true }).click();
let h_d5 = await savedDoc();
check(
  "H5 Simple animates every element on the page (text rise, shape fade, staggered order)",
  h_d5.pages[0].animation?.style === "simple" && h_d5.pages[0].elements[0].animation?.kind === "rise" && h_d5.pages[0].elements[1].animation?.kind === "fade" && h_d5.pages[0].elements[1].animation?.order === 1 && !h_d5.pages[1].animation,
);
await h_pageAnim.getByRole("button", { name: "Apply to all pages" }).click();
h_d5 = await savedDoc();
check("H5 Apply to all pages", h_d5.pages[1].animation?.style === "simple" && h_d5.pages[1].elements[0].animation?.kind === "fade");
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("Control+z");
h_d5 = await savedDoc();
check("H5 Apply to all pages is one undo step", !h_d5.pages[1].animation && h_d5.pages[0].animation?.style === "simple");
await page.keyboard.press("Control+y");

// H6. Play page runs the enter animations on the stage
await h_pageAnim.getByRole("button", { name: "Play page" }).click();
await page.waitForTimeout(60);
const h_playing6 = await page.locator("main [data-element-id]").evaluateAll((ns) => ns.reduce((n, el) => n + el.getAnimations().length, 0));
await page.waitForTimeout(1600);
const h_after6 = await page.locator("main [data-element-id]").evaluateAll((ns) => ns.reduce((n, el) => n + el.getAnimations().length, 0));
check("H6 Play page animates the stage elements and finishes clean", h_playing6 >= 2 && h_after6 === 0, `${h_playing6} -> ${h_after6}`);

// H7. Transition h_marker -> Transitions panel -> Slide with duration + direction
// Batch 11: page combos also set a matching transition, so page 1's marker may already read "Change transition".
const h_marker = page.getByRole("button", { name: /^(Add|Change) transition after page 1$/ });
check("H7 marker between thumbnails (none after the last page)", (await h_marker.count()) === 1 && (await page.getByRole("button", { name: /transition after page 2/ }).count()) === 0);
await h_marker.click();
const h_trans = page.getByRole("region", { name: "Transitions", exact: true });
await h_trans.waitFor();
// Batch 11: the page may already have a (combo) transition, so its options inset is open between the tiles: read the tiles only.
const h_tiles7 = await h_trans.locator("[data-transition-tile]").allInnerTexts();
check("H7 17 transition tiles (None + 16, Batch 11)", h_tiles7.map((t) => t.trim()).join("|") === "None|Dissolve|Slide|Push|Circle Wipe|Colour Wipe|Line Wipe|Diagonal Wipe|Blinds|Split|Flow|Stack|Chop|Zoom|Rotate Reveal|Lift|Match & Move", h_tiles7.join("|"));
await h_trans.getByRole("button", { name: "Slide", exact: true }).click();
const h_sopts = h_trans.getByRole("group", { name: "Slide options" });
const h_slider7 = h_sopts.getByRole("slider", { name: "Duration (seconds)" });
check("H7 Duration slider 0.2-1.5 and Direction", (await h_slider7.getAttribute("min")) === "0.2" && (await h_slider7.getAttribute("max")) === "1.5" && (await h_sopts.getByRole("group", { name: "Direction" }).getByRole("button").count()) === 4);
await h_sopts.getByRole("spinbutton", { name: "Duration (seconds)" }).fill("0.8");
await h_sopts.getByRole("button", { name: "Left" }).click();
let h_d7 = await savedDoc();
check("H7 Slide saved on page 1", h_d7.pages[0].transition?.kind === "slide" && h_d7.pages[0].transition?.duration === 0.8 && !h_d7.pages[1].transition, JSON.stringify(h_d7.pages[0].transition));
check("H7 marker now reads Change transition", (await page.getByRole("button", { name: "Change transition after page 1" }).count()) === 1);
await h_trans.getByRole("button", { name: "Apply between all pages" }).click();
h_d7 = await savedDoc();
check("H7 Apply between all pages leaves the last page without one", h_d7.pages[0].transition?.kind === "slide" && !h_d7.pages[1].transition);

// H8. Present: enter animations on open, then exits -> transition layers -> enters on the next slide
await page.getByRole("button", { name: /^Page 1/ }).click();
await page.getByRole("menuitem", { name: "Present", exact: true }).click();
const h_pres8 = page.getByRole("dialog", { name: "Presentation" });
await h_pres8.waitFor();
const h_openAnims = await h_pres8.evaluate((n) => n.getAnimations({ subtree: true }).length);
await page.waitForTimeout(1500);
await page.keyboard.press("ArrowRight");
const h_layered = await page
  .waitForFunction(() => document.querySelectorAll('[role="dialog"] [data-slide-layer]').length === 2, null, { timeout: 4000 })
  .then(() => true)
  .catch(() => false);
await page.waitForFunction(() => document.querySelector('[role="dialog"] [data-slide-player]')?.getAttribute("data-slide-mode") === "idle", null, { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1500);
const h_rest8 = await h_pres8.evaluate((n) => ({
  layers: n.querySelectorAll("[data-slide-layer]").length,
  running: n.getAnimations({ subtree: true }).length,
  opacity: [...n.querySelectorAll("[data-anim-id]")].map((e) => getComputedStyle(e).opacity),
}));
check("H8 Present plays enter animations on open", h_openAnims >= 2, `${h_openAnims}`);
check("H8 next slide: transition layers both pages", h_layered);
check("H8 then settles: one layer, no running animations, elements at rest", h_rest8.layers === 1 && h_rest8.running === 0 && h_rest8.opacity.every((o) => o === "1"), JSON.stringify(h_rest8));
check("H8 counter shows slide 2", (await h_pres8.getByLabel("Slide counter").innerText()).trim() === "2 / 2");
await page.keyboard.press("Escape");

// H9. /view plays the transition when paging; reduced motion swaps instantly
await page.getByRole("menuitem", { name: "Share" }).click();
await shareDialog().getByRole("button", { name: "Copy view-only link" }).click();
const h_vurl = await page.evaluate(() => navigator.clipboard.readText());
await page.keyboard.press("Escape");
const h_snap10 = await page.evaluate(() => localStorage.getItem("easel:preview:v1"));
for (const reduced of [false, true]) {
  const vc = await browser.newContext({ viewport: { width: 1400, height: 1000 }, reducedMotion: reduced ? "reduce" : "no-preference" });
  await prepareDriveView(vc, h_vurl);
  const v = await vc.newPage();
  await v.goto(BASE + "/view");
  await v.evaluate((s) => localStorage.setItem("easel:preview:v1", s), h_snap10);
  await v.goto(h_vurl.replace(/^https?:\/\/[^/]+/, BASE));
  await v.getByText(/^Page 1 \/ \d+$/).waitFor();
  const onLoad = await v.evaluate(() => document.getAnimations().length);
  await v.waitForTimeout(1500);
  await v.getByRole("button", { name: "Next page" }).click();
  const two = await v
    .waitForFunction(() => document.querySelectorAll("[data-slide-layer]").length === 2, null, { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  await v.getByText(/^Page 2 \/ \d+$/).waitFor();
  if (!reduced) check("H9 /view: enter animations on load, transition layers on Next", onLoad >= 2 && two, `anims=${onLoad}`);
  else check("H9 /view with reduced motion: no animations, no transition", onLoad === 0 && !two, `anims=${onLoad}`);
  await vc.close();
}

// H10. Static exports render the resting state (PNG pixels) and PPTX still builds
await page.getByRole("button", { name: /^Page 1/ }).click();
await openDownload("PNG");
await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: "1×" }).click();
await dlDialog().getByRole("button", { name: "Select pages" }).click();
await dlDialog().getByRole("checkbox", { name: /^All pages/ }).uncheck();
await dlDialog().getByRole("checkbox", { name: "Page 1", exact: true }).check();
await dlDialog().getByRole("button", { name: "Done" }).click();
const h_png10 = await runDownload();
const h_d10 = await savedDoc();
const h_sq = h_d10.pages[0].elements[1];
const h_px10 = await page.evaluate(
  async ([b64, r]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${b64}`;
    await i.decode();
    const c = document.createElement("canvas");
    c.width = i.width;
    c.height = i.height;
    const x = c.getContext("2d");
    x.drawImage(i, 0, 0);
    const at = (px, py) => [...x.getImageData(Math.round(px), Math.round(py), 1, 1).data];
    return { centre: at(r.x + r.width / 2, r.y + r.height / 2), w: i.width };
  },
  [Buffer.from(h_png10.bytes).toString("base64"), { x: h_sq.x, y: h_sq.y, width: h_sq.width, height: h_sq.height }],
);
const h_fillHex = h_sq.fill.replace("#", "");
const h_want = [0, 2, 4].map((k) => parseInt(h_fillHex.slice(k, k + 2), 16));
check("H10 PNG shows the animated square at rest (full opacity, final position)", h_px10.centre.slice(0, 3).every((v, k) => Math.abs(v - h_want[k]) <= 6) && h_px10.centre[3] === 255, `${h_px10.centre} vs ${h_want}`);
await openDownload("PPTX");
const h_ppt10 = await runDownload();
const h_sx10 = await (await JSZip.loadAsync(h_ppt10.bytes)).file("ppt/slides/slide1.xml").async("string");
check("H10 PPTX exports the animated slide's shapes", (h_sx10.match(/<p:sp>/g) ?? []).length >= 2 && !/p:timing/.test(h_sx10));
await page.keyboard.press("Escape");
await page.screenshot({ path: join(OUT, "batch4c-editor.png") });

// ================= Batch 4D: find & replace, stock media, presenter view, SVG / GIF export =================
const NOW4D = new Date().toISOString();
const b4 = (id, x, y, w, h) => ({ id, x, y, width: w, height: h, rotation: 0, opacity: 1, locked: false, lockAspect: false });
const doc4d = {
  schemaVersion: 1,
  id: "doc-4d",
  title: "Batch 4D",
  size: { width: 1920, height: 1080 },
  createdAt: NOW4D,
  updatedAt: NOW4D,
  pages: [
    {
      id: "p4d-1",
      title: "",
      background: "#ffffff",
      notes: "Remember the plan",
      elements: [
        { ...b4("t4d-1", 200, 150, 1200, 120), type: "text", html: "Quarterly plan for plan B", fontSize: 80, fontWeight: 700, color: "#111827" },
        { ...b4("s4d-1", 1300, 600, 300, 300), type: "shape", shape: "rect", fill: "#2563eb" },
        { ...b4("tb4d-1", 200, 500, 600, 200), type: "table", cells: [[{ text: "plan" }, { text: "x" }], [{ text: "y" }, { text: "z" }]], colWidths: [0.5, 0.5], rowHeights: [0.5, 0.5] },
      ],
    },
    {
      id: "p4d-2",
      title: "",
      background: "#fef3c7",
      notes: "",
      elements: [
        { ...b4("t4d-2", 200, 150, 1200, 120), type: "text", html: "plan ahead", fontSize: 80 },
        { ...b4("s4d-2", 800, 500, 300, 300), type: "shape", shape: "ellipse", fill: "#16a34a", animation: { kind: "fade", speed: 0.5 } },
      ],
    },
  ],
};
await page.keyboard.press("Escape");
await page.evaluate((d) => localStorage.setItem("easel:document:v1", JSON.stringify(d)), doc4d);
// Batch 26: the address may name a Drive design (/?file=<id>), which a reload reopens from Drive; the
// browser draft just seeded opens from the plain editor address.
await gotoSignedIn(page, `${BASE}/?view=editor`);
await page.getByRole("banner").waitFor();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
const findBar = () => page.getByRole("dialog", { name: "Find and replace" });
const findInput = () => findBar().getByRole("textbox", { name: "Find", exact: true });
const matchCount = () => findBar().getByLabel("Match count").innerText();
const activeLabel = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
const blankCanvas = () => page.locator("#canvas").click({ position: { x: 5, y: 300 } });

// I1. Ctrl+F opens the bar (top-right of the canvas) with Find focused
await blankCanvas();
await page.keyboard.press("Control+f");
await findBar().waitFor();
const fb = await findBar().boundingBox();
const mainBox = await page.locator("main#canvas").boundingBox();
check("I1 Ctrl+F opens Find (focused), pinned top-right inside the canvas area", (await activeLabel()) === "Find" && Math.abs(fb.width - 372) < 3 && fb.x > mainBox.x + mainBox.width / 2 && fb.x + fb.width <= mainBox.x + mainBox.width, `${fb.x},${fb.width}`);

// I2. Search across text, table cell, notes and page 2
await page.keyboard.type("plan");
await page.waitForTimeout(150);
check("I2 'plan' matches text x2, table cell, notes and page 2 (1 of 5)", (await matchCount()) === "1 of 5", await matchCount());
const hl = await page.evaluate(() => (CSS.highlights?.get("easel-find")?.size ?? 0) + (CSS.highlights?.get("easel-find-current")?.size ?? 0));
check("I2 matches are highlighted on the canvas", hl === 2, `${hl}`);

// I3. Enter steps through matches: element, table cell, notes, next page
await findInput().press("Enter");
check("I3 first Enter selects the text element", (await page.getByRole("toolbar", { name: "Selection toolbar" }).count()) === 1 && (await matchCount()) === "1 of 5");
await findInput().press("Enter");
await findInput().press("Enter");
check("I3 table match selects the cell", (await matchCount()) === "3 of 5" && (await page.locator('[data-cell="0,0"]').count()) >= 1);
await findInput().press("Enter");
check("I3 notes match opens the Notes panel", (await page.getByRole("textbox", { name: "Notes", exact: true }).count()) === 1);
await findInput().press("Enter");
await settle();
check("I3 last match switches to page 2", (await matchCount()) === "5 of 5" && (await page.locator("main [data-element-id]").first().innerText()).includes("plan ahead"));
await findInput().press("Shift+Enter");
check("I3 Shift+Enter goes back", (await matchCount()) === "4 of 5");

// I4. Options
await findInput().fill("Plan");
await findBar().getByRole("button", { name: "Match case" }).click();
check("I4 Match case: 'Plan' has no results", (await matchCount()) === "No results");
await findBar().getByRole("button", { name: "Match case" }).click();
await findInput().fill("pla");
await findBar().getByRole("button", { name: "Whole words" }).click();
check("I4 Whole words: 'pla' has no results", (await matchCount()) === "No results");
await findBar().getByRole("button", { name: "Whole words" }).click();
await findInput().fill("plan");
await findBar().getByRole("radio", { name: "This page" }).click();
check("I4 This page scope (page 1 after Shift+Enter) = 4 matches", (await matchCount()) === "1 of 4", await matchCount());
await findBar().getByRole("radio", { name: "All pages" }).click();
check("I4 All pages = 5 matches", (await matchCount()) === "1 of 5");

// I5. Ctrl+H shows Replace and focuses it (Find has a query)
await page.keyboard.press("Control+h");
await findBar().getByRole("textbox", { name: "Replace with" }).waitFor();
check("I5 Ctrl+H opens Replace with the replace field focused", (await activeLabel()) === "Replace with");

// I6. Replace current (one step) and undo / redo
await page.getByRole("button", { name: /^Page 1/ }).click();
await findInput().fill("plan");
await findBar().getByRole("textbox", { name: "Replace with" }).fill("goal");
await findBar().getByRole("button", { name: "Replace", exact: true }).click();
let d4 = await savedDoc();
check("I6 Replace changes only the current match", d4.pages[0].elements[0].html === "Quarterly goal for plan B" && d4.pages[0].notes === "Remember the plan", d4.pages[0].elements[0].html);
check("I6 count drops to 4", (await matchCount()).endsWith("of 4"));
await blankCanvas();
await page.keyboard.press("Control+z");
d4 = await savedDoc();
check("I6 one Ctrl+Z undoes the replace", d4.pages[0].elements[0].html === "Quarterly plan for plan B");

// I7. Replace all: one undo step over text, table, notes and page 2
await findBar().getByRole("button", { name: "Replace all" }).click();
check("I7 Replace all reports 5 replacements", (await findBar().getByRole("status").innerText()).startsWith("Replaced 5 matches"));
d4 = await savedDoc();
check(
  "I7 Replace all edits text, table cell, notes and page 2",
  d4.pages[0].elements[0].html === "Quarterly goal for goal B" && d4.pages[0].elements[2].cells[0][0].text === "goal" && d4.pages[0].notes === "Remember the goal" && d4.pages[1].elements[0].html === "goal ahead",
);
check("I7 replaced text keeps its element (no new elements)", d4.pages[0].elements.length === 3 && d4.pages[1].elements.length === 2);
await blankCanvas();
await page.keyboard.press("Control+z");
d4 = await savedDoc();
check("I7 a single Ctrl+Z restores every replacement", d4.pages[0].elements[0].html === "Quarterly plan for plan B" && d4.pages[0].elements[2].cells[0][0].text === "plan" && d4.pages[0].notes === "Remember the plan" && d4.pages[1].elements[0].html === "plan ahead");
await page.keyboard.press("Control+Shift+z");
d4 = await savedDoc();
check("I7 Ctrl+Shift+Z redoes it", d4.pages[1].elements[0].html === "goal ahead");
await page.keyboard.press("Control+z");

// I8. Esc closes and clears highlights; File > Find and replace reopens
await findInput().press("Escape");
const hlAfter = await page.evaluate(() => (CSS.highlights?.get("easel-find")?.size ?? 0) + (CSS.highlights?.get("easel-find-current")?.size ?? 0));
check("I8 Esc closes the bar and clears highlights", (await findBar().count()) === 0 && hlAfter === 0);
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: /^Find and replace/ }).click();
check("I8 File > Find and replace opens the bar", (await findBar().count()) === 1);
await findInput().press("Escape");

// J1. Elements › Photos drill-down: curated photos instantly (no network); the 6R landing asks Openverse nothing
await page.getByRole("button", { name: /^Page 1/ }).click();
const hits0 = stockHits.openverse;
await openTab("Elements");
await elementsHome();
await page.getByRole("region", { name: "Browse categories" }).waitFor();
await openElementCategory("Photos");
await page.getByRole("searchbox", { name: "Search photos" }).waitFor();
const j1photos = await page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Add photo / }) }).count();
const j1chips = await page.getByRole("tablist", { name: "Photos collections" }).getByRole("tab").count();
check("J1 Photos drill-down: search, All + 8 topic chips, 16 curated items instantly (no network)", j1photos === 16 && j1chips === 9 && stockHits.openverse === hits0, `${j1photos},${j1chips},${stockHits.openverse - hits0}`);

// J2. Search (Openverse fixture) with attribution
await page.getByRole("searchbox", { name: "Search photos" }).fill("fox");
const foxBtn = page.getByRole("button", { name: "Add photo Red fox" });
await foxBtn.waitFor({ timeout: 10000 });
check("J2 search returns the stock photo with creator + licence on the tile", (await page.getByText("Ana · CC BY 2.0").count()) === 1 && (await page.getByRole("link", { name: "Openverse" }).count()) === 1);

// J3. Click inserts an embedded (data URL) image with its credit, one step
const before34d = (await savedDoc()).pages[0].elements.length;
await foxBtn.click();
await page.waitForFunction((n) => JSON.parse(localStorage.getItem("easel:document:v1")).pages[0].elements.length === n + 1, before34d, { timeout: 10000 });
d4 = await savedDoc();
const fox = d4.pages[0].elements.at(-1);
check("J3 photo inserted as embedded JPEG with credit and name", fox.type === "image" && fox.src.startsWith("data:image/jpeg") && fox.credit?.creator === "Ana" && fox.credit?.license === "CC BY 2.0" && fox.name === "Red fox", JSON.stringify(fox.credit));

// J4. Photo grid: click fills the selected grid's first empty slot; drag fills another slot
await page.keyboard.press("Escape");
await openElementCategory("Grids");
await page.locator('[data-drilldown="grids"] [data-layout="2-cols"]').click();
const grid4 = page.locator("[data-element-id]").filter({ has: page.locator("[data-slot]") });
await openElementCategory("Photos");
await page.getByRole("button", { name: "Add photo Ocean waves" }).click();
await page.waitForTimeout(300);
check("J4 click fills the selected grid's slot", (await grid4.locator('[data-slot="0"][data-slot-state="filled"]').count()) === 1);
await page.getByRole("button", { name: "Add photo Pine forest" }).dragTo(grid4.locator('[data-slot="1"]'));
await page.waitForTimeout(300);
d4 = await savedDoc();
const g44d = d4.pages[0].elements.find((e) => e.type === "grid");
check("J4 drag onto a slot fills it; slots keep their credits", g44d.slots[0]?.credit?.title === "Ocean waves" && g44d.slots[1]?.credit?.title === "Pine forest", JSON.stringify(g44d.slots.map((x) => x?.credit?.title)));
await blankCanvas();
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
d4 = await savedDoc();
check("J4 grid + both fills undo in 3 steps", !d4.pages[0].elements.some((e) => e.type === "grid"));

// J5. Offline: curated fallback with an explanation
await page.getByRole("searchbox", { name: "Search photos" }).fill("");
await context.setOffline(true);
await page.getByRole("searchbox", { name: "Search photos" }).fill("ocean");
await page.getByText(/You're offline/).waitFor({ timeout: 5000 });
check("J5 offline search explains and shows curated matches", (await page.getByRole("button", { name: "Add photo Ocean waves" }).count()) === 1);
await context.setOffline(false);

// J6. Iconify icons (sanitized) after the built-in set
await openElementCategory("Graphics");
await page.getByRole("button", { name: "See all icons" }).click();
await page.getByRole("searchbox", { name: "Search icons" }).fill("home");
const ifyBtn = page.getByRole("button", { name: "Add home icon from Material Design Icons" });
await ifyBtn.waitFor({ timeout: 10000 });
const c64d = (await savedDoc()).pages[0].elements.length;
await ifyBtn.click();
await page.waitForFunction((n) => JSON.parse(localStorage.getItem("easel:document:v1")).pages[0].elements.length === n + 1, c64d, { timeout: 10000 });
d4 = await savedDoc();
const icon6 = d4.pages[0].elements.at(-1);
check("J6 Iconify icon inserted as sanitized inline SVG", icon6.type === "svg" && icon6.markup.includes("<path") && !/onload|script/i.test(icon6.markup) && icon6.recolor === true);
// Batch 0: tiles and the insert use the batched icon-set markup (no request per icon, so no rate-limit storm).
check("J6b icon tiles come from one batched icon-set request (0 per-icon SVG requests)", stockHits.iconSets >= 1 && stockHits.iconSvgs === 0, `sets ${stockHits.iconSets}, svgs ${stockHits.iconSvgs}`);
await page.keyboard.press("Delete");
// J6c. A 429 from the icon service (text/plain, no CORS) shows "busy" with Retry; Retry recovers once the service is back.
{
  const box = page.getByRole("searchbox", { name: "Search icons" });
  stockFault.iconify429 = true;
  await box.fill("rocket");
  const retry = page.getByRole("button", { name: "Retry icon search" });
  await retry.waitFor({ timeout: 10000 });
  const busyText = await page.getByRole("region", { name: "More icons" }).innerText();
  stockFault.iconify429 = false;
  await box.fill("home");
  await page.getByRole("button", { name: "Add home icon from Material Design Icons" }).waitFor({ timeout: 10000 });
  stockFault.iconify429 = true;
  await box.fill("planet");
  await retry.waitFor({ timeout: 10000 });
  stockFault.iconify429 = false;
  const before = stockHits.iconify;
  await retry.click();
  await retry.waitFor({ state: "detached", timeout: 10000 });
  await page.getByRole("button", { name: "Add star icon from Material Design Icons" }).waitFor({ timeout: 10000 });
  check("J6c icon 429: busy message + Retry, Retry recovers (one request)", /busy|unavailable/i.test(busyText) && !/offline/i.test(busyText) && stockHits.iconify === before + 1, busyText.replace(/\s+/g, " ").slice(0, 120));
  // J6d. Abort storm: rapid typing against a slow service, then leave mid-flight: no errors, no unhandled rejections.
  stockFault.iconifyDelayMs = 700;
  for (const q of ["ca", "cat", "car", "cart", "carrot", "ho", "home"]) {
    await box.fill(q);
    await page.waitForTimeout(380);
  }
  await page.getByRole("button", { name: "Add home icon from Material Design Icons" }).waitFor({ timeout: 10000 });
  await box.fill("moon");
  await page.waitForTimeout(450); // past the debounce: the "moon" request is in flight
  await page.getByRole("button", { name: "Go back" }).click(); // unmount mid-flight
  await page.waitForTimeout(900);
  stockFault.iconifyDelayMs = 0;
  const unhandled = await page.evaluate(() => window.__unhandled.slice());
  check("J6d abort storm (7 superseded queries + leave mid-flight): 0 unhandled rejections, 0 errors", unhandled.length === 0 && errors.length === 0, unhandled.concat(errors).slice(0, 2).join(" | "));
}
await page.getByRole("button", { name: "Back to all elements" }).click();

// K. Presenter view
await page.getByRole("button", { name: /^Page 1/ }).click();
await page.getByRole("menuitem", { name: "All present modes" }).click();
await page.getByRole("menuitem", { name: /^Presenter view/ }).click();
const pres4 = page.getByRole("dialog", { name: "Presentation" });
await pres4.locator("[data-presenter-view]").waitFor();
check(
  "K1 presenter view: current slide, next-slide preview, notes, elapsed + countdown, controls",
  (await pres4.getByRole("region", { name: "Current slide" }).locator("[data-slide-player]").count()) === 1 &&
    (await pres4.getByRole("region", { name: "Next slide" }).locator("[data-page-id]").count()) === 1 &&
    (await pres4.getByRole("textbox", { name: "Slide notes" }).inputValue()) === "Remember the plan" &&
    (await pres4.getByRole("timer", { name: "Elapsed" }).count()) === 1 &&
    (await pres4.getByRole("timer", { name: "Countdown" }).count()) === 1 &&
    (await pres4.getByRole("toolbar", { name: "Presenter controls" }).getByRole("button").count()) === 2,
);
const pg4d = await pres4.getByRole("region", { name: "Current slide" }).boundingBox();
const nx = await pres4.getByRole("region", { name: "Next slide" }).boundingBox();
check("K1 layout: current slide left and larger, next slide right", pg4d.x < nx.x && pg4d.width > nx.width, `${pg4d.width} vs ${nx.width}`);
await page.waitForTimeout(1300);
check("K2 elapsed time runs", (await pres4.getByRole("timer", { name: "Elapsed" }).innerText()) !== "00:00");
await pres4.getByRole("textbox", { name: "Slide notes" }).click();
await page.keyboard.press("End");
await page.keyboard.type(" now");
check("K3 typing notes (incl. Space) does not change slides", (await pres4.getByLabel("Slide counter").innerText()).trim() === "1 / 2");
await page.keyboard.press("Escape");
await pres4.getByRole("button", { name: "Next slide" }).click();
check("K4 Next moves on; preview shows the end", (await pres4.getByLabel("Slide counter").innerText()).trim() === "2 / 2" && (await pres4.getByText("End of presentation").count()) === 1);
check("K4 notes follow the slide", (await pres4.getByRole("textbox", { name: "Slide notes" }).inputValue()) === "");
await page.keyboard.press("p");
check("K5 P switches to the audience view", (await pres4.locator("[data-presenter-view]").count()) === 0 && (await pres4.getByRole("button", { name: "Presenter view (P)" }).count()) === 1);
await page.keyboard.press("p");
check("K5 and back to presenter view", (await pres4.locator("[data-presenter-view]").count()) === 1);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check("K6 Esc exits", (await pres4.count()) === 0);
d4 = await savedDoc();
check("K6 notes typed in presenter view are saved", d4.pages[0].notes === "Remember the plan now", d4.pages[0].notes);

// L1. SVG (vector) export of page 1
await page.getByRole("button", { name: /^Page 1/ }).click();
await openDownload("SVG");
check("L1 SVG options: transparent switch + explanation", (await dlDialog().getByRole("switch", { name: "Transparent background" }).count()) === 1);
check("L1 media credits listed for stock photos in the design", (await dlDialog().getByText(/^Media credits \(1\)/).count()) === 1);
await dlDialog().getByRole("button", { name: "Select pages" }).click();
await dlDialog().getByRole("checkbox", { name: /^All pages/ }).uncheck();
await dlDialog().getByRole("checkbox", { name: "Page 1", exact: true }).check();
await dlDialog().getByRole("button", { name: "Done" }).click();
const svg1 = await runDownload();
const svgText = Buffer.from(svg1.bytes).toString("utf8");
check("L1 downloads a .svg file", svg1.name.endsWith(".svg") && svgText.startsWith("<?xml") && /<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svgText), svg1.name);
check("L1 SVG is vector (no foreignObject / script), text stays text", !/foreignObject|<script/i.test(svgText) && /<text[^>]*>[\s\S]*Quarterly/.test(svgText) && (svgText.match(/data-element="/g) ?? []).length >= 4);
check("L1 photo embedded as data URL, no remote references", /href="data:image\/jpeg;base64,/.test(svgText) && !/href="https?:/.test(svgText));
const px1 = await page.evaluate(async (svg) => {
  const i = new Image();
  i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await i.decode();
  const c = document.createElement("canvas");
  c.width = 1920;
  c.height = 1080;
  const x = c.getContext("2d");
  x.drawImage(i, 0, 0, 1920, 1080);
  const at = (a, b) => [...x.getImageData(a, b, 1, 1).data];
  return { shape: at(1450, 750), bg: at(1800, 60) };
}, svgText);
check("L1 SVG renders the shape colour and page background", Math.abs(px1.shape[0] - 0x25) < 8 && Math.abs(px1.shape[1] - 0x63) < 8 && Math.abs(px1.shape[2] - 0xeb) < 8 && px1.bg.slice(0, 3).every((v) => v > 245), JSON.stringify(px1));

// L2. Several pages -> zip of SVGs
await dlDialog().getByRole("button", { name: "Select pages" }).click();
await dlDialog().getByRole("checkbox", { name: /^All pages/ }).check();
await dlDialog().getByRole("button", { name: "Done" }).click();
const svgz = await runDownload();
const svgZip = await JSZip.loadAsync(svgz.bytes);
check("L2 all pages -> .zip with one SVG per page", svgz.name.endsWith("-svg.zip") && Object.keys(svgZip.files).filter((n) => n.endsWith(".svg")).length === 2);

// L3. Animated GIF with size / frame-rate / hold controls
await openDownload("GIF");
check(
  "L3 GIF options: 4 widths, 3 frame rates, hold slider, loop, frame summary",
  (await dlDialog().getByRole("radiogroup", { name: "Width" }).getByRole("radio").count()) === 4 &&
    (await dlDialog().getByRole("radiogroup", { name: "Frame rate" }).getByRole("radio").count()) === 3 &&
    (await dlDialog().getByRole("slider", { name: "Seconds on each page" }).count()) === 1 &&
    (await dlDialog().getByRole("switch", { name: "Loop forever" }).count()) === 1 &&
    /frames · 640 × 360 px/.test(await dlDialog().getByLabel("GIF summary").innerText()),
);
await dlDialog().getByRole("radio", { name: "320px" }).click();
await dlDialog().getByRole("radio", { name: "8 fps" }).click();
const summary3 = await dlDialog().getByLabel("GIF summary").innerText();
check("L3 summary follows the settings", /320 × 180 px/.test(summary3), summary3);
const gif = await runDownload();
const gb4d = gif.bytes;
const gifHeader = Buffer.from(gb4d.slice(0, 6)).toString("ascii");
const gw = gb4d[6] | (gb4d[7] << 8);
const gh = gb4d[8] | (gb4d[9] << 8);
let gce = 0;
for (let i = 0; i + 2 < gb4d.length; i++) if (gb4d[i] === 0x21 && gb4d[i + 1] === 0xf9 && gb4d[i + 2] === 0x04) gce++;
check("L3 GIF89a at 320×180, looping", gif.name.endsWith(".gif") && gifHeader === "GIF89a" && gw === 320 && gh === 180 && Buffer.from(gb4d).includes(Buffer.from("NETSCAPE2.0")), `${gifHeader} ${gw}x${gh}`);
const framesExpected = Number(/^(\d+) frames?/.exec(summary3)?.[1]);
check("L3 frame count matches the plan (animated page sampled, static page held)", gce === framesExpected && gce >= 3, `${gce} vs ${framesExpected}`);
const firstFrame = await page.evaluate(async (b64) => {
  if (!("ImageDecoder" in window)) return null;
  const dec = new ImageDecoder({ data: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), type: "image/gif" });
  await dec.tracks.ready;
  const { image } = await dec.decode({ frameIndex: 0 });
  const c = new OffscreenCanvas(image.displayWidth, image.displayHeight);
  const x = c.getContext("2d");
  x.drawImage(image, 0, 0);
  const shape = [...x.getImageData(Math.round(1450 / 6), Math.round(750 / 6), 1, 1).data];
  image.close(); // decoded frames must be closed, or Chrome logs a VideoFrame GC error later
  const count = dec.tracks.selectedTrack.frameCount;
  dec.close();
  return { count, shape };
}, Buffer.from(gb4d).toString("base64"));
check("L3 GIF decodes; first frame shows page 1 (blue square)", !firstFrame || (firstFrame.count === gce && firstFrame.shape[2] > 180 && firstFrame.shape[0] < 90), JSON.stringify(firstFrame));
check("L3 GIF stays small", gb4d.length < 2_000_000, `${gb4d.length} bytes`);
await page.keyboard.press("Escape");
await page.screenshot({ path: join(OUT, "batch4d-editor.png") });

// ================= Batch 4E-1: Elements pills, Graphics library, palette tint, stickers, recents =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
// Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
await page.getByRole("menuitem", { name: "Create new design" }).hover();
await page.getByRole("menuitem", { name: /^Presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
const nElTab = page.getByRole("tab", { name: "Elements" });
if ((await nElTab.getAttribute("aria-selected")) === "true" && (await page.getByRole("tabpanel").count())) await nElTab.click();
await nElTab.click();
const nPanel = page.getByRole("tabpanel", { name: "Elements" });
const nPill = (name) => nPanel.getByRole("tab", { name, exact: true });
const nRegion = (name) => nPanel.getByRole("region", { name, exact: true });

// N1. Batch 6R: the landing view is the search bar + the 3 x 3 "Browse categories" grid, nothing else
const nOpen = (name) => openElementCategory(name);
const nBack = () => nPanel.getByRole("button", { name: "Back to all elements" }).click();
const nChip = (name) => nPanel.getByRole("tablist", { name: / collections$/ }).getByRole("tab", { name, exact: true });
const catTiles = await nRegion("Browse categories").getByRole("button").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
check("N1 Browse categories: the 13 parent tiles in order (Batch 10: 3D, Sheets, Forms; Batch 11: Animations)", catTiles.join(",") === "Shapes,Graphics,Photos,Videos,Audio,3D,Animations,Tables,Sheets,Forms,Charts,Frames,Grids", catTiles.join(","));
const n1regions = await nPanel.locator("section[aria-label]").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
const n1tiles = await nPanel.locator("[data-recent], [data-starred], [data-graphic], [data-sticker], [data-photo], [data-chart-preset], [data-table], [data-layout]").count();
check("N1 landing: only Browse categories (no carousels, no Recently used / Starred strips)", n1regions.join(",") === "Browse categories" && n1tiles === 0, `${n1regions.join(",")} tiles=${n1tiles}`);

const gWait = async (fn, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await page.waitForTimeout(100);
  }
  return false;
};
// N2. Graphics drill-down (Batch 6B): 12 library section carousels + Stickers with SVG previews, Icons section
await nOpen("Graphics");
const gSections = ["Featured & Recommended", "Lines & Dividers", "Arrows & Pointers", "Badges & Ribbons", "Abstract & Organic Blobs", "Geometric & Patterns", "Floral & Botanical", "Event & Celebration", "Business & Infographic", "Social & UI Elements", "Hand-drawn & Doodles", "Decorative Borders & Corners + Stickers & Reactions"];
const gCounts = [];
for (const n of gSections) {
  await nRegion(n).scrollIntoViewIfNeeded();
  const r = nRegion(n).locator("[data-graphic] svg");
  await gWait(async () => (await r.count()) === 4, 8000);
  gCounts.push(await r.count());
}
check("N2 Graphics: 12 section carousels x 4 SVG previews (packs load lazily)", gCounts.length === 12 && gCounts.every((c) => c === 4), gCounts.join(","));
await nRegion("Icons").getByRole("button", { name: /icon to the canvas$/ }).first().waitFor({ timeout: 10000 });
check("N2 Icons section under Graphics", (await nRegion("Icons").getByRole("button", { name: /icon to the canvas$/ }).count()) === 18);
await nRegion("Badges & Ribbons").scrollIntoViewIfNeeded();

// N3. Insert a graphic (one step) + multi-colour palette tint (one step per colour)
let c4e = (await savedDoc()).pages[0].elements.length;
await nPanel.getByRole("button", { name: "Add Star badge graphic to the canvas" }).click();
let d4e = await savedDoc();
const badge = d4e.pages[0].elements.at(-1);
check("N3 graphic inserted as sanitized multi-colour SVG", d4e.pages[0].elements.length === c4e + 1 && badge.type === "svg" && badge.recolor === false && badge.name === "Star badge" && !/on\w+=|<script/i.test(badge.markup));
const palGroup = page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("group", { name: "Graphic colours" });
const swatchCount = await palGroup.locator("[data-slot-color]").count();
check("N3 toolbar shows one swatch per palette colour (star badge: blue + yellow)", swatchCount === 2, String(swatchCount));
// Batch 6B: each slot opens the shared picker (Document / Brand Kit / Default colours / hex).
await palGroup.getByRole("button", { name: "Graphic colour 1 of 2", exact: true }).click();
await page.getByRole("textbox", { name: "Graphic colour 1 hex" }).fill("#13a5c8");
await page.getByRole("textbox", { name: "Graphic colour 1 hex" }).press("Enter");
await palGroup.getByRole("button", { name: "Graphic colour 1 of 2", exact: true }).click();
d4e = await savedDoc();
const badgeNode = els().last();
check("N3 palette slot recoloured on canvas", d4e.pages[0].elements.at(-1).colors?.[0] === "#13a5c8" && (await badgeNode.locator('[fill="#13a5c8"]').count()) > 0 && (await badgeNode.locator('[fill="#1d4ed8"]').count()) === 0);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("Control+z");
d4e = await savedDoc();
check("N3 recolour undone in one step", !d4e.pages[0].elements.at(-1).colors && d4e.pages[0].elements.length === c4e + 1);
await page.keyboard.press("Control+z");
check("N3 insert undone in one step", (await savedDoc()).pages[0].elements.length === c4e);
await page.keyboard.press("Control+y");

// N4. Drag a graphic onto a frame: fills it (no new element)
await nOpen("Frames");
await nPanel.getByRole("button", { name: "Add Circle frame to the canvas" }).click();
await page.keyboard.press("Escape");
const nFrame = page.locator("[data-element-id]").filter({ has: page.locator('[data-frame="empty"]') });
await nFrame.waitFor();
c4e = (await savedDoc()).pages[0].elements.length;
await nOpen("Graphics");
await nPanel.getByRole("button", { name: "Add Flower graphic to the canvas" }).dragTo(nFrame);
await page.waitForTimeout(300);
d4e = await savedDoc();
const filledFrame = d4e.pages[0].elements.find((e) => e.type === "frame");
check("N4 graphic dropped on a frame fills it with an SVG picture", d4e.pages[0].elements.length === c4e && filledFrame?.image?.src.startsWith("data:image/svg+xml") === true);

// N5. Stickers carry an animation (Graphics › Stickers chip)
await nChip("Stickers").click();
check("N5 Stickers chip lists 8 animated stickers", (await nPanel.locator("[data-sticker]").count()) === 8);
await nPanel.getByRole("button", { name: "Add Pop heart sticker to the canvas" }).click();
d4e = await savedDoc();
check("N5 sticker inserted with its Pop animation", d4e.pages[0].elements.at(-1).type === "svg" && d4e.pages[0].elements.at(-1).animation?.kind === "pop");
await page.keyboard.press("Escape");

// N6. Instant search: result tabs (cross-category)
const nSearch = nPanel.getByRole("searchbox", { name: "Search elements" });
await nBack();
await nSearch.fill("arrow");
// Batch 6B: the 6 built-in arrows lead. Batch 27: the All view previews at most 6 per section, with "See all"
// for the rest (the library arrows are checked in the Graphics pill below).
const n6legacy = ["bold-arrow", "curved-arrow", "sketch-arrow", "cycle-arrows", "double-arrow", "chevrons"];
await gWait(async () => (await nRegion("Graphics").locator("[data-graphic]").count()) === 6, 8000);
const n6all = await nRegion("Graphics").locator("[data-graphic]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-graphic")));
check("N6 searching shows result tabs; arrow graphics found instantly (6 built-in lead the 6-tile preview + See all)",
  (await nPanel.getByRole("tablist", { name: "Result type" }).count()) === 1 && n6all.length === 6 && n6legacy.every((id) => n6all.includes(id)) &&
    (await nPanel.getByRole("button", { name: "See all graphics", exact: true }).count()) === 1, n6all.join(","));
await nPill("Graphics").click();
await gWait(async () => (await nRegion("Graphics library").locator("[data-graphic]").count()) >= 24, 8000);
const n6lib = await nRegion("Graphics library").locator("[data-graphic]").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
// Expected hits from the served manifest with the catalogue's rule (title, tags or section name contain the term): tags count too,
// e.g. "Growth chart" draws an arrow and is tagged "arrow".
const n6man = await (await fetch(`${BASE}/graphics/graphics-v1.json`)).json();
const n6sec = Object.fromEntries(n6man.sections.map((x) => [x.id, x.label]));
const n6want = new Set(n6man.items.filter((i) => `${i.n} ${i.t} ${n6sec[i.s]}`.toLowerCase().includes("arrow")).map((i) => `Add ${i.n} graphic to the canvas`));
const n6total = Number((await nRegion("Graphics library").locator("h3").first().innerText()).match(/·\s*(\d+)/)?.[1] ?? -1);
check("N6 Graphics tab: only matching graphics (built-in Arrows + every library match, nothing else)",
  (await nRegion("Arrows").locator("[data-graphic]").count()) === 6 && (await nRegion("Badges").count()) === 0 && n6lib.length >= 24 && n6lib.every((l) => n6want.has(l)) && n6total === n6want.size,
  `${n6lib.length}/${n6total} of ${n6want.size}: ${n6lib.filter((l) => !n6want.has(l)).slice(0, 3).join(" | ")}`);
await nSearch.fill("pie");
await nPill("Charts").click();
const pieHits = await nPanel.locator("[data-chart-preset]").count();
check("N6 Charts tab filters the chart library", pieHits > 0 && pieHits < 24, String(pieHits));
await nPill("Grids").click();
check("N6 no-match message", (await nPanel.getByText(/No grids or tables match/).count()) === 1);
await nPill("All").click();
await nSearch.fill("");

// N7. Charts drill-down: the whole library inline (24 types) + Start with data
await nOpen("Charts");
check("N7 Charts drill-down: 24 chart types and Start with data", (await nPanel.locator("[data-chart-preset] svg[data-chart]").count()) === 24 && (await nPanel.getByRole("button", { name: "Start with data" }).count()) === 1);

// N8. Recently used persists across reload (Batch 6R: shown in the search field's focus dropdown + per parent)
await nBack();
const recentKeys = async () => {
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await nPanel.getByRole("searchbox", { name: "Search elements" }).click();
  const dd = page.getByRole("dialog", { name: "Search suggestions" });
  await dd.waitFor();
  const keys = await dd.getByRole("region", { name: "Recently used" }).locator("[data-recent]").evaluateAll((ns) => ns.map((n) => n.dataset.recent));
  await page.keyboard.press("Escape");
  return keys;
};
const r8 = await recentKeys();
await nOpen("Graphics");
const r8graphics = await nRegion("Recently used").locator("[data-recent]").evaluateAll((ns) => ns.map((n) => n.dataset.recent));
await nOpen("Shapes");
const r8shapes = await nRegion("Recently used").locator("[data-recent]").evaluateAll((ns) => ns.map((n) => n.dataset.recent));
await nBack();
check("N8 parent drill-downs show only their own recents (Graphics: stickers + graphics; Shapes: none of those)",
  r8graphics[0] === "sticker:pop-heart" && r8graphics.includes("graphic:star-badge") && r8graphics.every((k) => /^(graphic|sticker|icon|iconify):/.test(k)) && !r8shapes.some((k) => /^(graphic|sticker):/.test(k)),
  `graphics=${r8graphics.join(",")} shapes=${r8shapes.join(",")}`);
await page.waitForTimeout(800);
await reloadSignedIn(page);
await page.getByRole("banner").waitFor();
await page.getByRole("tab", { name: "Elements" }).waitFor();
if ((await page.getByRole("tabpanel", { name: "Elements" }).count()) === 0) await page.getByRole("tab", { name: "Elements" }).click();
const r8b = await recentKeys();
const stored8 = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:recents:v1") ?? "null"));
check("N8 Recently used: newest first, persisted across reload (versioned envelope)",
  r8[0] === "sticker:pop-heart" && r8.includes("graphic:star-badge") && r8b.join() === r8.join() && stored8?.version === 1, `before=${r8.join(",")} after=${r8b.join(",")} v=${stored8?.version}`);

// N9. Opening / leaving drill-downs and switching chips never moves the stage, bars or drawer; CLS 0
async function pillSteps(act, only) {
  await page.evaluate((only) => {
    const q = (s) => document.querySelector(s);
    const all = { stage: "main .overflow-auto", page: 'main [role="group"]', top: '[role="banner"]', bottom: '[role="contentinfo"]', search: '#rail-panel input[type="search"]', pills: '#rail-panel [role="tablist"]', drawer: "#rail-panel" };
    const pick = only ? Object.fromEntries(Object.entries(all).filter(([k]) => only.includes(k))) : all;
    const rows = [];
    const t0 = performance.now();
    let cls = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (cls += e.value))).observe({ type: "layout-shift" });
    window.__pillProbe = new Promise((done) => {
      const tick = () => {
        rows.push(Object.fromEntries(Object.entries(pick).map(([k, s]) => { const b = q(s)?.getBoundingClientRect(); return [k, b ? `${b.left.toFixed(1)},${b.top.toFixed(1)},${b.width.toFixed(1)},${b.height.toFixed(1)}` : ""]; })));
        if (performance.now() - t0 < 500) requestAnimationFrame(tick);
        else done({ rows, cls });
      };
      requestAnimationFrame(tick);
    });
  }, only ?? null);
  await act();
  const { rows, cls } = await page.evaluate(() => window.__pillProbe);
  const moved = Object.keys(rows[0]).filter((k) => rows.some((r) => r[k] !== rows[0][k]));
  return { moved, cls };
}
// The drawer has just reopened after the reload: let its 160 ms content slide-in finish first.
await page.waitForFunction(() => !document.querySelector("[data-drawer-content]")?.getAnimations().length, null, { timeout: 5000 });
const n9 = [];
const frameKeys = ["stage", "page", "top", "bottom", "drawer"];
// Batch 10 / 11: 3D, Animations, Sheets and Forms are top-level parents; only Mockups stays nested.
const N9_NESTED = { Frames: ["Mockups"] };
for (const name of ["Shapes", "Graphics", "Photos", "Videos", "Audio", "3D", "Animations", "Tables", "Sheets", "Forms", "Charts", "Frames", "Grids"]) {
  n9.push([`open ${name}`, await pillSteps(() => nRegion("Browse categories").getByRole("button", { name, exact: true }).click(), frameKeys)]);
  for (const kid of N9_NESTED[name] ?? []) {
    n9.push([`${name} > See all ${kid}`, await pillSteps(() => nPanel.getByRole("button", { name: `See all ${kid}`, exact: true }).click(), frameKeys)]);
    n9.push([`back ${kid} -> ${name}`, await pillSteps(() => nPanel.getByRole("button", { name: `Back to ${name}` }).click(), frameKeys)]);
  }
  n9.push([`back ${name}`, await pillSteps(() => nBack(), frameKeys)]);
}
await nOpen("Shapes");
// Batch 6S: carousel paging, each sub-category's See all (sticky header + style chips) and Back to Shapes.
const N9_SHAPES = ["Lines & Connectors", "Basic Geometric", "Polygons", "Stars & Bursts", "Arrows & Pointers", "Flowchart", "Speech Bubbles & Callouts", "Banners, Ribbons & Badges", "Organic, Clouds, Hearts & Symbols"];
const n9btn = (name) => nPanel.getByRole("button", { name, exact: true });
n9.push(["Next page Basic Geometric", await pillSteps(() => n9btn("Next page of Basic Geometric").click())]);
n9.push(["Previous page Basic Geometric", await pillSteps(() => n9btn("Previous page of Basic Geometric").click())]);
for (const name of N9_SHAPES) {
  n9.push([`See all ${name}`, await pillSteps(() => n9btn(`See all ${name}`).click(), frameKeys)]);
  for (const v of ["Filled", "Outline", "Lines", "All"]) n9.push([`${name} chip ${v}`, await pillSteps(() => nPanel.getByRole("tablist", { name: `${name} styles` }).getByRole("tab", { name: v, exact: true }).click())]);
  n9.push([`back ${name} -> Shapes`, await pillSteps(() => n9btn("Back to Shapes").click(), frameKeys)]);
}
await nBack();
const n9bad = n9.filter(([, r]) => r.moved.length || r.cls > 0.001);
check("N9 drill-downs + chips: stage, page, bars, drawer (and in-drill-down search + chips) never move; CLS 0", n9bad.length === 0, n9bad.map(([n, r]) => `${n}:${r.moved.join("+")}/${r.cls}`).join(" ") || `${n9.length} transitions`);
await page.screenshot({ path: join(OUT, "batch4e1-elements.png") });

// ================= Batch 4E-2: Font drawer, preview, recents, pairings, typography, uploads =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
// Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
await page.getByRole("menuitem", { name: "Create new design" }).hover();
await page.getByRole("menuitem", { name: /^Presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await page.getByRole("tab", { name: "Text" }).click();
await page.getByRole("button", { name: "Add a heading" }).click();
await settle();
const pText = () => savedDoc().then((d) => d.pages[0].elements.find((e) => e.type === "text"));
const pNode = els().filter({ has: page.locator(".easel-text") }).first();
const pFamily = () => pNode.locator(".easel-text").evaluate((n) => getComputedStyle(n).fontFamily);
const pStart = await pText();

// P1. Toolbar font button opens the Font drawer: Font | Text styles, search, six category tabs.
await page.getByRole("button", { name: /^Toggle font selector, current font: / }).click();
const fPanel = page.locator("#rail-panel");
await fPanel.getByRole("searchbox", { name: "Search fonts" }).waitFor();
const fCats = await fPanel.getByRole("tablist", { name: "Font categories" }).getByRole("tab").allInnerTexts();
check("P1 font drawer: Font / Text styles tabs, search, category tabs", (await fPanel.getByRole("tablist", { name: "Font drawer" }).getByRole("tab").allInnerTexts()).join(",") === "Font,Text styles" && fCats.join(",") === "All,Sans serif,Serif,Display,Handwriting,Monospace", fCats.join(","));
check("P1 browse sections: Document fonts, Brand Kit, All fonts", (await fPanel.getByRole("region", { name: "Document fonts" }).count()) === 1 && (await fPanel.getByRole("region", { name: "Brand Kit" }).count()) === 1 && (await fPanel.getByRole("region", { name: "All fonts" }).locator("[data-font-row]").count()) >= 40);

// P2. Category tabs and search filter instantly.
await fPanel.getByRole("tab", { name: "Monospace" }).click();
// Batch 4E-3: the extended catalogue adds ~45 more monospace families (manifest loaded when the drawer opened).
await fPanel.locator("[data-font-row='Roboto Mono']").waitFor({ timeout: 10000 }).catch(() => {});
const monoRows = await fPanel.getByRole("region", { name: "Results" }).locator("[data-font-row]").evaluateAll((ns) => ns.map((n) => n.dataset.fontRow));
check("P2 Monospace tab: bundled monospace first, then the extended catalogue", monoRows.slice(0, 3).join(",") === "JetBrains Mono,Space Mono,IBM Plex Mono" && monoRows.length > 20, `${monoRows.length}: ${monoRows.slice(0, 5).join(",")}`);
await fPanel.getByRole("tab", { name: "All", exact: true }).click();
await fPanel.getByRole("searchbox", { name: "Search fonts" }).fill("script");
const scriptRows = await fPanel.locator("[data-font-row]").evaluateAll((ns) => ns.map((n) => n.dataset.fontRow));
check("P2 search 'script' finds handwriting fonts", scriptRows.length >= 3 && scriptRows.includes("Pacifico"), scriptRows.join(","));

// P3. Hover previews on the selected text without touching the document or history.
const pacifico = fPanel.getByRole("button", { name: "Pacifico", exact: true });
await pacifico.hover();
await page.waitForFunction(() => !!document.querySelector("[data-font-preview='Pacifico']"));
for (let i = 0; i < 40 && !(await pFamily()).includes("Pacifico"); i++) await page.waitForTimeout(100);
const previewFam = await pFamily();
const docDuring = await pText();
check("P3 hover previews the font on the selected text", previewFam.includes("Pacifico"), previewFam);
check("P3 preview leaves the saved document unchanged", docDuring.fontFamily === pStart.fontFamily && docDuring.height === pStart.height);
await fPanel.getByRole("searchbox", { name: "Search fonts" }).hover();
await page.waitForFunction(() => !document.querySelector("[data-font-preview]"));
check("P3 leaving the list restores the real font", !(await pFamily()).includes("Pacifico"));

// P4. Click commits one undo step; it becomes Recently used and persists across reload.
await pacifico.click();
for (let i = 0; i < 40 && !(await pText()).fontFamily.includes("Pacifico"); i++) await page.waitForTimeout(100);
check("P4 click applies the font", (await pText()).fontFamily.includes("Pacifico"));
await page.evaluate(() => document.activeElement?.blur());
await pressUndo();
const pUndo = await pText();
check("P4 undo restores the previous font in one step (heading kept)", !!pUndo && pUndo.fontFamily === pStart.fontFamily);
await page.keyboard.press("Control+y");
await fPanel.getByRole("searchbox", { name: "Search fonts" }).fill("");
check("P4 Recently used lists Pacifico", (await fPanel.getByRole("region", { name: "Recently used" }).locator('[data-font-row="Pacifico"]').count()) === 1);
const fontRec = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:recent-fonts:v1") ?? "null"));
check("P4 recent fonts stored as a versioned envelope", fontRec?.version === 1 && fontRec.items[0]?.family === "Pacifico", JSON.stringify(fontRec));

// P5. Text styles: a pairing applies heading/body fonts in one step.
await fPanel.getByRole("tab", { name: "Text styles" }).click();
check("P5 Text styles lists the font pairings", (await fPanel.locator("[data-pairing]").count()) === 10);
await fPanel.getByRole("button", { name: "Apply Playfair Display and Inter pairing" }).click();
for (let i = 0; i < 40 && !(await pText()).fontFamily.includes("Playfair"); i++) await page.waitForTimeout(100);
const pPair = await pText();
check("P5 pairing sets the heading font + weight", pPair.fontFamily.includes("Playfair Display") && pPair.fontWeight === 700, `${pPair.fontFamily} ${pPair.fontWeight}`);

// P6. Weight + italic for the current font.
await fPanel.getByRole("tab", { name: "Font", exact: true }).click();
await fPanel.getByRole("combobox", { name: "Font weight" }).selectOption("900");
for (let i = 0; i < 40 && (await pText()).fontWeight !== 900; i++) await page.waitForTimeout(100);
await fPanel.getByRole("button", { name: "Italic style" }).click();
for (let i = 0; i < 40 && !(await pText()).italic; i++) await page.waitForTimeout(100);
const pStyle = await pText();
check("P6 font weight + italic applied", pStyle.fontWeight === 900 && pStyle.italic === true, `${pStyle.fontWeight} ${pStyle.italic}`);

// P7. Toolbar: font size steppers (one step per click) and text case.
const tbar = page.getByRole("toolbar", { name: "Selection toolbar" });
const size0 = (await pText()).fontSize;
await tbar.getByRole("group", { name: "Font size" }).getByRole("button", { name: "Increase font size" }).click();
const size1 = (await pText()).fontSize;
await tbar.getByRole("button", { name: "Decrease font size" }).click();
await tbar.getByRole("button", { name: "Decrease font size" }).click();
const size2 = (await pText()).fontSize;
check("P7 font size steppers follow the preset ladder", size0 === 96 && size1 === 120 && size2 === 80, `${size0}→${size1}→${size2}`);
await pressUndo();
check("P7 each stepper click is one undo step", (await pText()).fontSize === 96);
await tbar.getByRole("button", { name: "Text case" }).click();
await page.getByRole("button", { name: "Title Case" }).click();
const pCase = await pText();
check("P7 Title Case rewrites the text (markup kept)", /^Add A Heading$/.test(pCase.html.replace(/<[^>]+>/g, "")), pCase.html);
await pressUndo();
check("P7 text case undone in one step", /^Add a heading$/.test((await pText()).html.replace(/<[^>]+>/g, "")));

// P8. Upload a font: licence gate, signature check, embed, apply, undo.
await fPanel.getByRole("button", { name: "Upload a font" }).click();
const fileIn = fPanel.getByLabel("Choose font file");
check("P8 file picker disabled until the licence box is ticked", await fileIn.isDisabled());
await fPanel.getByRole("checkbox").check();
await fileIn.setInputFiles({ name: "fake.woff2", mimeType: "font/woff2", buffer: Buffer.from("<svg onload=alert(1)>") });
await fPanel.getByRole("alert").waitFor();
check("P8 a non-font file is rejected", (await fPanel.getByRole("alert").innerText()).includes("not a font") && !(await savedDoc()).fonts);
await fileIn.setInputFiles(join(process.cwd(), "node_modules/next/dist/next-devtools/server/font/geist-latin.woff2"));
await fPanel.getByRole("status").filter({ hasText: "added" }).waitFor({ timeout: 10000 });
const pFonts = (await savedDoc()).fonts ?? [];
check("P8 real font embedded in the design", pFonts.length === 1 && pFonts[0].family === "geist-latin" && pFonts[0].src.startsWith("data:font/woff2;base64,"), pFonts.map((f) => f.family).join(","));
await fPanel.getByRole("region", { name: "Uploaded fonts" }).getByRole("button", { name: "geist-latin", exact: true }).click();
for (let i = 0; i < 40 && !(await pText()).fontFamily.includes("geist-latin"); i++) await page.waitForTimeout(100);
await page.waitForFunction(() => document.fonts.check('32px "geist-latin"'), null, { timeout: 5000 }).catch(() => {});
check("P8 uploaded font applied and rendered", (await pText()).fontFamily.includes("geist-latin") && (await page.evaluate(() => document.fonts.check('32px "geist-latin"'))) && (await pFamily()).includes("geist-latin"));

// P9. Switching font category tabs never moves the stage, bars, drawer, search box or tab rows; CLS 0.
await fPanel.getByRole("tab", { name: "All", exact: true }).click();
await settle();
const p9 = [];
for (const name of ["Sans serif", "Serif", "Display", "Handwriting", "Monospace", "All"]) p9.push([name, await pillSteps(() => fPanel.getByRole("tab", { name, exact: true }).click())]);
const p9bad = p9.filter(([, r]) => r.moved.length || r.cls > 0.001);
check("P9 switching font categories: nothing outside the list moves; CLS 0", p9bad.length === 0, p9bad.map(([n, r]) => `${n}:${r.moved.join("+")}/${r.cls}`).join(" ") || `${p9.length} switches`);
const p9b = await pillSteps(async () => {
  await page.getByRole("button", { name: "Close font panel" }).click();
  await page.getByRole("button", { name: /^Toggle font selector, current font: / }).click();
});
check("P9 reopening the font drawer from the toolbar: stage and bars stay put", !p9b.moved.some((k) => k === "stage" || k === "page" || k === "top" || k === "bottom"), p9b.moved.join("+") || "none");
await page.screenshot({ path: join(OUT, "batch4e2-fonts.png") });

// ================= Batch 4E-3: extended Google Fonts catalogue (lazy manifest, light previews) =================
// P10. One manifest request; the list is paged (> 1,000 fonts, a few dozen rows in the DOM); rows preview with
// tiny text-subset faces (fonts.gstatic.com/l/font) and only full faces for fonts actually used are fetched.
await fPanel.getByRole("tab", { name: "All", exact: true }).click();
await fPanel.locator("[data-font-list-total]").waitFor();
const p10a = await page.evaluate(() => {
  const list = document.querySelector("#rail-panel [data-font-list-total]");
  return { total: Number(list?.getAttribute("data-font-list-total")), rows: list?.querySelectorAll("[data-font-row]").length ?? 0 };
});
check("P10 extended catalogue: > 1,000 fonts, list rendered in pages", p10a.total > 1000 && p10a.rows <= 120, `${p10a.rows}/${p10a.total}`);
await fPanel.getByRole("tab", { name: "Display", exact: true }).click();
await page.waitForTimeout(1500);
const p10net = await page.evaluate(() => {
  const r = performance.getEntriesByType("resource").map((e) => e.name);
  return {
    manifest: r.filter((n) => n.includes("/fonts/google-fonts-v1.json")).length,
    previews: r.filter((n) => n.startsWith("https://fonts.gstatic.com/l/font")).length,
    full: r.filter((n) => n.startsWith("https://fonts.gstatic.com/s/")).length,
    previewCss: r.filter((n) => n.includes("fonts.googleapis.com/css2") && n.includes("&text=")).length,
    loadedPreviews: [...document.fonts].filter((f) => f.family.replace(/"/g, "").startsWith("Easel Preview ") && f.status === "loaded").length,
  };
});
check("P10 manifest fetched once (static file, no backend)", p10net.manifest === 1, JSON.stringify(p10net));
check("P10 previews are lazy text subsets, not hundreds of full fonts", p10net.loadedPreviews >= 10 && p10net.previewCss <= 200 && p10net.full <= 30, JSON.stringify(p10net));

// Scrolling deep into a category appends rows below; the stage, bars and sticky search never move (CLS 0).
const p10s = await page.evaluate(async () => {
  const q = (s) => document.querySelector(s);
  const body = q("#rail-panel [data-rail-body]");
  const pick = { stage: "main .overflow-auto", page: 'main [role="group"]', top: '[role="banner"]', bottom: '[role="contentinfo"]', search: '#rail-panel input[type="search"]', drawer: "#rail-panel" };
  const rect = (s) => { const b = q(s)?.getBoundingClientRect(); return b ? `${b.left.toFixed(1)},${b.top.toFixed(1)},${b.width.toFixed(1)},${b.height.toFixed(1)}` : ""; };
  let cls = 0;
  const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (cls += e.value)));
  po.observe({ type: "layout-shift" });
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const rows0 = document.querySelectorAll("#rail-panel [data-font-row]").length;
  // The Font / Text styles tabs scroll away first; measure once the search header is pinned.
  body.scrollTop = 200;
  await frames();
  const first = Object.fromEntries(Object.keys(pick).map((k) => [k, rect(pick[k])]));
  const moved = new Set();
  let previewed = false;
  for (let i = 0; i < 40; i++) {
    body.scrollTop += 400;
    await frames();
    for (const k of Object.keys(pick)) if (rect(pick[k]) !== first[k]) moved.add(k);
    previewed ||= !!document.querySelector("[data-font-preview]");
  }
  await new Promise((r) => setTimeout(r, 400));
  previewed ||= !!document.querySelector("[data-font-preview]");
  po.disconnect();
  const rows1 = document.querySelectorAll("#rail-panel [data-font-row]").length;
  body.scrollTop = 0;
  return { rows0, rows1, moved: [...moved], cls, previewed };
});
check("P10 scrolling the font list appends rows; stage, bars and search never move; CLS 0", p10s.rows1 > p10s.rows0 && !p10s.moved.length && p10s.cls < 0.001, JSON.stringify(p10s));
check("P10 scrolling under a still pointer never previews fonts on the canvas", !p10s.previewed);
await page.waitForTimeout(1500);
const p10after = await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.name.includes("fonts.googleapis.com/css2") && e.name.includes("&text=")).length);
check("P10 a fast scroll skips previews for rows already scrolled past", p10after - p10net.previewCss < p10s.rows1 / 2 && p10after - p10net.previewCss > 0, `${p10after - p10net.previewCss} previews for ${p10s.rows1} rows scrolled`);

// P11. Apply an extended-catalogue font: one undo step, rendered with the real face, embedded in SVG export.
await fPanel.getByRole("tab", { name: "All", exact: true }).click();
await fPanel.getByRole("searchbox", { name: "Search fonts" }).fill("Abel");
const abelRow = fPanel.getByRole("button", { name: "Abel", exact: true });
await abelRow.click();
for (let i = 0; i < 60 && !(await pText()).fontFamily.includes("Abel"); i++) await page.waitForTimeout(100);
await page.waitForFunction(() => document.fonts.check('32px "Abel"'), null, { timeout: 15000 }).catch(() => {});
const pAbel = await pText();
check("P11 extended font applied with its category fallback and rendered", pAbel.fontFamily === '"Abel", system-ui, sans-serif' && (await pFamily()).includes("Abel") && (await page.evaluate(() => document.fonts.check('32px "Abel"'))), pAbel.fontFamily);
await page.evaluate(() => document.activeElement?.blur());
await pressUndo();
check("P11 undo restores the previous font in one step", !(await pText()).fontFamily.includes("Abel"), (await pText()).fontFamily);
await page.keyboard.press("Control+y");
for (let i = 0; i < 40 && !(await pText()).fontFamily.includes("Abel"); i++) await page.waitForTimeout(100);
await fPanel.getByRole("searchbox", { name: "Search fonts" }).fill("");
await page.getByRole("button", { name: "Close font panel" }).click();
await openDownload("SVG");
const svgAbel = await runDownload();
await page.keyboard.press("Escape");
const svgAbelText = Buffer.from(svgAbel.bytes).toString("utf8");
const faces = [...svgAbelText.matchAll(/@font-face\s*\{[^}]*?font-family:\s*['"]?([^'";]+)['"]?\s*;/g)].map((m) => m[1]);
check(
  "P11 SVG export embeds only fonts used on the canvas (Abel as data URL; unused upload and preview faces left out)",
  faces.includes("Abel") && /url\("data:font\/[a-z0-9]+;base64,/.test(svgAbelText) && !faces.includes("geist-latin") && !faces.some((f) => f.startsWith("Easel Preview")) && !/url\(\s*["']?https?:/.test(svgAbelText),
  [...new Set(faces)].join(","),
);

// ================= Batch 4F: image export quality (1×/2×/3×, PNG/JPG quality, duotone preserved) =================
async function onlyPage(n) {
  await dlDialog().getByRole("button", { name: "Select pages" }).click();
  // Check then uncheck "All pages" so an earlier single-page choice is cleared (otherwise two pages = ZIP).
  await dlDialog().getByRole("checkbox", { name: /^All pages/ }).check();
  await dlDialog().getByRole("checkbox", { name: /^All pages/ }).uncheck();
  await dlDialog().getByRole("checkbox", { name: `Page ${n}`, exact: true }).check();
  await dlDialog().getByRole("button", { name: "Done" }).click();
}
const pngPixels = (bytes, points) =>
  page.evaluate(
    async ([b64, pts]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext("2d");
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const colours = new Set();
      for (let i = 0; i < d.length; i += 4) colours.add((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]);
      return { colours: colours.size, at: pts.map(([px, py]) => [...x.getImageData(px, py, 1, 1).data]) };
    },
    [Buffer.from(bytes).toString("base64"), points],
  );
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Add page" }).click();
await settle();
const qPage = await pageTotal();
await openTab("Uploads");
// Re-upload: the media list from C1 may be gone after the earlier new-document steps.
await page.locator('input[type="file"]').setInputFiles(svgPath);
const qPhotoBtn = page.getByRole("button", { name: /photo\.svg/ }).first();
await qPhotoBtn.waitFor();
await qPhotoBtn.click();
await toolbar().getByRole("button", { name: "Edit", exact: true }).click();
await editRegion().getByRole("button", { name: "Duotone Custom" }).click();
await editRegion().getByLabel("Highlights colour").fill("#ff0000");
await editRegion().getByLabel("Shadows colour").fill("#0000ff");
await editRegion().getByRole("button", { name: "Go back" }).click();
await page.keyboard.press("Escape");
const qDoc = await savedDoc();
const qImg = qDoc.pages[qPage - 1].elements.find((e) => e.type === "image");
check("Q0 duotone image on a fresh page", qImg?.duotone?.highlight === "#ff0000" && qImg.duotone.shadow === "#0000ff", JSON.stringify(qImg?.duotone));
// Q1. 1× / 2× / 3× radio group: exact output sizes
await openDownload("PNG");
const sizeGroup = dlDialog().getByRole("radiogroup", { name: "Size" });
// Batch 8: 1× is labelled as the exact canvas size; a Custom width sits beside the presets.
const q1Labels = (await sizeGroup.getByRole("radio").allInnerTexts()).map((t) => t.trim()).join(",");
check("Q1 Size offers 1× Exact, 2× Crisp, 3× Print, Custom", q1Labels === "1× Exact,2× Crisp,3× Print,Custom", q1Labels);
await onlyPage(qPage);
await sizeGroup.getByRole("radio", { name: "3×" }).click();
check("Q1 3× shows the output pixel size", (await dlDialog().getByText(`${qDoc.size.width * 3} × ${qDoc.size.height * 3} px`).count()) === 1);
const q3 = await runDownload();
const q3h = new DataView(q3.bytes.buffer, q3.bytes.byteOffset);
check("Q1 3× PNG is exactly 3× the page", q3h.getUint32(16) === qDoc.size.width * 3 && q3h.getUint32(20) === qDoc.size.height * 3, `${q3h.getUint32(16)}x${q3h.getUint32(20)}`);
// Q2. Duotone survives export: the photo's centre (sky, light) maps onto the red→blue ramp with no green.
const cx3 = Math.round((qImg.x + qImg.width / 2) * 3);
const cy3 = Math.round((qImg.y + qImg.height / 4) * 3);
const q3px = (await pngPixels(q3.bytes, [[cx3, cy3]])).at[0];
check("Q2 exported PNG carries the custom duotone (red/blue, no green)", q3px[1] < 40 && q3px[0] > 110 && q3px[2] > 40, JSON.stringify(q3px));
await sizeGroup.getByRole("radio", { name: "2×" }).click();
const q2 = await runDownload();
const q2h = new DataView(q2.bytes.buffer, q2.bytes.byteOffset);
check("Q1 2× PNG is exactly 2× the page", q2h.getUint32(16) === qDoc.size.width * 2 && q2h.getUint32(20) === qDoc.size.height * 2);
// Q3. PNG quality: Best (lossless) vs Smaller file (≤256 colours), on a page with a >256-colour gradient image.
await page.keyboard.press("Escape");
const gradPath = join(OUT, "gradient.png");
writeFileSync(gradPath, Buffer.from((await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 256; c.height = 256; const x = c.getContext("2d"); for (let i = 0; i < 256; i++) for (let j = 0; j < 256; j += 4) { x.fillStyle = `rgb(${i},${j},${255 - i})`; x.fillRect(i, j, 1, 4); } return c.toDataURL("image/png"); })).split(",")[1], "base64"));
await page.getByRole("button", { name: "Add page" }).click();
await settle();
const gPage = await pageTotal();
await openTab("Uploads");
await page.locator('input[type="file"]').setInputFiles(gradPath);
const gradBtn = page.getByRole("button", { name: /gradient\.png/ }).first();
await gradBtn.waitFor();
await gradBtn.click();
await page.keyboard.press("Escape");
await openDownload("PNG");
await sizeGroup.getByRole("radio", { name: "1×" }).click();
await onlyPage(gPage);
const pngQ = dlDialog().getByRole("radiogroup", { name: "PNG quality" });
await pngQ.getByRole("radio", { name: "Best" }).click();
const pBest = await runDownload();
await pngQ.getByRole("radio", { name: "Smaller file" }).click();
const pSmall = await runDownload();
const cBest = (await pngPixels(pBest.bytes, [])).colours;
const cSmall = (await pngPixels(pSmall.bytes, [])).colours;
check("Q3 Smaller file PNG: ≤256 colours and fewer bytes than Best", cSmall <= 256 && cBest > 256 && pSmall.bytes.length < pBest.bytes.length, `best ${pBest.bytes.length}B/${cBest}c, smaller ${pSmall.bytes.length}B/${cSmall}c`);
await pngQ.getByRole("radio", { name: "Best" }).click();
// Q4. JPG quality changes the file size.
await openDownload("JPG");
await onlyPage(1);
await dlDialog().getByRole("slider", { name: "Quality" }).fill("30");
const j30 = await runDownload();
await dlDialog().getByRole("slider", { name: "Quality" }).fill("95");
const j95 = await runDownload();
check("Q4 JPG quality 30 is smaller than 95", sniff(j30.bytes) === "jpg" && j30.bytes.length < j95.bytes.length * 0.8, `${j30.bytes.length} vs ${j95.bytes.length}`);
// Q5. SVG export: the duotone image falls back to a raster picture (look preserved).
await openDownload("SVG");
await onlyPage(qPage);
const qSvg = Buffer.from((await runDownload()).bytes).toString("utf8");
check("Q5 SVG export keeps the duotone look as a rendered image", /href="data:image\/png;base64,/.test(qSvg) && !/foreignObject/.test(qSvg));
await page.keyboard.press("Escape");

// ================= Drawer stability: opening / switching panels never jitters the stage or bars =================
// (Full probe: scripts/drawer-jitter.mjs.) Samples rects every frame after each toggle:
// each box may move at most once (one layout step) and never return to an earlier value.
async function drawerSteps(act, extra = {}) {
  await page.evaluate((extra) => {
    const q = (s) => document.querySelector(s);
    const pick = { stage: 'main .overflow-auto', page: 'main [role="group"]', top: '[role="banner"]', bottom: '[role="contentinfo"]', ...extra };
    const rows = [];
    const t0 = performance.now();
    window.__drawerProbe = new Promise((done) => {
      const tick = () => {
        rows.push(Object.fromEntries(Object.entries(pick).map(([k, s]) => { const b = q(s)?.getBoundingClientRect(); return [k, b ? `${b.left.toFixed(1)},${b.top.toFixed(1)},${b.width.toFixed(1)},${b.height.toFixed(1)}` : ""]; })));
        if (performance.now() - t0 < 600) requestAnimationFrame(tick);
        else done(rows);
      };
      requestAnimationFrame(tick);
    });
  }, extra);
  await act();
  const rows = await page.evaluate(() => window.__drawerProbe);
  const out = {};
  for (const k of ["stage", "page", "top", "bottom", ...Object.keys(extra)]) {
    const runs = rows.map((r) => r[k]).filter((v, i, a) => i === 0 || v !== a[i - 1]);
    out[k] = { moves: runs.length - 1, revisits: runs.length - new Set(runs).size };
  }
  return out;
}
const m1 = [];
for (const name of ["Elements", "Brand", "Templates", "Text", "Text", "Uploads"]) m1.push([name, await drawerSteps(() => page.getByRole("tab", { name }).click())]);
const m1bad = m1.filter(([, r]) => r.stage.moves > 1 || r.page.moves > 1 || r.top.moves || r.bottom.moves || r.stage.revisits || r.page.revisits);
check("M1 drawer open / close / switch: stage and page move at most once, bars never move, no oscillation", m1bad.length === 0, m1bad.map(([n, r]) => `${n}:${JSON.stringify(r)}`).join(" ") || `${m1.length} toggles`);
const m2 = await page.evaluate(() => {
  const d = document.querySelector("#rail-panel");
  const body = d?.querySelector("[data-rail-body]");
  const cs = body && getComputedStyle(body);
  // transition-property defaults to "all" with a 0s duration: the durations are what matter.
  const ds = d ? getComputedStyle(d) : null;
  const animated = ds ? ds.transitionProperty.split(",").filter((_, i) => parseFloat(ds.transitionDuration.split(",")[i] ?? ds.transitionDuration) > 0).join(",") : "";
  return { transition: animated, anchor: cs?.overflowAnchor, gutter: cs?.scrollbarGutter, contain: cs?.contain, willChange: d?.querySelector("[data-drawer-content]")?.style.willChange ?? "" };
});
check("M2 drawer: no width transition; body has overflow-anchor none, stable gutter, containment; will-change cleared at rest",
  !/width|all/.test(m2.transition) && m2.anchor === "none" && /stable/.test(m2.gutter) && /layout|content|strict/.test(m2.contain) && m2.willChange === "", JSON.stringify(m2));

// Q6. Batch 4F zero layout shift: Image Edit controls (Filter dropdown, Duotone Custom view, Back) and the
// Download Size / PNG quality radios must not move the stage, page, bars, side panel or dialog at all.
await els().last().click(); // the gradient image from Q3 (only element on the active page)
await toolbar().getByRole("button", { name: "Edit", exact: true }).click();
await editRegion().waitFor();
const q6 = [];
const still = (r) => Object.values(r).every((v) => v.moves === 0);
const panelPick = { panel: "#rail-panel" };
const fBtn = editRegion().getByRole("button", { name: /^Filter, current: / });
q6.push(["filter open", await drawerSteps(() => fBtn.click(), panelPick)]);
q6.push(["filter pick", await drawerSteps(() => editRegion().getByRole("button", { name: "Filter Retro" }).click(), panelPick)]);
q6.push(["filter close", await drawerSteps(() => fBtn.click(), panelPick)]);
q6.push(["duotone custom", await drawerSteps(() => editRegion().getByRole("button", { name: "Duotone Custom" }).click(), panelPick)]);
q6.push(["custom back", await drawerSteps(() => editRegion().getByRole("button", { name: "Go back" }).click(), panelPick)]);
await openDownload("PNG");
const dlPick = { dialog: '[role="dialog"][aria-label="Download"]' };
for (const s of ["3×", "2×", "1×"]) q6.push([`size ${s}`, await drawerSteps(() => dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: s }).click(), dlPick)]);
for (const s of ["Smaller file", "Best"]) q6.push([`png ${s}`, await drawerSteps(() => dlDialog().getByRole("radiogroup", { name: "PNG quality" }).getByRole("radio", { name: s }).click(), dlPick)]);
await page.keyboard.press("Escape");
const q6bad = q6.filter(([, r]) => !still(r));
check("Q6 Image Edit + Download quality controls: zero layout shift (no box moves)", q6bad.length === 0, q6bad.map(([n, r]) => `${n}:${JSON.stringify(r)}`).join(" ") || `${q6.length} interactions`);

// ================= Batch 5: Google Drive storage, auth, projects, sync and sharing (fake GIS + fake Drive) =================
{
  const titleBox = () => page.getByRole("textbox", { name: "Design title" });
  const syncState = () => page.locator("[data-sync]").getAttribute("data-sync");
  const statusText = () => page.locator("[data-sync]").innerText();
  const waitFor = async (fn, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const designs = () => drive.byRole("design").filter((f) => !f.trashed);
  const projects = () => page.getByRole("tabpanel", { name: "Projects" });
  const dlg = (name) => page.getByRole("dialog", { name });
  const row = (name) => projects().getByRole("button", { name: `Open design ${name}`, exact: true });
  const more = async (name) => {
    await projects().getByRole("menuitem", { name: `More options for ${name}`, exact: true }).click();
  };
  const undoBtn = () => page.getByRole("menuitem", { name: "Undo" });
  // The fake account is test.user@kahanievents.in: Batch 20 locks the Workspace domain to kahanievents.in.
  const withConfig = (ctx) => ctx.addInitScript(([clientId, apiKey]) => (window.__EASEL_GOOGLE__ = { clientId, apiKey, domain: "kahanievents.in" }), [FAKE_CLIENT_ID, FAKE_API_KEY]);
  await page.keyboard.press("Escape");
  // Batch 17: the sections above ran signed in to their own fake Drive; from here on, a fresh one.
  const titleRect0 = await titleBox().boundingBox();
  await page.waitForTimeout(800); // browser autosave
  activeDrive = drive;
  await page.evaluate(() => localStorage.removeItem("easel:drive:binding:v1"));

  // R0. No OAuth client id: Kanvas can't be opened at all (strict sign-in); nothing is sent to Google.
  {
    const c0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await routeDrive(c0);
    const p0 = await c0.newPage();
    await p0.goto(`${BASE}/?view=editor`);
    await p0.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
    await p0.locator("[data-login-diagnostics]").waitFor();
    check("R0 no client id: / redirects to /login, Sign in disabled, no request to Google", (await p0.getByRole("button", { name: "Sign in with Google" }).isDisabled()) && (await p0.locator("#canvas, [data-element-id]").count()) === 0 && drive.calls.length === 0, `${drive.calls.length} calls`);
    check("R0 /login explains the missing client id; no offline way in", /isn.t set up for this site/.test(await p0.locator("[data-login-diagnostics]").innerText()) && (await p0.getByRole("button", { name: /offline|guest/i }).count()) === 0);
    await c0.close();
  }

  // R1. Configured, signed out: no session in memory and none kept by the server (Batch 26: a browser
  // without the kanvas_session cookie and without the sign-in hint), so the gate sends / to /login.
  const doc0 = await savedDoc();
  await page.context().clearCookies({ name: "kanvas_session" });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`${BASE}/?view=editor`);
  await page.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
  await page.getByRole("button", { name: "Sign in with Google" }).waitFor();
  check("R1 signed out: / redirects to /login?next=/?view=editor; the editor is never rendered", new URL(page.url()).searchParams.get("next") === "/?view=editor" && (await page.locator("#canvas, [data-element-id]").count()) === 0, page.url());
  check("R1 Workspace domain is stated on /login", (await page.locator('[data-login-domain="kahanievents.in"]').count()) === 1 && /@kahanievents\.in Google account/.test(await page.locator("section[aria-labelledby=login-title]").innerText()));
  check("R1 /login offers no offline or guest way in", (await page.getByRole("button", { name: /offline|guest|browser only/i }).count()) === 0 && !/Continue offline/.test(await page.locator("main").innerText()));

  // R2. Sign in (/login → editor): account badge, Easel Designs root, open design saved, no undo step, no top-bar shift, token in memory only.
  await signInThroughLogin(page);
  await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
  await waitFor(async () => (await syncState()) === "saved" && designs().length === 1);
  const rootId = drive.byRole("root")[0]?.id;
  const d0 = designs()[0];
  check("R2 GIS asked with the Workspace hd hint", (await page.evaluate(() => window.__FAKE_GIS__?.lastHd)) === "kahanievents.in");
  check("R2 sign in: badge, Easel Designs folder, open design saved to Drive", drive.byRole("root").length === 1 && drive.files.get(rootId).name === "Easel Designs" && d0?.name === doc0.title && inFolder26(drive, d0, rootId) && d0.appProperties.docId === doc0.id, `${d0?.name} / ${doc0.title}`);
  // Batch 7E: the Drive thumbnail is a full-size JPEG (it was a 320 px PNG that Drive showed as a tiny image on white).
  check("R2 Drive file: validated design JSON, schemaVersion 1, JPEG thumbnail", JSON.parse(drive.text(d0.id)).id === doc0.id && d0.appProperties.schemaVersion === "1" && d0.mimeType === "application/vnd.easel.design+json" && /^data:image\/jpeg;base64,\/9j\//.test(d0.thumbnailLink ?? ""));
  check("R2 signing in adds no undo step and doesn't move the top bar", (await undoBtn().isDisabled()) && JSON.stringify(await titleBox().boundingBox()) === JSON.stringify(titleRect0));
  const st = await page.evaluate(() => ({ local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage) }));
  // Batch 8: the token is held in memory only (never sessionStorage / localStorage).
  check("R2 access token in memory only (never sessionStorage or localStorage)", !st.session.includes(FAKE_TOKEN) && !st.local.includes(FAKE_TOKEN));
  await waitFor(() => drive.byRole("settings").length >= 3 && drive.byRole("uploads").length === 1);
  const settingNames = drive.byRole("settings").map((f) => f.name).sort().join(",");
  const sysId = drive.byRole("system")[0]?.id;
  check("R2 .easel holds brand kits, recents and font recents; Uploads folder made", settingNames === "brand-kits.json,font-recents.json,recents.json" && drive.byRole("settings").every((f) => f.parents[0] === sysId) && drive.files.get(sysId)?.parents[0] === rootId, settingNames);
  const localRecents = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:recents:v1") ?? "{\"items\":[]}").items.length);
  const driveRecents = JSON.parse(drive.text(drive.byRole("settings").find((f) => f.name === "recents.json").id)).items.length;
  check("R2 Recently used merged into Drive (prepared merge hook)", localRecents > 0 && driveRecents === localRecents, `${driveRecents}/${localRecents}`);

  // R3. Autosave (same file, name + content) and Ctrl+S.
  await titleBox().fill("Drive Q4 Review");
  check("R3 autosave: title edit saved to the same Drive file", (await waitFor(() => drive.files.get(d0.id).name === "Drive Q4 Review" && JSON.parse(drive.text(d0.id)).title === "Drive Q4 Review")) && designs().length === 1);
  await titleBox().fill("Drive Q4 Review!");
  const patches = () => drive.calls.filter((c) => c.method === "PATCH" && c.path.includes(d0.id)).length;
  const p0 = patches();
  await page.keyboard.press("Control+s");
  check("R3 Ctrl+S saves at once (before the 1.5 s autosave delay)", await waitFor(() => patches() > p0, 900));
  await titleBox().fill("Drive Q4 Review");
  await waitFor(() => drive.files.get(d0.id).name === "Drive Q4 Review");

  // R4. Projects: open design listed; New folder.
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await openTab("Projects");
  if (!(await projects().isVisible())) await page.getByRole("tab", { name: "Projects" }).click(); // tab selected but drawer closed
  await row("Drive Q4 Review").waitFor();
  check("R4 Projects lists the open design in Kanvas (the Drive folder keeps its legacy name)", (await projects().getByText("Open now").count()) === 1 && (await projects().getByRole("navigation", { name: "Folder path" }).innerText()).includes("Kanvas"));
  await projects().getByRole("button", { name: "New folder" }).click();
  await dlg("New folder").getByRole("textbox").fill("Clients");
  await dlg("New folder").getByRole("button", { name: "Create folder" }).click();
  await projects().getByRole("button", { name: "Open folder Clients" }).waitFor();
  const clients = drive.byRole("folder").find((f) => f.name === "Clients");
  check("R4 New folder created inside Easel Designs", clients?.parents[0] === rootId);

  // R5. Move to folder with a new subfolder.
  await more("Drive Q4 Review");
  await page.getByRole("menuitem", { name: "Move to folder…" }).click();
  const mv = dlg("Move “Drive Q4 Review”");
  await mv.getByRole("radio", { name: "Clients", exact: true }).click();
  await mv.getByRole("textbox", { name: "New folder name" }).fill("Acme");
  await mv.getByRole("button", { name: "Create" }).click();
  await mv.getByRole("radio", { name: "Acme", exact: true }).waitFor();
  const acme = drive.byRole("folder").find((f) => f.name === "Acme");
  check("R5 Move dialog: subfolder created in the selected folder and selected", acme?.parents[0] === clients.id && (await mv.getByRole("radio", { name: "Acme", exact: true }).getAttribute("aria-checked")) === "true");
  await mv.getByRole("button", { name: "Move here" }).click();
  await mv.waitFor({ state: "detached" });
  await waitFor(async () => (await row("Drive Q4 Review").count()) === 0);
  check("R5 design moved to Clients › Acme (single parent), gone from the root list", drive.files.get(d0.id).parents.length === 1 && inFolder26(drive, drive.files.get(d0.id), acme.id) && (await row("Drive Q4 Review").count()) === 0);

  // R6. Folder navigation + rename from Projects (one undo step).
  await projects().getByRole("button", { name: "Open folder Clients" }).click();
  await projects().getByRole("button", { name: "Open folder Acme" }).click();
  await row("Drive Q4 Review").waitFor();
  check("R6 breadcrumbs follow the folders", /Kanvas[\s\S]*Clients[\s\S]*Acme/.test(await projects().getByRole("navigation", { name: "Folder path" }).innerText()));
  await more("Drive Q4 Review");
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await dlg("Rename design").getByRole("textbox").fill("Q4 Review");
  await dlg("Rename design").getByRole("button", { name: "Rename" }).click();
  check("R6 rename updates Drive and the open design's title", (await waitFor(() => drive.files.get(d0.id).name === "Q4 Review")) && (await titleBox().inputValue()) === "Q4 Review");
  await undoBtn().click();
  check("R6 rename is one undo step", (await titleBox().inputValue()) === "Drive Q4 Review");
  await page.getByRole("menuitem", { name: "Redo" }).click();
  await waitFor(() => drive.files.get(d0.id).name === "Q4 Review");

  // R7. File › Make a copy (Save As).
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Make a copy…" }).click();
  await dlg("Make a copy").getByRole("textbox").fill("Q4 Review (client)");
  await dlg("Make a copy").getByRole("button", { name: "Save copy" }).click();
  await waitFor(() => designs().some((f) => f.name === "Q4 Review (client)"));
  const copyF = designs().find((f) => f.name === "Q4 Review (client)");
  await waitFor(async () => (await titleBox().inputValue()) === "Q4 Review (client)");
  check("R7 Make a copy: new file in the same folder, editor on the copy, new design id", inFolder26(drive, copyF, acme.id) && (await titleBox().inputValue()) === "Q4 Review (client)" && JSON.parse(drive.text(copyF.id)).id !== JSON.parse(drive.text(d0.id)).id);

  // R8. Open the original from Projects.
  await row("Q4 Review").click();
  await waitFor(async () => (await titleBox().inputValue()) === "Q4 Review");
  const opened = await savedDoc();
  check("R8 Open from Drive loads the design with a fresh undo history", opened.id === JSON.parse(drive.text(d0.id)).id && opened.pages.length === JSON.parse(drive.text(d0.id)).pages.length && (await undoBtn().isDisabled()));

  // R9. New design inside the current folder.
  await projects().getByRole("button", { name: "New design" }).click();
  await waitFor(() => designs().length === 3);
  const blank = designs().find((f) => f.id !== d0.id && f.id !== copyF.id);
  check("R9 New design: blank canvas, created in the current Drive folder", (await count()) === 0 && inFolder26(drive, blank, acme.id), blank?.name);

  // R10. Trash, Restore, Delete forever.
  await row(blank.name).waitFor();
  await more(blank.name);
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  check("R10 Move to trash: Drive file trashed; the open copy stays in this browser", (await waitFor(() => drive.files.get(blank.id).trashed)) && (await waitFor(async () => /in this browser/.test(await statusText()))));
  await projects().getByRole("tab", { name: "Trash" }).click();
  await projects().getByRole("button", { name: `Restore ${blank.name}` }).waitFor();
  await projects().getByRole("button", { name: `Restore ${blank.name}` }).click();
  check("R10 Restore from Trash", await waitFor(() => !drive.files.get(blank.id).trashed));
  await projects().getByRole("tab", { name: "Designs" }).click();
  await row(blank.name).waitFor();
  await more(blank.name);
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await waitFor(() => drive.files.get(blank.id).trashed);
  await projects().getByRole("tab", { name: "Trash" }).click();
  page.once("dialog", (d) => d.accept().catch(() => {}));
  await projects().getByRole("button", { name: `Delete ${blank.name} forever` }).click();
  check("R10 Delete forever removes the file from Drive", await waitFor(() => !drive.files.has(blank.id)));
  await projects().getByRole("tab", { name: "Designs" }).click();

  // R11. Uploads: kept in Drive › Easel Designs › Uploads; the Drive tile inserts the image.
  await openTab("Uploads");
  check("R11 Uploads explains Drive storage", (await page.getByText(/A copy is saved in Google Drive/).count()) === 1);
  await page.locator('input[type="file"]').setInputFiles(svgPath);
  await waitFor(() => drive.byRole("media").length === 1);
  const media = drive.byRole("media")[0];
  check("R11 upload stored in Uploads (sanitized SVG)", media?.parents[0] === drive.byRole("uploads")[0].id && !drive.text(media.id).includes("onload"));
  const n11 = await count();
  await page.getByRole("button", { name: "Add photo.svg from Drive" }).click();
  check("R11 Drive upload tile inserts the image", await waitFor(async () => (await count()) === n11 + 1));
  await waitFor(async () => (await syncState()) === "saved");
  const cur = designs().find((f) => ![d0.id, copyF.id].includes(f.id));
  check("R11 the unbound design is saved to Drive again on the next edit", !!cur && JSON.parse(drive.text(cur.id)).pages[0].elements.length === 1);

  // R12. Brand Kit push, then a second browser pulls it.
  await openTab("Brand");
  await page.getByRole("textbox", { name: "New brand colour hex" }).fill("#0b7a75");
  await page.getByRole("button", { name: "Add colour" }).click();
  const brandFile = drive.byRole("settings").find((f) => f.name === "brand-kits.json");
  check("R12 Brand Kit change synced to .easel/brand-kits.json", await waitFor(() => drive.text(brandFile.id).includes("#0b7a75"), 6000));
  {
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await routeDrive(ctx2);
    await withConfig(ctx2);
    const p2 = await ctx2.newPage();
    const before2 = designs().length;
    await gotoSignedIn(p2, `${BASE}/?view=editor`);
    await p2.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
    const pulled = await (async () => {
      for (let i = 0; i < 60; i++) {
        const b = await p2.evaluate(() => localStorage.getItem("easel:brand:v1") ?? "");
        if (b.includes("#0b7a75")) return true;
        await p2.waitForTimeout(100);
      }
      return false;
    })();
    await p2.getByRole("tab", { name: "Projects" }).click();
    await p2.getByRole("button", { name: "Open folder Clients" }).waitFor();
    check("R12 another browser: brand kits pulled from Drive, same Projects, blank design not uploaded", pulled && designs().length === before2);
    await ctx2.close();
  }

  // R13. Share: people (Can edit, notified), General access, /view link.
  await page.keyboard.press("Escape");
  await page.getByRole("menuitem", { name: "Share" }).click();
  const sh = shareDialog();
  await sh.getByText("Owner").waitFor();
  const fileId = await sh.locator("[data-drive-share]").getAttribute("data-drive-share");
  // Batch 20: an outside address is refused inline (Share disabled, nothing sent); company addresses are added.
  await sh.getByRole("textbox", { name: "Add people by email" }).fill("Friend@Example.com");
  const outsideMsg = await sh.locator("[data-share-domain-error]").innerText();
  const outsideOff = await sh.getByRole("button", { name: "Share", exact: true }).isDisabled();
  check("B20 Share refuses an outside address inline: 'Only @kahanievents.in company emails can be added.', Share disabled", outsideMsg === "Only @kahanievents.in company emails can be added." && outsideOff, outsideMsg);
  check(
    "B21-0 owner Share: full admin (Add people, editable General access), no Remove on the Owner row, no owner-only note",
    (await sh.locator("[data-share-owner-only]").count()) === 0 && (await sh.getByRole("combobox", { name: "General access" }).isEnabled()) && (await sh.getByRole("button", { name: "Remove test.user@kahanievents.in" }).count()) === 0,
  );
  await sh.getByRole("textbox", { name: "Add people by email" }).fill("Friend@KahaniEvents.in");
  await sh.getByRole("combobox", { name: "Permission for new people" }).selectOption("writer");
  // Batch 23: the server-side Google check behind /api/share/notify sees this file (owned, shared with friend@ as writer).
  shareFx({ __userinfo__: null, __files__: { [fileId]: { name: drive.files.get(fileId)?.name ?? "Design", ownedByMe: true, owners: [{ emailAddress: "test.user@kahanievents.in" }], permissions: [{ type: "user", role: "owner", emailAddress: "test.user@kahanievents.in" }, { type: "user", role: "writer", emailAddress: "friend@kahanievents.in" }] } } });
  const mails13 = smtpLog().length;
  await sh.getByRole("button", { name: "Share", exact: true }).click();
  await sh.getByText("friend@kahanievents.in").waitFor();
  await page.waitForFunction(() => /Email sent|email (not configured|couldn't)/.test(document.querySelector("[data-share-done]")?.textContent ?? ""), null, { timeout: 20000 }).catch(() => {});
  const done13 = await sh.locator("[data-share-done]").innerText().catch(() => "");
  const perm = drive.files.get(fileId).permissions.find((p) => p.emailAddress === "friend@kahanievents.in");
  const mail13 = smtpLog().slice(mails13);
  check(
    "R13 person added as editor; Drive's own email off (sendNotificationEmail=false), branded Kanvas email sent instead",
    fileId === cur.id && perm?.role === "writer" && perm.notified === false && done13 === "Added as Can edit · Email sent." && mail13.length === 1 && mail13[0].to.join() === "<friend@kahanievents.in>" && mail13[0].data.includes(`https://kanvas-kahani.vercel.app/view/${fileId}`),
    JSON.stringify({ done13, notified: perm?.notified, mails: mail13.map((m) => m.to) }),
  );
  await sh.getByRole("combobox", { name: "General access" }).selectOption("anyone");
  check("R13 General access → Anyone with the link can view", await waitFor(() => drive.files.get(fileId).permissions.some((p) => p.type === "anyone" && p.role === "reader")));
  await sh.getByRole("button", { name: "Copy view-only link" }).click();
  await waitFor(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes("/view/"));
  check("R13 Copy view-only link gives /view/<fileId>", (await page.evaluate(() => navigator.clipboard.readText())) === `${BASE}/view/${fileId}`);
  await sh.getByRole("button", { name: "Remove friend@kahanievents.in" }).click();
  check("R13 Remove person", await waitFor(() => !drive.files.get(fileId).permissions.some((p) => p.emailAddress === "friend@kahanievents.in")));

  // R14. /view/<fileId> in a signed-out browser: works with link access, clear message without.
  {
    const vctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await routeDrive(vctx);
    await withConfig(vctx);
    const vp = await vctx.newPage();
    const vErr = [];
    vp.on("pageerror", (e) => vErr.push(String(e)));
    await vp.goto(`${BASE}/view/${fileId}`);
    await vp.getByText(/^Page 1 \/ \d+$/).waitFor();
    const docTitle = JSON.parse(drive.text(fileId)).title;
    check("R14 anyone-with-link design opens signed out (API key, no session)", (await vp.title()).startsWith(docTitle) && drive.calls.some((c) => c.path.endsWith(`/files/${fileId}`) && c.query.key === FAKE_API_KEY && c.query.alt === "media") && (await vp.locator('meta[name="referrer"][content="no-referrer"]').count()) === 1);
    await sh.getByRole("combobox", { name: "General access" }).selectOption("restricted");
    await waitFor(() => !drive.files.get(fileId).permissions.some((p) => p.type === "anyone"));
    await vp.reload();
    // Batch 19: not public any more → the sign-in card (Sign in with Google + same-tab fallback), not a dead end.
    await vp.getByRole("heading", { name: "Sign in to view this shared design" }).waitFor();
    check("R14 restricted design: sign-in card with Sign in with Google + in-tab fallback, no crash", vErr.length === 0 && (await vp.getByRole("button", { name: "Sign in with Google" }).count()) === 1 && (await vp.getByRole("button", { name: /Sign in in this tab/ }).count()) === 1, vErr.join(" | "));
    await vctx.close();
  }
  await page.keyboard.press("Escape");

  // R15. Offline: kept in this browser, Drive catches up when back online.
  await page.evaluate(() => Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => false }));
  await titleBox().fill("Offline edit");
  check("R15 offline: status says so; edit kept in this browser", (await waitFor(async () => (await syncState()) === "offline")) && (await savedDoc()).title === "Offline edit", await statusText());
  await page.evaluate(() => {
    Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });
  check("R15 back online: Drive catches up", await waitFor(() => drive.files.get(fileId).name === "Offline edit"));

  // R16. Expired session (refresh denied): Reconnect, edits kept; reconnecting resumes saving.
  drive.revokeToken(FAKE_TOKEN);
  await page.evaluate(() => (window.__FAKE_GIS__.deny = true));
  await titleBox().fill("Expired edit");
  const reconnect = page.getByRole("menuitem", { name: /^Reconnect Google Drive/ });
  await reconnect.waitFor();
  check("R16 expired: Reconnect badge, edit kept in this browser", /reconnect/i.test(await statusText()) && (await savedDoc()).title === "Expired edit", await statusText());
  drive.addToken("renewed-token");
  await page.evaluate(() => Object.assign(window.__FAKE_GIS__, { deny: false, token: "renewed-token" }));
  // Batch 8: tokens live in memory, so later page loads sign in again; the fake GIS keeps issuing the renewed token.
  await page.context().addInitScript(() => {
    window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { token: "renewed-token" });
  });
  await reconnect.click();
  check("R16 reconnect resumes Drive saves", await waitFor(() => drive.files.get(fileId).name === "Expired edit"));

  // R17. Drawer stability with the Drive-backed Projects panel.
  const r17 = [];
  for (const name of ["Projects", "Uploads", "Projects"]) r17.push([name, await drawerSteps(() => page.getByRole("tab", { name }).click())]);
  const r17bad = r17.filter(([, r]) => r.stage.moves > 1 || r.page.moves > 1 || r.top.moves || r.bottom.moves || r.stage.revisits || r.page.revisits);
  check("R17 Projects drawer open / switch: stage moves at most once, bars never move", r17bad.length === 0, r17bad.map(([n, r]) => `${n}:${JSON.stringify(r)}`).join(" "));

  // R18. Sign out: revoked; session / binding / account hint and the (Drive-saved) browser copy gone; / stays locked.
  await page.getByRole("menuitem", { name: /^Google account:/ }).click();
  await page.getByRole("dialog", { name: "Google account" }).getByRole("button", { name: "Sign out" }).click();
  await confirmSignOut(page);
  // Batch 8 / 17: sign-out lands on /login?signedOut=1 ("Signed out securely"); there is no offline way back in.
  await page.waitForURL(/\/login\?signedOut=1/, { timeout: 15000 });
  await page.locator("[data-signed-out]").waitFor();
  const out = await page.evaluate(() => ({ s: sessionStorage.getItem("easel:drive:session:v1"), store: JSON.stringify({ ...sessionStorage, ...localStorage }), b: localStorage.getItem("easel:drive:binding:v1"), a: localStorage.getItem("easel:drive:account:v1"), d: localStorage.getItem("easel:document:v1"), revoked: window.__FAKE_GIS__.revoked, url: location.href }));
  const banner = await page.locator("[data-signed-out]").innerText();
  await page.goto(`${BASE}/?view=editor`);
  await page.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
  const locked = (await page.locator("#canvas, [data-element-id]").count()) === 0;
  check(
    "R18 sign out: token revoked; session, binding, account hint and the Drive-saved browser copy cleared; /login?signedOut=1 says so; / stays locked",
    !out.s && !out.store.includes("renewed-token") && !out.b && !out.a && !out.d && !/unsaved=1/.test(out.url) && out.revoked.includes("renewed-token") && /Signed out securely/.test(banner) && locked,
    JSON.stringify({ s: out.s, b: out.b, a: out.a, d: !!out.d, revoked: out.revoked, banner, url: out.url }),
  );
  // Sign in again (the account chooser: the remembered account was forgotten at sign-out).
  await signInThroughLogin(page);
  await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();

  // ================= Batch 5B: no dev badge, Home dashboard, account popover, element context menu =================
  const home = () => page.locator("[data-home]");
  const homeBtn = () => page.getByRole("menuitem", { name: "Home", exact: true });
  const toast = () => page.locator("[data-toast]");
  const card = (name) => home().getByRole("button", { name: `Open design ${name}`, exact: true });
  const acct = () => page.getByRole("dialog", { name: "Google account" });
  const goHomeNow = async () => {
    await homeBtn().click();
    await home().waitFor();
  };

  // S0. Header: no Next.js dev-tools badge; top-bar controls never overlap or overflow at 1280–1600 px.
  const s0 = [];
  for (const w of [1280, 1440, 1600]) {
    await page.setViewportSize({ width: w, height: 900 });
    await settle();
    s0.push(
      await page.evaluate(() => {
        const header = document.querySelector("header");
        const all = [...header.querySelectorAll('[role="menuitem"], button, input, [data-sync], [data-drive-status]')].filter((n) => {
          const r = n.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const set = new Set(all);
        const top = all.filter((n) => {
          for (let p = n.parentElement; p && p !== header; p = p.parentElement) if (set.has(p)) return false;
          return true;
        });
        const rs = top.map((n) => n.getBoundingClientRect());
        let overlaps = 0;
        for (let i = 0; i < rs.length; i++)
          for (let j = i + 1; j < rs.length; j++) {
            const a = rs[i];
            const b = rs[j];
            if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps++;
          }
        const last = top.at(-1).getBoundingClientRect();
        const hitSelf = top.at(-1).contains(document.elementFromPoint(last.left + last.width / 2, last.top + last.height / 2));
        return {
          w: innerWidth,
          portals: document.querySelectorAll("nextjs-portal, [data-nextjs-toast], [data-next-badge-root]").length,
          overlaps,
          outside: rs.filter((r) => r.left < 0 || r.right > innerWidth + 0.5).length,
          overflow: header.scrollWidth > header.clientWidth + 1,
          hitSelf,
          n: top.length,
        };
      }),
    );
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  const s0bad = s0.filter((r) => r.portals || r.overlaps || r.outside || r.overflow || !r.hitSelf);
  check("S0 no dev-tools N badge; header controls don't overlap or overflow at 1280 / 1440 / 1600 px", s0bad.length === 0 && s0.every((r) => r.n >= 8), JSON.stringify(s0));

  // S1. Editor Home button → Home dashboard (editor kept underneath, inert).
  const undoS1 = await undoBtn().isDisabled();
  await goHomeNow();
  const rail = page.getByRole("navigation", { name: "Main menu" });
  check(
    "S1 Home: left rail, pastel hero, search, quick-create strip; editor inert underneath",
    (await page.getByRole("heading", { name: /^What will you design today(, Test)?\?$/ }).count()) === 1 && // signed in: greets by first name
      (await page.getByRole("searchbox", { name: "Search your designs and templates" }).count()) === 1 &&
      // Batch 17: always signed in here, so the Account button shows the user's initials (not part of the labels).
      (await rail.getByRole("button").evaluateAll((ns) => ns.filter((n) => !/^Account/.test(n.getAttribute("aria-label") ?? "")).map((n) => n.innerText.trim()).filter(Boolean).join(","))) === "Create,Home,Projects,Templates,Brand,Kanvas AI,Starred" &&
      (await rail.getByRole("button", { name: /^Account: Test User$/ }).count()) === 1 &&
      (await page.getByRole("region", { name: "Quick create" }).locator("[data-quick-create]").count()) === 10 && // Batch 34: + Poster, Business Card, Whiteboard
      (await page.getByRole("region", { name: "Quick create" }).locator('[data-quick-launch="photo-editor"]').count()) === 1 &&
      (await page.locator("[inert]").count()) === 1 &&
      /gradient/.test(await page.locator("section[aria-labelledby=home-hero]").evaluate((n) => getComputedStyle(n).backgroundImage)),
  );

  // S2. Batch 17: Home is signed in only: Continue designing comes from Drive (the design edited before sign-out included).
  const contSec = () => page.locator("section[aria-labelledby=home-continue]");
  await waitFor(async () => (await contSec().getAttribute("data-designs-source")) === "drive" && (await card("Expired edit").count()) === 1, 10000);
  check(
    "S2 signed in: Continue designing lists the Drive designs (no browser-only fallback, no sign-in notice)",
    (await contSec().getAttribute("data-designs-source")) === "drive" && !/Sign in with Google/.test((await page.locator("[data-home-notice]").allInnerTexts()).join(" ")) && (await card("Expired edit").count()) === 1,
  );

  // S3. Live search over designs and templates.
  const search = () => page.getByRole("searchbox", { name: "Search your designs and templates" });
  const tplCards = () => home().locator("[data-template-card]");
  const tName = await tplCards().first().getAttribute("aria-label");
  await search().fill("expired");
  const s3a = (await card("Expired edit").count()) === 1 && (await tplCards().count()) === 0;
  await search().fill(tName);
  const s3b = (await card("Expired edit").count()) === 0 && (await tplCards().count()) >= 1 && (await home().getByText(/No designs match/).count()) === 1;
  await search().fill("");
  check("S3 search filters designs and templates live", s3a && s3b, tName);

  // S4. Templates mode + category chips.
  await page.getByRole("group", { name: "Search in" }).getByRole("button", { name: "Templates" }).click();
  await page.getByRole("heading", { name: "All templates" }).waitFor();
  const allT = await tplCards().count();
  await page.getByRole("group", { name: "Template categories" }).getByRole("button", { name: "Resumes" }).click();
  const resumes = await tplCards().count();
  await page.getByRole("group", { name: "Template categories" }).getByRole("button", { name: "All" }).click();
  check("S4 Templates mode lists every template; categories filter", allT === 10 && resumes >= 1 && resumes < allT && (await page.getByRole("region", { name: "Quick create" }).count()) === 0, `${resumes}/${allT}`);
  await page.getByRole("group", { name: "Search in" }).getByRole("button", { name: "Home" }).click();

  // S5. Account popover (Batch 17: always signed in here); Continue designing lists Drive designs, newest first.
  await rail.getByRole("button", { name: "Account: Test User" }).click();
  check(
    "S5 account popover signed in: Kanvas Drive ready, Use another account, no Sign in offered (Batch 34: no Copy email)",
    /Kanvas Drive ready/.test(await acct().locator("[data-drive-sync]").innerText()) && (await acct().getByRole("button", { name: "Use another account" }).isEnabled()) && (await acct().getByRole("button", { name: "Copy email" }).count()) === 0 && (await acct().getByRole("button", { name: "Sign in with Google" }).count()) === 0,
  );
  await page.keyboard.press("Escape");
  const boundId = () => page.evaluate(() => JSON.parse(localStorage.getItem("easel:drive:binding:v1") ?? "null")?.fileId ?? null);
  const expiredFile = designs().find((f) => f.name === "Expired edit");
  const firstCard = () => home().locator("[data-design-card]").first().getAttribute("data-design-card");
  check(
    "S5 signed in: Continue designing lists Drive designs (Kanvas), newest first",
    !!expiredFile && (await waitFor(async () => (await firstCard()) === expiredFile.id && (await home().locator('[data-design-card="local"]').count()) === 0)) && (await home().locator("[data-design-card]").count()) === designs().length,
    `${await firstCard()} / ${expiredFile?.id}`,
  );
  // Open it (the account popover's view-only link is for the open design).
  await sameTabLaunch(page);
  await card("Expired edit").click();
  await home().waitFor({ state: "detached" });
  await waitFor(async () => (await titleBox().inputValue()) === "Expired edit" && (await boundId()) === expiredFile.id);
  await goHomeNow();

  // S6. Account popover signed in: who, sync state. Batch 34: a clean profile card (no Copy email / view-only link /
  // Back to the editor; the view-only link lives in Share).
  await rail.getByRole("button", { name: "Account: Test User" }).click();
  const a6 = acct();
  check(
    "S6 account popover: name, email, Kanvas Drive ready",
    (await a6.locator("[data-account-name]").innerText()) === "Test User" && (await a6.locator("[data-account-email]").innerText()) === "test.user@kahanievents.in" && /Kanvas Drive ready/.test(await a6.locator("[data-drive-sync]").innerText()),
  );
  check(
    "S6 Batch 34: no Copy email / Copy view-only link / Back to the editor / Easel in the Home popover",
    (await a6.getByRole("button", { name: /Copy email|Copy view-only link|Back to the editor|Open Projects/ }).count()) === 0 && !/Easel/.test(await a6.innerText()) && (await a6.getByRole("button", { name: "Sign out" }).count()) === 1,
  );
  await page.keyboard.press("Escape");
  check("S6 Escape closes the popover", (await acct().count()) === 0);

  // S7. Quick create: exact size, new Drive design, editor opens with a fresh history.
  const before7 = designs().length;
  await sameTabLaunch(page);
  await page.locator('[data-quick-create="instagram-post"]').click();
  await home().waitFor({ state: "detached" });
  await waitFor(async () => designs().length === before7 + 1 && (await boundId()) !== expiredFile.id);
  const post = drive.files.get(await boundId());
  const d7 = await savedDoc();
  check(
    "S7 Instagram Post: 1080 × 1080 design in Drive, blank, fresh undo history",
    d7.size.width === 1080 && d7.size.height === 1080 && post?.appProperties.w === "1080" && post.appProperties.h === "1080" && (await count()) === 0 && (await undoBtn().isDisabled()),
    post?.name,
  );

  // S8. Card quick actions: Rename, Make a copy, Move to trash.
  await goHomeNow();
  // Batch 34: card quick actions live in the hover ⋯ menu (Open, Rename, Make a copy, Move to folder, Move to trash).
  const cardMenu = async (name, item) => {
    await home().getByRole("button", { name: `More options for ${name}`, exact: true }).click();
    await home().getByRole("menu", { name: `Actions for ${name}` }).getByRole("menuitem", { name: item, exact: true }).click();
  };
  await cardMenu(post.name, "Rename…");
  await dlg("Rename design").getByRole("textbox").fill("Home Post");
  await dlg("Rename design").getByRole("button", { name: "Rename" }).click();
  check("S8 Rename from a Home card renames the Drive file", await waitFor(() => drive.files.get(post.id).name === "Home Post"));
  await card("Home Post").waitFor();
  await cardMenu("Home Post", "Make a copy");
  await card("Copy of Home Post").waitFor();
  const copy8 = designs().find((f) => f.name === "Copy of Home Post");
  check("S8 Make a copy from a Home card", !!copy8 && copy8.parents[0] === post.parents[0]);
  await cardMenu("Copy of Home Post", "Move to trash");
  check("S8 Move to trash from a Home card", (await waitFor(() => drive.files.get(copy8.id).trashed)) && (await waitFor(async () => (await card("Copy of Home Post").count()) === 0)));

  // S9. Create menu (rail) → Custom size.
  await rail.getByRole("button", { name: "Create a design" }).click();
  const cm = page.getByRole("dialog", { name: "Create a design" });
  await cm.getByRole("textbox", { name: "Custom width" }).fill("1200");
  await cm.getByRole("textbox", { name: "Custom height" }).fill("628");
  await sameTabLaunch(page);
  await cm.getByRole("button", { name: "Create new design" }).click();
  await home().waitFor({ state: "detached" });
  check("S9 Create › Custom size 1200 × 628 opens the editor at that size", await waitFor(async () => (await savedDoc()).size.width === 1200 && designs().some((f) => f.appProperties.w === "1200" && f.appProperties.h === "628")));

  // S10. Templates for you → Use template (new design at the template's size, fresh history).
  await goHomeNow();
  const t10 = tplCards().first();
  const t10name = await t10.getAttribute("aria-label");
  await t10.hover();
  await sameTabLaunch(page);
  await t10.getByRole("button", { name: `Use template ${t10name}` }).click();
  await home().waitFor({ state: "detached" });
  await waitFor(async () => (await titleBox().inputValue()) === t10name);
  check("S10 Use template: new design named after the template, content in place, no undo step", (await titleBox().inputValue()) === t10name && (await count()) > 0 && (await undoBtn().isDisabled()));

  // S11. Open a card → editor on that design; Home/navigation added no undo steps.
  await goHomeNow();
  await sameTabLaunch(page);
  await card("Home Post").click();
  await home().waitFor({ state: "detached" });
  check("S11 Open from Continue designing loads the design", await waitFor(async () => (await titleBox().inputValue()) === "Home Post"));
  check("S11 Home ↔ editor switching adds no undo step", (await undoBtn().isDisabled()) === true && undoS1 !== undefined);

  // S12. Batch 26: F5 keeps the session: the server restores it from the HttpOnly kanvas_session cookie (no
  // /login, no Google popup); the token is still in memory only (never in storage or a JS-readable cookie).
  const reqs0 = await page.evaluate(() => window.__FAKE_GIS__?.requests ?? 0);
  const urlS12 = page.url();
  await reloadSignedIn(page);
  await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
  const gisAfter = await page.evaluate(() => ({ requests: window.__FAKE_GIS__?.requests ?? 0, path: location.pathname }));
  const stS12 = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }) + document.cookie);
  const ckS12 = (await page.context().cookies()).find((c) => c.name === "kanvas_session");
  check("S12 reload: still signed in on the same address (no /login, no Google popup); no token in storage or document.cookie; the cookie is HttpOnly + SameSite=Lax", gisAfter.requests === 0 && gisAfter.path === new URL(urlS12).pathname && !stS12.includes(FAKE_TOKEN) && !stS12.includes("kanvas_session") && ckS12?.httpOnly === true && ckS12?.sameSite === "Lax" && ckS12?.path === "/" && !ckS12.value.includes(FAKE_TOKEN), JSON.stringify({ ...gisAfter, reqs0, url0: new URL(urlS12).pathname, tokenInStore: stS12.includes(FAKE_TOKEN), ck: ckS12 ? { httpOnly: ckS12.httpOnly, sameSite: ckS12.sameSite } : null }));
  await gotoSignedIn(page, `${BASE}/?view=editor`);
  await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
  await page.waitForTimeout(600);
  check("S12 ?view=editor stays in the editor", (await home().count()) === 0 && (await titleBox().inputValue()) === "Home Post", `${await home().count()} / ${await titleBox().inputValue()}`);

  // ---- Element right-click menu ----
  const menu = () => page.getByRole("menu", { name: "Element actions" });
  const item = (name) => menu().getByRole("menuitem", { name, exact: true });
  const doc = () => savedDoc();
  const showTab = async (name, probe) => {
    await openTab(name);
    if (!(await probe().first().isVisible())) await page.getByRole("tab", { name }).click();
    await probe().first().waitFor();
  };
  // Each new element lands in the middle and stays selected: drag it aside so the three don't overlap.
  const dragBy = async (loc, dx, dy) => {
    const b = await loc.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(b.x + b.width / 2 + (dx * i) / 6, b.y + b.height / 2 + (dy * i) / 6);
    await page.mouse.up();
  };
  const addSquare = () => page.getByRole("button", { name: "Add Square graphic to the canvas" });
  await showTab("Elements", () => page.getByRole("region", { name: "Browse categories" }).or(page.locator("[data-drilldown]")));
  await openElementCategory("Shapes"); // Batch 6R: tiles live in the drill-downs
  const n0 = await count();
  await addSquare().first().click();
  await waitFor(async () => (await count()) === n0 + 1);
  const idA = await els().last().getAttribute("data-element-id");
  await dragBy(els().last(), -220, -120);
  await addSquare().first().click();
  await waitFor(async () => (await count()) === n0 + 2);
  await dragBy(els().last(), 220, -120);
  const addPhoto = () => page.getByRole("button", { name: /^Add photo\.svg/ });
  await showTab("Uploads", () => page.locator('input[type="file"]'));
  const media0 = drive.byRole("media").length;
  await page.locator('input[type="file"]').setInputFiles(svgPath);
  await waitFor(() => drive.byRole("media").length === media0 + 1);
  await addPhoto().first().click();
  await waitFor(async () => (await count()) === n0 + 3);
  const idImg = await els().last().getAttribute("data-element-id");
  await dragBy(els().last(), 0, 160);
  const shapeA = page.locator(`[data-element-id="${idA}"]`);
  const imgM = page.locator(`[data-element-id="${idImg}"]`);
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });

  // M1. Right-click selects the element and opens the grouped menu near the pointer.
  const ba = await shapeA.boundingBox();
  await page.mouse.click(ba.x + 10, ba.y + 10, { button: "right" });
  await menu().waitFor();
  const groups = await menu().getByRole("group").evaluateAll((g) => g.map((n) => n.getAttribute("aria-label")));
  const mb = await menu().boundingBox();
  check(
    "M1 right-click selects the element and opens Clipboard / Layer / Element (+ 6S Shape) groups at the pointer",
    groups.join("|") === "Clipboard and edit|Layer|Element|Shape" &&
      (await page.locator('[data-handle="se"]').count()) === 1 &&
      Math.abs(mb.x - (ba.x + 10)) <= 1 &&
      Math.abs(mb.y - (ba.y + 10)) <= 1 &&
      (await item("Copy").getAttribute("aria-keyshortcuts")) === "Control+C" &&
      /Ctrl\+D/.test(await item("Duplicate").innerText()),
    groups.join("|"),
  );
  check("M1 focus starts on the first item; arrows move it", (await item("Copy").evaluate((n) => n === document.activeElement)) && (await page.keyboard.press("ArrowDown"), await item("Copy style").evaluate((n) => n === document.activeElement)));

  // M2. Close: Escape, outside click, wheel.
  await page.keyboard.press("Escape");
  const m2a = (await menu().count()) === 0 && (await page.locator('[data-handle="se"]').count()) === 1;
  await page.mouse.click(ba.x + 10, ba.y + 10, { button: "right" });
  await menu().waitFor();
  await page.getByRole("banner").click({ position: { x: 600, y: 5 } });
  const m2b = (await menu().count()) === 0;
  await page.mouse.click(ba.x + 10, ba.y + 10, { button: "right" });
  await menu().waitFor();
  await page.mouse.move(ba.x - 30, ba.y + 10); // over the canvas, not the menu (scrolling inside the menu keeps it open)
  await page.mouse.wheel(0, 120);
  const m2c = await waitFor(async () => (await menu().count()) === 0, 1500);
  check("M2 menu closes on Escape (selection kept), outside click and scroll", m2a && m2b && m2c, `${m2a} ${m2b} ${m2c}`);

  // M3. Viewport clamping: opened at the bottom-right corner it flips up/left and stays on screen.
  await shapeA.evaluate((n) => n.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: innerWidth - 4, clientY: innerHeight - 4 })));
  await menu().waitFor();
  const m3 = await menu().evaluate((n) => ({ r: n.getBoundingClientRect().toJSON(), fx: n.dataset.flipX, fy: n.dataset.flipY, vw: innerWidth, vh: innerHeight }));
  check("M3 menu flips and is clamped inside the viewport", m3.fx === "true" && m3.fy === "true" && m3.r.left >= 8 && m3.r.top >= 8 && m3.r.right <= m3.vw - 8 + 0.5 && m3.r.bottom <= m3.vh - 8 + 0.5, JSON.stringify(m3));
  await page.keyboard.press("Escape");

  // M4. Clipboard / edit / layer / lock actions: one undo step each.
  const openOn = async (loc) => {
    const b = await loc.boundingBox();
    await page.mouse.click(b.x + Math.min(10, b.width / 2), b.y + Math.min(10, b.height / 2), { button: "right" });
    await menu().waitFor();
  };
  const elA = () => page.locator(`[data-element-id="${idA}"]`);
  const orderIds = () => els().evaluateAll((n) => n.map((x) => x.dataset.elementId));
  const m4 = {};
  const c0 = await count();
  await openOn(elA());
  await item("Duplicate").click();
  m4.dup = (await count()) === c0 + 1 && (await menu().count()) === 0;
  await pressUndo();
  m4.dupUndo = (await count()) === c0;
  await openOn(elA());
  await item("Copy").click();
  await toast().filter({ hasText: "Copied" }).waitFor();
  await openOn(elA());
  await item("Paste").click();
  m4.paste = (await count()) === c0 + 1;
  await pressUndo();
  m4.pasteUndo = (await count()) === c0;
  const order0 = (await orderIds()).join();
  await openOn(elA());
  await item("Bring to front").click();
  m4.front = (await orderIds()).at(-1) === idA;
  await pressUndo();
  m4.frontUndo = (await orderIds()).join() === order0;
  await openOn(elA());
  await item("Lock").click();
  m4.lock = (await doc()).pages[0].elements.find((e) => e.id === idA)?.locked === true;
  await openOn(elA());
  m4.unlockLabel = (await item("Unlock").count()) === 1 && (await item("Delete").getAttribute("aria-disabled")) === "true";
  await page.keyboard.press("Escape");
  await pressUndo();
  m4.lockUndo = (await doc()).pages[0].elements.find((e) => e.id === idA)?.locked === false;
  await openOn(elA());
  await item("Delete").click();
  m4.del = (await count()) === c0 - 1;
  await pressUndo();
  m4.delUndo = (await count()) === c0;
  check("M4 Duplicate / Copy+Paste / Bring to front / Lock / Delete: each one undo step", Object.values(m4).every(Boolean), JSON.stringify(m4));

  // M5. Element actions: Link, Alternative text, Comment, Show element timing.
  await openOn(elA());
  await item("Link").click();
  await dlg("Link").getByRole("textbox", { name: "Link address" }).fill("javascript:alert(1)");
  await dlg("Link").getByRole("button", { name: "Save" }).click();
  const m5bad = (await dlg("Link").getByRole("alert").count()) === 1;
  await dlg("Link").getByRole("textbox", { name: "Link address" }).fill("easel.app/brand");
  await dlg("Link").getByRole("button", { name: "Save" }).click();
  await toast().filter({ hasText: "Link added" }).waitFor();
  const m5link = (await doc()).pages[0].elements.find((e) => e.id === idA)?.link === "https://easel.app/brand";
  await openOn(elA());
  await item("Alternative text").click();
  await dlg("Alternative text").getByRole("textbox", { name: "Alternative text" }).fill("Brand square");
  await dlg("Alternative text").getByRole("button", { name: "Save" }).click();
  const m5alt = (await doc()).pages[0].elements.find((e) => e.id === idA)?.alt === "Brand square" && (await elA().getAttribute("aria-label")) === "Brand square";
  await pressUndo();
  const m5altUndo = (await doc()).pages[0].elements.find((e) => e.id === idA)?.alt === undefined;
  await pressUndo();
  const m5linkUndo = (await doc()).pages[0].elements.find((e) => e.id === idA)?.link === undefined;
  check("M5 Link (scheme-checked) and Alternative text save as one undo step each", m5bad && m5link && m5alt && m5altUndo && m5linkUndo, JSON.stringify({ m5bad, m5link, m5alt, m5altUndo, m5linkUndo }));
  await openOn(elA());
  await item("Comment").click();
  check("M5 Comment opens the comment composer", (await page.getByRole("region", { name: "Comments" }).getByRole("textbox", { name: "Comment" }).count()) === 1);
  await page.keyboard.press("Escape");
  await openOn(elA());
  await item("Show element timing").click();
  check("M5 Show element timing opens Animate on the element tab", (await page.getByRole("region", { name: "Animate", exact: true }).count()) === 1);
  await page.keyboard.press("Escape");

  // M6. Image actions.
  await openOn(imgM);
  const imgGroup = menu().getByRole("group", { name: "Image" });
  const g6 = await menu().getByRole("group").evaluateAll((g) => g.map((n) => n.getAttribute("aria-label")).join("|"));
  const sel6 = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem("easel:document:v1"));
    return d.pages[0].elements.map((e) => `${e.type}:${e.id.slice(-4)}`).join(",");
  });
  check(
    "M6 image menu adds the Image group",
    (await imgGroup.getByRole("menuitem").allInnerTexts()).map((t) => t.trim()).join("|") === "Set image as background|Apply colours to page|Download selection|Info",
    `${g6} · ${sel6} · clicked ${(await imgM.getAttribute("data-element-id"))?.slice(-4)}`,
  );
  await item("Info").click();
  const info = await dlg("Image info").locator("[data-image-info]").innerText();
  check("M6 Info shows the original size and source", /400 × 200 px/.test(info) && /Source/.test(info), info.replace(/\s+/g, " "));
  await page.keyboard.press("Escape");
  await openOn(imgM);
  const [dl6] = await Promise.all([page.waitForEvent("download"), item("Download selection").click()]);
  check("M6 Download selection saves a PNG", dl6.suggestedFilename().endsWith(".png"), dl6.suggestedFilename());
  const bg0 = (await doc()).pages[0].background;
  await openOn(imgM);
  await item("Apply colours to page").click();
  await toast().filter({ hasText: "Colours applied" }).waitFor();
  const bg1 = (await doc()).pages[0].background;
  await pressUndo();
  const bg2 = (await doc()).pages[0].background;
  check("M6 Apply colours to page recolours the page in one undo step", bg1 !== bg0 && bg2 === bg0, `${bg0} → ${bg1} → ${bg2}`);
  const imgId = await imgM.getAttribute("data-element-id");
  await openOn(imgM);
  await item("Set image as background").click();
  const d6 = await doc();
  const bgEl = d6.pages[0].elements[0];
  check("M6 Set image as background: covers the page, at the back, locked", bgEl.id === imgId && bgEl.x === 0 && bgEl.y === 0 && bgEl.width === d6.size.width && bgEl.height === d6.size.height && bgEl.locked === true);
  await pressUndo();
  check("M6 … and is one undo step", (await doc()).pages[0].elements.at(-1).id === imgId);

  // M7. Batch 32 (requirement change): right-click away from elements no longer shows Chrome's menu; it opens the
  // Kanvas Page menu instead (no element menu). Text fields keep the native menu (B32-5).
  const prevented = await page.evaluate(() => {
    const stage = document.querySelector("main .overflow-auto");
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: stage.getBoundingClientRect().left + 3, clientY: stage.getBoundingClientRect().top + 3 });
    stage.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  const pageMenuM7 = page.locator("[data-page-menu]");
  check("M7 right-click on empty canvas: no element menu; the native menu is replaced by the Kanvas Page menu (B32)", prevented && (await menu().count()) === 0 && (await pageMenuM7.count()) === 1);
  await page.keyboard.press("Escape");
  await pageMenuM7.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});

  // ================= Batch 6A: Elements shell, Browse categories, search / filters, starred, drill-downs =================
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  const tPanel = page.getByRole("tabpanel", { name: "Elements" });
  const tRegion = (name) => tPanel.getByRole("region", { name, exact: true });
  const tSearch = () => tPanel.getByRole("searchbox", { name: "Search elements" });
  const tBack = () => tPanel.getByRole("button", { name: "Back to all elements" });
  const tChip = (name) => tPanel.getByRole("tablist", { name: / collections$/ }).getByRole("tab", { name, exact: true });
  const filtersBtn = () => tPanel.getByRole("button", { name: /^Filters/ });
  const tDocJson = async () => JSON.stringify((await savedDoc()).pages);
  await showTab("Elements", tSearch);
  if (await tBack().count()) await tBack().click();

  // T1. Landing (Batch 6R): rounded search + filter trigger, the exact 3 x 3 grid of 9 layered squircle icons, nothing else.
  const t1 = await tRegion("Browse categories").getByRole("button").evaluateAll((ns) => ns.map((n) => [n.getAttribute("aria-label"), !!n.querySelector("svg[data-category-icon] linearGradient"), Math.round(n.getBoundingClientRect().height)]));
  const t1cols = await tRegion("Browse categories").locator("[data-category]").evaluateAll((ns) => new Set(ns.map((n) => Math.round(n.getBoundingClientRect().left))).size);
  const t1rows = await tRegion("Browse categories").locator("[data-category]").evaluateAll((ns) => new Set(ns.map((n) => Math.round(n.getBoundingClientRect().top))).size);
  const t1regions = await tPanel.locator("section[aria-label]").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")).join(","));
  const t1radius = await tSearch().evaluate((n) => parseFloat(getComputedStyle(n).borderTopLeftRadius));
  check("T1 Browse categories: 13 tiles in 3 columns (5 rows, Grids centred), custom gradient squircle icons, fixed height; no other landing section",
    t1.map((x) => x[0]).join(",") === "Shapes,Graphics,Photos,Videos,Audio,3D,Animations,Tables,Sheets,Forms,Charts,Frames,Grids" && t1cols === 3 && t1rows === 5 && t1.every((x) => x[1] && x[2] === t1[0][2]) && t1radius >= 10 && (await filtersBtn().count()) === 1 && t1regions === "Browse categories",
    `${t1.map((x) => x[0]).join(",")} cols=${t1cols} rows=${t1rows} r=${t1radius} regions=${t1regions}`);

  // T2. Filter popover: colour + orientation, count badge, filtered results, Clear all (document untouched).
  const tDoc0 = await tDocJson();
  await filtersBtn().click();
  const fPop = page.getByRole("dialog", { name: "Element filters" });
  await fPop.waitFor();
  const t2groups = await fPop.getByRole("radiogroup").evaluateAll((g) => g.map((n) => `${n.getAttribute("aria-label")}:${n.querySelectorAll('[role="radio"]').length}`));
  await fPop.getByRole("button", { name: "Red", exact: true }).click();
  await fPop.getByRole("radiogroup", { name: "Orientation" }).getByRole("radio", { name: "Square" }).click();
  const badge2 = await tPanel.locator("[data-filter-count]").getAttribute("data-filter-count");
  await page.keyboard.press("Escape");
  await fPop.waitFor({ state: "detached" });
  const t2tabs = await tPanel.getByRole("tablist", { name: "Result type" }).count();
  const t2hits = await tPanel.locator("[data-graphic], [data-sticker], [data-shape-preset]").count();
  const t2photos = await tPanel.getByRole("button", { name: /^Add photo / }).count();
  const t2note = await tPanel.locator("[data-filter-note]").count();
  await filtersBtn().click();
  await fPop.getByRole("textbox", { name: "Custom colour (hex)" }).fill("#22c55e");
  const t2hex = await fPop.locator("[data-active-color]").getAttribute("data-active-color");
  await fPop.getByRole("button", { name: "Clear all" }).click();
  const t2cleared = (await tPanel.locator("[data-filter-count]").count()) === 0 && (await fPop.getByRole("button", { name: "Clear all" }).isDisabled());
  await page.keyboard.press("Escape");
  check("T2 filters: Orientation/Style/Motion groups, badge counts 2, results filtered (stock photos hidden + note), custom hex, Clear all",
    t2groups.join(",") === "Orientation:4,Style:8,Motion:3" && badge2 === "2" && t2tabs === 1 && t2hits > 0 && t2photos === 0 && t2note === 1 && t2hex === "#22c55e" && t2cleared && (await tRegion("Browse categories").count()) === 1,
    JSON.stringify({ t2groups, badge2, t2tabs, t2hits, t2photos, t2note, t2hex, t2cleared }));

  // T3. Recent searches: remembered after a pause, shown as chips when the empty field is focused, clearable.
  await tSearch().fill("rocket");
  await page.waitForTimeout(1500);
  await tSearch().fill("");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await tSearch().click();
  const sugg = page.getByRole("dialog", { name: "Search suggestions" });
  await sugg.waitFor();
  const t3chip = await sugg.getByRole("group", { name: "Recent searches" }).getByRole("button", { name: "rocket", exact: true }).count();
  const t3try = await sugg.getByRole("group", { name: "Suggested searches" }).getByRole("button").count();
  const t3recents = await sugg.getByRole("region", { name: "Recently used" }).locator("[data-recent]").count();
  await sugg.getByRole("button", { name: "rocket", exact: true }).click();
  const t3applied = (await tSearch().inputValue()) === "rocket" && (await tPanel.getByRole("button", { name: "Add Rocket graphic to the canvas" }).count()) === 1;
  const t3stored = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:element-searches:v1") ?? "null")?.items ?? []);
  await tSearch().fill("");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await tSearch().click();
  await sugg.getByRole("button", { name: "Clear recent searches" }).click();
  const t3clearedChips = (await sugg.getByRole("group", { name: "Recent searches" }).count()) === 0;
  await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  check("T3 focus dropdown: Recently used row (6R), recent searches stored per browser, suggestions, apply, clear", t3recents > 0 && t3chip === 1 && t3try >= 5 && t3applied && t3stored[0] === "rocket" && t3clearedChips, JSON.stringify({ t3recents, t3chip, t3try, t3applied, t3stored, t3clearedChips }));
  check("T2/T3 browsing, searching and filtering left the document untouched", (await tDocJson()) === tDoc0);

  // T4. Drill-down shell (Batch 6S): 9 Shapes sub-category chips; a chip opens that sub-category's See all view with a sticky
  // "Back to Shapes" header, scoped search and style chips; insert from it (one undo step).
  await openElementCategory("Shapes");
  const t4chips = await tPanel.getByRole("tablist", { name: "Shapes collections" }).getByRole("tab").allInnerTexts();
  const t4sections = await tPanel.locator("[data-shape-section]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-shape-section")).join(","));
  await tChip("Stars & Bursts").click();
  const t4stars = await tPanel.locator("[data-catalog-item]").count();
  await tPanel.getByRole("searchbox", { name: "Search stars & bursts" }).fill("burst");
  const t4burst = await tPanel.locator("[data-catalog-item]").count();
  const t4c0 = await count();
  await tPanel.getByRole("button", { name: "Add Starburst graphic to the canvas" }).click();
  const t4add = (await count()) === t4c0 + 1;
  await pressUndo();
  const t4undo = (await count()) === t4c0;
  const t4sticky = await tPanel.locator("[data-see-all] > div").first().evaluate((n) => getComputedStyle(n).position);
  const t4head = (await tPanel.getByRole("heading", { name: "Stars & Bursts", exact: true }).count()) === 1 && (await tPanel.getByRole("button", { name: "Back to Shapes", exact: true }).count()) === 1;
  check("T4 Shapes drill-down: 9 sub-category chips + carousels; Stars & Bursts See all (sticky ← Shapes header, 23 items), scoped search, insert = 1 undo step",
    t4chips.join("|") === "All|Lines & Connectors|Basic Geometric|Polygons|Stars & Bursts|Arrows & Pointers|Flowchart|Speech Bubbles & Callouts|Banners, Ribbons & Badges|Organic, Clouds, Hearts & Symbols" &&
      t4sections === "lines,basic-shapes,polygons,stars,arrows,flowchart,speech-bubbles,banners,organic" && t4stars === 23 && t4burst === 4 && t4add && t4undo && t4sticky === "sticky" && t4head,
    JSON.stringify({ t4chips, t4sections, t4stars, t4burst, t4add, t4undo, t4sticky, t4head }));
  await tPanel.getByRole("button", { name: "Back to Shapes", exact: true }).click();

  // T5. Canvas insertion still works from every built drill-down.
  const t5 = {};
  const t5base = await count();
  const insertFrom = async (cat, click, chip) => {
    await openElementCategory(cat);
    if (chip) await tChip(chip).click();
    const c = await count();
    await click();
    t5[cat] = await waitFor(async () => (await count()) === c + 1, 8000);
    await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  };
  await insertFrom("Photos", () => tPanel.getByRole("button", { name: /^Add photo / }).first().click());
  await insertFrom("Graphics", () => tPanel.locator("[data-graphic]").first().click(), "Arrows & Pointers");
  await insertFrom("Tables", () => tPanel.getByRole("button", { name: "Add 3 × 3 table to the canvas" }).click());
  await insertFrom("Charts", () => tPanel.locator('[data-chart-preset="bar"]').first().click());
  await insertFrom("Frames", () => tPanel.getByRole("button", { name: "Add Hexagon frame to the canvas" }).click());
  await insertFrom("Grids", () => tPanel.locator('[data-layout="2-cols"]').first().click());
  await insertFrom("Shapes", () => tPanel.getByRole("button", { name: "Add Dashed Line graphic to the canvas" }).click(), "Lines & Connectors");
  for (let i = 0; i < 7; i++) await pressUndo();
  check("T5 insert from Photos, Graphics, Tables, Charts, Frames, Grids, Shapes drill-downs; 7 inserts = 7 undo steps", Object.values(t5).length === 7 && Object.values(t5).every(Boolean) && (await count()) === t5base, JSON.stringify(t5));

  // T6. "…" info menu: hover reveals it; viewport-clamped popover; Star syncs to Drive (.easel/); See more like this.
  await openElementCategory("Graphics");
  const rocketTile = tRegion("Featured & Recommended").locator('[data-tile="graphic:rocket"]');
  const moreBtn = rocketTile.locator('[data-more="graphic:rocket"]');
  const t6hidden = !(await moreBtn.isVisible());
  await rocketTile.hover();
  await moreBtn.click();
  const infoPop = page.getByRole("dialog", { name: "Rocket details" });
  await infoPop.waitFor();
  const vp = page.viewportSize();
  const ib = await infoPop.boundingBox();
  const t6inView = ib.x >= 0 && ib.y >= 0 && ib.x + ib.width <= vp.width && ib.y + ib.height <= vp.height;
  const t6text = await infoPop.innerText();
  await infoPop.getByRole("button", { name: "Star", exact: true }).click();
  const t6pressed = await infoPop.getByRole("button", { name: "Unstar" }).getAttribute("aria-pressed");
  await page.keyboard.press("Escape");
  await infoPop.waitFor({ state: "detached" });
  const starFile = () => drive.byRole("settings").find((f) => f.name === "starred-elements.json");
  const t6drive = await waitFor(() => !!starFile() && JSON.parse(drive.text(starFile().id)).items.some((i) => i.key === "graphic:rocket"), 8000);
  check("T6 … button hidden until hover; popover in the viewport with title, category · collection, tags; Star → .easel/starred-elements.json",
    t6hidden && t6inView && /Graphics · Illustrations/.test(t6text) && /rocket|launch/.test(t6text) && t6pressed === "true" && t6drive,
    JSON.stringify({ t6hidden, t6inView, t6pressed, t6drive, t6text: t6text.replace(/\s+/g, " ") }));
  // Batch 6R: the star shows in Graphics' own Starred row (and the search dropdown), never on the landing view.
  const t6strip = await tRegion("Starred").locator('[data-starred="graphic:rocket"]').count();
  const sc0 = await count();
  await tRegion("Starred").getByRole("button", { name: "Add starred Rocket to the canvas" }).click();
  const t6stripAdd = await waitFor(async () => (await count()) === sc0 + 1);
  await pressUndo();
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await tRegion("Starred").locator('[data-tile="graphic:rocket"]').hover();
  await tRegion("Starred").locator('[data-more="graphic:rocket"]').click();
  await infoPop.getByRole("button", { name: "See more like this" }).click();
  await tPanel.locator('[data-drilldown="graphics"]').waitFor();
  const t6like = (await tPanel.getByText(/More like/).count()) === 1 && (await tPanel.locator("[data-catalog-item]").count()) > 0 && (await tPanel.locator('[data-catalog-item="graphic:rocket"]').count()) === 0;
  check("T6 Graphics' Starred row lists and inserts the star; See more like this opens similar Graphics", t6strip === 1 && t6stripAdd && t6like, JSON.stringify({ t6strip, t6stripAdd, t6like }));
  await tBack().click();
  const t6landing = await tPanel.locator("section[aria-label]").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")).join(","));
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await tSearch().click();
  const t6dd = await page.getByRole("dialog", { name: "Search suggestions" }).getByRole("region", { name: "Starred" }).locator('[data-starred="graphic:rocket"]').count();
  await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  check("T6b landing stays search + 3 x 3 (no strips); the star is in the search focus dropdown", t6landing === "Browse categories" && t6dd === 1, JSON.stringify({ t6landing, t6dd }));

  // T7. Honest placeholders for 6C–6F categories (no dead clicks), with what exists today.
  const t7 = {};
  // Batch 7T: 3D is real now (imported Business 3D Icon Pack), so it shows its pack instead of a placeholder.
  // Batch 10: Sheets and Forms are real modules too (their catalogues, never a placeholder).
  // Batch 11: Animations and Mockups are real catalogues now.
  for (const [name, batch] of [["Videos", "6F"], ["Audio", "6F"]]) {
    await openElementCategory(name);
    const ph = tPanel.locator("[data-placeholder]");
    t7[name] = (await ph.count()) === 1 && (await ph.innerText()).includes(`Coming in Batch ${batch}`);
  }
  for (const [name, id] of [["Sheets", "sheets"], ["Forms", "forms"]]) {
    await openElementCategory(name);
    await tPanel.locator("[data-module-section]").first().waitFor({ timeout: 8000 }).catch(() => {});
    t7[`${id}Real`] = (await tPanel.locator("[data-placeholder]").count()) === 0 && (await tPanel.locator(`[data-module-section^="${id}:"]`).count()) >= 2;
  }
  await openElementCategory("3D");
  await tPanel.locator("[data-3d-pack]").waitFor({ timeout: 8000 }).catch(() => {});
  t7.threeD = (await tPanel.locator("[data-placeholder]").count()) === 0 && (await tPanel.locator("[data-3d]").count()) === 6;
  await openElementCategory("Animations");
  await tPanel.locator("[data-anim-tile]").first().waitFor({ timeout: 8000 }).catch(() => {});
  t7.animReal = (await tPanel.locator("[data-placeholder]").count()) === 0 && (await tPanel.locator("[data-anim-tile]").count()) >= 16;
  await openElementCategory("Mockups");
  await tPanel.locator("[data-frame-tile]").first().waitFor({ timeout: 8000 }).catch(() => {});
  t7.devices = (await tPanel.getByRole("button", { name: /^Add (Laptop|Phone) frame to the canvas$/ }).count()) === 2 && (await tPanel.locator('[data-frame-chip="mockups"]').count()) >= 20;
  await openElementCategory("Videos");
  await tPanel.getByRole("button", { name: "Browse photos" }).click();
  t7.related = (await tPanel.locator('[data-drilldown="photos"]').count()) === 1;
  check("T7 Videos/Audio: 'Coming in Batch 6x' states, working links; 3D / Sheets / Forms / Animations / Mockups show real catalogues", Object.values(t7).every(Boolean), JSON.stringify(t7));

  // T8. Unstar from Graphics' Starred row: hidden again, removal synced (tombstone) to Drive.
  await openElementCategory("Graphics");
  await tRegion("Starred").locator('[data-tile="graphic:rocket"]').hover();
  await tRegion("Starred").locator('[data-more="graphic:rocket"]').click();
  await infoPop.getByRole("button", { name: "Unstar" }).click();
  await page.keyboard.press("Escape");
  const t8gone = (await tRegion("Starred").count()) === 0;
  const t8drive = await waitFor(() => { const d = JSON.parse(drive.text(starFile().id)); return d.items.length === 0 && d.removed.some((r) => r.key === "graphic:rocket"); }, 8000);
  check("T8 Unstar: Starred strip auto-hides; Drive keeps an unstar tombstone (no resurrection)", t8gone && t8drive, JSON.stringify({ t8gone, t8drive }));
  await tBack().click();

  // T10. Batch 6R: all 14 categories reachable through their parent icon AND through search jump chips.
  const T10 = { Shapes: "shapes", Graphics: "graphics", Photos: "photos", Videos: "videos", "3D": "3d", Forms: "forms", Animations: "animations", Audio: "audio", Sheets: "sheets", Tables: "tables", Charts: "charts", Frames: "frames", Grids: "grids", Mockups: "mockups" };
  const t10miss = {};
  for (const [name, id] of Object.entries(T10)) {
    await openElementCategory(name);
    const viaParent = (await tPanel.locator(`[data-drilldown="${id}"]`).count()) === 1;
    await elementsHome();
    await tSearch().fill(name);
    const jump = tPanel.locator(`[data-jump="${id}"]`);
    const hasJump = (await jump.count()) === 1;
    if (hasJump) await jump.click();
    const viaSearch = hasJump && (await tPanel.locator(`[data-drilldown="${id}"]`).count()) === 1;
    await elementsHome();
    await tSearch().fill("");
    if (!(viaParent && viaSearch)) t10miss[name] = { viaParent, hasJump, viaSearch };
  }
  check("T10 all 14 categories reachable via their parent (nested via See all) and via search jump chips", Object.keys(t10miss).length === 0, JSON.stringify(t10miss));
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });

  // T9. Search / filter / suggestion popovers and drill-down chips never move the stage, bars or drawer.
  const t9 = [];
  const t9keys = ["stage", "page", "top", "bottom", "drawer", "search"];
  t9.push(["filters open", await pillSteps(() => filtersBtn().click(), t9keys)]);
  t9.push(["filters close", await pillSteps(() => page.keyboard.press("Escape"), t9keys)]);
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  t9.push(["suggestions", await pillSteps(() => tSearch().click(), t9keys)]);
  await page.keyboard.press("Escape");
  t9.push(["open Charts", await pillSteps(() => tRegion("Browse categories").getByRole("button", { name: "Charts", exact: true }).click(), ["stage", "page", "top", "bottom", "drawer"])]);
  // Batch 11: the Charts chips are Bar & Column / Line & Area / Pie & Donut / Radial & Progress / Business & Analytics / KPI & Infographic.
  for (const c of ["Bar & Column", "Pie & Donut", "Business & Analytics", "All"]) t9.push([`chip ${c}`, await pillSteps(() => tChip(c).click())]);
  await tBack().click();
  const t9bad = t9.filter(([, r]) => r.moved.length || r.cls > 0.001);
  check("T9 Elements popovers / drill-downs / chips: no movement, CLS 0", t9bad.length === 0, t9bad.map(([n, r]) => `${n}:${r.moved.join("+")}/${r.cls}`).join(" ") || `${t9.length} transitions`);
  await page.screenshot({ path: join(OUT, "batch6a-elements.png") });
}

// ================= Batch 6S: Elements › Shapes at Canva-Pro depth (procedural shapes, Shape / Line toolbars, exports) =================
{
  const sPanel = page.getByRole("tabpanel", { name: "Elements" });
  const tb = () => page.getByRole("toolbar", { name: "Selection toolbar" });
  const pop = (name) => page.locator(`[role="dialog"][aria-label="${name}"]`);
  const openPop = async (name) => {
    if (!(await pop(name).count())) await tb().getByRole("button", { name, exact: true }).click();
    await pop(name).waitFor();
  };
  const closePop = async (name) => {
    if (await pop(name).count()) await tb().getByRole("button", { name, exact: true }).click();
  };
  const sWait = async (fn, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const byIdIn = (d, id) => d.pages.flatMap((p) => p.elements).find((e) => e.id === id);
  const elTab = page.getByRole("tab", { name: "Elements" });

  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Add page" }).click();
  await settle();
  const sPages = (await savedDoc()).pages.length;
  if ((await elTab.getAttribute("aria-selected")) !== "true") await elTab.click();
  await openElementCategory("Shapes");

  // S1. 9 carousels; Next page shows the next 4 tiles.
  const sSections = await sPanel.locator("[data-shape-section]").count();
  const basic = sPanel.locator('[data-shape-section="basic-shapes"]');
  const tilesOf = (loc) => loc.locator("[data-shape-preset]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-shape-preset")).join(","));
  const sp1 = await tilesOf(basic);
  await basic.getByRole("button", { name: "Next page of Basic Geometric", exact: true }).click();
  const sp2 = await tilesOf(basic);
  check("S1 Shapes: 9 sub-category carousels; Next page shows the next 4 shapes", sSections === 9 && sp1.split(",").length === 4 && sp2.split(",").length === 4 && sp1 !== sp2, `${sSections} ${sp1} -> ${sp2}`);

  // S2. See all: sticky Back to Shapes header, 24-item chunk, Filled / Outline chips; browsing never touches the document.
  const sDoc0 = JSON.stringify((await savedDoc()).pages);
  await sPanel.getByRole("button", { name: "See all Basic Geometric", exact: true }).click();
  const seeAll = sPanel.locator('[data-see-all="basic-shapes"]');
  await seeAll.waitFor();
  // 24-item chunks: the grid reserves the height of all 34 up front, later chunks fill it in without moving anything.
  const sResults = seeAll.locator("#elements-results");
  const sH0 = await sResults.evaluate((n) => n.getBoundingClientRect().height);
  const sFirst = await seeAll.locator("[data-shape-preset]").count();
  await sWait(async () => (await seeAll.locator("[data-shape-preset]").count()) === 34, 5000);
  const sAll = await seeAll.locator("[data-shape-preset]").count();
  const sH1 = await sResults.evaluate((n) => n.getBoundingClientRect().height);
  const sSticky = await seeAll.locator(":scope > div").first().evaluate((n) => getComputedStyle(n).position);
  const sChip = (v) => seeAll.getByRole("tablist", { name: "Basic Geometric styles" }).getByRole("tab", { name: v, exact: true });
  await sChip("Outline").click();
  const sOutline = await seeAll.locator("[data-shape-preset]").evaluateAll((ns) => (ns.every((n) => n.getAttribute("data-shape-preset").endsWith("-outline")) ? ns.length : -1));
  await sChip("Filled").click();
  const sFilled = await seeAll.locator("[data-shape-preset]").count();
  const sBrowse = JSON.stringify((await savedDoc()).pages) === sDoc0;
  check("S2 See all Basic Geometric: sticky ← Shapes header, 24-item chunks up to all 34 in a pre-sized grid, Outline (16) / Filled (18) chips, 0 document changes",
    sFirst >= 24 && sAll === 34 && Math.abs(sH1 - sH0) < 0.5 && sSticky === "sticky" && sOutline === 16 && sFilled === 18 && sBrowse && (await sPanel.getByRole("button", { name: "Back to Shapes", exact: true }).count()) === 1,
    JSON.stringify({ sFirst, sAll, sH0, sH1, sSticky, sOutline, sFilled, sBrowse }));

  // S3. Insert, type text inside the shape (double-click), then fill + short-dash border + rounding.
  const sn0 = await count();
  await seeAll.getByRole("button", { name: "Add Square graphic to the canvas", exact: true }).click();
  await sWait(async () => (await count()) === sn0 + 1);
  const shapeEl = els().last();
  const sid = await shapeEl.getAttribute("data-element-id");
  const sGet = async () => byIdIn(await savedDoc(), sid);
  await shapeEl.dblclick();
  await page.locator("[data-shape-text-editor]").waitFor();
  await page.keyboard.type("Hello 6S");
  await page.keyboard.press("Escape");
  await sWait(async () => (await page.locator("[data-shape-text-editor]").count()) === 0);
  const sText = (await sGet())?.text?.html ?? "";
  if (!(await tb().count())) await shapeEl.click();
  await openPop("Fill colour");
  await pop("Fill colour").getByRole("textbox", { name: "Fill colour hex" }).fill("#e11d48");
  await pop("Fill colour").getByRole("textbox", { name: "Fill colour hex" }).press("Enter");
  await closePop("Fill colour");
  await openPop("Border");
  await pop("Border").getByRole("radio", { name: "Short dash", exact: true }).click();
  await pop("Border").getByRole("spinbutton", { name: "Border weight" }).fill("8");
  await pop("Border").getByRole("spinbutton", { name: "Corner rounding" }).fill("40");
  await closePop("Border");
  const sStyled = await sGet();
  const sRadius = Math.round(0.4 * (Math.min(sStyled.width, sStyled.height) / 2));
  check("S3 shape text typed inside, fill, short-dash border (8) and 40 % rounding applied",
    /Hello 6S/.test(sText) && sStyled.fill === "#e11d48" && sStyled.strokeDash === "short-dash" && sStyled.strokeWidth === 8 && Math.abs(sStyled.cornerRadius - sRadius) <= 1 && sStyled.text?.html === sText,
    JSON.stringify({ sText, fill: sStyled.fill, dash: sStyled.strokeDash, sw: sStyled.strokeWidth, r: sStyled.cornerRadius, want: sRadius }));

  // S4. Shape switcher: geometry only, text + style kept, exactly one undo step (undo, then redo).
  await openPop("Change shape");
  await pop("Change shape").getByRole("button", { name: "Change to Hexagon", exact: true }).click();
  await closePop("Change shape");
  const sw = await sGet();
  const sKept = (a, b) => a.fill === b.fill && a.strokeDash === b.strokeDash && a.strokeWidth === b.strokeWidth && a.text?.html === b.text?.html && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.rotation === b.rotation && a.opacity === b.opacity;
  const swOk = sw.shape === "polygon" && sw.sides === 6 && sKept(sw, sStyled) && Math.abs((sw.rounding ?? 0) - 40) <= 0.5;
  await pressUndo();
  const sUn = await sGet();
  await page.keyboard.press("Control+Shift+z");
  const sRe = await sGet();
  check("S4 switcher Square -> Hexagon keeps text, fill, border, rounding, box; undo = 1 step back to the styled square; redo",
    swOk && sUn.shape === "rect" && sKept(sUn, sStyled) && sUn.cornerRadius === sStyled.cornerRadius && sRe.shape === "polygon" && sRe.sides === 6 && sKept(sRe, sStyled),
    JSON.stringify({ sw: [sw.shape, sw.sides, sw.rounding], un: [sUn.shape, sUn.fill, sUn.text?.html], re: [sRe.shape, sRe.sides] }));
  // Move the hexagon aside so the line gets a clear spot.
  const shb = await shapeEl.boundingBox();
  await page.mouse.move(shb.x + shb.width * 0.5, shb.y + shb.height * 0.75);
  await page.mouse.down();
  await page.mouse.move(shb.x + shb.width * 0.5 - shb.width * 1.1, shb.y + shb.height * 0.75, { steps: 8 });
  await page.mouse.up();

  // S5. Line: filled-circle start, filled-arrow end, elbow type, end handle dragged.
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await openElementCategory("Shapes");
  await sPanel.getByRole("button", { name: "See all Lines & Connectors", exact: true }).click();
  const ln0 = await count();
  await sPanel.locator('[data-see-all="lines"]').getByRole("button", { name: "Add Line graphic to the canvas", exact: true }).click();
  await sWait(async () => (await count()) === ln0 + 1);
  const lineEl = els().last();
  const lid = await lineEl.getAttribute("data-element-id");
  const lGet = async () => byIdIn(await savedDoc(), lid);
  await openPop("Line start");
  await pop("Line start").getByRole("radio", { name: "Filled circle", exact: true }).click();
  await closePop("Line start");
  await openPop("Line end");
  await pop("Line end").getByRole("radio", { name: "Filled arrow", exact: true }).click();
  await closePop("Line end");
  await tb().getByRole("radio", { name: "Elbow line", exact: true }).click();
  const eh = await page.locator('[data-handle="end"]').boundingBox();
  await page.mouse.move(eh.x + eh.width / 2, eh.y + eh.height / 2);
  await page.mouse.down();
  await page.mouse.move(eh.x + eh.width / 2, eh.y + eh.height / 2 + 120, { steps: 8 });
  await page.mouse.up();
  const ln = await lGet();
  const lnPath = await lineEl.locator("[data-line-type] path").first().getAttribute("d");
  check("S5 line: filled-circle start, filled-arrow end, elbow path, end handle dragged (endpoints refit)",
    ln.startCap === "circle" && ln.endCap === "arrow" && ln.lineType === "elbow" && !!ln.endpoints && ln.endpoints.y2 > ln.endpoints.y1 && (lnPath?.match(/L/g) ?? []).length === 3 &&
      (await lineEl.locator('[data-cap="circle"]').count()) === 1 && (await lineEl.locator('[data-cap="arrow"]').count()) === 1,
    JSON.stringify({ caps: [ln.startCap, ln.endCap], type: ln.lineType, ep: ln.endpoints, lnPath }));

  // S6. Right-click > Download selection (Line group) saves an exact PNG of the line.
  const lb = await lineEl.boundingBox();
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.mouse.click(lb.x + 4, lb.y + 4, { button: "right" });
  const sMenu = page.getByRole("menu");
  const sMenuOpen = await sMenu.waitFor({ timeout: 3000 }).then(() => true).catch(() => false);
  let sDl = "";
  if (sMenuOpen && (await sMenu.getByRole("group", { name: "Line" }).count())) {
    const [d] = await Promise.all([page.waitForEvent("download"), sMenu.getByRole("menuitem", { name: "Download selection" }).click()]);
    sDl = d.suggestedFilename();
  } else if (sMenuOpen) await page.keyboard.press("Escape");
  check("S6 right-click a line: Line group > Download selection saves a PNG", sDl.endsWith(".png"), sDl || "no Line group");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });

  // S7. SVG + PNG export of this page keep the hexagon (fill, dashed border, text) and the elbow line with both ends.
  const onlyThisPage = async () => {
    await dlDialog().getByRole("button", { name: "Select pages" }).click();
    const all = dlDialog().getByRole("checkbox", { name: /^All pages/ });
    if (!(await all.isChecked())) await all.check();
    await all.uncheck();
    await dlDialog().getByRole("checkbox", { name: `Page ${sPages}`, exact: true }).check();
    await dlDialog().getByRole("button", { name: "Done" }).click();
  };
  await openDownload("SVG");
  await onlyThisPage();
  const sSvg = await runDownload();
  const sSvgText = Buffer.from(sSvg.bytes).toString("utf8");
  // The export is sanitized (no data-* hints) and writes one <tspan> per word, so check the drawn geometry itself.
  const sPaths = [...sSvgText.matchAll(/<path d="([^"]+)"([^>]*)>/g)];
  const sv = {
    file: sSvg.name.endsWith(".svg"),
    vector: !/foreignObject|<script/i.test(sSvgText),
    text: />Hello<\/tspan>\s*<tspan[^>]*>6S<\/tspan>/.test(sSvgText),
    hexagon: sPaths.some(([, d, rest]) => (d.match(/Q/g) ?? []).length === 6 && /fill="#e11d48"/i.test(rest) && /stroke-width="8"/.test(rest) && /stroke-dasharray="12 12"/.test(rest)),
    elbow: sPaths.some(([, d, rest]) => /^M[\d. -]+(L[\d. -]+){3}$/.test(d.trim()) && /fill="none"/.test(rest)),
    caps: /<circle transform="translate\([^"]+\) rotate\([^"]+\)"[^>]*fill="#111827"/.test(sSvgText) && /<polygon transform="translate\([^"]+\) rotate\([^"]+\)" points="0,0 [^"]+" fill="#111827"/.test(sSvgText),
    offline: !/href="https?:/.test(sSvgText),
  };
  check("S7 SVG export keeps the rounded hexagon (fill, 8 px 12-12 dash, text as tspans) and the 3-segment elbow line with circle + arrow ends; vector, offline", Object.values(sv).every(Boolean), JSON.stringify(sv));
  await openDownload("PNG");
  await onlyThisPage();
  const sPng = await runDownload();
  const sd = await savedDoc();
  const hx = byIdIn(sd, sid);
  const lx = byIdIn(sd, lid);
  const end = [lx.x + lx.endpoints.x2 * lx.width, lx.y + lx.endpoints.y2 * lx.height];
  const start = [lx.x + lx.endpoints.x1 * lx.width, lx.y + lx.endpoints.y1 * lx.height];
  const dir = Math.sign(lx.endpoints.x2 - lx.endpoints.x1) || 1;
  const pts = { fill: [hx.x + hx.width * 0.5, hx.y + hx.height * 0.25], arrow: [end[0] - dir * 5, end[1]], circle: [start[0] + dir * 6, start[1]], bg: [5, 5] };
  const spx = await page.evaluate(
    async ({ b64, pts, W }) => {
      const i = new Image();
      i.src = `data:image/png;base64,${b64}`;
      await i.decode();
      const c = document.createElement("canvas");
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      const x = c.getContext("2d");
      x.drawImage(i, 0, 0);
      const k = i.naturalWidth / W;
      return Object.fromEntries(Object.entries(pts).map(([n, [a, b]]) => [n, [...x.getImageData(Math.round(a * k), Math.round(b * k), 1, 1).data]]));
    },
    { b64: Buffer.from(sPng.bytes).toString("base64"), pts, W: sd.size.width },
  );
  const near = (p, rgb, tol = 10) => p.slice(0, 3).every((v, n) => Math.abs(v - rgb[n]) <= tol);
  const dark = (p) => p[0] + p[1] + p[2] < 200 && p[3] > 200;
  check("S7 PNG export draws the hexagon fill and both line ends (circle start, arrow end)",
    sPng.name.endsWith(".png") && near(spx.fill, [0xe1, 0x1d, 0x48]) && dark(spx.arrow) && dark(spx.circle) && !dark(spx.bg),
    JSON.stringify(spx));
  if (await dlDialog().count()) await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await elementsHome();
}

// ================= Batch 6B: Elements › Graphics at Canva-Pro depth (library, carousels, See all, multi-colour recolouring, exports) =================
{
  const gPanel = page.getByRole("tabpanel", { name: "Elements" });
  const gRegion = (name) => gPanel.getByRole("region", { name, exact: true });
  const tb = () => page.getByRole("toolbar", { name: "Selection toolbar" });
  const bWait = async (fn, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const elTab = page.getByRole("tab", { name: "Elements" });
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Add page" }).click();
  await settle();
  const gPages = (await savedDoc()).pages.length;
  if ((await elTab.getAttribute("aria-selected")) !== "true") await elTab.click();
  await openElementCategory("Graphics");
  const gEls0 = await count();

  // B1. 12 section carousels + Stickers; Next / Previous page; no nested card (3D B10, Animations B11 are top-level); browsing adds nothing.
  const bSections = await gPanel.locator("[data-graphic-section]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-graphic-section")));
  const cel = gRegion("Event & Celebration");
  await cel.scrollIntoViewIfNeeded();
  await bWait(async () => (await cel.locator("[data-graphic] svg").count()) === 4);
  const b1first = await cel.locator("[data-graphic]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-graphic")));
  await cel.getByRole("button", { name: "Next page of Event & Celebration" }).click();
  const b1second = await cel.locator("[data-graphic]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-graphic")));
  const b1prev = await cel.getByRole("button", { name: "Previous page of Event & Celebration" }).count();
  await cel.getByRole("button", { name: "Previous page of Event & Celebration" }).click();
  check("B1 Graphics: 12 section carousels + Stickers, Next / Previous page, no nested card (3D / Animations top-level), no canvas change",
    bSections.length === 13 && bSections[0] === "featured" && bSections.at(-1) === "stickers" && b1first.length === 4 && b1second.length === 4 && !b1second.some((x) => b1first.includes(x)) && b1prev === 1 &&
      (await gPanel.locator('[data-nested="3d"]').count()) === 0 && (await gPanel.locator('[data-nested="animations"]').count()) === 0 && (await count()) === gEls0,
    JSON.stringify({ bSections, b1first, b1second }));

  // B2. See all (Hand-drawn & Doodles): sticky Back to Graphics, section + style chips, 24-chunk grid with artwork.
  await gPanel.getByRole("button", { name: "See all Hand-drawn & Doodles", exact: true }).click();
  await gPanel.locator('[data-see-all="doodles"]').waitFor();
  await bWait(async () => (await gPanel.locator("[data-graphic] svg").count()) >= 24);
  const b2tiles = await gPanel.locator("[data-tile]").count();
  const b2svg = await gPanel.locator("[data-graphic] svg").count();
  const b2styles = await gPanel.getByRole("tablist", { name: "Hand-drawn & Doodles styles" }).getByRole("tab").allInnerTexts();
  const b2sections = await gPanel.getByRole("tablist", { name: "Graphics sections" }).getByRole("tab").count();
  const b2head = await gPanel.locator("h3").first().innerText();
  await gPanel.getByRole("tablist", { name: "Hand-drawn & Doodles styles" }).getByRole("tab", { name: "Gradient", exact: true }).click();
  const b2empty = await gPanel.locator("[data-empty-results]").count();
  await gPanel.getByRole("tablist", { name: "Hand-drawn & Doodles styles" }).getByRole("tab", { name: "All", exact: true }).click();
  await gPanel.getByRole("button", { name: "Back to Graphics", exact: true }).click();
  await gPanel.locator("[data-graphic-section]").first().waitFor();
  check("B2 See all: Back to Graphics header, 12 section chips, 7 style chips, 24+ tiles in a chunked grid, style chip filters, back",
    b2head === "Hand-drawn & Doodles" && b2sections === 12 && b2styles.join(",") === "All,Flat,Outline,Duotone,Hand-drawn,Gradient,Minimal" && b2tiles >= 24 && b2tiles <= 30 && b2svg >= 24 && b2empty === 1 &&
      (await gPanel.locator("[data-graphic-section]").count()) === 13,
    JSON.stringify({ b2head, b2sections, b2styles, b2tiles, b2svg, b2empty }));

  // B3. Filters popover: Style = Hand-drawn lists only hand-drawn graphics; Clear all restores the carousels.
  await gPanel.getByRole("button", { name: /^Filters/ }).click();
  const gPop = page.getByRole("dialog", { name: "Element filters" });
  await gPop.waitFor();
  await gPop.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Hand-drawn" }).click();
  await page.keyboard.press("Escape");
  await gPop.waitFor({ state: "detached" });
  await bWait(async () => (await gPanel.locator("[data-graphic] svg").count()) >= 12);
  const b3styles = await gPanel.locator("[data-graphic]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-styles") ?? ""));
  await gPanel.getByRole("button", { name: /^Filters/ }).click();
  await gPop.getByRole("button", { name: "Clear all" }).click();
  await page.keyboard.press("Escape");
  await gPanel.locator("[data-graphic-section]").first().waitFor();
  check("B3 Hand-drawn filter: only hand-drawn graphics (doodles, sketch arrows); Clear all restores Graphics",
    b3styles.length >= 12 && b3styles.every((x) => x.split(" ").includes("hand-drawn")) && (await gPanel.locator("[data-graphic-section]").count()) === 13 && (await count()) === gEls0,
    `${b3styles.length}: ${b3styles.slice(0, 3).join(" | ")}`);

  // B4. Insert a multi-colour library graphic (1 step): sanitized SVG, 4 colour slots + Reset (disabled) + Flip.
  await cel.scrollIntoViewIfNeeded();
  await cel.getByRole("button", { name: "Add Mandala – Gold graphic to the canvas", exact: true }).click();
  await bWait(async () => (await count()) === gEls0 + 1);
  let bd = await savedDoc();
  const gEl = bd.pages[gPages - 1].elements.at(-1);
  const pal = tb().getByRole("group", { name: "Graphic colours" });
  await pal.waitFor();
  const b4slots = await pal.locator("[data-slot-color]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-slot-color")));
  const b4reset = await pal.getByRole("button", { name: "Reset colours" }).isDisabled();
  check("B4 Mandala inserted as a sanitized multi-colour SVG with 4 slot swatches; Reset disabled",
    gEl?.type === "svg" && gEl.recolor === false && /^Mandala/.test(gEl.name) && !/on\w+=|<script|href=/i.test(gEl.markup) && b4slots.length === 4 && b4reset,
    JSON.stringify({ name: gEl?.name, b4slots, b4reset }));

  // B5. Two slot edits (picker hex) = 2 steps; Undo / Redo; Reset colours = 1 step (undo restores); Flip horizontal.
  const node = els().last();
  const pick = async (slot, hex) => {
    const label = `Graphic colour ${slot} of ${b4slots.length}`;
    await pal.getByRole("button", { name: label, exact: true }).click();
    const dlg = page.getByRole("dialog", { name: label, exact: true });
    await dlg.waitFor();
    const docSwatches = await dlg.getByRole("group", { name: `Graphic colour ${slot}: Default colours` }).count();
    await dlg.getByRole("textbox", { name: `Graphic colour ${slot} hex` }).fill(hex);
    await dlg.getByRole("textbox", { name: `Graphic colour ${slot} hex` }).press("Enter");
    await pal.getByRole("button", { name: label, exact: true }).click();
    await dlg.waitFor({ state: "detached" });
    return docSwatches;
  };
  const sw1 = await pick(1, "#0a7e3d");
  const sw2 = await pick(2, "#e0115f");
  const slotsNow = async () => pal.locator("[data-slot-color]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-slot-color")));
  const b5edit = await slotsNow();
  const b5canvas = (await node.locator('[fill="#0a7e3d"]').count()) > 0 && (await node.locator('[fill="#e0115f"]').count()) > 0 && (await node.locator(`[fill="${b4slots[0]}"]`).count()) === 0;
  await page.evaluate(() => document.activeElement?.blur());
  await pressUndo();
  const b5undo = await slotsNow();
  await page.keyboard.press("Control+Shift+z");
  const b5redo = await slotsNow();
  await pressUndo();
  await pressUndo();
  const b5undo2 = await slotsNow();
  await page.keyboard.press("Control+Shift+z");
  await page.keyboard.press("Control+Shift+z");
  await pal.getByRole("button", { name: "Reset colours" }).click();
  const b5reset = await slotsNow();
  bd = await savedDoc();
  const b5resetDoc = !bd.pages[gPages - 1].elements.at(-1).colors;
  await page.evaluate(() => document.activeElement?.blur());
  await pressUndo();
  const b5back = await slotsNow();
  await tb().getByRole("button", { name: "Flip", exact: true }).click();
  await page.getByRole("menuitem", { name: "Flip horizontal" }).click();
  await page.keyboard.press("Escape").catch(() => {});
  bd = await savedDoc();
  const gNow = bd.pages[gPages - 1].elements.at(-1);
  check("B5 2 slot edits via the shared picker, Undo / Redo one step each, Reset colours one step (undo restores), Flip horizontal; source markup untouched",
    sw1 === 1 && sw2 === 1 && b5edit[0] === "#0a7e3d" && b5edit[1] === "#e0115f" && b5canvas &&
      b5undo[0] === "#0a7e3d" && b5undo[1] === b4slots[1] && b5redo[1] === "#e0115f" && b5undo2.join() === b4slots.join() &&
      b5reset.join() === b4slots.join() && b5resetDoc && b5back[0] === "#0a7e3d" && b5back[1] === "#e0115f" &&
      gNow.flipX === true && gNow.markup === gEl.markup && gNow.colors?.[0] === "#0a7e3d",
    JSON.stringify({ sw1, sw2, b5edit, b5undo, b5redo, b5undo2, b5reset, b5resetDoc, b5back, flipX: gNow.flipX }));

  // B6. Right-click the graphic: Graphic group > Download selection (recoloured PNG).
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  const gb = await node.boundingBox();
  await page.mouse.click(gb.x + gb.width / 2, gb.y + gb.height / 2, { button: "right" });
  const gMenu = page.getByRole("menu");
  const gMenuOpen = await gMenu.waitFor({ timeout: 3000 }).then(() => true).catch(() => false);
  let gDl = "";
  if (gMenuOpen && (await gMenu.getByRole("group", { name: "Graphic" }).count())) {
    const [d] = await Promise.all([page.waitForEvent("download"), gMenu.getByRole("menuitem", { name: "Download selection" }).click()]);
    gDl = d.suggestedFilename();
  } else if (gMenuOpen) await page.keyboard.press("Escape");
  check("B6 right-click a graphic: Graphic group > Download selection saves a PNG", gDl.endsWith(".png"), gDl || "no Graphic group");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });

  // B7. SVG + PNG export of this page carry the overridden hexes (and the flip), vector + offline.
  const onlyThisPage = async () => {
    await dlDialog().getByRole("button", { name: "Select pages" }).click();
    const all = dlDialog().getByRole("checkbox", { name: /^All pages/ });
    if (!(await all.isChecked())) await all.check();
    await all.uncheck();
    await dlDialog().getByRole("checkbox", { name: `Page ${gPages}`, exact: true }).check();
    await dlDialog().getByRole("button", { name: "Done" }).click();
  };
  await openDownload("SVG");
  await onlyThisPage();
  const gSvg = await runDownload();
  const gSvgText = Buffer.from(gSvg.bytes).toString("utf8");
  const gv = {
    file: gSvg.name.endsWith(".svg"),
    hex1: /#0a7e3d/i.test(gSvgText),
    hex2: /#e0115f/i.test(gSvgText),
    original: !new RegExp(b4slots[0], "i").test(gSvgText),
    flip: /scale\(-1 1\)/.test(gSvgText),
    vector: !/foreignObject|<script/i.test(gSvgText),
    offline: !/href="https?:/.test(gSvgText),
  };
  check("B7 SVG export: recoloured hexes (both edited slots), original slot colour gone, flip kept; vector, offline", Object.values(gv).every(Boolean), JSON.stringify(gv));
  await openDownload("PNG");
  await onlyThisPage();
  const gPng = await runDownload();
  const gpx = await page.evaluate(
    async ({ b64 }) => {
      const i = new Image();
      i.src = `data:image/png;base64,${b64}`;
      await i.decode();
      const c = document.createElement("canvas");
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      const x = c.getContext("2d");
      x.drawImage(i, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const hit = (r, g, b) => {
        let n = 0;
        for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - r) <= 6 && Math.abs(d[k + 1] - g) <= 6 && Math.abs(d[k + 2] - b) <= 6 && d[k + 3] > 240) n++;
        return n;
      };
      return { green: hit(0x0a, 0x7e, 0x3d), pink: hit(0xe0, 0x11, 0x5f) };
    },
    { b64: Buffer.from(gPng.bytes).toString("base64") },
  );
  check("B7 PNG export draws the recoloured slots (both overridden hexes present as pixels)", gPng.name.endsWith(".png") && gpx.green > 200 && gpx.pink > 200, JSON.stringify(gpx));
  if (await dlDialog().count()) await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await elementsHome();
}

// ================= Batch 6P: Pixabay (server proxy) + Iconify 3D / full-colour shelves + lazy BG Remover =================
{
  const pPanel = page.getByRole("tabpanel", { name: "Elements" });
  const tb = () => page.getByRole("toolbar", { name: "Selection toolbar" });
  const pWait = async (fn, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const elTab = page.getByRole("tab", { name: "Elements" });
  const openElements = async () => {
    if ((await elTab.getAttribute("aria-selected")) !== "true" || !(await pPanel.count())) await elTab.click();
    await pPanel.waitFor();
  };

  // P0. The real server routes (no browser mocks): SSRF allowlist + validation, nothing sent upstream.
  const api = (path) => context.request.get(`${BASE}${path}`);
  const ssrf = [];
  for (const u of ["http://169.254.169.254/latest/meta-data", "https://localhost/x.png", "https://evil.com/a.png", "https://cdn.pixabay.com.evil.com/a.png", "file:///etc/passwd"]) ssrf.push((await api(`/api/stock/proxy?url=${encodeURIComponent(u)}`)).status());
  const probe = await (await api("/api/stock/pixabay?probe=1")).json();
  const bad = await api("/api/stock/pixabay?q=x&image_type=svg");
  const badBody = await bad.text();
  check("P0 server: proxy blocks localhost / metadata / foreign hosts (403); search validates params; key never in a response",
    ssrf.every((c) => c === 403) && typeof probe.configured === "boolean" && (probe.configured ? bad.status() === 400 : bad.status() === 200) && !/key|GOCSPX/i.test(JSON.stringify(probe) + badBody),
    JSON.stringify({ ssrf, probe: probe.configured, bad: bad.status() }));

  // Fresh page with Pixabay "configured" (mocked) and the BG Remover stand-in.
  pxMock.configured = true;
  await reloadSignedIn(page);
  await page.getByRole("banner").waitFor();
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Add page" }).click();
  await settle();
  await openElements();
  const allEls = (d) => d.pages.flatMap((pg) => pg.elements);
  const ids0 = new Set(allEls(await savedDoc()).map((e) => e.id));
  const newest = async () => allEls(await savedDoc()).filter((e) => !ids0.has(e.id)).at(-1);
  const byId = async (id) => allEls(await savedDoc()).find((e) => e.id === id);
  await openElementCategory("Graphics");
  const els0 = await count();

  // P1. Graphics leads with 9 Pixabay shelves (transparent illustrations, then vectors), the 3 Iconify designer
  // shelves, "Powered by Pixabay", then the 13 Batch 6B carousels under "Basic Vectors (Offline)".
  const shelf = (id) => pPanel.locator(`[data-studio-shelf="${id}"]`);
  await pWait(async () => (await shelf("px-trending").locator("[data-pixabay]").count()) === 4);
  const p1shelves = await pPanel.locator("[data-studio-shelf]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-studio-shelf")));
  const p1credit = await pPanel.getByRole("link", { name: "Powered by Pixabay" }).first().getAttribute("href");
  const p1search = pxMock.searches.find((q) => q.image_type === "illustration");
  await pPanel.locator("[data-basic-vectors]").scrollIntoViewIfNeeded();
  check("P1 Graphics: 9 Pixabay shelves + 3 Iconify designer shelves lead; Powered by Pixabay; Basic Vectors (Offline) keeps the 13 6B carousels",
    p1shelves.slice(0, 12).join(",") === "px-trending,px-watercolor,px-wedding,px-abstract,px-stickers,px-business,px-ornaments,px-doodles,px-icons,ic-3d,ic-colour,ic-duotone" &&
      p1credit === "https://pixabay.com/" && p1search?.colors === "transparent" && (await pPanel.locator("[data-basic-vectors] [data-graphic-section]").count()) === 13 && (await count()) === els0,
    JSON.stringify({ p1shelves, p1credit, p1search }));
  await shelf("px-trending").scrollIntoViewIfNeeded();

  // P2. Iconify designer shelves: batched per prefix (fluent-emoji, noto, streamline-color, …); tiles are sanitized SVG.
  const ic3d = shelf("ic-3d");
  await ic3d.scrollIntoViewIfNeeded();
  await pWait(async () => (await ic3d.locator("[data-iconify]").count()) === 4);
  await shelf("ic-duotone").scrollIntoViewIfNeeded();
  await pWait(async () => (await shelf("ic-duotone").locator("[data-iconify]").count()) === 4);
  const sets = new Set(stockHits.designerSets ?? []);
  check("P2 Iconify 3D / full-colour / duotone shelves render (fluent-emoji, noto, streamline-color, flat-color-icons, solar requested)",
    ["fluent-emoji", "noto", "streamline-color", "flat-color-icons", "solar", "ph", "logos"].every((x) => sets.has(x)) && (await ic3d.locator("[data-iconify]").count()) === 4,
    [...sets].join(","));

  // P3. A Pixabay illustration inserts through the proxy as an embedded transparent PNG (1 step, credit kept, no hotlink).
  await shelf("px-watercolor").scrollIntoViewIfNeeded();
  await pWait(async () => (await shelf("px-watercolor").locator("[data-pixabay]").count()) === 4);
  await shelf("px-watercolor").locator("[data-pixabay]").first().click();
  await pWait(async () => (await count()) === els0 + 1);
  const pIllu = await newest();
  check("P3 Pixabay graphic inserted via /api/stock/proxy as an embedded PNG with credit (no Pixabay URL stored)",
    pIllu?.type === "image" && pIllu.src.startsWith("data:image/png") && pIllu.credit?.provider === "pixabay" && pIllu.credit?.creator === "Kai" && !/pixabay\.com/.test(pIllu.src) && pxMock.proxied.some((u) => /_1280\.png$/.test(u)),
    JSON.stringify({ type: pIllu?.type, src: pIllu?.src?.slice(0, 22), credit: pIllu?.credit }));
  await page.keyboard.press("Control+z");
  await pWait(async () => (await count()) === els0);
  check("P3 one undo step removes it", (await count()) === els0 && !(await newest()));

  // P4. An Iconify 3D graphic inserts as a sanitized multi-colour SVG with live slot recolouring.
  await ic3d.scrollIntoViewIfNeeded();
  await ic3d.locator("[data-iconify]").first().click();
  await pWait(async () => (await count()) === els0 + 1);
  const pSvg = await newest();
  const pSlots = await tb().getByRole("group", { name: "Graphic colours" }).locator("[data-slot-color]").count();
  check("P4 Iconify fluent-emoji graphic: sanitized multi-colour SVG, colour slots in the toolbar",
    pSvg?.type === "svg" && pSvg.recolor === false && !/onload|<script/i.test(pSvg.markup) && pSlots >= 3, JSON.stringify({ type: pSvg?.type, recolor: pSvg?.recolor, pSlots }));
  await page.keyboard.press("Delete");
  await pWait(async () => (await count()) === els0);

  // P5. See all (24-chunk grid) + Back to Graphics.
  await shelf("px-watercolor").scrollIntoViewIfNeeded();
  await pPanel.getByRole("button", { name: "See all Watercolor & Floral", exact: true }).click();
  await pWait(async () => (await pPanel.locator('[data-pixabay-grid="graphic"] [data-pixabay]').count()) === 24);
  const p5tiles = await pPanel.locator('[data-pixabay-grid="graphic"] [data-pixabay]').count();
  const p5credit = await pPanel.getByRole("link", { name: "Powered by Pixabay" }).count();
  await pPanel.getByRole("button", { name: "Back to Graphics", exact: true }).click();
  await shelf("px-trending").waitFor();
  check("P5 See all Watercolor & Floral: 24 tiles + Powered by Pixabay; Back to Graphics", p5tiles === 24 && p5credit === 1 && (await pPanel.locator("[data-studio-shelf]").count()) === 12, `${p5tiles},${p5credit}`);

  // P6. Photos: 7 Pixabay themed carousels; Editor's choice switches to the filtered grid; Load more pages.
  await openElementCategory("Photos");
  await pWait(async () => (await shelf("pp-trending").locator("[data-pixabay]").count()) === 4);
  const p6shelves = await pPanel.locator("[data-studio-shelf]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-studio-shelf")));
  const p6credit = await pPanel.getByRole("link", { name: "Powered by Pixabay" }).count();
  await pPanel.getByRole("button", { name: "Editor's choice" }).click();
  await pWait(async () => (await pPanel.locator('[data-pixabay-grid="photo"] [data-pixabay]').count()) === 24);
  await pPanel.getByRole("button", { name: "Load more" }).click();
  await pWait(async () => (await pPanel.locator('[data-pixabay-grid="photo"] [data-pixabay]').count()) === 48);
  const p6grid = await pPanel.locator('[data-pixabay-grid="photo"] [data-pixabay]').count();
  const p6req = pxMock.searches.filter((q) => q.image_type === "photo" && q.editors_choice === "true");
  await pPanel.getByRole("button", { name: "Editor's choice" }).click();
  await shelf("pp-trending").waitFor();
  check("P6 Photos: 7 Pixabay carousels + credit; Editor's choice grid (24) + Load more (48, page 2)",
    p6shelves.join(",") === "pp-trending,pp-backgrounds,pp-events,pp-nature,pp-business,pp-textures,pp-minimal" && p6credit === 1 && p6grid === 48 && p6req.some((q) => q.page === "2"),
    JSON.stringify({ p6shelves, p6credit, p6grid, pages: p6req.map((q) => q.page) }));

  // P7. Insert a Pixabay photo (embedded JPEG through the proxy, 1 step), then BG Remover.
  await shelf("pp-trending").locator("[data-pixabay]").first().click();
  await pWait(async () => (await count()) === els0 + 1);
  const photo = await newest();
  check("P7 Pixabay photo inserted as an embedded JPEG with credit", photo?.type === "image" && photo.src.startsWith("data:image/jpeg") && photo.credit?.provider === "pixabay", photo?.src?.slice(0, 22));
  const bgBtn = tb().getByRole("button", { name: "BG Remover", exact: true });
  await bgBtn.click();
  await tb().getByRole("button", { name: "Restore original", exact: true }).waitFor({ timeout: 15000 });
  const cut = await byId(photo.id);
  const alpha = await page.evaluate(async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    const c = document.createElement("canvas");
    c.width = i.naturalWidth;
    c.height = i.naturalHeight;
    const x = c.getContext("2d");
    x.drawImage(i, 0, 0);
    const at = (fx, fy) => x.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data[3];
    return { corner: at(0.02, 0.02), centre: at(0.5, 0.5) };
  }, cut.src);
  check("P8 BG Remover: transparent PNG cutout (corner alpha 0, subject opaque), originalSrc kept, model never downloaded",
    cut.src.startsWith("data:image/png") && cut.bgRemoved === true && cut.originalSrc === photo.src && alpha.corner === 0 && alpha.centre === 255 && imglyHits.length === 0,
    JSON.stringify({ alpha, bgRemoved: cut.bgRemoved, imgly: imglyHits.length }));

  // P9. Undo / redo (1 step each way), Restore original (1 step).
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await pWait(async () => (await byId(photo.id)).src === photo.src);
  const u1 = await byId(photo.id);
  await page.keyboard.press("Control+y");
  await pWait(async () => (await byId(photo.id)).bgRemoved === true);
  const r1 = await byId(photo.id);
  await page.locator(`[data-element-id="${photo.id}"]`).click();
  await tb().getByRole("button", { name: "Restore original", exact: true }).click();
  await pWait(async () => (await byId(photo.id)).src === photo.src);
  const restored = await byId(photo.id);
  await page.keyboard.press("Control+z");
  await pWait(async () => (await byId(photo.id)).bgRemoved === true);
  const back = await byId(photo.id);
  check("P9 undo restores the photo, redo the cutout; Restore original (1 step) and its undo",
    u1.src === photo.src && !u1.bgRemoved && r1.src === cut.src && restored.src === photo.src && !restored.bgRemoved && !restored.originalSrc && back.src === cut.src,
    JSON.stringify({ u1: u1.src === photo.src, r1: r1.src === cut.src, restored: restored.src === photo.src, back: back.src === cut.src }));

  // P10. Transparent PNG export keeps the cutout's alpha: the removed blue backdrop is gone, the orange subject remains.
  // (The fixture backdrop is ~5x the subject's area; only JPEG fringe pixels at the subject edge may survive, < 5%.)
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await openDownload("PNG");
  const tSwitch = dlDialog().getByRole("switch", { name: "Transparent background" });
  if ((await tSwitch.getAttribute("aria-checked")) !== "true") await tSwitch.click();
  {
    // Only the page holding the cutout (same flow as the 6S / 6B sections).
    const pageNo = (await savedDoc()).pages.findIndex((pg) => pg.elements.some((e) => e.id === photo.id)) + 1;
    await dlDialog().getByRole("button", { name: "Select pages" }).click();
    const all = dlDialog().getByRole("checkbox", { name: /^All pages/ });
    if (!(await all.isChecked())) await all.check();
    await all.uncheck();
    await dlDialog().getByRole("checkbox", { name: `Page ${pageNo}`, exact: true }).check();
    await dlDialog().getByRole("button", { name: "Done" }).click();
  }
  const pPng = await runDownload();
  const px10 = await page.evaluate(
    async ({ b64 }) => {
      const i = new Image();
      i.src = `data:image/png;base64,${b64}`;
      await i.decode();
      const c = document.createElement("canvas");
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      const x = c.getContext("2d");
      x.drawImage(i, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let blue = 0, orange = 0, clear = 0;
      for (let k = 0; k < d.length; k += 4) {
        if (d[k + 3] === 0) clear++;
        else if (d[k + 3] > 240 && Math.abs(d[k] - 30) < 30 && Math.abs(d[k + 1] - 144) < 30 && d[k + 2] > 220) blue++;
        else if (d[k + 3] > 240 && d[k] > 220 && Math.abs(d[k + 1] - 115) < 30 && d[k + 2] < 60) orange++;
      }
      return { blue, orange, clear };
    },
    { b64: Buffer.from(pPng.bytes).toString("base64") },
  );
  check("P10 transparent PNG export: cutout alpha preserved (no backdrop pixels, subject drawn, clear pixels)", pPng.name.endsWith(".png") && px10.blue * 20 < px10.orange && px10.orange > 500 && px10.clear > 1000, JSON.stringify(px10));
  if (await dlDialog().count()) await page.keyboard.press("Escape");

  // P11. Terms: nothing hotlinked or fetched from Pixabay by the browser; every search went through our route.
  check("P11 no direct browser requests to pixabay.com / cdn.pixabay.com (search + images via our routes)", pxMock.direct.length === 0 && pxMock.searches.length > 0, pxMock.direct.slice(0, 2).join(" | "));
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await elementsHome();
}

// ================= Batch 7T: Templates Pro (Figma imports, carousels, See all, decks) + Save as template + Elements › 3D =================
{
  const tpl = page.getByRole("tabpanel", { name: "Templates" });
  const elP = page.getByRole("tabpanel", { name: "Elements" });
  const w7 = async (fn, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const allText = (d) => d.pages.flatMap((pg) => pg.elements).filter((e) => e.type === "text").map((e) => e.html).join(" | ");
  const hits0 = { ...T7.hits };
  const openTemplates = async () => {
    const t = page.getByRole("tab", { name: "Templates" });
    if ((await t.getAttribute("aria-selected")) !== "true" || !(await tpl.count())) await t.click();
    await tpl.waitFor();
  };
  if (await dlDialog().count()) await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await openTemplates();
  for (let i = 0; i < 3 && (await tpl.getByRole("button", { name: /^(Go back|Back to Templates)$/ }).count()); i++) await tpl.getByRole("button", { name: /^(Go back|Back to Templates)$/ }).first().click();
  await tpl.getByRole("button", { name: "All", exact: true }).click();
  await tpl.getByRole("searchbox", { name: "Search templates" }).fill("");

  // X1. Shelves: Events & Wedding / Social Media / Presentations / Business carousels with Previous / Next / See all; imported cards carry a size badge.
  await w7(async () => (await tpl.locator("[data-template-shelf]").count()) >= 4);
  const shelves = await tpl.locator("[data-template-shelf]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-template-shelf")));
  const nextB = tpl.getByRole("button", { name: "Next Business", exact: true });
  const scrollOf = () => tpl.locator('[data-template-shelf="Business"] [data-carousel-track]').evaluate((n) => n.scrollLeft).catch(() => -1);
  const s0 = await scrollOf();
  await nextB.click();
  await page.waitForTimeout(600);
  const s1 = await scrollOf();
  await tpl.getByRole("button", { name: "Previous Business", exact: true }).click();
  await page.waitForTimeout(600);
  const wedCard = tpl.getByRole("group", { name: "Fixture Wedding Card" });
  const badge = (await wedCard.count()) ? await wedCard.innerText() : "";
  check("X1 Templates shelves are carousels (Events & Wedding, Social Media, Presentations, Business) with Previous / Next; imported cards show size badges",
    ["Events & Wedding", "Social Media", "Presentations", "Business"].every((x) => shelves.includes(x)) && (s0 < 0 || s1 > s0) && /1050\s*×\s*1500/.test(badge),
    JSON.stringify({ shelves, s0, s1, badge: badge.slice(0, 60) }));

  // X2. See all: sticky "Back to Templates" header, the full shelf grid, then back to the carousels.
  await tpl.getByRole("button", { name: "See all Presentations", exact: true }).click();
  const back = tpl.getByRole("button", { name: "Back to Templates", exact: true });
  const sticky = await tpl.locator("[data-template-see-all] > :first-child").evaluate((n) => getComputedStyle(n).position).catch(() => "");
  const seeAllCards = await tpl.getByRole("button", { name: /^Open template / }).allInnerTexts().then((x) => x.length);
  const hasDeck = (await tpl.getByRole("button", { name: "Open template Fixture Pitch Deck", exact: true }).count()) === 1;
  await back.click();
  check("X2 See all Presentations: sticky Back to Templates + full grid (built-in + imported deck); back returns to carousels",
    sticky === "sticky" && hasDeck && seeAllCards >= 2 && (await tpl.locator("[data-template-shelf]").count()) >= 4, JSON.stringify({ sticky, seeAllCards, hasDeck }));

  // X3. Search + chip: "pitch" in Presentations finds the imported deck; Use template on a single-page import is 1 undo step.
  await tpl.getByRole("button", { name: "Presentations", exact: true }).click();
  await tpl.getByRole("searchbox", { name: "Search templates" }).fill("pitch");
  const found = (await tpl.getByRole("button", { name: "Open template Fixture Pitch Deck", exact: true }).count()) === 1;
  await tpl.getByRole("searchbox", { name: "Search templates" }).fill("");
  await tpl.getByRole("button", { name: "All", exact: true }).click();
  const pages0 = (await savedDoc()).pages.length;
  await wedCard.hover();
  await tpl.getByRole("button", { name: "Use template Fixture Wedding Card", exact: true }).click();
  const gotWed = await w7(async () => allText(await savedDoc()).includes("Amelia &amp; Rowan"));
  const d3 = await savedDoc();
  const wedImg = d3.pages.flatMap((pg) => pg.elements).some((e) => e.type === "text" && e.html.includes("Amelia"));
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await pressUndo();
  const undone = await w7(async () => !allText(await savedDoc()).includes("Amelia"));
  check("X3 search+chip finds the imported deck; Use template inserts the Figma-converted design (editable text) as 1 undo step",
    found && gotWed && wedImg && undone && (await savedDoc()).pages.length === pages0, JSON.stringify({ found, gotWed, wedImg, undone }));

  // X4. Decks: Apply all pages (1 undo step) or a single page.
  await openTemplates();
  await tpl.getByRole("button", { name: "Open template Fixture Pitch Deck", exact: true }).click();
  await tpl.getByRole("button", { name: "Apply all 2 pages" }).waitFor({ timeout: 8000 });
  await w7(async () => !(await tpl.getByRole("button", { name: "Apply all 2 pages" }).isDisabled()));
  await tpl.getByRole("button", { name: "Apply all 2 pages" }).click();
  const allApplied = await w7(async () => { const d = await savedDoc(); return d.pages.length === 2 && allText(d).includes("Seed Round Pitch") && allText(d).includes("Traction"); });
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await pressUndo();
  const deckUndone = await w7(async () => (await savedDoc()).pages.length === pages0 && !allText(await savedDoc()).includes("Seed Round Pitch"));
  await openTemplates();
  await tpl.getByRole("button", { name: "Apply page 2 of Fixture Pitch Deck" }).click();
  const one = await w7(async () => { const t = allText(await savedDoc()); return t.includes("Traction") && !t.includes("Seed Round Pitch"); });
  await tpl.getByRole("button", { name: "Go back" }).click();
  check("X4 deck: Apply all 2 pages (one undo step) and Apply page 2 only", allApplied && deckUndone && one, JSON.stringify({ allApplied, deckUndone, one, pages0 }));
  check("X4b imported index cached per page load (no refetch across Templates visits); packs fetched on demand, once each",
    T7.hits.templates - hits0.templates <= 1 && T7.hits.packs - hits0.packs <= 2 && T7.hits.packs >= 2, JSON.stringify({ before: hits0, after: T7.hits }));

  // X5. File › Save as template… → dialog (title, category, Brand toggle) → Brand / Saved tab with Brand badge.
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Save as Brand Template…" }).click(); // Batch 34 label
  const dlg = page.getByRole("dialog", { name: "Save as template" });
  await dlg.waitFor();
  await dlg.getByRole("textbox", { name: "Template title" }).fill("Smoke Brand Kit");
  await dlg.getByRole("combobox", { name: "Category" }).selectOption("Business");
  await dlg.getByRole("checkbox", { name: "Mark as Brand Template" }).check();
  await dlg.getByRole("button", { name: "Save template" }).click();
  const closed = await w7(async () => (await dlg.count()) === 0, 15000);
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:templates:v1") ?? '{"items":[]}').items);
  const savedT = local.find((t) => t.title === "Smoke Brand Kit");
  await openTemplates();
  await tpl.getByRole("button", { name: "Brand / Saved", exact: true }).click();
  const card = tpl.getByRole("group", { name: "Smoke Brand Kit" });
  await card.waitFor({ timeout: 8000 }).catch(() => {});
  const cardText = (await card.count()) ? await card.innerText() : "";
  const driveOk = drive.byRole("template").length === 0 || drive.byRole("template").some((f) => f.name === "Smoke Brand Kit.easel-template.json");
  check("X5 File › Save as template… saves title/category/Brand + thumbnail + full document; listed under Brand / Saved with a Brand badge",
    closed && savedT?.brand === true && savedT?.category === "Business" && /^data:image\/jpeg/.test(savedT?.thumb ?? "") && savedT?.doc?.schemaVersion === 1 && cardText.includes("Brand") && driveOk,
    JSON.stringify({ closed, brand: savedT?.brand, cat: savedT?.category, thumb: (savedT?.thumb ?? "").slice(0, 16), cardText: cardText.slice(0, 40), driveFiles: drive.byRole("template").length }));

  // X6. Use template applies a fresh copy (new ids; editing it never touches the saved template).
  const before = await savedDoc();
  const beforeIds = new Set(before.pages.flatMap((pg) => pg.elements).map((e) => e.id));
  await card.hover();
  await tpl.getByRole("button", { name: "Use template Smoke Brand Kit", exact: true }).click();
  const copied = await w7(async () => (await savedDoc()).pages.flatMap((pg) => pg.elements).some((e) => !beforeIds.has(e.id)));
  const after = await savedDoc();
  const savedIds = new Set(savedT.doc.pages.flatMap((pg) => pg.elements).map((e) => e.id));
  const fresh = after.pages.flatMap((pg) => pg.elements).filter((e) => !beforeIds.has(e.id));
  const untouched = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:templates:v1")).items.find((t) => t.title === "Smoke Brand Kit").doc);
  check("X6 Use template applies a fresh copy (new element ids, saved template unchanged)",
    copied && fresh.length > 0 && fresh.every((e) => !savedIds.has(e.id)) && JSON.stringify(untouched) === JSON.stringify(savedT.doc), JSON.stringify({ copied, fresh: fresh.length }));
  await tpl.getByRole("searchbox", { name: "Search templates" }).fill("nomatch-xyz");
  const noHit = (await tpl.getByRole("group", { name: "Smoke Brand Kit" }).count()) === 0;
  await tpl.getByRole("searchbox", { name: "Search templates" }).fill("smoke");
  const hit = (await tpl.getByRole("group", { name: "Smoke Brand Kit" }).count()) === 1;
  await tpl.getByRole("searchbox", { name: "Search templates" }).fill("");
  check("X6b Brand / Saved search", noHit && hit);
  await tpl.getByRole("button", { name: "All", exact: true }).click();

  // X7. Elements › 3D: the lazy pack, "…" Star / Unstar + See more like this, click-insert as a PNG image (1 undo step).
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.getByRole("tab", { name: "Elements" }).click();
  await elP.waitFor();
  const landing = await elP.getByRole("region", { name: "Browse categories" }).getByRole("button").count();
  await openElementCategory("3D");
  await elP.locator("[data-3d]").first().waitFor({ timeout: 8000 });
  const rocketKey = "3d:3d-business-3d-icon-pack-rocket";
  await elP.getByRole("button", { name: "See all Business 3D Icon Pack", exact: true }).click();
  const seeAll3d = await w7(async () => (await elP.locator("[data-3d]").count()) === 20);
  const n0 = await els().count();
  await elP.getByRole("button", { name: "Add Rocket 3D icon to the canvas", exact: true }).click();
  const added = await w7(async () => (await els().count()) === n0 + 1);
  const rocket = (await savedDoc()).pages.flatMap((pg) => pg.elements).find((e) => e.type === "image" && e.src === "/3d/assets/business-3d-icon-pack/rocket.png");
  const rendered = await w7(() => page.locator('[data-element-id] img[src="/3d/assets/business-3d-icon-pack/rocket.png"]').first().evaluate((i) => i.complete && i.naturalWidth === 512).catch(() => false));
  await pressUndo();
  const undo3d = await w7(async () => (await els().count()) === n0);
  await page.keyboard.press("Control+Shift+z");
  const redo3d = await w7(async () => (await els().count()) === n0 + 1);
  await elP.locator(`[data-tile="${rocketKey}"]`).hover();
  await elP.locator(`[data-more="${rocketKey}"]`).click();
  const pop = page.getByRole("dialog", { name: "Rocket details" });
  await pop.getByRole("button", { name: "Star" }).click();
  const starred = await w7(() => page.evaluate((k) => (localStorage.getItem("easel:element-stars:v1") ?? "").includes(k), rocketKey));
  await pop.getByRole("button", { name: "Unstar" }).click();
  await pop.getByRole("button", { name: "See more like this" }).click();
  const like = await w7(async () => (await elP.locator("[data-3d]").count()) > 0);
  check("X7 Elements › 3D: See all pack (20), click inserts a 512 px PNG image (1 undo step, redo), Star/Unstar + See more like this",
    seeAll3d && added && !!rocket && rendered && undo3d && redo3d && starred && like, JSON.stringify({ seeAll3d, added, rocket: !!rocket, rendered, undo3d, redo3d, starred, like }));
  await elementsHome();
  check("X7b Elements landing keeps the categories (Batch 11: 13 top-level)", landing === 13 && (await elP.getByRole("region", { name: "Browse categories" }).getByRole("button").count()) === 13, String(landing));

  // X8. PNG export of the page with the 3D icon (same-origin static asset, no tainted canvas).
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await openDownload("PNG");
  {
    const pageNo = (await savedDoc()).pages.findIndex((pg) => pg.elements.some((e) => e.type === "image" && e.src.startsWith("/3d/assets/"))) + 1;
    await dlDialog().getByRole("button", { name: "Select pages" }).click();
    const allBox = dlDialog().getByRole("checkbox", { name: /^All pages/ });
    if (!(await allBox.isChecked())) await allBox.check();
    await allBox.uncheck();
    await dlDialog().getByRole("checkbox", { name: `Page ${pageNo}`, exact: true }).check();
    await dlDialog().getByRole("button", { name: "Done" }).click();
  }
  const png7 = await runDownload();
  check("X8 PNG export with an imported 3D icon", png7.name.endsWith(".png") && sniff(png7.bytes) === "png" && png7.bytes.length > 2000, `${png7.name} ${png7.bytes.length} B`);
  if (await dlDialog().count()) await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
}

// ================= Batch 7F: font catalogue recovery guards (full Google Fonts list, browse with nothing selected, Brand Kit) =================
{
  const fp = page.locator("#rail-panel");
  const fWait = async (fn, ms = 10000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const listTotal = () => fp.locator("[data-font-list-total]").first().getAttribute("data-font-list-total").then(Number);
  const manifestHits = [];
  const onResp = (r) => r.url().endsWith("/fonts/google-fonts-v1.json") && manifestHits.push(r.status());
  page.on("response", onResp);
  if (await dlDialog().count()) await page.keyboard.press("Escape");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.getByRole("tab", { name: "Text" }).click();
  await page.getByRole("button", { name: "Add a heading" }).click();
  await settle();

  // 7F-1. The drawer lists the whole catalogue (built-ins + Google Fonts manifest, HTTP 200) with live search.
  await page.getByRole("button", { name: /^Toggle font selector, current font: / }).click();
  await fp.getByRole("searchbox", { name: "Search fonts" }).waitFor();
  const full = await fWait(async () => (await listTotal()) >= 1200);
  const total = await listTotal();
  const manifestOk = manifestHits.length === 0 ? (await page.evaluate(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/fonts/google-fonts-v1.json")))) : manifestHits.every((c) => c === 200 || c === 304);
  const cats = {};
  for (const t of ["Sans serif", "Serif", "Display", "Handwriting", "Monospace"]) {
    await fp.getByRole("tablist", { name: "Font categories" }).getByRole("tab", { name: t, exact: true }).click();
    cats[t] = await listTotal().catch(() => 0);
  }
  await fp.getByRole("tablist", { name: "Font categories" }).getByRole("tab", { name: "All", exact: true }).click();
  const catSum = Object.values(cats).reduce((a, b) => a + b, 0);
  check("7F-1 Font drawer: >= 1,200 fonts listed (manifest HTTP 200), five categories add up to the full list", full && manifestOk && catSum === total && Object.values(cats).every((n) => n > 30), JSON.stringify({ total, cats, manifestHits }));

  // 7F-2. Search a Google-only family (not a built-in), apply it: one undo step, the real face loads on the canvas.
  await fp.getByRole("searchbox", { name: "Search fonts" }).fill("Zilla Slab");
  await fp.getByRole("button", { name: "Zilla Slab", exact: true }).click();
  const docFam = async () => (await savedDoc()).pages.flatMap((pg) => pg.elements).filter((e) => e.type === "text").map((e) => e.fontFamily);
  const applied = await fWait(async () => (await docFam()).some((f) => f.startsWith('"Zilla Slab"')));
  const faceLoaded = await fWait(() => page.evaluate(() => document.fonts.check('40px "Zilla Slab"') && [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Zilla Slab" && f.status === "loaded")), 15000);
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await pressUndo();
  const undone = await fWait(async () => !(await docFam()).some((f) => f.startsWith('"Zilla Slab"')));
  await page.keyboard.press("Control+Shift+z");
  const redone = await fWait(async () => (await docFam()).some((f) => f.startsWith('"Zilla Slab"')));
  check("7F-2 search + apply a Google Font (Zilla Slab, not built-in): face loaded, one undo step, redo", applied && faceLoaded && undone && redone, JSON.stringify({ applied, faceLoaded, undone, redone }));

  // 7F-3. Nothing selected (canvas click; Escape would close the drawer itself): the drawer keeps the full catalogue
  // (it used to collapse to one sentence) and a click adds a text box in that font.
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await fp.getByRole("searchbox", { name: "Search fonts" }).fill("");
  const browse = await fWait(async () => (await fp.getByRole("searchbox", { name: "Search fonts" }).count()) === 1 && (await listTotal()) >= 1200);
  const n0 = await els().count();
  await fp.getByRole("searchbox", { name: "Search fonts" }).fill("Pacifico");
  await fp.getByRole("button", { name: "Pacifico", exact: true }).click();
  const added = await fWait(async () => (await els().count()) === n0 + 1 && (await docFam()).some((f) => f.startsWith('"Pacifico"')));
  await fp.getByRole("searchbox", { name: "Search fonts" }).fill("").catch(() => {});
  check("7F-3 with nothing selected the drawer still lists >= 1,200 fonts; clicking one adds a text box in it", browse && added, JSON.stringify({ browse, added }));

  // 7F-4. Brand Kit font pickers offer the whole catalogue (built-ins + Google Fonts), not only the built-ins.
  await page.getByRole("tab", { name: "Brand" }).click();
  const bsel = page.getByRole("combobox", { name: "Brand heading font" });
  await bsel.waitFor();
  const brandAll = await fWait(async () => (await bsel.locator("option").count()) >= 1200);
  const groups = await bsel.locator("optgroup").evaluateAll((g) => g.map((x) => `${x.label}:${x.children.length}`));
  const hasGoogle = (await bsel.locator('optgroup[label="Google Fonts"] option[value="Zilla Slab"]').count()) === 1;
  check("7F-4 Brand Kit font picker lists >= 1,200 fonts (Built-in + Google Fonts groups)", brandAll && hasGoogle, JSON.stringify({ groups, hasGoogle }));
  page.off("response", onResp);
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
}

// ================= Batch 7E: real .pptx (download + Save to Google Drive), exact slide / image geometry, full-size Drive thumbnail =================
{
  const { default: JSZip } = await import("jszip");
  const EMU = 914400 / 96;
  const eWait = async (fn, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(150);
    }
    return false;
  };
  const elP = page.getByRole("tabpanel", { name: "Elements" });
  if (await dlDialog().count()) await page.keyboard.press("Escape");
  // Batch 8: earlier reloads dropped the in-memory token: reconnect once (remembered account).
  if (await page.getByRole("menuitem", { name: /^Reconnect Google Drive/ }).count()) {
    await page.getByRole("menuitem", { name: /^Reconnect Google Drive/ }).click();
    await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
  }
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  // A same-origin image with a known editor box (the Business 3D rocket).
  await page.getByRole("tab", { name: "Elements" }).click();
  await elP.waitFor();
  await openElementCategory("3D");
  await elP.locator("[data-3d]").first().waitFor({ timeout: 8000 });
  const seeAllPack = elP.getByRole("button", { name: "See all Business 3D Icon Pack", exact: true });
  if (await seeAllPack.count()) await seeAllPack.click(); // the pack landing shows 6 tiles; Rocket is in the full grid
  await elP.getByRole("button", { name: "Add Rocket 3D icon to the canvas", exact: true }).first().click();
  await settle();
  const d0 = await savedDoc();
  const pageIdx = d0.pages.findIndex((pg) => pg.elements.some((e) => e.type === "image" && e.src.endsWith("/rocket.png")));
  const rocket = d0.pages[pageIdx].elements.filter((e) => e.type === "image" && e.src.endsWith("/rocket.png")).at(-1);
  await elementsHome();
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  const choosePage = async () => {
    await dlDialog().getByRole("button", { name: "Select pages" }).click();
    const all = dlDialog().getByRole("checkbox", { name: /^All pages/ });
    if (!(await all.isChecked())) await all.check();
    await all.uncheck();
    await dlDialog().getByRole("checkbox", { name: `Page ${pageIdx + 1}`, exact: true }).check();
    await dlDialog().getByRole("button", { name: "Done" }).click();
  };
  const geometry = async (bytes) => {
    const zip = await JSZip.loadAsync(bytes);
    const pres = await zip.file("ppt/presentation.xml").async("string");
    const slide = await zip.file("ppt/slides/slide1.xml").async("string");
    const [, cx, cy] = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(pres).map(Number);
    const pics = [...slide.matchAll(/<p:pic>[\s\S]*?<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => m.slice(1).map(Number));
    return { cx, cy, pics };
  };
  const want = [rocket.x, rocket.y, rocket.width, rocket.height].map((v) => Math.round(v * EMU));
  const matches = (g) => g.pics.some((p) => p.every((v, i) => Math.abs(v - want[i]) <= 2 * EMU));

  // E7-1. Local PPTX download: .pptx name, OOXML archive, slide = canvas size, image frame = editor box.
  await openDownload("PPTX");
  await choosePage();
  const pp = await runDownload();
  const g1 = await geometry(pp.bytes);
  check("7E-1 PPTX download: .pptx, slide size = canvas (aspect < 0.1 %), image frame = editor box 1:1",
    pp.name.endsWith(".pptx") && sniff(pp.bytes) === "zip" && Math.abs(g1.cx / g1.cy - d0.size.width / d0.size.height) / (d0.size.width / d0.size.height) < 0.001 && g1.cx === Math.round(d0.size.width * EMU) && matches(g1),
    JSON.stringify({ name: pp.name, sld: [g1.cx, g1.cy], size: d0.size, want, pics: g1.pics.slice(0, 4) }));

  // E7-2. Save to Google Drive: a real <title>.pptx with the OOXML MIME type, next to the designs, with an Open link.
  const before = new Set(drive.files.keys());
  const saveBtn = dlDialog().getByRole("button", { name: "Save to Google Drive" });
  const btnShown = (await saveBtn.count()) === 1;
  if (btnShown) {
    // Batch 8: the folder picker opens in the design's folder; "Save here" uploads there.
    await saveBtn.click();
    const picker = page.locator("[data-folder-picker]");
    await picker.waitFor();
    await picker.getByRole("button", { name: "Save here" }).waitFor();
    await eWait(async () => picker.getByRole("button", { name: "Save here" }).isEnabled(), 10000);
    await picker.getByRole("button", { name: "Save here" }).click();
  }
  const link = dlDialog().getByRole("link", { name: "Open file in Drive" });
  const linked = await eWait(async () => (await link.count()) === 1, 60000);
  const added = [...drive.files.values()].filter((f) => !before.has(f.id) && f.appProperties?.easel === "export");
  const up = added[0];
  const href = linked ? await link.getAttribute("href") : "";
  const g2 = up ? await geometry(up.content) : null;
  check("7E-2 Save to Google Drive (PPTX): <title>.pptx, application/vnd.openxmlformats-officedocument.presentationml.presentation, in Easel Designs, Open link, same geometry",
    btnShown && linked && added.length === 1 && up.name.endsWith(".pptx") && up.mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation" &&
      drive.files.get(up.parents[0])?.appProperties?.easel !== undefined && href === `https://drive.google.com/file/d/${up.id}/view` && g2 && matches(g2) && g2.cx === g1.cx,
    JSON.stringify({ btnShown, linked, n: added.length, name: up?.name, mime: up?.mimeType, href }));
  if (await dlDialog().count()) await page.keyboard.press("Escape");

  // E7-3. The editable design still saves as an Easel project; its Drive thumbnail is a full-size (1600 px) full-bleed JPEG.
  const jpegSize = (b) => {
    for (let i = 2; i < b.length - 9; ) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xc0 && m <= 0xc3) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + len;
    }
    return null;
  };
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.locator('[data-file-menu] [role="menuitem"]', { hasText: "Ctrl+S" }).first().click(); // Batch 34: "Save" (was "Save to Drive")
  let thumb = null;
  const thumbOk = await eWait(async () => {
    const designs = drive.byRole("design").filter((f) => /^data:image\/jpeg;base64,/.test(f.thumbnailLink ?? ""));
    const f = designs.sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)))[0];
    if (!f) return false;
    thumb = { mime: f.mimeType, size: jpegSize(Buffer.from(f.thumbnailLink.split(",")[1], "base64")) };
    return !!thumb.size && Math.max(thumb.size.w, thumb.size.h) === 1600;
  }, 30000);
  check("7E-3 editable design stays application/vnd.easel.design+json; Drive thumbnail is a 1600 px full-bleed JPEG (was a 320 px PNG)", thumbOk && thumb.mime === "application/vnd.easel.design+json", JSON.stringify(thumb));
  if ((await page.getByRole("menu").count()) > 0) await page.keyboard.press("Escape");
}

// ================= Batch 8-FINAL: /login, folder picker, exact 1:1 export sizes at any zoom, selection, save/export to a chosen folder, sign-out =================
{
  const { default: JSZip } = await import("jszip");
  const { PDFDocument } = await import("pdf-lib");
  const bWait = async (fn, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(150);
    }
    return false;
  };
  const csp = [];
  const takeCsp = async () => csp.push(...(await page.evaluate(() => window.__csp?.splice(0) ?? []).catch(() => [])));
  const ihdr = (b) => ({ w: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], h: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23] });
  /** Decode an image in the page and return its size + the bbox of pixels that differ from the background. */
  const paintedBox = (bytes, mime) =>
    page.evaluate(
      async ({ b64, mime }) => {
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bin], { type: mime }));
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = c.getContext("2d");
        ctx.drawImage(bmp, 0, 0);
        const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
        const bg = [d[0], d[1], d[2], d[3]];
        let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
        const far = (i) => Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 60;
        for (let y = 0; y < bmp.height; y++)
          for (let x = 0; x < bmp.width; x++)
            if (far((y * bmp.width + x) * 4)) {
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
            }
        const px = (x, y) => Array.from(d.slice((y * bmp.width + x) * 4, (y * bmp.width + x) * 4 + 4));
        return { w: bmp.width, h: bmp.height, box: [x0, y0, x1 + 1, y1 + 1], corners: [px(0, 0), px(bmp.width - 1, 0), px(0, bmp.height - 1), px(bmp.width - 1, bmp.height - 1)] };
      },
      { b64: Buffer.from(bytes).toString("base64"), mime },
    );
  const near = (a, b, tol) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const titleBox = () => page.getByRole("textbox", { name: "Design title" });
  const statusText = () => page.locator("[data-sync]").innerText();
  const home = () => page.locator("[data-home]");
  const menu = () => page.getByRole("menu", { name: "Element actions" });

  // 8-0. Security headers on the production server (page + API).
  const hdr = {};
  for (const p of ["/", "/login", "/api/stock/pixabay?probe=1"]) {
    const r = await page.request.get(`${BASE}${p}`);
    hdr[p] = r.headers();
  }
  const hOk = Object.values(hdr).every(
    (h) =>
      /default-src 'self'/.test(h["content-security-policy"] ?? "") && /frame-ancestors 'none'/.test(h["content-security-policy"]) && /object-src 'none'/.test(h["content-security-policy"]) &&
      h["cross-origin-opener-policy"] === "same-origin-allow-popups" && h["x-content-type-options"] === "nosniff" && h["x-frame-options"] === "DENY" && h["referrer-policy"] === "strict-origin-when-cross-origin" && /camera=\(\)/.test(h["permissions-policy"] ?? "") && !h["x-powered-by"],
  );
  const prodCsp = !/'unsafe-eval'/.test(hdr["/"]["content-security-policy"] ?? "");
  check("8-0 security headers on /, /login, /api/stock/pixabay: CSP (no unsafe-eval), COOP same-origin-allow-popups, nosniff, DENY, Referrer/Permissions-Policy, no X-Powered-By", hOk && prodCsp, JSON.stringify(hdr["/login"]).slice(0, 600));

  // 8-1. /login: OAuth diagnostics show this origin; ?next= is sanitised (an external next lands on /); sign-in stays in memory.
  await takeCsp();
  await page.goto(`${BASE}/login?next=${encodeURIComponent("https://evil.example/steal")}`);
  const signInGoogle = page.getByRole("button", { name: "Sign in with Google" });
  await signInGoogle.waitFor();
  const origin = await page.locator("[data-login-origin]").count() ? await page.locator("[data-login-origin]").innerText() : await page.evaluate(() => location.origin);
  // Batch 17: no offline / guest way in.
  const offlineBtn = (await page.getByRole("button", { name: /offline|guest|browser only/i }).count()) === 0;
  await page.evaluate(() => Object.assign((window.__FAKE_GIS__ = window.__FAKE_GIS__ || { revoked: [], requests: 0 }), { deny: false, token: "renewed-token" }));
  await signInGoogle.click();
  await page.waitForURL((u) => u.pathname === "/" && u.host === new URL(BASE).host, { timeout: 15000 });
  // A signed-in landing opens Home (Batch 5B); either view proves the session is live.
  await page.getByRole("menuitem", { name: "Google account: Test User" }).or(home()).first().waitFor({ timeout: 15000 });
  const gis8 = await page.evaluate(() => ({ hd: window.__FAKE_GIS__.lastHd, store: JSON.stringify({ ...localStorage, ...sessionStorage }), url: location.href }));
  check("8-1 /login: diagnostics show the origin; Sign in with Google (hd) → open redirect blocked (lands on /); no offline way in; token never stored", origin.includes(new URL(BASE).host) && offlineBtn && gis8.hd === "kahanievents.in" && !gis8.store.includes("renewed-token") && !gis8.url.includes("evil"), JSON.stringify({ origin, hd: gis8.hd, url: gis8.url }));
  if (await home().count()) {
    await gotoSignedIn(page, `${BASE}/?view=editor`);
    await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
  }

  // Fixture: 1920×1080, full-bleed navy background, a 400×300 orange shape and a 200×150 green shape.
  const shape = (id, x, y, w, h, fill) => ({ id, x, y, width: w, height: h, rotation: 0, opacity: 1, locked: false, lockAspect: false, shadow: { kind: "none", size: 50, blur: 20, angle: 62, distance: 50, intensity: 50, color: "#000000" }, type: "shape", shape: "rect", fill, stroke: "transparent", strokeWidth: 0, strokeDash: "solid", cornerRadius: 0, sides: 6, points: 5, innerRatio: 0.5, startCap: "none", endCap: "none" });
  const B8 = { schemaVersion: 1, id: "b8-parity", title: "B8 Parity", createdAt: "2026-12-23T00:00:00.000Z", updatedAt: "2026-12-23T00:00:00.000Z", size: { width: 1920, height: 1080 }, pages: [{ id: "b8p1", title: "", background: "#1e3a8a", elements: [shape("b8a", 760, 390, 400, 300, "#f97316"), shape("b8b", 100, 100, 200, 150, "#10b981")] }] };
  const b8Path = join(OUT, "b8-parity.json");
  writeFileSync(b8Path, JSON.stringify(B8));
  page.once("dialog", (d) => d.accept().catch(() => {}));
  await page.getByRole("menuitem", { name: "File" }).click();
  const chooser8 = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Settings" }).hover(); // Batch 34: File › Settings › Import JSON…
  await page.getByRole("menuitem", { name: /^Import JSON/ }).click();
  await (await chooser8).setFiles(b8Path);
  await bWait(async () => (await els().count()) === 2 && (await titleBox().inputValue()) === "B8 Parity", 10000);
  const WANT_BOX = [100, 100, 1160, 690]; // union of both shapes, page units

  const pngAt = async (zoom, scaleLabel) => {
    await page.getByRole("slider", { name: "Zoom" }).fill(String(zoom));
    await settle();
    await openDownload("PNG");
    await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: new RegExp(`^${scaleLabel}`) }).click();
    const readout = await dlDialog().locator("[data-output-size]").innerText();
    const r = await runDownload();
    const pb = await paintedBox(r.bytes, "image/png");
    await page.keyboard.press("Escape");
    return { ...r, readout, dims: ihdr(r.bytes), pb, zoomShown: await page.getByRole("slider", { name: "Zoom" }).inputValue() };
  };
  // 8-2. PNG at 40 % zoom: 1× = 1920×1080, 2× = 3840×2160; content bbox = the shapes (×scale); corners = full-bleed background.
  const p40 = await pngAt(40, "1×");
  const p40x2 = await pngAt(40, "2×");
  const p150 = await pngAt(150, "1×");
  const bgPx = [0x1e, 0x3a, 0x8a, 255];
  const pngOk = (p, s) => p.dims.w === 1920 * s && p.dims.h === 1080 * s && p.pb.w === 1920 * s && near(p.pb.box, WANT_BOX.map((v) => v * s), 2 * s) && p.pb.corners.every((c) => near(c, bgPx, 3));
  check("8-2 PNG 1× at 40 % zoom = 1920×1080, painted bbox = shapes, full-bleed corners; dialog says 1× exact", pngOk(p40, 1) && /1920 × 1080 px \(1× exact canvas size\)/.test(p40.readout) && p40.zoomShown === "40", JSON.stringify({ dims: p40.dims, box: p40.pb.box, readout: p40.readout, zoom: p40.zoomShown }));
  check("8-3 PNG 2× at 40 % zoom = 3840×2160, bbox exactly doubled", pngOk(p40x2, 2), JSON.stringify({ dims: p40x2.dims, box: p40x2.pb.box }));
  check("8-4 zoom parity: PNG 1× at 150 % zoom identical size and bbox to 40 %", pngOk(p150, 1) && near(p150.pb.box, p40.pb.box, 0) && p150.zoomShown === "150", JSON.stringify({ d40: p40.dims, d150: p150.dims, b40: p40.pb.box, b150: p150.pb.box }));
  await page.getByRole("slider", { name: "Zoom" }).fill("40");
  await settle();

  // 8-5. JPG 1× = 1920×1080 at 40 % zoom.
  await openDownload("JPG");
  await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: /^1×/ }).click();
  const j1 = await runDownload();
  const jb = await paintedBox(j1.bytes, "image/jpeg");
  await page.keyboard.press("Escape");
  check("8-5 JPG 1× at 40 % zoom = 1920×1080, bbox = shapes", sniff(j1.bytes) === "jpg" && jb.w === 1920 && jb.h === 1080 && near(jb.box, WANT_BOX, 3), JSON.stringify(jb));

  // 8-6. PDF: one page, MediaBox 1440×810 pt (= 1920×1080 px), no paper size, page image full-bleed.
  await openDownload("PDF");
  const pdf8 = await runDownload();
  await page.keyboard.press("Escape");
  const pd = await PDFDocument.load(pdf8.bytes);
  const mb = pd.getPage(0).getMediaBox();
  check("8-6 PDF MediaBox = 1440 × 810 pt (exact canvas, no A4/Letter, no margins)", sniff(pdf8.bytes) === "pdf" && pd.getPageCount() === 1 && mb.x === 0 && mb.y === 0 && mb.width === 1440 && mb.height === 810, JSON.stringify(mb));

  // 8-7. PPTX: sldSz = 1920×1080 px in EMU (16:9).
  await openDownload("PPTX");
  const ppt8 = await runDownload();
  const pres8 = await (await JSZip.loadAsync(ppt8.bytes)).file("ppt/presentation.xml").async("string");
  const [, scx, scy] = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(pres8).map(Number);
  check("8-7 PPTX slide = 18288000 × 10287000 EMU (1920 × 1080 px, 16:9)", scx === 18288000 && scy === 10287000, `${scx} × ${scy}`);

  // 8-8. Save to Google Drive (PPTX) through the folder picker: create a folder, save into it; Open file / Open folder links.
  const before8 = new Set(drive.files.keys());
  await dlDialog().getByRole("button", { name: "Save to Google Drive" }).click();
  const picker = page.locator("[data-folder-picker]");
  await picker.waitFor();
  await picker.getByRole("textbox", { name: "New folder name" }).fill("B8 Client Decks");
  await picker.getByRole("button", { name: "New folder" }).click();
  await bWait(async () => (await picker.locator("[data-picker-destination]").innerText()).includes("B8 Client Decks"), 10000);
  const destId = await picker.locator("[data-picker-destination]").getAttribute("data-picker-destination");
  await picker.getByRole("button", { name: "Save here" }).click();
  const fileLink = dlDialog().getByRole("link", { name: "Open file in Drive" });
  await bWait(async () => (await fileLink.count()) === 1, 60000);
  const up8 = [...drive.files.values()].filter((f) => !before8.has(f.id) && f.appProperties?.easel === "export");
  const folder8 = drive.files.get(destId);
  const folderLink = (await dlDialog().getByRole("link", { name: "Open folder" }).count()) ? await dlDialog().getByRole("link", { name: "Open folder" }).getAttribute("href") : "";
  const g8 = up8[0] ? /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(await (await JSZip.loadAsync(up8[0].content)).file("ppt/presentation.xml").async("string")) : null;
  check(
    "8-8 Export → Save to Google Drive: picker creates 'B8 Client Decks', .pptx uploaded there with the OOXML MIME type and 1:1 slide size; Open file / Open folder links",
    !!folder8 && folder8.mimeType === "application/vnd.google-apps.folder" && folder8.parents?.length === 1 && up8.length === 1 && up8[0].parents?.[0] === destId && up8[0].name === "B8 Parity.pptx" &&
      up8[0].mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation" && g8 && Number(g8[1]) === 18288000 && folderLink === `https://drive.google.com/drive/folders/${destId}`,
    JSON.stringify({ folder: folder8 && { name: folder8.name, parents: folder8.parents }, up: up8.map((f) => ({ name: f.name, mime: f.mimeType, parents: f.parents })), folderLink }),
  );
  await page.keyboard.press("Escape");
  if (await dlDialog().count()) await page.keyboard.press("Escape");

  // 8-9. Download selection: two shapes → one PNG tight to their joint bounds (1060 × 590 at 2×), no blank page around them.
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.locator('[data-element-id="b8a"]').click();
  await page.locator('[data-element-id="b8b"]').click({ modifiers: ["Shift"] });
  const sb = await page.locator('[data-element-id="b8a"]').boundingBox();
  await page.mouse.click(sb.x + sb.width / 2, sb.y + sb.height / 2, { button: "right" });
  await menu().waitFor();
  const [selDl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), menu().getByRole("menuitem", { name: "Download selection" }).click()]);
  const selPath = join(OUT, selDl.suggestedFilename());
  await selDl.saveAs(selPath);
  const selBytes = new Uint8Array(readFileSync(selPath));
  const selPb = await paintedBox(selBytes, "image/png");
  check("8-9 Download selection (2 shapes) = 2120 × 1180 px (joint bounds × 2), tight: no page background", selPb.w === 2120 && selPb.h === 1180 && selPb.corners.every((c) => c[3] === 255 || c[3] === 0) && near(selPb.corners[0], [0x10, 0xb9, 0x81, 255], 3), JSON.stringify({ w: selPb.w, h: selPb.h, corners: selPb.corners }));
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });

  // 8-10. File → Save to folder… → pick the new folder → the design (.easel project JSON) moves there; Ctrl+S feedback "Saved to <Folder>".
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: /^Save to folder/ }).click();
  const pk2 = page.locator("[data-folder-picker]");
  await pk2.waitFor();
  const openB8 = pk2.getByRole("button", { name: "Open folder B8 Client Decks" });
  // The picker opens in the design's folder; wait for its listing before deciding to navigate.
  await pk2.locator("[data-picker-destination]").filter({ hasText: /\S/ }).waitFor({ timeout: 10000 }).catch(() => {});
  await openB8.waitFor({ timeout: 10000 }).catch(() => {});
  if (!(await openB8.count())) {
    for (let i = 0; i < 4 && !(await openB8.count()); i++) {
      if (await pk2.getByRole("button", { name: "Up one folder" }).isEnabled().catch(() => false)) await pk2.getByRole("button", { name: "Up one folder" }).click();
      await page.waitForTimeout(400);
    }
  }
  if (await openB8.count()) await openB8.click();
  await bWait(async () => (await pk2.locator("[data-picker-destination]").getAttribute("data-picker-destination")) === destId, 10000);
  await pk2.getByRole("button", { name: "Save here" }).click();
  await pk2.waitFor({ state: "detached", timeout: 30000 }).catch(() => {});
  const designIn = await bWait(async () => drive.byRole("design").some((f) => f.name === "B8 Parity" && inFolder26(drive, f, destId)), 30000);
  await page.keyboard.press("Control+s");
  const savedTo = await bWait(async () => /Saved to B8 Client Decks/.test(await statusText()), 15000);
  const dfile = drive.byRole("design").find((f) => f.name === "B8 Parity");
  check("8-10 Save Design to the chosen folder: project JSON lives in 'B8 Client Decks' (application/vnd.easel.design+json); Ctrl+S → 'Saved to B8 Client Decks'", designIn && savedTo && dfile?.mimeType === "application/vnd.easel.design+json", JSON.stringify({ designIn, status: await statusText(), parents: dfile?.parents, destId }));

  // 8-11. Nothing anywhere in Drive was created without a parent; internal metadata stays under .easel.
  const unparented = [...drive.files.values()].filter((f) => !f.parents?.length);
  const meta = [...drive.byRole("settings"), ...drive.byRole("template")];
  const underEasel = (f) => {
    for (let p = drive.files.get(f.parents?.[0]), i = 0; p && i < 8; p = drive.files.get(p.parents?.[0]), i++) if (p.name === ".easel") return true;
    return false;
  };
  check("8-11 Drive hygiene: 0 unparented files; settings / brand / template JSON only under .easel", unparented.length === 0 && meta.length > 0 && meta.every(underEasel), JSON.stringify({ unparented: unparented.map((f) => f.name), meta: meta.map((f) => f.name) }));

  // 8-12. 1,218 fonts still listed (Google Fonts manifest + built-ins).
  const fontCount = await page.evaluate(async () => (await (await fetch("/fonts/google-fonts-v1.json")).json()).fonts?.length ?? 0).catch(() => 0);
  check("8-12 Google Fonts manifest still ships >= 1,200 families (1,218 listed in the drawer, see 7F-1)", fontCount >= 1200, String(fontCount));

  // 8-13. Sign out → /login?signedOut=1 "Signed out securely"; token revoked and wiped; CSP violations: none.
  await page.getByRole("menuitem", { name: /^Google account:/ }).click();
  await page.getByRole("dialog", { name: "Google account" }).getByRole("button", { name: "Sign out" }).click();
  await confirmSignOut(page);
  await page.waitForURL(/\/login\?signedOut=1/, { timeout: 15000 });
  const so = await page.locator("[data-signed-out]").innerText();
  const left = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  const rev = await page.evaluate(() => window.__FAKE_GIS__?.revoked ?? []);
  await takeCsp();
  check("8-13 Sign out → /login?signedOut=1 'Signed out securely', token revoked, nothing stored", /Signed out securely/.test(so) && rev.includes("renewed-token") && !left.includes("renewed-token"), JSON.stringify({ so, rev }));
  check("8-14 0 Content-Security-Policy violations (GIS, Google Fonts, Iconify, API routes, workers)", csp.length === 0, csp.slice(0, 4).join(" | "));
  // Batch 17: no offline way back in: sign in again for the next sections.
  await gotoSignedIn(page, `${BASE}/?view=editor`);
}

// ================= Batch 9 (B9-TOOLS-T1): Tools panel groups, Tier-2 honesty, on-device Auto Focus / Face Retouch / Upscale / Magic Eraser / Magic Grab / Grab Text =================
{
  const bWait = async (fn, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(150);
    }
    return false;
  };
  const csp9 = [];
  const workerCsp = [];
  const onWorker = (w) => w.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && workerCsp.push(`${m.text().slice(0, 200)} @ ${w.url().slice(-60)}`));
  page.on("worker", onWorker);
  const takeCsp9 = async () => csp9.push(...(await page.evaluate(() => window.__csp?.splice(0) ?? []).catch(() => [])));
  await takeCsp9();
  csp9.length = 0;
  if (!/view=editor/.test(page.url())) await gotoSignedIn(page, `${BASE}/?view=editor`);
  await page.getByRole("button", { name: "Add page" }).waitFor({ timeout: 15000 });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add page" }).click();
  await settle();

  // Fixtures (drawn in the page, written to disk): a photo-like PNG and a flat one.
  const makePng = (kind) =>
    page.evaluate((kind) => {
      const c = document.createElement("canvas");
      c.width = 600;
      c.height = 400;
      const x = c.getContext("2d");
      if (kind === "flat") {
        x.fillStyle = "#94a3b8";
        x.fillRect(0, 0, 600, 400);
      } else {
        x.fillStyle = "#e5e7eb";
        x.fillRect(0, 0, 600, 400);
        x.fillStyle = "#dc2626";
        x.beginPath();
        x.arc(300, 250, 100, 0, Math.PI * 2);
        x.fill();
        x.fillStyle = "#111111";
        x.font = "bold 56px Arial, Helvetica, sans-serif";
        x.textBaseline = "top";
        x.fillText("EASEL TOOLS", 120, 40);
        x.fillStyle = "#2563eb";
        x.fillRect(520, 330, 30, 30);
      }
      return c.toDataURL("image/png").split(",")[1];
    }, kind);
  const photoPath = join(OUT, "b9-photo.png");
  const flatPath = join(OUT, "b9-flat.png");
  writeFileSync(photoPath, Buffer.from(await makePng("photo"), "base64"));
  writeFileSync(flatPath, Buffer.from(await makePng("flat"), "base64"));

  const upload = async (path, name) => {
    await openTab("Uploads");
    await page.locator('input[type="file"]').setInputFiles(path);
    await page.getByRole("button", { name: new RegExp(name.replace(".", "\\.")) }).first().click();
    await settle();
  };
  await upload(photoPath, "b9-photo.png");
  const photo = els().last();
  const photoId = await photo.getAttribute("data-element-id");
  const srcOf = (id) => page.locator(`[data-element-id="${id}"] img`).first().getAttribute("src");
  const natOf = (id) => page.locator(`[data-element-id="${id}"] img`).first().evaluate((n) => (n.complete ? [n.naturalWidth, n.naturalHeight] : null));
  /** The element's frame in page units (independent of zoom, scroll and open drawers). */
  const boxOf = (id) =>
    page.evaluate((id) => {
      const e = document.querySelector(`[data-element-id="${id}"]`);
      const p = e?.closest("[data-page-id]");
      if (!e || !p) return null;
      const pr = p.getBoundingClientRect();
      const er = e.getBoundingClientRect();
      const k = pr.width / p.offsetWidth;
      return [(er.left - pr.left) / k, (er.top - pr.top) / k, er.width / k, er.height / k].map((v) => Math.round(v * 10) / 10);
    }, id);
  const sameBox = (a, b, tol = 0.6) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= tol);
  /** Decode a data URL in the page and read one pixel at a fraction of the image. */
  const pixelAt = (src, fx, fy) =>
    page.evaluate(
      async ({ src, fx, fy }) => {
        const b = await (await fetch(src)).blob();
        const bmp = await createImageBitmap(b);
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const x = c.getContext("2d");
        x.drawImage(bmp, 0, 0);
        return Array.from(x.getImageData(Math.floor(fx * bmp.width), Math.floor(fy * bmp.height), 1, 1).data);
      },
      { src, fx, fy },
    );
  const region = () => page.getByRole("region", { name: "Edit image", exact: true });
  const openTools = async () => {
    await photo.click({ force: true });
    if (!(await region().count())) await toolbar().getByRole("button", { name: "Edit", exact: true }).click();
    await region().waitFor();
  };
  const tile = (name) => region().locator(`[data-tool-tile="${name}"]`);
  const back9 = async () => {
    if (await region().getByRole("button", { name: "Go back" }).count()) await region().getByRole("button", { name: "Go back" }).first().click();
  };
  const origSrc = await srcOf(photoId);
  const origBox = await boxOf(photoId);

  // B9-1. Tools groups (circular tiles) + toolbar order.
  await openTools();
  const groupNames = async (g) => (await region().getByRole("group", { name: g, exact: true }).locator("[data-tool-tile]").evaluateAll((n) => n.map((x) => x.getAttribute("data-tool-tile")))).join(",");
  const groups = {
    Enhance: await groupNames("Enhance"),
    Reimagine: await groupNames("Reimagine"),
    "Select elements": await groupNames("Select elements"),
    "Edit & Effects": await groupNames("Edit & Effects"),
  };
  const round = await tile("Upscale").locator("span").first().evaluate((n) => getComputedStyle(n).borderRadius);
  check(
    "B9-1 Tools panel: Enhance / Reimagine / Select elements / Edit & Effects circular tiles; Tier-2 tiles carry an AI API pill",
    groups.Enhance === "Adjust,Upscale,BG Remover,Magic Eraser,Pixel Eraser,Blur,Portion Blur,Auto Focus,Face Retouch" &&
      groups.Reimagine === "Magic Edit,Image to Video,BG Generator,Magic Expand" &&
      groups["Select elements"] === "Magic Layers,Magic Grab,Grab Text" &&
      groups["Edit & Effects"] === "Auto enhance,Crop,Flip H,Flip V,Shadows" &&
      (await region().getByRole("button", { name: "Magic Edit (requires AI API)" }).count()) === 1 &&
      /e\+|9999|50%|28px/.test(round),
    JSON.stringify({ groups, round }),
  );
  const tbNames = (await toolbar().evaluate((t) => [...t.querySelectorAll("button, input")].map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim()))).filter(Boolean);
  const pos = (re) => tbNames.findIndex((n) => re.test(n));
  const order = [/^Edit/, /^Replace/, /^Remove background|^BG Remover/, /^Eraser$/, /^Border colou?r/, /^Stroke/, /^Corner/, /^Crop$/, /^Flip$/, /fit/i, /^Aspect ratio/, /^Transparency/, /^Animate/, /^Position/, /^Copy style/].map(pos);
  const ordered = order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]));
  const rows = {};
  for (const w of [1280, 1440]) {
    await page.setViewportSize({ width: w, height: 900 });
    await settle();
    const tbb = await toolbar().boundingBox();
    const firstB = await toolbar().locator("button").first().boundingBox();
    rows[w] = tbb && firstB ? Math.round(tbb.height / (firstB.height + 4)) : -1;
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await settle();
  check("B9-2 image toolbar order Edit | Replace | BG Remover | Eraser | Border | Stroke | Corners | Crop | Flip | Fit | 1:1 | Transparency | Animate | Position | Style; one row at 1280 and 1440 px", ordered && rows[1280] === 1 && rows[1440] === 1, JSON.stringify({ order, rows, tbNames: tbNames.slice(0, 20) }));

  // B9-3. Tier-2 info sheet: honest badge, zero network calls (lazy JS chunk aside).
  const net = [];
  // Batch 17: the editor is always signed in, so the open design's Drive autosave (fake Drive) is not a tool call.
  // Batch 26: Chrome may refetch this page's own favicon after the /?file=<id> history update; that is not a tool call.
  const onReq = (r) => !/\/_next\/static\//.test(r.url()) && !/^http:\/\/127\.0\.0\.1:\d+\/favicon\.ico/.test(r.url()) && !r.url().startsWith("data:") && !r.url().startsWith("blob:") && !/^https:\/\/www\.googleapis\.com\/(upload\/)?drive\/v3\//.test(r.url()) && net.push(r.url());
  page.on("request", onReq);
  for (const t of ["Magic Edit", "Image to Video", "BG Generator", "Magic Expand", "Magic Layers"]) {
    await tile(t).click();
    await region().locator("[data-tool-view='tier2']").waitFor();
    const ok = (await region().locator("[data-ai-api-badge]").innerText()).includes("Requires AI API / GPU");
    if (!ok) net.push(`no badge for ${t}`);
    await page.waitForTimeout(250);
    await back9();
  }
  page.off("request", onReq);
  check("B9-3 Tier-2 tools (Magic Edit, Image to Video, BG Generator, Magic Expand, Magic Layers) open an info sheet with 'Requires AI API / GPU' and make 0 network calls", net.length === 0, net.slice(0, 4).join(" | "));

  // B9-4. Auto Focus (subject mask from the cached BG Remover mock): preview, Before/After hold, Apply = 1 step, frame kept.
  await tile("Auto Focus").click();
  const af = region().locator("[data-tool-view='autofocus']");
  await af.waitFor();
  const afApply = af.getByRole("button", { name: "Apply", exact: true });
  await bWait(() => afApply.isEnabled(), 20000);
  await af.getByRole("slider", { name: "Background blur" }).fill("24");
  await bWait(async () => (await af.locator("canvas[data-tool-preview]").count()) === 1, 10000);
  const cmp = af.getByRole("button", { name: "Hold to compare with the original" });
  await bWait(() => cmp.isEnabled(), 10000);
  const cb = await cmp.boundingBox();
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.mouse.down();
  const beforeShown = (await af.locator("canvas[data-tool-preview]").getAttribute("data-tool-preview")) === "before";
  await page.mouse.up();
  const afterShown = (await af.locator("canvas[data-tool-preview]").getAttribute("data-tool-preview")) === "after";
  const subjectMode = (await af.getByRole("radio", { name: "Subject" }).getAttribute("aria-checked")) === "true";
  await afApply.click();
  await bWait(async () => (await srcOf(photoId)) !== origSrc, 30000);
  const afSrc = await srcOf(photoId);
  const afBox = await boxOf(photoId);
  // The circle centre (subject) stays sharp red; the background shifts only where blurred near edges.
  const afSubject = await pixelAt(afSrc, 0.5, 0.625);
  await page.keyboard.press("Escape");
  await photo.click({ force: true });
  await pressUndo();
  await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
  check(
    "B9-4 Auto Focus: subject mode via cached mask, live preview + Before/After hold, Apply changes pixels only (frame identical), undone in ONE step",
    subjectMode && beforeShown && afterShown && afSrc !== origSrc && sameBox(afBox, origBox) && afSubject[0] > 180 && afSubject[1] < 80 && (await srcOf(photoId)) === origSrc,
    JSON.stringify({ subjectMode, beforeShown, afterShown, afBox, origBox, afSubject }),
  );

  // B9-5. Auto Focus fallback: a flat image has no subject -> manual (radial) focus, still appliable; Cancel changes nothing.
  await upload(flatPath, "b9-flat.png");
  const flat = els().last();
  const flatId = await flat.getAttribute("data-element-id");
  const flatSrc = await srcOf(flatId);
  if (!(await region().count())) await toolbar().getByRole("button", { name: "Edit", exact: true }).click();
  await back9();
  await tile("Auto Focus").click();
  const af2 = region().locator("[data-tool-view='autofocus']");
  const fellBack = await bWait(async () => (await af2.locator("[data-autofocus-fallback]").count()) === 1, 20000);
  const radial = (await af2.getByRole("radio", { name: "Radial" }).getAttribute("aria-checked")) === "true";
  const subjDisabled = await af2.getByRole("radio", { name: "Subject" }).isDisabled();
  const canApply = await af2.getByRole("button", { name: "Apply", exact: true }).isEnabled();
  await af2.getByRole("button", { name: "Cancel", exact: true }).click();
  const cancelled = (await region().locator("[data-tool-tile='Auto Focus']").count()) === 1 && (await srcOf(flatId)) === flatSrc;
  check("B9-5 Auto Focus fallback: no subject found -> manual radial focus (Subject disabled, message shown), Apply available; Cancel leaves the image untouched", fellBack && radial && subjDisabled && canApply && cancelled, JSON.stringify({ fellBack, radial, subjDisabled, canApply, cancelled }));
  await flat.click({ force: true });
  await page.keyboard.press("Delete");
  await settle();

  // B9-6. Face Retouch: all sliders 0 = no-op (Apply disabled); smoothing applies as one step, frame kept.
  await openTools();
  await back9();
  await tile("Face Retouch").click();
  const fr = region().locator("[data-tool-view='retouch']");
  await fr.waitFor();
  const sub = (await fr.innerText()).includes("On-device skin & tone smoothing");
  await fr.getByRole("slider", { name: "Smoothness" }).fill("0");
  const zeroDisabled = await fr.getByRole("button", { name: "Apply", exact: true }).isDisabled();
  await fr.getByRole("slider", { name: "Smoothness" }).fill("70");
  await fr.getByRole("slider", { name: "Warmth" }).fill("30");
  await fr.getByRole("button", { name: "Apply", exact: true }).click();
  await bWait(async () => (await srcOf(photoId)) !== origSrc, 30000);
  const frBox = await boxOf(photoId);
  const frChanged = (await srcOf(photoId)) !== origSrc;
  await page.keyboard.press("Escape");
  await photo.click({ force: true });
  await pressUndo();
  await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
  check("B9-6 Face Retouch ('On-device skin & tone smoothing'): all-zero is a no-op (Apply disabled); Apply = new pixels, same frame; ONE undo step", sub && zeroDisabled && frChanged && sameBox(frBox, origBox) && (await srcOf(photoId)) === origSrc, JSON.stringify({ sub, zeroDisabled, frChanged, frBox }));

  // B9-7. Upscale: readout, 4x, frame invariant, natural size x4, undo.
  await openTools();
  await back9();
  await tile("Upscale").click();
  const up = region().locator("[data-tool-view='upscale']");
  await up.waitFor();
  const read2 = await up.locator("[data-upscale-readout]").innerText();
  await up.getByRole("radio", { name: "4×" }).click();
  const read4 = await up.locator("[data-upscale-readout]").innerText();
  await up.getByRole("button", { name: "Apply", exact: true }).click();
  await bWait(async () => (await up.locator("[data-tool-done]").count()) === 1, 60000);
  await bWait(async () => JSON.stringify(await natOf(photoId)) === "[2400,1600]", 10000);
  const upNat = await natOf(photoId);
  const upBox = await boxOf(photoId);
  await page.keyboard.press("Escape");
  await photo.click({ force: true });
  await pressUndo();
  await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
  check(
    "B9-7 Upscale: 'Original: 600 × 400 px → Upscaled: 1200 × 800 px' (2×) / 2400 × 1600 (4×); result 2400×1600 px in the SAME frame; ONE undo step",
    read2 === "Original: 600 × 400 px → Upscaled: 1200 × 800 px" && read4 === "Original: 600 × 400 px → Upscaled: 2400 × 1600 px" && JSON.stringify(upNat) === "[2400,1600]" && sameBox(upBox, origBox) && (await srcOf(photoId)) === origSrc,
    JSON.stringify({ read2, read4, upNat, upBox, origBox }),
  );

  // ================= Batch 28: Image Studio part 1 (Upscale, Pixel Eraser, Portion Blur, BG Remover refine) =================
  {
    // B28 helpers: pixel probes (decoded in the page), the studio dialog, image-px → screen mapping.
    const probe = (src, pts) =>
      page.evaluate(
        async ({ src, pts }) => {
          const bmp = await createImageBitmap(await (await fetch(src)).blob());
          const c = new OffscreenCanvas(bmp.width, bmp.height);
          const x = c.getContext("2d");
          x.drawImage(bmp, 0, 0);
          const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
          const at = (fx, fy) => {
            const i = (Math.min(bmp.height - 1, Math.floor(fy * bmp.height)) * bmp.width + Math.min(bmp.width - 1, Math.floor(fx * bmp.width))) * 4;
            return [d[i], d[i + 1], d[i + 2], d[i + 3]];
          };
          // Gradient energy: mean Δ² (right + down) over a fractional patch (mean |Δ| is total variation, which blur preserves on monotone edges).
          const hf = ([x0, y0, x1, y1]) => {
            let s = 0;
            let n = 0;
            for (let y = Math.floor(y0 * bmp.height); y < Math.floor(y1 * bmp.height) - 1; y++)
              for (let xx = Math.floor(x0 * bmp.width); xx < Math.floor(x1 * bmp.width) - 1; xx++) {
                const i = (y * bmp.width + xx) * 4;
                s += (d[i] - d[i + 4]) ** 2 + (d[i] - d[i + bmp.width * 4]) ** 2;
                n++;
              }
            return n ? s / n : 0;
          };
          return { w: bmp.width, h: bmp.height, mime: src.slice(5, src.indexOf(";")), px: pts.map((p) => (p.length === 2 ? at(p[0], p[1]) : hf(p))) };
        },
        { src, pts },
      );
    const studio = (tool) => page.locator(`[role="dialog"][data-studio="${tool}"]`);
    /** Image px → client px inside an open studio (fit is centred; zoom % is CSS px per image px). */
    const studioMap = async (tool, iw, ih) => {
      const box = await studio(tool).locator("[data-studio-canvas]").boundingBox();
      const k = Number((await studio(tool).locator("[data-studio-zoom]").innerText()).replace("%", "")) / 100;
      return (x, y) => ({ x: box.x + box.width / 2 + (x - iw / 2) * k, y: box.y + box.height / 2 + (y - ih / 2) * k });
    };
    const drag = async (pts) => {
      await page.mouse.move(pts[0].x, pts[0].y);
      await page.mouse.down();
      for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 6 });
      await page.mouse.up();
    };
    const errs0 = errors.length;
    const csp0 = await page.evaluate(() => window.__csp?.length ?? 0);
    const origCount = await els().count();

    // B28-1. Upscale: Original → Upscaled readout, split-curtain compare with loupe, Apply = ×2 pixels in the same frame, ONE undo.
    await openTools();
    await back9();
    await tile("Upscale").click();
    const up28 = region().locator("[data-tool-view='upscale']");
    await up28.waitFor();
    const read28 = await up28.locator("[data-upscale-readout]").innerText();
    const sliders28 = (await up28.getByRole("slider", { name: "Detail enhancement" }).count()) === 1 && (await up28.getByRole("slider", { name: "Denoise" }).count()) === 1;
    await up28.getByRole("button", { name: "Compare before / after" }).click();
    const upStudio = studio("upscale");
    await upStudio.waitFor();
    await bWait(async () => (await upStudio.getAttribute("data-ready")) === "true", 60000);
    const cmpRead = await upStudio.locator("[data-upscale-compare-readout]").innerText();
    const curtain = (await upStudio.getByRole("button", { name: "Before / After" }).getAttribute("aria-pressed")) === "true";
    const upReady = await bWait(async () => !(await upStudio.getByRole("button", { name: "Apply", exact: true }).isDisabled()), 60000);
    await upStudio.getByRole("button", { name: "Apply", exact: true }).click();
    await bWait(async () => JSON.stringify(await natOf(photoId)) === "[1200,800]", 15000);
    const upNat28 = await natOf(photoId);
    const upBox28 = await boxOf(photoId);
    const upClosed = (await upStudio.count()) === 0;
    await page.keyboard.press("Escape");
    await photo.click({ force: true });
    await page.keyboard.press("Control+z");
    await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
    check(
      "B28-1 Upscale 2×: 'Original: 600 × 400 px → Upscaled: 1200 × 800 px', Detail / Denoise sliders, split-curtain compare studio, Apply = 1200 × 800 px in the SAME frame, Ctrl+Z restores",
      read28 === "Original: 600 × 400 px → Upscaled: 1200 × 800 px" && cmpRead === read28 && sliders28 && curtain && upReady && upClosed && JSON.stringify(upNat28) === "[1200,800]" && sameBox(upBox28, origBox) && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ read28, cmpRead, sliders28, curtain, upReady, upClosed, upNat28, upBox28 }),
    );

    // B28-2. Pixel Eraser: erase stroke through the centre → alpha 0 there, Restore brings pixels back, corner untouched; Apply = ONE undo step.
    await openTools();
    await back9();
    await tile("Pixel Eraser").click();
    const pe = studio("pixel-eraser");
    await pe.waitFor();
    await bWait(async () => (await pe.getAttribute("data-ready")) === "true", 15000);
    let map = await studioMap("pixel-eraser", 600, 400);
    await drag([map(240, 200), map(300, 200), map(360, 200)]);
    await pe.getByRole("radio", { name: "Restore" }).click();
    await drag([map(240, 200), map(255, 200)]);
    const undoOn = !(await pe.getByRole("button", { name: "Undo" }).isDisabled());
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+y");
    const docUntouched = (await srcOf(photoId)) === origSrc && (await els().count()) === origCount;
    await pe.getByRole("button", { name: "Apply", exact: true }).click();
    await bWait(async () => (await srcOf(photoId)) !== origSrc && (await pe.count()) === 0, 30000);
    const peSrc = await srcOf(photoId);
    const pePx = await probe(peSrc, [
      [0.5, 0.5],
      [345 / 600, 0.5],
      [245 / 600, 0.5],
      [0.01, 0.01],
      [0.99, 0.99],
    ]);
    const peBox = await boxOf(photoId);
    await page.keyboard.press("Escape");
    await photo.click({ force: true });
    await page.keyboard.press("Control+z");
    await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
    check(
      "B28-2 Pixel Eraser: stroke at the centre → alpha 0 (PNG, 600 × 400 native), Restore stroke → alpha 255 again, corners 255; Ctrl+Z / Ctrl+Y inside the studio never touch the document; Apply same frame; Ctrl+Z restores",
      undoOn && docUntouched && pePx.mime === "image/png" && pePx.w === 600 && pePx.h === 400 && pePx.px[0][3] === 0 && pePx.px[1][3] === 0 && pePx.px[2][3] === 255 && pePx.px[3][3] === 255 && pePx.px[4][3] === 255 && sameBox(peBox, origBox) && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ undoOn, docUntouched, pePx, peBox }),
    );

    // B28-3. Portion Blur: Rectangle over the text + Brush stroke, Ctrl+Z / Ctrl+Y in the studio, Invert → text stays sharp, the rest blurs; ONE undo.
    await openTools();
    await back9();
    await tile("Portion Blur").click();
    const pb = studio("portion-blur");
    await pb.waitFor();
    await bWait(async () => (await pb.getAttribute("data-ready")) === "true", 20000);
    map = await studioMap("portion-blur", 600, 400);
    await drag([map(100, 25), map(300, 70), map(500, 115)]);
    const shapes1 = await pb.locator("[data-blur-shape='rect']").count();
    await page.keyboard.press("Control+z");
    const shapes0 = await pb.locator("[data-blur-shape]").count();
    await page.keyboard.press("Control+y");
    const shapesRedo = await pb.locator("[data-blur-shape='rect']").count();
    await pb.getByRole("radio", { name: "Brush" }).click();
    await drag([map(60, 300), map(120, 320), map(180, 340)]);
    await pb.getByRole("checkbox", { name: /Invert mask/ }).check();
    await pb.getByRole("slider", { name: "Blur strength" }).fill("14");
    const pbDocUntouched = (await srcOf(photoId)) === origSrc && (await els().count()) === origCount;
    await bWait(async () => !(await pb.getByRole("button", { name: "Apply", exact: true }).isDisabled()), 5000);
    await pb.getByRole("button", { name: "Apply", exact: true }).click();
    await bWait(async () => (await srcOf(photoId)) !== origSrc && (await pb.count()) === 0, 30000);
    const pbSrc = await srcOf(photoId);
    // Patches: the text inside the rectangle (kept sharp) and the blue square's edge (blurred).
    const patches = [
      [130 / 600, 45 / 400, 470 / 600, 95 / 400],
      [505 / 600, 320 / 400, 565 / 600, 375 / 400],
    ];
    const before = await probe(origSrc, patches);
    const after = await probe(pbSrc, patches);
    const pbBox = await boxOf(photoId);
    await page.keyboard.press("Escape");
    await photo.click({ force: true });
    await page.keyboard.press("Control+z");
    await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
    const sharpKept = after.px[0] / before.px[0];
    const blurredOut = after.px[1] / before.px[1];
    check(
      "B28-3 Portion Blur: Rectangle (draw, Ctrl+Z removes, Ctrl+Y restores) + Brush + Invert: text inside the selection keeps ≥ 85 % of its detail, the blue square outside loses ≥ 60 %; same frame; Ctrl+Z restores",
      shapes1 === 1 && shapes0 === 0 && shapesRedo === 1 && pbDocUntouched && sharpKept >= 0.85 && blurredOut <= 0.4 && after.w === 600 && sameBox(pbBox, origBox) && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ shapes1, shapes0, shapesRedo, pbDocUntouched, sharpKept, blurredOut, before: before.px, after: after.px, pbBox }),
    );

    // B28-4. BG Remover: 1-click (mock model) → PNG cut-out (corner 0, centre 255, original kept); Refine edges studio: Edge shift /
    // Feather / Decontaminate / Restore-Erase brush; Erase at the centre → alpha 0; Apply keeps Restore original; ONE undo each.
    await openTools();
    await back9();
    await tile("BG Remover").click();
    const bg = region().locator("[data-tool-view='bg-remover']");
    await bg.waitFor();
    await bg.getByRole("button", { name: "Remove background" }).click();
    await bWait(async () => (await bg.locator("[data-tool-done]").count()) === 1, 30000);
    const cutSrc = await srcOf(photoId);
    const cutPx = await probe(cutSrc, [
      [0.01, 0.01],
      [0.5, 0.62],
    ]);
    await bg.getByRole("button", { name: "Refine edges" }).click();
    const rf = studio("bg-refine");
    await rf.waitFor();
    await bWait(async () => (await rf.getAttribute("data-ready")) === "true", 15000);
    const controls = (await rf.getByRole("slider", { name: "Edge shift" }).count()) + (await rf.getByRole("slider", { name: "Feather / Smooth" }).count()) + (await rf.getByRole("slider", { name: "Decontaminate colors" }).count());
    const deconDefault = await rf.getByRole("slider", { name: "Decontaminate colors" }).inputValue();
    const brushModes = (await rf.getByRole("radiogroup", { name: "Refine brush" }).getByRole("radio").allInnerTexts()).join(",");
    await rf.getByRole("slider", { name: "Edge shift" }).fill("-1");
    await rf.getByRole("slider", { name: "Feather / Smooth" }).fill("1");
    await rf.getByRole("radio", { name: "Erase" }).click();
    map = await studioMap("bg-refine", 600, 400);
    await drag([map(290, 250), map(310, 250)]);
    await page.waitForTimeout(400);
    await rf.getByRole("button", { name: "Apply", exact: true }).click();
    await bWait(async () => (await srcOf(photoId)) !== cutSrc && (await rf.count()) === 0, 30000);
    const refSrc = await srcOf(photoId);
    const refPx = await probe(refSrc, [
      [0.5, 250 / 400],
      [0.01, 0.01],
      [0.5, 175 / 400],
    ]);
    const keepsOriginal = (await bg.getByRole("button", { name: "Restore original" }).count()) === 1;
    const bgBox = await boxOf(photoId);
    await page.keyboard.press("Escape");
    await photo.click({ force: true });
    await page.keyboard.press("Control+z");
    await bWait(async () => (await srcOf(photoId)) === cutSrc, 5000);
    const undo1 = (await srcOf(photoId)) === cutSrc;
    await page.keyboard.press("Control+z");
    await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
    check(
      "B28-4 BG Remover: 1-click cut-out PNG (corner α 0, subject α 255); Refine edges studio (Edge shift, Feather / Smooth, Decontaminate 75 %, Restore / Erase brush); Erase stroke → centre α 0, subject kept, Restore original kept; one undo step each",
      cutPx.mime === "image/png" && cutPx.px[0][3] === 0 && cutPx.px[1][3] === 255 && controls === 3 && deconDefault === "75" && brushModes === "Restore,Erase" && refPx.mime === "image/png" && refPx.px[0][3] === 0 && refPx.px[1][3] === 0 && refPx.px[2][3] === 255 && keepsOriginal && sameBox(bgBox, origBox) && undo1 && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ cutPx, controls, deconDefault, brushModes, refPx, keepsOriginal, bgBox, undo1 }),
    );

    // B28-5. 375 / 768 / 1024 / 1440: every studio modal fits (0 px horizontal overflow, dialog inside the viewport).
    const vp0 = page.viewportSize();
    const vp28 = [];
    for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(300);
      await openTools();
      await back9();
      const row = { w };
      for (const [t, tool] of [["Pixel Eraser", "pixel-eraser"], ["Portion Blur", "portion-blur"]]) {
        await tile(t).click();
        const d = studio(tool);
        await d.waitFor();
        await page.waitForTimeout(250);
        const b = await d.boundingBox();
        row[tool] = { of: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), inside: !!b && b.x >= 0 && b.x + b.width <= w && b.y >= 0 && b.y + b.height <= h };
        await d.getByRole("button", { name: "Cancel", exact: true }).click();
        await d.waitFor({ state: "detached" });
        await back9();
      }
      vp28.push(row);
    }
    await page.setViewportSize(vp0);
    check("B28-5 375 / 768 / 1024 / 1440: Pixel Eraser and Portion Blur studios open inside the viewport with 0 px horizontal overflow", vp28.every((r) => ["pixel-eraser", "portion-blur"].every((t) => r[t].of <= 0 && r[t].inside)), JSON.stringify(vp28));

    const h28 = await page.evaluate((n) => ({ csp: (window.__csp ?? []).slice(n), unhandled: window.__unhandled ?? [] }), csp0);
    const err28 = errors.slice(errs0);
    check("B28-6 0 console / page errors, 0 CSP violations, 0 unhandled rejections across the Batch 28 studio flows", err28.length === 0 && h28.csp.length === 0 && h28.unhandled.length === 0, JSON.stringify({ err: err28.slice(0, 3), ...h28 }));
  }

  // B9-8. Magic Eraser from the toolbar (Batch 29: it opens the studio workspace): brush in image px at two zoom levels,
  // studio Undo, Remove selection preview, Apply fills the blue square from its surroundings, rest untouched, same frame; ONE undo step.
  const errs29 = errors.length;
  const csp29 = await page.evaluate(() => window.__csp?.length ?? 0);
  const st29 = (tool) => page.locator(`[role="dialog"][data-studio="${tool}"]`);
  /** Image px → client px inside an open studio (centred fit; zoom % is CSS px per image px). */
  const map29 = async (tool, iw, ih) => {
    const box = await st29(tool).locator("[data-studio-canvas]").boundingBox();
    const z = Number((await st29(tool).locator("[data-studio-zoom]").innerText()).replace("%", "")) / 100;
    const f = (x, y) => ({ x: box.x + box.width / 2 + (x - iw / 2) * z, y: box.y + box.height / 2 + (y - ih / 2) * z });
    f.zoom = z;
    return f;
  };
  const drag29 = async (pts) => {
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const q of pts.slice(1)) await page.mouse.move(q.x, q.y, { steps: 6 });
    await page.mouse.up();
  };
  await photo.click({ force: true });
  await toolbar().getByRole("button", { name: "Eraser", exact: true }).click();
  const er = st29("magic-remover");
  await er.waitFor({ timeout: 15000 });
  const erReady = await bWait(async () => (await er.getAttribute("data-ready")) === "true", 15000);
  const erStrokes = () => er.locator("[data-remover-strokes]").getAttribute("data-remover-strokes");
  await er.getByRole("slider", { name: "Brush size" }).fill("50");
  const zFit = (await map29("magic-remover", 600, 400)).zoom;
  await er.getByRole("button", { name: "Zoom in" }).click();
  const mz = await map29("magic-remover", 600, 400);
  await drag29([mz(140, 330), mz(170, 330)]);
  const s1 = await erStrokes();
  await er.getByRole("button", { name: "Undo", exact: true }).click();
  const s0 = await erStrokes();
  await er.getByRole("button", { name: "Fit to screen" }).click();
  const mf = await map29("magic-remover", 600, 400);
  await drag29([mf(527, 345), mf(543, 345)]);
  await er.getByRole("button", { name: "Remove selection" }).click();
  const previewed = await bWait(async () => (await er.locator("[data-remover-passes]").getAttribute("data-remover-passes")) === "1", 30000);
  await er.getByRole("button", { name: "Apply", exact: true }).click();
  await bWait(async () => (await srcOf(photoId)) !== origSrc, 30000);
  const erSrc = await srcOf(photoId);
  const blueGone = await pixelAt(erSrc, 535 / 600, 345 / 400);
  const redKept = await pixelAt(erSrc, 0.5, 0.625);
  const erBox = await boxOf(photoId);
  await page.keyboard.press("Escape");
  await photo.click({ force: true });
  await pressUndo();
  await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
  check(
    "B9-8 Magic Eraser (toolbar Eraser → studio): strokes map to image px at two zoom levels; studio Undo; Remove selection preview; Apply fills the blue square from its surroundings, rest untouched, same frame; ONE undo step",
    erReady && mz.zoom > zFit && s1 === "1" && s0 === "0" && previewed && Math.abs(blueGone[0] - 229) < 20 && Math.abs(blueGone[1] - 231) < 20 && Math.abs(blueGone[2] - 235) < 20 && redKept[0] > 200 && redKept[1] < 60 && sameBox(erBox, origBox, 1) && (await srcOf(photoId)) === origSrc,
    JSON.stringify({ erReady, zFit, zoomed: mz.zoom, s1, s0, previewed, blueGone, redKept, erBox, origBox, restored: (await srcOf(photoId)) === origSrc }),
  );

  // B9-9. Magic Grab (Batch 29: two layers): tight-cropped subject directly above, at its exact place, selected; background patched; ONE undo step.
  await openTools();
  await back9();
  await tile("Magic Grab").click();
  const n0 = await count();
  await region().getByRole("button", { name: "Grab subject" }).click();
  await bWait(async () => (await count()) === n0 + 1, 30000);
  const subjId = await els().nth(n0).getAttribute("data-element-id").catch(() => null);
  const grabSel = await page.evaluate(() => document.querySelectorAll("[data-element-id]").length);
  const subjBox = subjId ? await boxOf(subjId) : null;
  const subjNat = subjId ? await natOf(subjId) : null;
  const bgSrc = await srcOf(photoId);
  /** The selection handles frame the selected element (their union's centre = its centre). */
  const handlesOn = (id) =>
    page.evaluate((id) => {
      const hs = [...document.querySelectorAll("[data-handle]")].map((h) => h.getBoundingClientRect());
      const e = document.querySelector(`[data-element-id="${id}"]`)?.getBoundingClientRect();
      if (!hs.length || !e) return false;
      const x0 = Math.min(...hs.map((r) => r.left));
      const x1 = Math.max(...hs.map((r) => r.right));
      return Math.abs((x0 + x1) / 2 - (e.left + e.right) / 2) < 4 && x1 - x0 < e.width + 40;
    }, id);
  const subjSelected = subjId ? await handlesOn(subjId) : false;
  // Tight crop: the subject (mock model: text + circle + square) is smaller than the photo, inside its frame, and its page size is its pixel size × the photo's page scale.
  const kx = origBox[2] / 600;
  const tight = !!subjBox && !!subjNat && subjBox[2] < origBox[2] * 0.85 && subjBox[0] >= origBox[0] - 1 && subjBox[0] + subjBox[2] <= origBox[0] + origBox[2] + 1 && subjBox[1] >= origBox[1] - 1 && subjBox[1] + subjBox[3] <= origBox[1] + origBox[3] + 1 && Math.abs(subjBox[2] - subjNat[0] * kx) <= 1.5 && Math.abs(subjBox[3] - subjNat[1] * kx) <= 1.5;
  await page.keyboard.press("Escape");
  await pressUndo();
  await bWait(async () => (await count()) === n0, 5000);
  check("B9-9 Magic Grab: one new tight-cropped subject layer directly above the image at its exact place (page size = pixel size × scale), selected; background patched; ONE undo step restores", subjId !== photoId && tight && subjSelected && bgSrc !== origSrc && grabSel === n0 + 1 && (await count()) === n0 && (await srcOf(photoId)) === origSrc, JSON.stringify({ subjBox, subjNat, origBox, subjSelected, n0 }));

  // B9-10. Grab Text: offline -> actionable error + Retry; real on-device OCR (self-hosted tesseract, CSP-clean) finds the text; overlay boxes; Convert = ONE step.
  await openTools();
  await back9();
  await tile("Grab Text").click();
  const gt = region().locator("[data-tool-view='grabtext']");
  await page.evaluate(() => (window.__EASEL_OCR__ = "offline"));
  await gt.getByRole("button", { name: "Find text" }).click();
  await gt.locator("[data-tool-error]").waitFor({ timeout: 10000 });
  const offMsg = await gt.locator("[data-tool-error]").innerText();
  const hasRetry = (await gt.getByRole("button", { name: "Retry" }).count()) === 1;
  await page.evaluate(() => delete window.__EASEL_OCR__);
  const ocrReq = [];
  const onOcr = (r) => /\/ocr\//.test(r.url()) && ocrReq.push(new URL(r.url()).pathname);
  const offsite = [];
  // Batch 26: the open design's Drive sync (autosave + its native .pptx copy, to the fake Drive) is storage, not OCR traffic.
  const onAny = (r) => !r.url().startsWith(BASE) && !/^(data|blob):/.test(r.url()) && !/^https:\/\/www\.googleapis\.com\/(upload\/)?drive\/v3\//.test(r.url()) && offsite.push(r.url());
  page.on("request", onOcr);
  page.on("request", onAny);
  await gt.getByRole("button", { name: "Retry" }).click();
  const found = await bWait(async () => (await gt.locator("[data-grabtext-count]").count()) === 1 || (await gt.locator("[data-tool-error]").count()) === 1 || (await gt.locator("[data-tool-done]").count()) === 1, 120000);
  page.off("request", onOcr);
  page.off("request", onAny);
  const lines = (await gt.locator("[data-grabtext-count]").count()) ? Number(await gt.locator("[data-grabtext-count]").getAttribute("data-grabtext-count")) : 0;
  const ocrText = lines ? (await gt.getByRole("list", { name: "Detected text" }).innerText()).replace(/\s+/g, " ") : await gt.innerText();
  const boxes = await page.locator("[data-grabtext-overlay] button").count();
  check("B9-10 Grab Text offline: actionable 'unavailable … try again' error with Retry (no crash)", /unavailable/i.test(offMsg) && /try again/i.test(offMsg) && hasRetry, offMsg);
  check(
    "B9-11 Grab Text real on-device OCR: lazy self-hosted tesseract (/ocr/ worker, core, eng model; 0 third-party requests) reads 'EASEL TOOLS'; one overlay box per line",
    found && lines >= 1 && /EASEL/i.test(ocrText) && boxes === lines && ocrReq.some((p) => p.endsWith("/ocr/worker.min.js")) && ocrReq.some((p) => /eng\.traineddata/.test(p)) && offsite.length === 0,
    JSON.stringify({ lines, ocrText: ocrText.slice(0, 120), boxes, ocrReq: [...new Set(ocrReq)], offsite: offsite.slice(0, 3) }),
  );
  if (lines) {
    const n1 = await count();
    // Batch 10: low-confidence lines (e.g. '® |') stay listed but unticked; Convert makes one layer per ticked line.
    const rows12 = await gt.getByRole("list", { name: "Detected text" }).locator("li").evaluateAll((ns) => ns.map((n) => ({ low: n.hasAttribute("data-low-confidence"), on: !!n.querySelector("input[type=checkbox]")?.checked, text: n.innerText.replace(/\s+/g, " ").trim() })));
    const ticked = rows12.filter((r) => r.on).length;
    await gt.getByRole("button", { name: "Convert to editable text" }).click();
    await bWait(async () => (await count()) === n1 + ticked, 30000);
    const texts = await page.locator("[data-element-id] .easel-text").allInnerTexts();
    const made = (await count()) - n1;
    const cleaned = (await srcOf(photoId)) !== origSrc;
    // Batch 29: the new text is styled from the pixels (Otsu ink colour, stroke weight) and the glyphs are gone from the photo.
    const style29 = await page.evaluate(() => {
      const e = [...document.querySelectorAll("[data-element-id] .easel-text")].find((n) => /EASEL/i.test(n.innerText));
      if (!e) return null;
      const cs = getComputedStyle(e);
      return { color: cs.color, weight: Number(cs.fontWeight), size: parseFloat(cs.fontSize) };
    });
    const ink29 = await page.evaluate(async (s) => {
      const bmp = await createImageBitmap(await (await fetch(s)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext("2d");
      x.drawImage(bmp, 0, 0);
      const k = bmp.width / 600;
      const d = x.getImageData(Math.round(120 * k), Math.round(40 * k), Math.round(380 * k), Math.round(56 * k)).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) dark++;
      return { dark, mime: s.slice(5, s.indexOf(";")) };
    }, await srcOf(photoId));
    const rgb29 = (style29?.color.match(/\d+/g) ?? []).map(Number);
    check(
      "B29-3 Grab Text styling: the converted 'EASEL TOOLS' layer takes the sampled ink colour (#111 ± 30) and bold weight from stroke density, a calibrated size (8–240 px); its glyphs are removed from the photo (0 dark pixels left in the text box, lossless PNG)",
      !!style29 && rgb29.length >= 3 && rgb29.slice(0, 3).every((v) => Math.abs(v - 17) <= 30) && style29.weight >= 600 && style29.size >= 8 && style29.size <= 240 && ink29.dark === 0 && ink29.mime === "image/png",
      JSON.stringify({ style29, ink29 }),
    );
    await page.keyboard.press("Escape");
    await pressUndo();
    await bWait(async () => (await count()) === n1, 5000);
    check("B9-12 Convert to editable text: one layer per ticked line (B10: low-confidence lines unticked, never converted; sanitized plain text) + old text inpainted, ONE undo step restores",
      rows12.length === lines && ticked >= 1 && made === ticked && rows12.every((r) => r.on === !r.low) && !texts.some((t) => /®/.test(t)) && cleaned && texts.some((t) => /EASEL/i.test(t)) && (await count()) === n1 && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ made, lines, ticked, rows12, cleaned, texts: texts.slice(-3) }));
  } else check("B9-12 Convert to editable text", false, "no OCR lines");
  await page.keyboard.press("Escape");

  // ---------------------------------------------------------------- Batch 29: Image Studio part 2
  /** Decode two sources in the page; count changed pixels outside / inside a disc. */
  const diff29 = (a, b, cx, cy, r) =>
    page.evaluate(
      async ({ a, b, cx, cy, r }) => {
        const dec = async (s) => {
          const bmp = await createImageBitmap(await (await fetch(s)).blob());
          const c = new OffscreenCanvas(bmp.width, bmp.height);
          const x = c.getContext("2d");
          x.drawImage(bmp, 0, 0);
          return { w: bmp.width, h: bmp.height, d: x.getImageData(0, 0, bmp.width, bmp.height).data };
        };
        const A = await dec(a);
        const B = await dec(b);
        let outside = 0;
        let inside = 0;
        for (let y = 0; y < A.h; y++)
          for (let x = 0; x < A.w; x++) {
            const i = (y * A.w + x) * 4;
            if (A.d[i] === B.d[i] && A.d[i + 1] === B.d[i + 1] && A.d[i + 2] === B.d[i + 2] && A.d[i + 3] === B.d[i + 3]) continue;
            if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) outside++;
            else inside++;
          }
        return { outside, inside, same: A.w === B.w && A.h === B.h, mime: b.slice(5, b.indexOf(";")) };
      },
      { a, b, cx, cy, r },
    );

  // B29-1. Magic Eraser studio (Enhance tile): empty-mask guidance, Stop cancels a High Quality removal at once,
  // Reset, Fast removal + Apply: 0 pixels change outside the brushed area (lossless PNG), ONE undo step.
  {
    await openTools();
    await back9();
    await tile("Magic Eraser").click();
    const d = st29("magic-remover");
    await d.waitFor({ timeout: 15000 });
    await bWait(async () => (await d.getAttribute("data-ready")) === "true", 15000);
    const passes = () => d.locator("[data-remover-passes]").getAttribute("data-remover-passes");
    await d.getByRole("button", { name: "Remove selection" }).click();
    const empty = await d.locator("[data-remover-notice]").innerText().catch(() => "");
    await d.getByRole("slider", { name: "Brush size" }).fill("160");
    await d.getByRole("radio", { name: "High Quality" }).click();
    let m = await map29("magic-remover", 600, 400);
    await drag29([m(40, 240), m(120, 300), m(60, 380), m(170, 390)]);
    await d.getByRole("button", { name: "Remove selection" }).click();
    const sawBusy = await d.getByRole("button", { name: "Stop processing" }).waitFor({ timeout: 5000 }).then(() => true, () => false);
    const stopMs = sawBusy
      ? await page.evaluate(
          () =>
            new Promise((res) => {
              const t = performance.now();
              document.querySelector('[aria-label="Stop processing"]')?.click();
              const tick = () => (document.querySelector('[aria-label="Stop processing"]') ? requestAnimationFrame(tick) : res(Math.round(performance.now() - t)));
              requestAnimationFrame(tick);
            }),
        )
      : -1;
    await page.waitForTimeout(300);
    const afterStop = await passes();
    await d.getByRole("button", { name: "Reset" }).click();
    await d.getByRole("radio", { name: "Fast" }).click();
    await d.getByRole("slider", { name: "Brush size" }).fill("40");
    m = await map29("magic-remover", 600, 400);
    // Over the left edge of the red circle (x 200…): the brushed red is rebuilt from its surroundings (grey, blending into the red that remains).
    await drag29([m(200, 250), m(220, 250)]);
    // Footprint: ±10 px stroke + brush radius (20 screen px / zoom) + 2 px dilation + 2.
    const reach = Math.ceil(10 + 20 / m.zoom + 4);
    await d.getByRole("button", { name: "Apply", exact: true }).click();
    await bWait(async () => (await srcOf(photoId)) !== origSrc, 30000);
    const after = await srcOf(photoId);
    const df = await diff29(origSrc, after, 210, 250, reach);
    const edge = await pixelAt(after, 204 / 600, 250 / 400);
    await page.keyboard.press("Escape");
    await photo.click({ force: true });
    await pressUndo();
    await bWait(async () => (await srcOf(photoId)) === origSrc, 5000);
    check(
      "B29-1 Magic Eraser studio: 'Brush over an area to remove first' on an empty mask; Stop cancels a High Quality removal in < 150 ms (no pass kept); Reset; Fast removal + Apply rebuilds the brushed red edge (no longer red) and changes 0 pixels outside the brushed area (lossless PNG, same size); ONE undo step",
      /Brush over an area to remove first/.test(empty) && sawBusy && stopMs >= 0 && stopMs < 150 && afterStop === "0" && df.outside === 0 && df.inside > 0 && edge[1] > 90 && edge[2] > 90 && df.same && df.mime === "image/png" && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ empty, sawBusy, stopMs, afterStop, reach, df, edge }),
    );
  }

  // B29-2. Magic Grab › Refine grab: Erase the blue square from the subject, Grab → the subject ends at the text (tighter than B9-9),
  // selected; ONE undo restores the single image; redo, then the subject drags on its own (background stays).
  {
    await openTools();
    await back9();
    await tile("Magic Grab").click();
    const n2 = await count();
    await region().getByRole("button", { name: "Refine grab" }).click();
    const d = st29("magic-grab");
    await d.waitFor({ timeout: 15000 });
    const ready = await bWait(async () => (await d.getAttribute("data-ready")) === "true", 20000);
    await d.getByRole("radio", { name: "Erase" }).click();
    await d.getByRole("slider", { name: "Brush size" }).fill("80");
    const m = await map29("magic-grab", 600, 400);
    await drag29([m(518, 345), m(552, 345)]);
    await d.getByRole("button", { name: "Grab", exact: true }).click();
    await bWait(async () => (await count()) === n2 + 1, 40000);
    const sid = await els().nth(n2).getAttribute("data-element-id").catch(() => null);
    const rb = sid ? await boxOf(sid) : null;
    const sel = sid ? await handlesOn(sid) : false;
    const tighter = !!rb && !!subjBox && rb[0] + rb[2] < subjBox[0] + subjBox[2] - 15;
    await page.keyboard.press("Escape");
    await pressUndo();
    await bWait(async () => (await count()) === n2, 5000);
    const undone = (await count()) === n2 && (await srcOf(photoId)) === origSrc;
    await page.keyboard.press("Control+Shift+z");
    await bWait(async () => (await count()) === n2 + 1, 5000);
    const sid2 = await els().nth(n2).getAttribute("data-element-id").catch(() => null);
    let moved = false;
    if (sid2) {
      const sEl = page.locator(`[data-element-id="${sid2}"]`);
      await sEl.click({ force: true });
      const bb = await sEl.boundingBox();
      const s0b = await boxOf(sid2);
      const p0 = await boxOf(photoId);
      await drag29([{ x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, { x: bb.x + bb.width / 2 + 90, y: bb.y + bb.height / 2 + 30 }]);
      await settle();
      const s1b = await boxOf(sid2);
      moved = s1b[0] - s0b[0] > 20 && sameBox(await boxOf(photoId), p0, 0.5);
      await page.keyboard.press("Escape");
      await pressUndo();
      await pressUndo();
    }
    await bWait(async () => (await count()) === n2 && (await srcOf(photoId)) === origSrc, 5000);
    check(
      "B29-2 Magic Grab › Refine grab: Erase removes the blue square from the subject (tighter box than the 1-click grab), subject selected; ONE undo restores; redo → the subject drags on its own, the background stays",
      ready && !!sid && tighter && sel && undone && moved && (await count()) === n2 && (await srcOf(photoId)) === origSrc,
      JSON.stringify({ ready, rb, unrefined: subjBox, sel, undone, moved }),
    );
  }

  // B29-4. 375 / 768 / 1024 / 1440: the Magic Eraser studio and the Grab Text panel fit (0 px horizontal overflow, studio inside the viewport).
  {
    const vp0 = page.viewportSize();
    const rows = [];
    // Open the Edit image panel at desktop size first (on phones the toolbar's Edit button is collapsed), as B28-5.
    await openTools();
    for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(300);
      await openTools();
      await back9();
      await tile("Magic Eraser").click();
      const d = st29("magic-remover");
      await d.waitFor();
      await page.waitForTimeout(250);
      const b = await d.boundingBox();
      const row = { w, studio: { of: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), inside: !!b && b.x >= 0 && b.x + b.width <= w && b.y >= 0 && b.y + b.height <= h } };
      await d.getByRole("button", { name: "Cancel", exact: true }).click();
      await d.waitFor({ state: "detached" });
      await back9();
      await tile("Grab Text").click();
      await page.waitForTimeout(200);
      row.grabText = { of: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), open: (await region().locator("[data-tool-view='grabtext']").count()) === 1 };
      await back9();
      rows.push(row);
    }
    await page.setViewportSize(vp0);
    check("B29-4 375 / 768 / 1024 / 1440: Magic Eraser studio inside the viewport and Grab Text panel open, 0 px horizontal overflow", rows.every((r) => r.studio.of <= 0 && r.studio.inside && r.grabText.of <= 0 && r.grabText.open), JSON.stringify(rows));
  }
  {
    const h29 = await page.evaluate((n) => ({ csp: (window.__csp ?? []).slice(n), unhandled: window.__unhandled ?? [] }), csp29);
    const err29 = errors.slice(errs29);
    check("B29-5 0 console / page errors, 0 CSP violations, 0 unhandled rejections across the Batch 29 Magic Eraser / Magic Grab / Grab Text flows", err29.length === 0 && h29.csp.length === 0 && h29.unhandled.length === 0, JSON.stringify({ err: err29.slice(0, 3), ...h29 }));
  }

  // B9-13. PNG export of the page still matches the image element's bounds (1× exact).
  const ps = await page.evaluate((id) => {
    const e = document.querySelector(`[data-element-id="${id}"]`);
    const p = e.closest("[data-page-id]");
    const pr = p.getBoundingClientRect();
    const er = e.getBoundingClientRect();
    const k = pr.width / p.offsetWidth;
    return { pw: p.offsetWidth, ph: p.offsetHeight, box: [(er.left - pr.left) / k, (er.top - pr.top) / k, (er.right - pr.left) / k, (er.bottom - pr.top) / k] };
  }, photoId);
  await openDownload("PNG");
  await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: /^1×/ }).click();
  let pngDl = await runDownload();
  await page.keyboard.press("Escape");
  if (sniff(pngDl.bytes) === "zip") {
    // Several pages: the export is a ZIP with one PNG per page; take the active page's.
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(pngDl.bytes);
    const names = Object.keys(zip.files).filter((n) => n.endsWith(".png")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const cur = Number((await page.getByText(/^Page \d+ \/ \d+$/).first().innerText()).match(/Page (\d+)/)[1]) - 1;
    pngDl = { ...pngDl, bytes: new Uint8Array(await zip.file(names[cur]).async("uint8array")) };
  }
  const pngPb = await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bin], { type: "image/png" }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const x = c.getContext("2d");
    x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
    const bg = [d[0], d[1], d[2]];
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < bmp.height; y++)
      for (let xx = 0; xx < bmp.width; xx++) {
        const i = (y * bmp.width + xx) * 4;
        if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 30) {
          if (xx < x0) x0 = xx;
          if (xx > x1) x1 = xx;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    return { w: bmp.width, h: bmp.height, box: [x0, y0, x1 + 1, y1 + 1] };
  }, Buffer.from(pngDl.bytes).toString("base64"));
  check("B9-13 PNG 1× export after the tools: page size exact, painted bbox = the image element's bounds", sniff(pngDl.bytes) === "png" && pngPb.w === ps.pw && pngPb.h === ps.ph && pngPb.box.every((v, i) => Math.abs(v - ps.box[i]) <= 2), JSON.stringify({ pngPb, ps }));

  await takeCsp9();
  page.off("worker", onWorker);
  check("B9-14 0 CSP violations across the Batch 9 tools (page + OCR / inpaint workers), no 'unsafe-eval'", csp9.length === 0 && workerCsp.length === 0, [...csp9, ...workerCsp].slice(0, 4).join(" | "));
}

// ================= Batch 10 (B10-MODULES-3D-SHEETS-FORMS): top-level 3D / Tables / Sheets / Forms, formulas, forms, Grab Text filter, export parity =================
{
  const { default: JSZip } = await import("jszip");
  const { PDFDocument } = await import("pdf-lib");
  const bWait = async (fn, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(150);
    }
    return false;
  };
  const csp10 = [];
  const takeCsp10 = async () => csp10.push(...(await page.evaluate(() => window.__csp?.splice(0) ?? []).catch(() => [])));
  await takeCsp10();
  csp10.length = 0;
  if (!/view=editor/.test(page.url())) await gotoSignedIn(page, `${BASE}/?view=editor`);
  await page.getByRole("button", { name: "Add page" }).waitFor({ timeout: 15000 });
  await page.keyboard.press("Escape");
  page.once("dialog", (d) => d.accept().catch(() => {}));
  await page.getByRole("menuitem", { name: "File" }).click();
  // Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
  await page.getByRole("menuitem", { name: "Create new design" }).hover();
  await page.getByRole("menuitem", { name: /^Presentation/ }).click();
  await bWait(async () => (await count()) === 0, 8000);
  await page.getByRole("button", { name: "Fit to screen" }).click();
  await settle();
  const ePanel = () => page.getByRole("tabpanel", { name: "Elements" });
  const doc10 = async () => (await savedDoc()).pages[0].elements;
  const openTop = async (name) => {
    await openTab("Elements");
    await elementsHome();
    await ePanel().getByRole("region", { name: "Browse categories" }).getByRole("button", { name, exact: true }).click();
  };

  // B10-1. Landing: 13 top-level tiles (Batch 11 added Animations); 3D opens directly (no parent, no placeholder): Business 3D pack + 3D Glossy; insert = ONE undo step.
  await openTab("Elements");
  await elementsHome();
  const tiles10 = await ePanel().getByRole("region", { name: "Browse categories" }).locator("[data-category]").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")).join(","));
  await openTop("3D");
  await bWait(async () => (await ePanel().locator("[data-3d]").count()) >= 6, 10000);
  const d3 = { parent: await ePanel().locator("[data-drilldown='3d']").getAttribute("data-parent"), placeholder: await ePanel().locator("[data-placeholder]").count(), glossy: await ePanel().locator("[data-3d-glossy]").count(), tiles: await ePanel().locator("[data-3d]").count() };
  const n3a = await count();
  await ePanel().locator("[data-3d]").first().click();
  await bWait(async () => (await count()) === n3a + 1, 8000);
  const n3b = await count();
  await page.keyboard.press("Escape");
  await pressUndo();
  await bWait(async () => (await count()) === n3a, 5000);
  check("B10-1 Elements: 13 top-level tiles; 3D opens directly (no nesting / placeholder) with the Business 3D pack + 3D Glossy; insert = ONE undo step",
    tiles10 === "Shapes,Graphics,Photos,Videos,Audio,3D,Animations,Tables,Sheets,Forms,Charts,Frames,Grids" && d3.parent === null && d3.placeholder === 0 && d3.glossy === 1 && n3b === n3a + 1 && (await count()) === n3a,
    JSON.stringify({ tiles10, d3, n3a, n3b }));

  // B10-2. Tables: 5 chips, ≥ 24 presets (Basic ≥ 4, others ≥ 5); insert a rich preset; merge + add row; ONE undo step each.
  await openTop("Tables");
  await ePanel().locator("[data-module-section]").first().waitFor({ timeout: 10000 });
  const chipCounts = {};
  for (const c of ["Basic", "Corporate & Pricing", "Schedules & Itinerary", "Menus & Catalogs", "Invoices & Budgets"]) {
    await ePanel().getByRole("tablist", { name: / collections$/ }).getByRole("tab", { name: c, exact: true }).click();
    await settle();
    chipCounts[c] = await ePanel().locator("[data-catalog-grid] [data-catalog-item]").count();
  }
  const tTotal = Object.values(chipCounts).reduce((a, b) => a + b, 0);
  await ePanel().getByRole("tablist", { name: / collections$/ }).getByRole("tab", { name: "Corporate & Pricing", exact: true }).click();
  const nt0 = await count();
  await ePanel().getByRole("button", { name: "Add Pricing tiers to the canvas" }).click();
  await bWait(async () => (await count()) === nt0 + 1, 8000);
  const tEl = page.locator("[data-element-id]").filter({ has: page.locator("[role='table']:not([data-sheet])") }).last();
  const tId = await tEl.getAttribute("data-element-id");
  const tdoc10 = async () => (await doc10()).find((e) => e.id === tId);
  await tEl.click();
  await tEl.locator('[data-cell="2,1"]').click();
  await tEl.locator('[data-cell="2,2"]').click({ modifiers: ["Shift"] });
  await page.getByRole("menuitem", { name: "Table options" }).click();
  await page.getByRole("menuitem", { name: "Merge cells", exact: true }).click();
  const tm = await tdoc10();
  await page.getByRole("menuitem", { name: "Table options" }).click();
  await page.getByRole("menuitem", { name: "Add row below" }).click();
  const ta = await tdoc10();
  await pressUndo();
  const tu = await tdoc10();
  check("B10-2 Tables: 5 chips, ≥ 24 presets (Basic ≥ 4, others ≥ 5); rich 'Pricing tiers' inserts; merge + add row; undo = ONE step",
    tTotal >= 24 && chipCounts.Basic >= 4 && Object.entries(chipCounts).every(([k, v]) => k === "Basic" || v >= 5) && tm?.merges.length === 1 && ta?.cells.length === 7 && tu?.cells.length === 6 && tu?.merges.length === 1 && tu?.headerRow === true,
    JSON.stringify({ chipCounts, tTotal, merges: tm?.merges, rowsAfterAdd: ta?.cells.length, rowsAfterUndo: tu?.cells.length }));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // B10-3. Sheets: Event Cost Sheet ₹ computes live (SUM, GST 18 %, ₹ Indian grouping); fx edit recalculates; ONE undo step.
  await openTop("Sheets");
  await ePanel().locator("[data-module-section]").first().waitFor({ timeout: 10000 });
  const ns0 = await count();
  await ePanel().getByRole("button", { name: "Add Event Cost Sheet ₹ to the canvas" }).click();
  await bWait(async () => (await count()) === ns0 + 1, 8000);
  const sEl = page.locator("[data-element-id]").filter({ has: page.locator("[data-sheet]") }).last();
  const cellText = (rc) => sEl.locator(`[data-cell="${rc}"]`).innerText();
  const s0v = { sub: await cellText("7,3"), gst: await cellText("8,3"), total: await cellText("9,3") };
  await sEl.click();
  await sEl.locator('[data-cell="2,1"]').click();
  await toolbar().getByRole("button", { name: "Sheet", exact: true }).click();
  const fx = page.getByRole("textbox", { name: "Formula" });
  await fx.waitFor({ timeout: 8000 });
  const ref = await page.locator("[data-cell-ref]").innerText();
  await sEl.locator('[data-cell="9,3"]').click();
  const totalFormula = await fx.inputValue();
  await sEl.locator('[data-cell="2,1"]').click();
  await fx.fill("300");
  await fx.press("Enter");
  await bWait(async () => (await cellText("9,3")) === "₹6,27,760.00", 5000);
  const s1v = { sub: await cellText("7,3"), total: await cellText("9,3") };
  const headers = await sEl.locator("[data-sheet-headers]").count();
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await pressUndo();
  await bWait(async () => (await cellText("9,3")) === "₹5,77,610.00", 5000);
  const s2v = await cellText("9,3");
  const sDoc = (await doc10()).find((e) => e.sheet);
  check("B10-3 Sheets: Event Cost Sheet ₹ = ₹4,89,500.00 + GST ₹88,110.00 = ₹5,77,610.00; fx shows formulas; edit 250→300 plates recalculates to ₹6,27,760.00; undo = ONE step; doc keeps formulas",
    s0v.sub === "₹4,89,500.00" && s0v.gst === "₹88,110.00" && s0v.total === "₹5,77,610.00" && ref === "B3" && totalFormula === "=D8+D9" && s1v.sub === "₹5,32,000.00" && s1v.total === "₹6,27,760.00" && headers === 1 && s2v === "₹5,77,610.00" && sDoc?.cells[9][3].text === "=D8+D9",
    JSON.stringify({ s0v, s1v, s2v, ref, totalFormula, headers }));

  // B10-4. Forms: Event RSVP inserts (visual form, 5-star rating drawn); builder adds a Star rating field (height grows, ONE step); Copy Form Schema → JSON.
  await openTop("Forms");
  await ePanel().locator("[data-module-section]").first().waitFor({ timeout: 10000 });
  const formsNote = await ePanel().locator("[data-forms-note]").innerText();
  const nf0 = await count();
  await ePanel().getByRole("button", { name: "Add Event RSVP to the canvas" }).click();
  await bWait(async () => (await count()) === nf0 + 1, 8000);
  const fEl = page.locator("[data-element-id]").filter({ has: page.locator("[data-form]") }).last();
  const fId = await fEl.getAttribute("data-element-id");
  const fdoc = async () => (await doc10()).find((e) => e.id === fId);
  const f0 = await fdoc();
  const starPaths0 = await fEl.locator("svg path").evaluateAll((ns) => ns.filter((n) => (n.getAttribute("d") ?? "").split("L").length === 10).length);
  await fEl.click();
  await toolbar().getByRole("button", { name: "Edit form", exact: true }).click();
  const builder = page.locator("[data-form-builder]");
  await builder.waitFor({ timeout: 8000 });
  await builder.getByRole("combobox", { name: "New field type" }).selectOption("rating_stars");
  await builder.locator("[data-add-field]").click();
  await bWait(async () => (await fdoc())?.fields.length === f0.fields.length + 1, 5000);
  const f1 = await fdoc();
  const starPaths1 = await fEl.locator("svg path").evaluateAll((ns) => ns.filter((n) => (n.getAttribute("d") ?? "").split("L").length === 10).length);
  await builder.locator("[data-copy-schema]").click();
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  let schema = null;
  try {
    schema = JSON.parse(clip);
  } catch {}
  const toast10 = await page.locator("[data-toast]").innerText().catch(() => "");
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await pressUndo();
  await bWait(async () => (await fdoc())?.fields.length === f0.fields.length, 5000);
  const f2 = await fdoc();
  check("B10-4 Forms: Event RSVP (5-star rating drawn) labelled Visual / Printable; + Star rating field grows the form; Copy Form Schema = JSON (kind easel-form, no submit URL); undo = ONE step",
    /Visual \/ Printable Form \(exports schema JSON\)/.test(formsNote) && starPaths0 === 5 && f1.fields.length === f0.fields.length + 1 && f1.height > f0.height && starPaths1 === 10 && schema?.kind === "easel-form" && schema.fields.filter((x) => x.type === "rating_stars").length === 2 && !/"(action|url|endpoint)"/i.test(clip) && /copied/i.test(toast10) && f2.fields.length === f0.fields.length && f2.height === f0.height,
    JSON.stringify({ starPaths0, starPaths1, h0: f0.height, h1: f1.height, fields: [f0.fields.length, f1.fields.length, f2?.fields.length], toast10, schemaKind: schema?.kind }));

  // B10-5. Export parity (this page: rich table, Sheet, form): PNG 1× / SVG / PDF / PPTX exact page size; computed values, never formulas.
  const size10 = (await savedDoc()).size;
  const formBox = (await fdoc());
  await openDownload("PNG");
  await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: /^1×/ }).click();
  const png10 = await runDownload();
  await page.keyboard.press("Escape");
  const pw = (png10.bytes[16] << 24) | (png10.bytes[17] << 16) | (png10.bytes[18] << 8) | png10.bytes[19];
  const ph = (png10.bytes[20] << 24) | (png10.bytes[21] << 16) | (png10.bytes[22] << 8) | png10.bytes[23];
  await openDownload("SVG");
  const svg10 = await runDownload();
  await page.keyboard.press("Escape");
  const svgText = new TextDecoder().decode(svg10.bytes);
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svgText);
  await openDownload("PDF");
  const pdf10 = await runDownload();
  await page.keyboard.press("Escape");
  const pdfMb = (await PDFDocument.load(pdf10.bytes)).getPage(0).getMediaBox();
  await openDownload("PPTX");
  const ppt10 = await runDownload();
  await page.keyboard.press("Escape");
  const pz10 = await JSZip.loadAsync(ppt10.bytes);
  const sld = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(await pz10.file("ppt/presentation.xml").async("string")).slice(1).map(Number);
  const slide10 = await pz10.file("ppt/slides/slide1.xml").async("string");
  const pics10 = [...slide10.matchAll(/<p:pic>[\s\S]*?<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => m.slice(1).map(Number));
  const EMU = 9525;
  const formPic = pics10.some((p) => [formBox.x, formBox.y, formBox.width, formBox.height].every((v, i) => Math.abs(p[i] - Math.round(v * EMU)) <= EMU));
  const parity = {
    png: sniff(png10.bytes) === "png" && pw === size10.width && ph === size10.height,
    svg: !!vb && Number(vb[1]) === size10.width && Number(vb[2]) === size10.height && svgText.includes("₹5,77,610.00") && svgText.includes("RSVP") && !svgText.includes("=SUM(") && !svgText.includes("=D8+D9") && !/<script/i.test(svgText),
    pdf: sniff(pdf10.bytes) === "pdf" && pdfMb.width === size10.width * 0.75 && pdfMb.height === size10.height * 0.75,
    pptx: sld[0] === size10.width * EMU && sld[1] === size10.height * EMU && slide10.includes("₹5,77,610.00") && !slide10.includes("=SUM(") && !slide10.includes("=D8+D9") && /<a:tbl>/.test(slide10) && formPic,
  };
  check("B10-5 export parity: PNG 1× = page px, SVG viewBox = page (computed ₹ values, no formulas, form text), PDF MediaBox = page × 0.75 pt, PPTX sldSz exact + native tables with computed values + form picture at its exact box",
    Object.values(parity).every(Boolean), JSON.stringify({ parity, size10, pw, ph, vb: vb?.slice(1), pdfMb, sld, pics10: pics10.slice(0, 4), formBox: [formBox.x, formBox.y, formBox.width, formBox.height] }));

  // B10-6. Grab Text: the '® |' junk line is listed, flagged 'Low confidence' and unticked; Hide / Show all filter.
  await openTab("Uploads");
  await page.locator('input[type="file"]').setInputFiles(join(OUT, "b9-photo.png"));
  await page.getByRole("button", { name: /b9-photo\.png/ }).first().click();
  await settle();
  const img10 = els().last();
  await img10.click({ force: true });
  const editRegion = () => page.getByRole("region", { name: "Edit image", exact: true });
  if (!(await editRegion().count())) await toolbar().getByRole("button", { name: "Edit", exact: true }).click();
  await editRegion().waitFor();
  await editRegion().locator('[data-tool-tile="Grab Text"]').click();
  const gt10 = editRegion().locator("[data-tool-view='grabtext']");
  await page.evaluate(() => (window.__EASEL_OCR__ = "mock-noisy"));
  await gt10.getByRole("button", { name: "Find text" }).click();
  await bWait(async () => (await gt10.locator("[data-grabtext-count]").count()) === 1, 15000);
  const list10 = gt10.getByRole("list", { name: "Detected text" });
  const low = list10.locator("li[data-low-confidence]");
  const g6 = { lines: Number(await gt10.locator("[data-grabtext-count]").getAttribute("data-grabtext-count")), low: await low.count(), lowText: (await low.innerText().catch(() => "")).replace(/\s+/g, " "), lowChecked: await low.locator("input[type=checkbox]").isChecked().catch(() => null), goodChecked: await list10.locator("li:not([data-low-confidence]) input[type=checkbox]").first().isChecked() };
  await gt10.getByRole("button", { name: "Hide low-confidence" }).click();
  g6.hidden = await low.count();
  await gt10.getByRole("button", { name: "Show all" }).click();
  g6.shownAgain = await low.count();
  await page.evaluate(() => delete window.__EASEL_OCR__);
  await page.keyboard.press("Escape");
  check("B10-6 Grab Text: '® |' stays listed with a 'Low confidence' badge, unticked by default (real text ticked); Hide low-confidence / Show all",
    g6.low === 1 && /® \|/.test(g6.lowText) && /Low confidence/.test(g6.lowText) && g6.lowChecked === false && g6.goodChecked === true && g6.hidden === 0 && g6.shownAgain === 1,
    JSON.stringify(g6));
  await page.keyboard.press("Escape");

  await takeCsp10();
  check("B10-7 0 CSP violations across 3D / Tables / Sheets / Forms / Grab Text / exports (no eval: formulas use the bounded parser)", csp10.length === 0, csp10.slice(0, 4).join(" | "));
  await page.screenshot({ path: join(OUT, "batch10-modules.png") });
}

// ================= Batch 11 (B11-DEEP-ANIM-3D-CHARTS-FRAMES-GRIDS): top-level Animations, 3D packs, charts, frames, grids =================
{
  const bWait = async (fn, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(150);
    }
    return false;
  };
  const csp11 = [];
  const takeCsp11 = async () => csp11.push(...(await page.evaluate(() => window.__csp?.splice(0) ?? []).catch(() => [])));
  await takeCsp11();
  csp11.length = 0;
  page.once("dialog", (d) => d.accept().catch(() => {}));
  await page.getByRole("menuitem", { name: "File" }).click();
  // Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
  await page.getByRole("menuitem", { name: "Create new design" }).hover();
  await page.getByRole("menuitem", { name: /^Presentation/ }).click();
  await bWait(async () => (await count()) === 0, 8000);
  await page.getByRole("button", { name: "Fit to screen" }).click();
  await settle();
  const ePanel = () => page.getByRole("tabpanel", { name: "Elements" });
  // Exact: Graphics' "Social & UI Elements" chip is also a tab.
  const openElementsTab = async () => {
    const t = page.getByRole("tab", { name: "Elements", exact: true });
    if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
  };
  const pages11 = async () => (await savedDoc()).pages;
  const openTop = async (name) => {
    await openElementsTab();
    await elementsHome();
    await ePanel().getByRole("region", { name: "Browse categories" }).getByRole("button", { name, exact: true }).click();
    await ePanel().locator("[data-drilldown]").waitFor();
  };
  const chipTab = (name) => ePanel().getByRole("tablist", { name: / collections$/ }).getByRole("tab", { name, exact: true });

  // B11-1. Landing: 13 tiles, Animations top-level (nothing nested in Graphics); with no selection it opens on Page Combos; idle tiles never animate.
  await openElementsTab();
  await elementsHome();
  const tiles11 = await ePanel().getByRole("region", { name: "Browse categories" }).locator("[data-category]").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")).join(","));
  await openTop("Graphics");
  const nestedInGraphics = await ePanel().locator("[data-nested]").count();
  await page.keyboard.press("Escape");
  await openTop("Animations");
  await bWait(async () => (await ePanel().locator("[data-anim-tile]").count()) >= 16, 10000);
  const a1 = {
    parent: await ePanel().locator('[data-drilldown="animations"]').getAttribute("data-parent"),
    combosSelected: await chipTab("Page Combos").getAttribute("aria-selected"),
    combos: await ePanel().locator('[data-anim-tile^="combo:"]').count(),
    // Idle = looping previews (CSS animations / WAAPI), not the finite CSS transitions of the drawer opening: measured once settled.
    idleAnims: await page.waitForTimeout(600).then(() => ePanel().evaluate((n) => n.getAnimations({ subtree: true }).filter((a) => a.playState === "running" && !(a instanceof CSSTransition)).length)),
    idleKinds: await ePanel().evaluate((n) => [...new Set(n.getAnimations({ subtree: true }).filter((a) => a.playState === "running").map((a) => `${a.constructor.name}:${a.transitionProperty ?? a.animationName ?? a.id ?? ""}`))].join(",")),
  };
  await ePanel().locator('[data-anim-tile^="combo:"]').first().hover();
  await page.waitForTimeout(150);
  a1.hoverAnims = await ePanel().evaluate((n) => n.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(100);
  a1.afterLeave = await ePanel().evaluate((n) => n.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length);
  await chipTab("Transitions").click();
  a1.transitions = await ePanel().locator('[data-anim-tile^="transition:"]').count();
  await chipTab("All").click();
  a1.sections = await ePanel().locator("[data-anim-section]").count();
  check("B11-1 Elements: 13 top-level tiles, Animations top-level (no nested card in Graphics), opens on Page Combos (16), 17 transitions, 8 sections; previews only on hover",
    tiles11 === "Shapes,Graphics,Photos,Videos,Audio,3D,Animations,Tables,Sheets,Forms,Charts,Frames,Grids" && nestedInGraphics === 0 && a1.parent === null && a1.combosSelected === "true" && a1.combos >= 16 && a1.idleAnims === 0 && a1.hoverAnims >= 1 && a1.afterLeave === 0 && a1.transitions === 17 && a1.sections === 8,
    JSON.stringify({ tiles11, nestedInGraphics, a1 }));

  // B11-2. A page combo animates every element + sets a matching transition in ONE undo step.
  await addFromElements("Shapes", "Add Square graphic to the canvas");
  await page.getByRole("button", { name: "Add page" }).click();
  await page.getByRole("button", { name: /^Page 1/ }).click();
  await settle();
  await page.keyboard.press("Escape");
  await openTop("Animations");
  await chipTab("Page Combos").click();
  await ePanel().locator('[data-anim-tile^="combo:"]').nth(2).click();
  await bWait(async () => !!(await pages11())[0].animation, 5000);
  const c2 = (await pages11())[0];
  const c2ok = !!c2.animation && c2.elements.every((e) => e.animation && e.animation.kind !== "none") && !!c2.transition && c2.transition.kind !== "none";
  await page.evaluate(() => document.activeElement?.blur());
  await pressUndo();
  await bWait(async () => !(await pages11())[0].animation, 5000);
  const c2undo = (await pages11())[0];
  check("B11-2 Page combo: every element animated + transition set; ONE undo step removes both", c2ok && !c2undo.animation && (!c2undo.transition || c2undo.transition.kind === "none") && c2undo.elements.length === c2.elements.length,
    JSON.stringify({ anim: c2.animation, t: c2.transition?.kind, after: c2undo.transition?.kind }));

  // B11-3. 3D: 7 procedural packs (lazy), search 200+ → 36 tiles + "Load more (N remaining)", reserved layout (CLS 0); insert = ONE undo step with tint.
  await openTop("3D");
  await bWait(async () => (await ePanel().locator("[data-3d-procedural]").count()) === 7, 15000);
  const d3packs = await ePanel().locator("[data-3d-procedural]").count();
  await ePanel().getByLabel("Search 3d").fill("3d");
  await bWait(async () => (await ePanel().locator("[data-load-more]").count()) === 1, 8000);
  const d3a = { rendered: Number(await ePanel().locator("[data-chunked]").getAttribute("data-rendered")), total: Number(await ePanel().locator("[data-chunked]").getAttribute("data-catalog-grid")) };
  // Layout positions (offsetTop, scroll-independent): Playwright scrolls the button into view before clicking it.
  const layoutTop = () => ePanel().locator("[data-chunked] [data-catalog-item]").first().evaluate((n) => [n.offsetTop, n.offsetHeight, n.parentElement.offsetTop].join(","));
  const firstTop = await layoutTop();
  await ePanel().locator("[data-load-more]").click();
  await page.waitForTimeout(200);
  d3a.after = Number(await ePanel().locator("[data-chunked]").getAttribute("data-rendered"));
  d3a.firstTopStable = (await layoutTop()) === firstTop;
  const n3 = await count();
  await ePanel().locator("[data-3d-svg]").first().click();
  await bWait(async () => (await count()) === n3 + 1, 8000);
  const d3el = (await pages11())[0].elements.at(-1);
  const tintGroup = await page.getByRole("group", { name: "3D tint" }).count();
  await page.keyboard.press("Escape");
  await pressUndo();
  await bWait(async () => (await count()) === n3, 5000);
  check("B11-3 3D: 7 procedural packs, search → 36 tiles + Load more (+36, nothing above moves), insert sanitized SVG with 3D tint, ONE undo step",
    d3packs === 7 && d3a.total >= 200 && d3a.rendered === 36 && d3a.after === 72 && d3a.firstTopStable && d3el?.type === "svg" && d3el.material3d === true && !/<script|on\w+=/i.test(d3el.markup) && tintGroup === 1 && (await count()) === n3,
    JSON.stringify({ d3packs, d3a, type: d3el?.type, tintGroup }));
  await ePanel().getByLabel("Search 3d").fill("");

  // B11-4. Charts: legacy library stays (24 types); KPI & Infographic chip lists the new presets; ₹ number format.
  await openTop("Charts");
  await chipTab("KPI & Infographic").click();
  await bWait(async () => (await ePanel().locator('[data-catalog-item^="chart:b11-"]').count()) >= 8, 10000);
  const k4 = await ePanel().locator('[data-catalog-item^="chart:b11-"]').count();
  const nc = await count();
  await ePanel().locator('[data-catalog-item="chart:b11-kpi:classic"] button').first().click();
  await bWait(async () => (await count()) === nc + 1, 8000);
  const ch4 = (await pages11())[0].elements.at(-1);
  check("B11-4 Charts: KPI & Infographic chip lists the Batch 11 presets (lazy) and inserts a KPI chart in ONE step", k4 >= 8 && ch4?.type === "chart" && ch4.chartType === "kpi", JSON.stringify({ k4, type: ch4?.chartType }));
  await page.keyboard.press("Escape");
  await chipTab("All").click();

  // B11-5. Frames: 7 chip sections + the nested Mockups card (8th chip); Letters A–Z insert as custom frames with stored geometry.
  await openTop("Frames");
  await bWait(async () => (await ePanel().locator("[data-pack-section]").count()) === 7, 10000);
  const f5sections = await ePanel().locator("[data-pack-section]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-pack-section")).join(","));
  const f5mockNested = await ePanel().locator('[data-nested="mockups"]').count();
  await chipTab("Letters A–Z").click();
  await bWait(async () => (await ePanel().locator("[data-frame-tile]").count()) === 26, 8000);
  const f5letters = await ePanel().locator("[data-frame-tile]").count();
  const nf = await count();
  await ePanel().locator("[data-frame-tile]").first().click();
  await bWait(async () => (await count()) === nf + 1, 8000);
  const fr5 = (await pages11())[0].elements.at(-1);
  await page.keyboard.press("Escape");
  await chipTab("Numbers 0–9").click();
  await bWait(async () => (await ePanel().locator("[data-frame-tile]").count()) === 10, 8000);
  const f5numbers = await ePanel().locator("[data-frame-tile]").count();
  await chipTab("Mockups").click();
  await bWait(async () => (await ePanel().locator('[data-frame-chip="mockups"]').count()) >= 20, 8000);
  const f5mock = await ePanel().locator('[data-frame-chip="mockups"]').count();
  await chipTab("All").click();
  check("B11-5 Frames: 7 chip sections + nested Mockups (8th chip), Letters 26 / Numbers 10 / Mockups 20+; letter inserts a custom frame with its path",
    f5sections === "basic,badges,organic,ornate,film,letters,numbers" && f5mockNested === 1 && f5letters === 26 && f5numbers === 10 && f5mock >= 20 && fr5?.type === "frame" && fr5.mask === "custom" && /^M/.test(fr5.framePath ?? ""),
    JSON.stringify({ f5sections, f5mockNested, f5letters, f5numbers, f5mock, mask: fr5?.mask }));

  // B11-6. Grids: 6 chip sections; a Batch 11 layout inserts; Spacing popover has padding + gap colour.
  await openTop("Grids");
  await bWait(async () => (await ePanel().locator("[data-pack-section]").count()) === 6, 10000);
  const g6s = await ePanel().locator("[data-pack-section]").count();
  await chipTab("Editorial").click();
  await bWait(async () => (await ePanel().locator("[data-catalog-item^='grid:b11-']").count()) >= 6, 8000);
  const ng = await count();
  await ePanel().locator("[data-catalog-item^='grid:b11-'] button").first().click();
  await bWait(async () => (await count()) === ng + 1, 8000);
  const g6el = (await pages11())[0].elements.at(-1);
  await chipTab("All").click();
  check("B11-6 Grids: 6 chip sections; an editorial Batch 11 layout inserts as a grid", g6s === 6 && g6el?.type === "grid" && /^b11-/.test(g6el.layout), JSON.stringify({ g6s, layout: g6el?.layout }));
  await page.keyboard.press("Escape");

  await takeCsp11();
  check("B11-7 0 CSP violations across Animations / 3D / Charts / Frames / Grids (lazy chunks, no eval)", csp11.length === 0, csp11.slice(0, 4).join(" | "));
  await page.screenshot({ path: join(OUT, "batch11-elements.png") });
}

// ================= Batch 14 (B14-FIX-BG-REMOVER-WASM-CSP): the REAL BG Remover under the production CSP =================
// Own context: no BG Remover mock and no staticimgly block, so ONNX Runtime + the ISNet model really load
// (88 MB model download on a cold cache). Proves the same-origin /ort/ runtime needs no blob: script / eval.
{
  const ctx14 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  activeDrive.addToken(FAKE_TOKEN); // R16 revoked it on purpose; a new browser signs in with a fresh grant
  await routeDrive(ctx14);
  await configureFakeGoogle(ctx14);
  await ctx14.addInitScript(() => {
    window.__csp14 = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp14.push(`${e.violatedDirective} ${e.blockedURI} @ ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`));
  });
  const p14 = await ctx14.newPage();
  const err14 = [];
  // B14-4 injects one model-listing failure on purpose; the browser logs that load.
  const injected14 = (m) => /Failed to load resource/.test(m.text()) && /staticimgly\.com\/.*resources\.json/.test(m.location()?.url ?? "");
  p14.on("console", (m) => m.type() === "error" && !injected14(m) && err14.push(m.text()));
  p14.on("pageerror", (e) => err14.push(String(e)));
  const ortReq = [];
  p14.on("request", (r) => /\/ort\/ort-wasm-simd-threaded\.(mjs|wasm)$/.test(r.url()) && ortReq.push(new URL(r.url()).pathname));
  const bWait14 = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn().catch(() => false)) return true;
      await p14.waitForTimeout(150);
    }
    return false;
  };
  await gotoSignedIn(p14, `${BASE}/?view=editor`);
  await p14.waitForLoadState("networkidle");
  await p14.keyboard.press("Escape");
  // An opaque photo-like fixture: shaded background, red disc + stem as the subject.
  const photo14 = join(OUT, "b14-photo.png");
  writeFileSync(photo14, Buffer.from(await p14.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 480;
    const x = c.getContext("2d");
    for (let y = 0; y < 480; y++) {
      x.fillStyle = `rgb(${60 + (y >> 4)},${100 + (y >> 4)},${150 + (y >> 5)})`;
      x.fillRect(0, y, 640, 1);
    }
    x.fillStyle = "#d62828";
    x.beginPath();
    x.ellipse(320, 240, 100, 120, 0, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = "#784620";
    x.fillRect(290, 330, 60, 130);
    return c.toDataURL("image/png").split(",")[1];
  }), "base64"));
  const tb14 = () => p14.getByRole("toolbar", { name: "Selection toolbar" });
  const els14 = () => p14.locator("[data-element-id]");
  const upload14 = async () => {
    const t = p14.getByRole("tab", { name: "Uploads" });
    if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
    await p14.locator('input[type="file"]').setInputFiles(photo14);
    await p14.getByRole("button", { name: /b14-photo\.png/ }).first().click();
  };
  const srcOf14 = (id) => p14.locator(`[data-element-id="${id}"] img`).first().getAttribute("src");
  const boxOf14 = (id) =>
    p14.evaluate((id) => {
      const e = document.querySelector(`[data-element-id="${id}"]`);
      const pg = e?.closest("[data-page-id]");
      if (!e || !pg) return null;
      const pr = pg.getBoundingClientRect();
      const er = e.getBoundingClientRect();
      const k = pr.width / pg.offsetWidth;
      return [(er.left - pr.left) / k, (er.top - pr.top) / k, er.width / k, er.height / k].map((v) => Math.round(v * 10) / 10);
    }, id);
  const same14 = (a, b, tol = 0.6) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const alphaAt14 = (src) =>
    p14.evaluate(async (src) => {
      const bmp = await createImageBitmap(await (await fetch(src)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext("2d");
      x.drawImage(bmp, 0, 0);
      const a = (fx, fy) => x.getImageData(Math.floor(fx * bmp.width), Math.floor(fy * bmp.height), 1, 1).data[3];
      return { w: bmp.width, h: bmp.height, corners: [a(0.02, 0.02), a(0.98, 0.02), a(0.02, 0.98), a(0.98, 0.98)], centre: a(0.5, 0.5) };
    }, src);

  // B14-1. Real cut-out: session starts (no "no available backend"), transparent corners, opaque subject,
  // the image is untouched while busy, same frame, ONE undo step.
  await upload14();
  const ph14 = els14().last();
  const id14 = await ph14.getAttribute("data-element-id");
  await bWait14(async () => (await srcOf14(id14))?.startsWith("data:image/"), 15000);
  const orig14 = await srcOf14(id14);
  const box14 = await boxOf14(id14);
  await tb14().getByRole("button", { name: "BG Remover", exact: true }).click();
  const busySeen = await bWait14(async () => (await tb14().locator('[data-bg-remover="busy"]').count()) === 1, 10000);
  const untouchedWhileBusy = (await srcOf14(id14)) === orig14;
  const t14 = Date.now();
  const done14 = await Promise.race([
    tb14().getByRole("button", { name: "Restore original", exact: true }).waitFor({ timeout: 300000 }).then(() => "cutout"),
    tb14().locator('[data-bg-remover-pop="error"]').waitFor({ timeout: 300000 }).then(async () => "error: " + (await tb14().locator('[data-bg-remover-pop="error"]').innerText())),
  ]).catch((e) => "timeout: " + String(e).slice(0, 80));
  const secs14 = Math.round((Date.now() - t14) / 1000);
  const cut14 = await srcOf14(id14);
  const a14 = done14 === "cutout" ? await alphaAt14(cut14) : null;
  const cutBox14 = await boxOf14(id14);
  await p14.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await p14.keyboard.press("Control+z");
  const undone14 = await bWait14(async () => (await srcOf14(id14)) === orig14, 5000);
  check(
    "B14-1 REAL BG Remover under production CSP: ONNX session starts (same-origin /ort/ glue + wasm), PNG cut-out with transparent corners and opaque subject, image untouched while busy, same frame, ONE undo step",
    done14 === "cutout" && busySeen && untouchedWhileBusy && cut14?.startsWith("data:image/png") && a14?.corners.every((v) => v === 0) && a14.centre >= 250 && same14(cutBox14, box14) && undone14 &&
      ortReq.includes("/ort/ort-wasm-simd-threaded.mjs") && ortReq.includes("/ort/ort-wasm-simd-threaded.wasm"),
    JSON.stringify({ done14: done14.slice(0, 160), secs14, busySeen, untouchedWhileBusy, a14, box14, cutBox14, undone14, ortReq: [...new Set(ortReq)] }),
  );

  // B14-2. Auto Focus on the real mask (seeded by B14-1, so the model does not run again): Subject mode, Apply, ONE undo step.
  const region14 = () => p14.getByRole("region", { name: "Edit image", exact: true });
  const openTools14 = async () => {
    await ph14.click({ force: true });
    if (!(await region14().count())) await tb14().getByRole("button", { name: "Edit", exact: true }).click();
    await region14().waitFor();
    if (await region14().getByRole("button", { name: "Go back" }).count()) await region14().getByRole("button", { name: "Go back" }).first().click();
  };
  const tile14 = (name) => region14().locator(`[data-tool-tile="${name}"]`);
  await openTools14();
  await tile14("Auto Focus").click();
  const af14 = region14().locator("[data-tool-view='autofocus']");
  await af14.waitFor();
  const afApply14 = af14.getByRole("button", { name: "Apply", exact: true });
  await bWait14(() => afApply14.isEnabled(), 60000);
  const afSubject14 = (await af14.getByRole("radio", { name: "Subject" }).getAttribute("aria-checked")) === "true" && (await af14.locator("[data-autofocus-fallback]").count()) === 0;
  await afApply14.click();
  const afChanged14 = await bWait14(async () => (await srcOf14(id14)) !== orig14, 60000);
  const afBox14 = await boxOf14(id14);
  await p14.keyboard.press("Escape");
  await ph14.click({ force: true });
  await p14.keyboard.press("Control+z");
  const afUndone14 = await bWait14(async () => (await srcOf14(id14)) === orig14, 5000);
  check("B14-2 Auto Focus on the REAL subject mask: Subject mode (no fallback), Apply changes pixels only (same frame), ONE undo step", afSubject14 && afChanged14 && same14(afBox14, box14) && afUndone14, JSON.stringify({ afSubject14, afChanged14, afBox14, afUndone14 }));

  // B14-3. Magic Grab on the real mask (Batch 29: tight-cropped subject at its exact place), background patched, ONE undo step.
  await openTools14();
  await tile14("Magic Grab").click();
  const n14 = await els14().count();
  await region14().getByRole("button", { name: "Grab subject" }).click();
  const grabbed14 = await bWait14(async () => (await els14().count()) === n14 + 1, 60000);
  const subj14 = grabbed14 ? await els14().nth(n14).getAttribute("data-element-id") : null;
  const subjBox14 = subj14 ? await boxOf14(subj14) : null;
  const subjAlpha14 = subj14 ? await alphaAt14(await srcOf14(subj14)) : null;
  const patched14 = (await srcOf14(id14)) !== orig14;
  // Tight crop: inside the photo's frame, smaller than it, and its page size = its pixel size × the photo's page scale.
  const nat14 = await p14.locator(`[data-element-id="${id14}"] img`).first().evaluate((n) => [n.naturalWidth, n.naturalHeight]);
  const k14 = box14[2] / nat14[0];
  const tight14 =
    !!subjBox14 && !!subjAlpha14 && subjBox14[2] < box14[2] && subjBox14[0] >= box14[0] - 1 && subjBox14[0] + subjBox14[2] <= box14[0] + box14[2] + 1 && subjBox14[1] >= box14[1] - 1 && subjBox14[1] + subjBox14[3] <= box14[1] + box14[3] + 1 &&
    Math.abs(subjBox14[2] - subjAlpha14.w * k14) <= 1.5 && Math.abs(subjBox14[3] - subjAlpha14.h * k14) <= 1.5;
  await p14.keyboard.press("Escape");
  await p14.keyboard.press("Control+z");
  const grabUndone14 = await bWait14(async () => (await els14().count()) === n14 && (await srcOf14(id14)) === orig14, 5000);
  check(
    "B14-3 Magic Grab on the REAL subject mask: one tight-cropped subject layer (transparent corners, opaque centre) at its exact place inside the photo (page size = pixel size × scale), background patched, ONE undo step restores",
    grabbed14 && subj14 !== id14 && tight14 && subjAlpha14?.corners.every((v) => v === 0) && subjAlpha14?.centre === 255 && patched14 && grabUndone14,
    JSON.stringify({ grabbed14, subjBox14, box14, nat14, subjAlpha14, patched14, grabUndone14 }),
  );

  // B14-4. Busy and error states never widen the toolbar: identical box idle / busy / error, one row at 1280 and 1440 px;
  // the full error text + Retry sit in a popover. Induced on a fresh page with the model listing failing.
  const p14b = await ctx14.newPage();
  p14b.on("console", (m) => m.type() === "error" && !injected14(m) && err14.push(m.text()));
  p14b.on("pageerror", (e) => err14.push(String(e)));
  let release14 = () => {};
  const gate14 = new Promise((r) => (release14 = r));
  await p14b.route(/staticimgly\.com\/.*resources\.json/, async (route) => {
    await gate14; // hold the "loading" state until the busy box is measured
    await route.fulfill({ status: 503, body: "" });
  });
  await gotoSignedIn(p14b, `${BASE}/?view=editor`);
  await p14b.waitForLoadState("networkidle");
  await p14b.keyboard.press("Escape");
  {
    const t = p14b.getByRole("tab", { name: "Uploads" });
    if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
    await p14b.locator('input[type="file"]').setInputFiles(photo14);
    await p14b.getByRole("button", { name: /b14-photo\.png/ }).first().click();
  }
  const tbB = () => p14b.getByRole("toolbar", { name: "Selection toolbar" });
  const rowsOf = async () => {
    const tb = await tbB().boundingBox();
    const b = await tbB().locator("button").first().boundingBox();
    return tb && b ? Math.round(tb.height / (b.height + 4)) : -1;
  };
  const boxes = {};
  for (const w of [1280, 1440]) {
    await p14b.setViewportSize({ width: w, height: 900 });
    await p14b.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    boxes[w] = { idle: await tbB().boundingBox(), idleRows: await rowsOf() };
  }
  await tbB().getByRole("button", { name: "BG Remover", exact: true }).click();
  await tbB().locator('[data-bg-remover-pop="busy"]').waitFor({ timeout: 30000 });
  for (const w of [1440, 1280]) {
    await p14b.setViewportSize({ width: w, height: 900 });
    await p14b.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    boxes[w].busy = await tbB().boundingBox();
    boxes[w].busyRows = await rowsOf();
  }
  release14();
  const pop14 = tbB().locator('[data-bg-remover-pop="error"]');
  await pop14.waitFor({ timeout: 30000 });
  const errText14 = await pop14.innerText();
  const retry14 = (await pop14.getByRole("button", { name: "Retry", exact: true }).count()) === 1;
  for (const w of [1280, 1440]) {
    await p14b.setViewportSize({ width: w, height: 900 });
    await p14b.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    boxes[w].error = await tbB().boundingBox();
    boxes[w].errorRows = await rowsOf();
  }
  const sameRect = (a, b) => !!a && !!b && ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 0.5);
  const stable14 = [1280, 1440].every((w) => boxes[w].idleRows === 1 && boxes[w].busyRows === 1 && boxes[w].errorRows === 1 && sameRect(boxes[w].idle, boxes[w].busy) && sameRect(boxes[w].idle, boxes[w].error));
  check(
    "B14-4 BG Remover busy / error never move the toolbar: same box idle = busy = error, one row at 1280 and 1440 px; full offline message + Retry in a popover",
    stable14 && /Couldn't download the background-removal model\. Check your connection and try again\./.test(errText14) && retry14,
    JSON.stringify({ boxes, errText14: errText14.slice(0, 140), retry14 }),
  );
  const cspB14 = await p14b.evaluate(() => window.__csp14?.slice() ?? []).catch(() => ["(page gone)"]);
  await p14b.close();

  // B14-5. Console / CSP across the real run (both pages).
  const csp14 = [...(await p14.evaluate(() => window.__csp14?.slice() ?? []).catch(() => ["(page gone)"])), ...cspB14];
  check("B14-5 0 CSP violations and 0 console errors across the real BG Remover, Auto Focus and Magic Grab (no 'unsafe-eval', no blob: script)", csp14.length === 0 && err14.length === 0, [...csp14, ...err14].slice(0, 4).join(" | "));
  await ctx14.close();
}

// ================= Batch 15 (B15-STUDIO-TEMPLATES-84): studio library, 8 categories, formats, stars, Load more, multi-page decks, Brand Kit style, 1:1 exports =================
{
  const tpl = page.getByRole("tabpanel", { name: "Templates" });
  const w15 = async (fn, ms = 10000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn().catch(() => false)) return true;
      await page.waitForTimeout(120);
    }
    return false;
  };
  const csp15 = [];
  const takeCsp15 = async () => csp15.push(...(await page.evaluate(() => window.__csp?.splice(0) ?? []).catch(() => [])));
  await takeCsp15();
  csp15.length = 0;
  const openT = async () => {
    const t = page.getByRole("tab", { name: "Templates" });
    if ((await t.getAttribute("aria-selected")) !== "true" || !(await tpl.count())) await t.click();
    await tpl.waitFor();
    for (let i = 0; i < 3 && (await tpl.getByRole("button", { name: /^(Go back|Back to Templates)$/ }).count()); i++) await tpl.getByRole("button", { name: /^(Go back|Back to Templates)$/ }).first().click();
  };
  const undo15 = async () => {
    await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
    await pressUndo();
  };
  // Layout position independent of scrolling: top inside the scroll container's content.
  const layoutBox = (loc) => loc.evaluate((n) => {
    let sc = n.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const r = n.getBoundingClientRect();
    const top = r.top - (sc ? sc.getBoundingClientRect().top - sc.scrollTop : 0);
    return { x: Math.round(r.left), top: Math.round(top), width: r.width, height: r.height };
  });
  const geo = (d) => d.pages.map((pg) => pg.elements.map((e) => [e.type, Math.round(e.x), Math.round(e.y), Math.round(e.width), Math.round(e.height)].join(":")).join("|"));
  const colours = (d) => new Set((JSON.stringify(d.pages).match(/#[0-9a-f]{6}\b/gi) ?? []).map((c) => c.toLowerCase()));
  page.once("dialog", (d) => d.accept().catch(() => {}));
  await page.getByRole("menuitem", { name: "File" }).click();
  // Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
  await page.getByRole("menuitem", { name: "Create new design" }).hover();
  await page.getByRole("menuitem", { name: /^Presentation/ }).click();
  await w15(async () => (await count()) === 0, 8000);
  await openT();
  const cats = page.getByRole("group", { name: "Template categories" });

  // B15-1. Chips + 8 category shelves with counts; See all = full grid.
  const CATS = ["Events & Wedding", "Presentations", "Social Media", "Business", "Posters & Flyers", "Invitations & Cards", "Menus & Forms", "Infographics"];
  await w15(async () => (await tpl.locator("[data-template-shelf]").count()) >= 8);
  const shelves15 = await tpl.locator("[data-template-shelf]").evaluateAll((ns) => ns.map((n) => n.getAttribute("data-template-shelf")));
  const chipNames = await cats.getByRole("button").allInnerTexts();
  const fmtNames = await tpl.getByRole("group", { name: "Template formats" }).getByRole("button").allInnerTexts();
  const shelfCount = async (s) => tpl.locator(`[data-template-shelf="${s}"] [data-template-card]`).count();
  const counts15 = {};
  for (const s of CATS) counts15[s] = await shelfCount(s);
  const MIN = { "Events & Wedding": 14, Presentations: 12, "Social Media": 14, Business: 12, "Posters & Flyers": 12, "Invitations & Cards": 8, "Menus & Forms": 6, Infographics: 6 };
  const total15 = Object.values(counts15).reduce((a, b) => a + b, 0);
  check("B15-1 Templates: chips All + 8 categories + Brand / Saved + Starred, format chips, 8 shelves with See all; 84+ templates (each category at its minimum)",
    CATS.every((c) => chipNames.includes(c) && shelves15.includes(c) && counts15[c] >= MIN[c]) && chipNames.includes("Starred") && chipNames.includes("Brand / Saved") && ["All sizes", "16:9 Deck", "1:1 Post", "9:16 Story", "A4 / Print", "Multi-page"].every((f) => fmtNames.includes(f)) && total15 >= 84 + T7.manifest.templates.length,
    JSON.stringify({ counts15, total15, chipNames, fmtNames }));

  // B15-2. Search across title / tags / size; studio thumbnails render real pages once visible.
  const search = tpl.getByRole("searchbox", { name: "Search templates" });
  const hits = {};
  for (const q of ["wedding", "gst", "pitch", "1080", "resume", "form", "diwali"]) {
    await search.fill(q);
    await w15(async () => (await tpl.getByRole("button", { name: /^Open template / }).count()) > 0, 3000);
    hits[q] = await tpl.getByRole("button", { name: /^Open template / }).count();
  }
  await search.fill("gst");
  const gst = (await tpl.getByRole("button", { name: "Open template GST Tax Invoice", exact: true }).count()) === 1;
  const thumbOk = await w15(async () => (await tpl.locator("[data-template-card] [data-thumb-ready]").count()) > 0, 10000);
  await search.fill("");
  check("B15-2 search covers title, tags, size and format (wedding / gst / pitch / 1080 / resume / form / diwali); GST Tax Invoice found; studio thumbnails render",
    Object.values(hits).every((n) => n > 0) && gst && thumbOk, JSON.stringify({ hits, gst, thumbOk }));

  // B15-3. Format chip (Multi-page) + chunked grid: 24 cards, "Load more (N remaining)", nothing above moves (CLS 0).
  await tpl.getByRole("group", { name: "Template formats" }).getByRole("button", { name: "Multi-page", exact: true }).click();
  const grid = tpl.locator("[data-template-grid]").last();
  await grid.waitFor({ timeout: 8000 });
  const nMp = Number(await grid.getAttribute("data-template-grid"));
  const shown0 = Number(await grid.getAttribute("data-template-shown"));
  const more = tpl.getByRole("button", { name: /^Load more \(\d+ remaining\)$/ });
  const moreText = (await more.count()) ? await more.innerText() : "";
  const firstBox0 = await layoutBox(grid.locator("[data-template-card]").first());
  const badges = await grid.locator("[data-template-card]").evaluateAll((ns) => ns.slice(0, 24).map((n) => n.innerText));
  if (await more.count()) await more.click();
  await settle();
  const shown1 = Number(await grid.getAttribute("data-template-shown"));
  const firstBox1 = await layoutBox(grid.locator("[data-template-card]").first());
  await tpl.getByRole("group", { name: "Template formats" }).getByRole("button", { name: "All sizes", exact: true }).click();
  check("B15-3 Multi-page filter: first 24 cards + 'Load more (N remaining)'; Load more appends the rest without moving cards above (CLS 0)",
    nMp > 24 && shown0 === 24 && moreText === `Load more (${nMp - 24} remaining)` && shown1 === nMp && (await more.count()) === 0 && !!firstBox0 && JSON.stringify(firstBox0) === JSON.stringify(firstBox1) && badges.every((b) => /\d+ pages/.test(b)),
    JSON.stringify({ nMp, shown0, shown1, moreText, firstBox0, firstBox1 }));

  // B15-4. Multi-page detail: ← Templates, dims, page badge, palette, Brand Kit toggle; Apply all / Add as new pages / one page = 1 undo step each.
  await tpl.getByRole("button", { name: "See all Presentations", exact: true }).click();
  await tpl.getByRole("button", { name: "Open template Startup Investor Pitch Deck", exact: true }).click();
  const det = tpl.locator("[data-template-detail]");
  await det.waitFor();
  const applyAll = tpl.getByRole("button", { name: "Apply all 6 pages", exact: true });
  await w15(async () => !(await applyAll.isDisabled()));
  const detText = await det.innerText();
  const pageBtns = await tpl.getByRole("button", { name: /^Apply page \d of Startup Investor Pitch Deck$/ }).count();
  const hasBrand = (await tpl.getByRole("checkbox", { name: "Apply Brand Kit style" }).count()) === 1;
  const dots = await det.locator('[aria-label="Colour palette"]').first().locator("span").count();
  await applyAll.click();
  const all6 = await w15(async () => { const d = await savedDoc(); return d.pages.length === 6 && d.size.width === 1920 && d.size.height === 1080; });
  const plain = await savedDoc();
  await undo15();
  const undoAll = await w15(async () => (await savedDoc()).pages.length === 1 && (await count()) === 0);
  await openT();
  await tpl.getByRole("button", { name: "See all Presentations", exact: true }).click();
  await tpl.getByRole("button", { name: "Open template Startup Investor Pitch Deck", exact: true }).click();
  await w15(async () => !(await applyAll.isDisabled()));
  let brandOk = !hasBrand;
  if (hasBrand) {
    await tpl.getByRole("checkbox", { name: "Apply Brand Kit style" }).check();
    await applyAll.click();
    await w15(async () => (await savedDoc()).pages.length === 6);
    const branded = await savedDoc();
    const a = colours(plain);
    const b = colours(branded);
    brandOk = JSON.stringify(geo(plain)) === JSON.stringify(geo(branded)) && [...b].some((c) => !a.has(c));
    await undo15();
    brandOk = brandOk && (await w15(async () => (await savedDoc()).pages.length === 1 && (await count()) === 0));
    await openT();
    await tpl.getByRole("button", { name: "See all Presentations", exact: true }).click();
    await tpl.getByRole("button", { name: "Open template Startup Investor Pitch Deck", exact: true }).click();
    await w15(async () => !(await applyAll.isDisabled()));
    await tpl.getByRole("checkbox", { name: "Apply Brand Kit style" }).uncheck();
  }
  await tpl.getByRole("button", { name: "Apply page 3 of Startup Investor Pitch Deck", exact: true }).click();
  const one3 = await w15(async () => (await savedDoc()).pages.length === 1 && (await count()) > 0);
  await tpl.getByRole("button", { name: "Add as new pages", exact: true }).click();
  const added = await w15(async () => (await savedDoc()).pages.length === 7);
  await undo15();
  const undoAdd = await w15(async () => (await savedDoc()).pages.length === 1);
  check("B15-4 multi-page deck: ← Templates, 1920 × 1080 · 6 pages, palette dots, 6 page thumbs; Apply all 6 pages (adopts 16:9) / Brand Kit style (same geometry, kit colours) / one page / Add as new pages — each 1 undo step",
    /Templates/.test(detText) && /1920 × 1080 px · 6 pages/.test(detText) && pageBtns === 6 && dots === 5 && all6 && undoAll && brandOk && one3 && added && undoAdd,
    JSON.stringify({ pageBtns, dots, hasBrand, all6, undoAll, brandOk, one3, added, undoAdd }));

  // B15-5. Star / Unstar persisted + Starred chip; single-page Use template = 1 step.
  await openT();
  await search.fill("flash sale");
  const flash = tpl.getByRole("group", { name: "Flash Sale Promo" });
  await flash.hover();
  await tpl.getByRole("button", { name: "Star template Flash Sale Promo", exact: true }).click();
  const pressed = await tpl.getByRole("button", { name: "Unstar template Flash Sale Promo", exact: true }).getAttribute("aria-pressed");
  const stored = await page.evaluate(() => localStorage.getItem("easel:template-stars:v1") ?? "");
  await search.fill("");
  await cats.getByRole("button", { name: "Starred", exact: true }).click();
  const starredCards = await tpl.getByRole("button", { name: /^Open template / }).allInnerTexts().then(() => tpl.getByRole("button", { name: /^Open template / }).count());
  const els0 = await count();
  await flash.hover();
  await tpl.getByRole("button", { name: "Use template Flash Sale Promo", exact: true }).click();
  const used = await w15(async () => (await count()) > els0 || (await savedDoc()).pages.length === 2);
  await undo15();
  const usedUndone = await w15(async () => (await savedDoc()).pages.length === 1 && (await count()) === els0);
  await openT();
  await cats.getByRole("button", { name: "Starred", exact: true }).click();
  await flash.hover();
  await tpl.getByRole("button", { name: "Unstar template Flash Sale Promo", exact: true }).click();
  const unstarred = (await tpl.getByRole("button", { name: /^Open template / }).count()) === 0;
  await cats.getByRole("button", { name: "All", exact: true }).click();
  check("B15-5 Star persists (localStorage) + Starred chip lists it; single-page Use template = 1 undo step; Unstar clears it",
    pressed === "true" && /flash-sale-promo/.test(stored) && starredCards === 1 && used && usedUndone && unstarred, JSON.stringify({ pressed, stored, starredCards, used, usedUndone, unstarred }));

  // B15-6. A4 studio template on a blank design: PNG / JPG / SVG / PDF / PPTX all exactly 1240 × 1754 (computed ₹ values, no formulas).
  page.once("dialog", (d) => d.accept().catch(() => {}));
  await page.getByRole("menuitem", { name: "File" }).click();
  // Batch 34: File › Create new design › Presentation (was "New presentation (1920×1080)").
  await page.getByRole("menuitem", { name: "Create new design" }).hover();
  await page.getByRole("menuitem", { name: /^Presentation/ }).click();
  await w15(async () => (await count()) === 0, 8000);
  await openT();
  await search.fill("gst");
  await tpl.getByRole("group", { name: "GST Tax Invoice" }).hover();
  await tpl.getByRole("button", { name: "Use template GST Tax Invoice", exact: true }).click();
  await w15(async () => { const d = await savedDoc(); return d.size.width === 1240 && d.size.height === 1754 && d.pages[0].elements.length > 5; });
  await search.fill("");
  const size15 = (await savedDoc()).size;
  await page.getByRole("button", { name: "Fit to screen" }).click();
  await settle();
  await page.screenshot({ path: join(OUT, "batch15-gst.png") });
  const dl15 = async (type) => {
    await openDownload(type);
    if (type === "PNG" || type === "JPG") await dlDialog().getByRole("radiogroup", { name: "Size" }).getByRole("radio", { name: /^1×/ }).click();
    const r = await runDownload();
    await page.keyboard.press("Escape");
    return r.bytes;
  };
  const png = await dl15("PNG");
  const pngWH = [(png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19], (png[20] << 24) | (png[21] << 16) | (png[22] << 8) | png[23]];
  const jpg = await dl15("JPG");
  let jpgWH = null;
  for (let i = 2; i < jpg.length - 9; ) {
    if (jpg[i] !== 0xff) { i++; continue; }
    const m = jpg[i + 1];
    if (m >= 0xc0 && m <= 0xc3) { jpgWH = [(jpg[i + 7] << 8) | jpg[i + 8], (jpg[i + 5] << 8) | jpg[i + 6]]; break; }
    i += 2 + ((jpg[i + 2] << 8) | jpg[i + 3]);
  }
  const svgT = new TextDecoder().decode(await dl15("SVG"));
  const vb15 = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svgT)?.slice(1).map(Number);
  const pdfMb15 = (await PDFDocument.load(await dl15("PDF"))).getPage(0).getMediaBox();
  const pz15 = await JSZip.loadAsync(await dl15("PPTX"));
  const sld15 = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(await pz15.file("ppt/presentation.xml").async("string")).slice(1).map(Number);
  const slide15 = await pz15.file("ppt/slides/slide1.xml").async("string");
  const W15 = size15.width;
  const H15 = size15.height;
  const exp15 = {
    png: sniff(png) === "png" && pngWH[0] === W15 && pngWH[1] === H15,
    jpg: sniff(jpg) === "jpg" && jpgWH?.[0] === W15 && jpgWH?.[1] === H15,
    svg: vb15?.[0] === W15 && vb15?.[1] === H15 && svgT.includes("₹") && !/=ROUND\(|=SUM\(/.test(svgT) && !/<script/i.test(svgT),
    pdf: pdfMb15.width === W15 * 0.75 && pdfMb15.height === H15 * 0.75,
    pptx: sld15[0] === W15 * 9525 && sld15[1] === H15 * 9525 && slide15.includes("₹") && !/=ROUND\(|=SUM\(/.test(slide15),
  };
  check("B15-6 A4 GST Tax Invoice adopts 1240 × 1754 on a blank design; PNG / JPG 1× px, SVG viewBox, PDF MediaBox (× 0.75 pt), PPTX sldSz all 1:1 with computed ₹ values (no formulas)",
    W15 === 1240 && H15 === 1754 && Object.values(exp15).every(Boolean), JSON.stringify({ size15, exp15, pngWH, jpgWH, vb15, pdfMb15, sld15 }));

  await takeCsp15();
  check("B15-7 0 CSP violations across the studio library (lazy chunks, data: SVG art, 3D, charts, sheets, forms, exports)", csp15.length === 0, csp15.slice(0, 4).join(" | "));
}

// ================= Batch 17 (B17-STRICT-AUTH-GIS-REDTEAM-HARDENING): strict sign-in gate, GIS popup on the click's tick, offline =================
// Own context, signed out, Google routed to the fake (the fake GIS records the click's user activation in real Chrome).
{
  const c17 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  activeDrive.addToken(FAKE_TOKEN); // R16 revoked it on purpose; a new browser signs in with a fresh grant
  await routeDrive(c17);
  await configureFakeGoogle(c17);
  const p17 = await c17.newPage();
  const err17 = [];
  p17.on("pageerror", (e) => err17.push(String(e)));
  p17.on("console", (m) => m.type() === "error" && !(/Failed to load resource/.test(m.text()) && /googleapis\.com/.test(m.location()?.url ?? "")) && err17.push(m.text()));
  await p17.addInitScript(() => {
    window.__csp17 = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp17.push(`${e.violatedDirective} ${e.blockedURI}`));
  });

  // B17-1. Unauthenticated / : the server HTML is a neutral shell; the browser lands on /login?next=… and never renders the editor.
  const html17 = await (await p17.request.get(`${BASE}/?view=editor`)).text();
  const ssrShell = html17.includes("data-auth-gate") && !/Design title|data-element-id|id="canvas"/.test(html17);
  const seenEditor = [];
  p17.on("framenavigated", async (f) => f === p17.mainFrame() && seenEditor.push(await p17.locator("#canvas").count().catch(() => 0)));
  await p17.goto(`${BASE}/?view=editor`);
  await p17.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
  await p17.getByRole("button", { name: "Sign in with Google" }).waitFor();
  check("B17-1 unauthenticated /?view=editor: neutral SSR shell, router.replace to /login?next=%2F%3Fview%3Deditor, editor never rendered",
    ssrShell && new URL(p17.url()).search === "?next=%2F%3Fview%3Deditor" && (await p17.locator("#canvas, [data-element-id]").count()) === 0 && seenEditor.every((n) => n === 0), p17.url());
  for (const q of ["/?offline=1", "/?guest=1&view=editor"]) {
    await p17.goto(BASE + q);
    await p17.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
  }
  check("B17-2 no bypass: ?offline=1 / ?guest=1 still land on /login", (await p17.locator("#canvas").count()) === 0 && new URL(p17.url()).pathname === "/login");
  await p17.goto(`${BASE}/?view=editor`);
  await p17.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });

  // B17-3. /login: the Kanvas logo (no purple E badge), no offline button.
  const logo = p17.locator("img[data-login-logo]");
  await logo.waitFor();
  const logoOk = await logo.evaluate((n) => n.complete && n.naturalWidth > 0 && n.getAttribute("src") === "/brand/kanvas-logo.png");
  check("B17-3 /login shows /brand/kanvas-logo.png (no 'E' badge) and no offline / guest button",
    logoOk && (await p17.locator("main span", { hasText: /^E$/ }).count()) === 0 && (await p17.getByRole("button", { name: /offline|guest|browser only/i }).count()) === 0);

  // B17-4. Offline: exact banner, Sign in disabled until the browser is back online.
  const btn17 = p17.getByRole("button", { name: "Sign in with Google" });
  await p17.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 15000 });
  await c17.setOffline(true);
  await p17.locator("[data-login-offline]").waitFor();
  const banner17 = await p17.locator("[data-login-offline]").innerText();
  const disabledOffline = await btn17.isDisabled();
  await c17.setOffline(false);
  await p17.locator("[data-login-offline]").waitFor({ state: "detached" });
  await p17.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 15000 });
  check("B17-4 offline: exact banner, Sign in disabled; enabled again on the 'online' event",
    banner17.trim() === "You're offline. Connect to the internet and sign in with your @kahanievents.in account to open Kanvas." && disabledOffline && (await btn17.isEnabled()), banner17);

  // B17-5. The click reaches requestAccessToken while the click's user activation is live (a real popup opens),
  // then router.replace(next): same document (SPA), no token anywhere but memory.
  await p17.evaluate(() => {
    window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { probePopup: true });
    window.__spaMarker = "same-document";
  });
  await btn17.click();
  await p17.waitForURL((u) => u.pathname === "/" && u.search === "?view=editor", { timeout: 15000 });
  await p17.getByRole("menuitem", { name: "Google account: Test User" }).waitFor({ timeout: 15000 });
  const g17 = await p17.evaluate(() => ({ act: window.__FAKE_GIS__.activation, popup: window.__FAKE_GIS__.popupOpened, spa: window.__spaMarker, scope: null, store: JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie + window.name + location.href }));
  check("B17-5 Sign in: requestAccessToken runs with the click's user activation (popup opens, not blocked); router.replace(next) in the same document",
    g17.act === true && g17.popup === true && g17.spa === "same-document", JSON.stringify({ act: g17.act, popup: g17.popup, spa: g17.spa }));
  check("B17-6 token never in localStorage / sessionStorage / cookies / window.name / URL", !g17.store.includes(FAKE_TOKEN) && !g17.store.includes("renewed-token"));

  // B17-7. Sign out, then Back / Forward never show the editor again; / stays locked.
  await p17.goto(`${BASE}/?view=editor`);
  await signInThroughLogin(p17);
  await p17.getByRole("menuitem", { name: "Google account: Test User" }).click();
  await p17.getByRole("dialog", { name: "Google account" }).getByRole("button", { name: "Sign out" }).click();
  await confirmSignOut(p17);
  await p17.waitForURL(/\/login\?signedOut=1/, { timeout: 15000 });
  const revoked17 = await p17.evaluate(() => window.__FAKE_GIS__?.revoked ?? []);
  const shown = [];
  for (const step of ["back", "forward", "back"]) {
    await (step === "back" ? p17.goBack() : p17.goForward()).catch(() => null);
    await p17.waitForTimeout(700);
    shown.push(await p17.locator("#canvas").count().catch(() => 0));
  }
  await p17.goto(`${BASE}/?view=editor`);
  await p17.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
  check("B17-7 Sign out revokes the token; Back / Forward / reopening / never show the editor", revoked17.length > 0 && shown.every((n) => n === 0) && (await p17.locator("#canvas").count()) === 0, JSON.stringify({ revoked: revoked17.length, shown }));

  // B17-8. Open redirect: hostile ?next= values land on / (after sign-in) or are dropped.
  const bad17 = [];
  for (const n of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)"]) {
    await p17.goto(`${BASE}/login?next=${encodeURIComponent(n)}`);
    await signInThroughLogin(p17);
    const u = new URL(p17.url());
    if (u.host !== new URL(BASE).host || u.pathname !== "/") bad17.push(`${n} -> ${p17.url()}`);
  }
  check("B17-8 open redirect: //host, /\\host, https://host, javascript: next values all land on /", bad17.length === 0, bad17.join(" | "));

  const csp17 = await p17.evaluate(() => window.__csp17 ?? []).catch(() => []);
  check("B17-9 0 console / page errors and 0 CSP violations on the gate, /login, offline and sign-in flows", err17.length === 0 && csp17.length === 0, [...err17, ...csp17].slice(0, 3).join(" | "));
  await c17.close();
}

// ================= Batch 18 (B18-LAPTOP-OAUTH-FALLBACK-3D-LOGIN-RESPONSIVE): same-tab OAuth fallback, 3D /login, small viewports =================
// Google's authorization endpoint is faked locally (harness-auth routeFakeOAuthRedirect): a 302 back to /login#access_token=…&state=….
{
  const err18 = [];
  const csp18 = [];
  const ctx18 = async (o = {}) => {
    const c = await browser.newContext({ viewport: o.viewport ?? { width: 1280, height: 800 } });
    activeDrive.addToken(FAKE_TOKEN);
    await routeDrive(c);
    await configureFakeGoogle(c);
    const log = await routeFakeOAuthRedirect(c, { respond: o.respond });
    await c.addInitScript(() => {
      window.__hist18 = [];
      for (const k of ["pushState", "replaceState"]) {
        const f = history[k].bind(history);
        history[k] = (st, t, u) => (window.__hist18.push(`${k}:${u ?? ""}`), f(st, t, u));
      }
      addEventListener("DOMContentLoaded", () => window.__hist18.push(`dcl:${location.href}`));
      document.addEventListener("securitypolicyviolation", (e) => (window.__csp18 = [...(window.__csp18 ?? []), `${e.violatedDirective} ${e.blockedURI}`]));
    });
    const p = await c.newPage();
    p.on("pageerror", (e) => err18.push(String(e)));
    p.on("console", (m) => m.type() === "error" && !(/Failed to load resource/.test(m.text()) && /googleapis\.com/.test(m.location()?.url ?? "")) && err18.push(m.text()));
    return { c, p, log };
  };
  const done18 = async ({ c, p }) => {
    csp18.push(...(await p.evaluate(() => window.__csp18 ?? []).catch(() => [])));
    await c.close();
  };
  const signInReady = (p) => p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });

  // B18-1. "Sign in in this tab": exact Google URL, only { state, next, ts } stored for the hop.
  const a = await ctx18();
  await a.p.goto(`${BASE}/login?next=${encodeURIComponent("/?view=editor")}`);
  await signInReady(a.p);
  let stored18 = null;
  a.p.on("request", async (r) => r.url().startsWith("https://accounts.google.com/o/oauth2/v2/auth") && (stored18 = await a.p.evaluate(() => sessionStorage.getItem("kanvas:oauth:redirect:v1")).catch(() => "unreadable")));
  await a.p.getByRole("button", { name: /Sign in in this tab/ }).click();
  await a.p.waitForURL((u) => u.pathname === "/", { timeout: 20000 });
  await a.p.locator("#canvas").waitFor({ timeout: 20000 });
  const q18 = a.log[0] ?? {};
  check(
    "B18-1 same-tab sign-in: response_type=token, hd, redirect_uri=/login, Drive scopes, 43-char state; only {state,next,ts} stored (no token)",
    q18.response_type === "token" && q18.hd === "kahanievents.in" && q18.redirect_uri === `${BASE}/login` && /drive\.file/.test(q18.scope ?? "") && /^[\w-]{43}$/.test(q18.state ?? "") && q18.prompt === "select_account" &&
      (stored18 === null || stored18 === "unreadable" || (Object.keys(JSON.parse(stored18)).sort().join() === "next,state,ts" && !/token/i.test(stored18))),
    JSON.stringify({ q18, stored18 }),
  );
  // B18-2. Return: the fragment is gone before DOMContentLoaded and never written back; state is single use; SPA to next.
  const h18 = await a.p.evaluate(() => ({ hist: window.__hist18, ss: sessionStorage.getItem("kanvas:oauth:redirect:v1"), href: location.href }));
  await a.p.goBack();
  await a.p.waitForTimeout(600);
  const back18 = a.p.url();
  check(
    "B18-2 return to /login#access_token: scrubbed by replaceState before DOMContentLoaded, never restored, state consumed, router.replace(next)",
    h18.hist[0] === "replaceState:/login" && /^dcl:.*\/login$/.test(h18.hist[1] ?? "") && !h18.hist.some((x) => /access_token|state=/.test(x)) && h18.ss === null && /\/\?view=editor$/.test(h18.href) && !/access_token/.test(back18),
    JSON.stringify({ ...h18, back18 }),
  );
  await done18(a);

  // B18-3. The GIS popup is refused (popup_failed_to_open): the same-tab sign-in takes over by itself.
  const b = await ctx18();
  await b.p.goto(`${BASE}/login?next=${encodeURIComponent("/?view=editor")}`);
  await signInReady(b.p);
  await b.p.evaluate(() => (window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [] }, { popupBlocked: true })));
  await b.p.getByRole("button", { name: "Sign in with Google" }).click();
  await b.p.waitForURL((u) => u.pathname === "/", { timeout: 20000 }).catch(() => undefined);
  await b.p.locator("#canvas").waitFor({ timeout: 20000 }).catch(() => undefined);
  check("B18-3 popup_failed_to_open → same-tab OAuth redirect → editor (no pop-up needed)", new URL(b.p.url()).pathname === "/" && b.log.length === 1 && (await b.p.locator("#canvas").count()) === 1, b.p.url());
  await done18(b);

  // B18-4. OAuth CSRF: a response with a forged state is refused before any Google API call with it.
  const c = await ctx18({ respond: (q) => new URLSearchParams({ access_token: FAKE_TOKEN, token_type: "Bearer", expires_in: "3599", scope: q.scope, state: "A".repeat(43) }).toString() });
  const apiCalls18 = [];
  c.p.on("request", (r) => /googleapis\.com\/(drive|oauth2\/v3\/userinfo)/.test(r.url()) && apiCalls18.push(r.url()));
  await c.p.goto(`${BASE}/login`);
  await signInReady(c.p);
  await c.p.getByRole("button", { name: /Sign in in this tab/ }).click();
  await c.p.locator("main [role=alert]", { hasText: /couldn.t be verified/ }).waitFor({ timeout: 15000 });
  check("B18-4 forged state (login CSRF) refused: stays on /login, no Drive / userinfo call, URL scrubbed", new URL(c.p.url()).pathname === "/login" && !c.p.url().includes("#") && apiCalls18.length === 0, apiCalls18.join(" | "));
  await done18(c);

  // B18-5. Unverified identity via the redirect: refused and revoked (same checks as the popup).
  activeDrive.setUserInfo({ sub: "1", email: "test.user@kahanievents.in", email_verified: false, hd: "kahanievents.in" });
  const d = await ctx18();
  await d.p.goto(`${BASE}/login`);
  await signInReady(d.p);
  await d.p.getByRole("button", { name: /Sign in in this tab/ }).click();
  await d.p.locator("main [role=alert]", { hasText: "Access denied: Only verified @kahanievents.in company accounts can sign in to Kanvas." }).waitFor({ timeout: 15000 });
  const rev18 = await d.p.evaluate(() => window.__FAKE_GIS__?.revoked ?? []);
  check("B18-5 redirect token with email_verified:false is refused and revoked; /login stays locked", new URL(d.p.url()).pathname === "/login" && rev18.includes(FAKE_TOKEN), JSON.stringify(rev18));
  activeDrive.setUserInfo(null);
  await done18(d);

  // B18-6 / 7. Small viewports: 0 px horizontal overflow on /login and the signed-in editor; drawer mode per breakpoint.
  const vp18 = [];
  for (const [w, h, mode] of [[375, 812, "sheet"], [768, 1024, "overlay"], [1024, 768, "pinned"]]) {
    const e = await ctx18({ viewport: { width: w, height: h } });
    await e.p.goto(`${BASE}/login`);
    await signInReady(e.p);
    const login = await e.p.evaluate(() => {
      const inView = (n) => { const r = n?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= innerWidth && r.width > 0; };
      const btns = [...document.querySelectorAll("button")];
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, gis: inView(btns.find((b) => /Sign in with Google/.test(b.textContent ?? ""))), here: inView(document.querySelector("[data-login-redirect]")) };
    });
    await e.p.goto(`${BASE}/?view=editor`);
    await signInThroughLogin(e.p);
    await e.p.locator("#canvas").waitFor();
    // Open the Elements panel (a fresh profile may already show it: clicking an open tab collapses it).
    if ((await e.p.getByRole("tab", { name: "Elements" }).getAttribute("aria-selected")) !== "true") await e.p.getByRole("tab", { name: "Elements" }).click();
    await e.p.locator("#rail-panel").waitFor();
    const ed = await e.p.evaluate(() => {
      const main = document.querySelector("main#canvas").getBoundingClientRect();
      const panel = document.querySelector("#rail-panel");
      const pos = getComputedStyle(panel).position;
      const page = document.querySelector("[data-page-id]")?.getBoundingClientRect();
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, main: Math.round(main.width), pos, page: page ? Math.round(page.width) : 0, pageIn: !!page && page.left >= 0 && page.right <= innerWidth };
    });
    // Tap outside the floating panel closes it below 1024 px; at 1024 it stays pinned.
    await e.p.mouse.click(Math.round(w * 0.6), Math.round(h * 0.25));
    await e.p.waitForTimeout(300);
    const open = await e.p.locator("#rail-panel").count();
    let share = null;
    if (w === 375) {
      await e.p.getByRole("menuitem", { name: "Share" }).click();
      const dlg = e.p.getByRole("dialog", { name: "Share design" });
      await dlg.waitFor();
      const r = await dlg.boundingBox();
      share = r && r.x >= 0 && r.x + r.width <= w ? "in" : JSON.stringify(r);
      await e.p.keyboard.press("Escape");
    }
    vp18.push({ w, mode, login, ed, open, share });
    await done18(e);
  }
  check(
    "B18-6 /login at 375 / 768 / 1024: 0 px horizontal overflow; Sign in with Google and the same-tab link inside the viewport",
    vp18.every((v) => v.login.sw <= v.login.iw && v.login.gis && v.login.here),
    JSON.stringify(vp18.map((v) => [v.w, v.login])),
  );
  check(
    "B18-7 editor at 375 (bottom sheet) / 768 (overlay) / 1024 (pinned): 0 px overflow, readable page; tap-outside closes floating panels; Share fits 375",
    vp18.every((v) => v.ed.sw <= v.ed.iw && v.ed.page > 200 && v.ed.pageIn) &&
      vp18[0].ed.pos === "fixed" && vp18[0].ed.main === 375 && vp18[0].open === 0 && vp18[0].share === "in" &&
      vp18[1].ed.pos === "absolute" && vp18[1].ed.main > 680 && vp18[1].open === 0 &&
      vp18[2].ed.pos === "relative" && vp18[2].open === 1,
    JSON.stringify(vp18.map((v) => [v.w, v.ed, v.open, v.share])),
  );
  check("B18-8 0 console / page errors and 0 CSP violations across the redirect, CSRF and small-viewport flows", err18.length === 0 && csp18.length === 0, [...err18, ...csp18].slice(0, 3).join(" | "));
}

// ================= Batch 19 (B19-SHARING-END-TO-END-HISTORY-GUARD-SIGNOUT-CONFIRM): /view sharing, Back/Forward lock, sign-out confirmation =================
// The public share proxy's upstream (Google Drive's download endpoint) is the harness preload scripts/fake-share-upstream.mjs
// in the server process: fixtures in KANVAS_FAKE_SHARE_FIXTURES, every upstream request logged to KANVAS_FAKE_SHARE_LOG.
{
  const FX = process.env.KANVAS_FAKE_SHARE_FIXTURES;
  const FXLOG = process.env.KANVAS_FAKE_SHARE_LOG;
  const err19 = [];
  const csp19 = [];
  const MIS = { displayName: "MIS", emailAddress: "mis@kahanievents.in" };
  const drive19 = createFakeDrive({ user: MIS });
  const docJson = (title, pages = 3) => {
    const pg = (i) => ({ id: `b19p${i}`, title: `Page ${i}`, background: i % 2 ? "#1e1b4b" : "#fef3c7", notes: "", elements: [], guides: [] });
    return JSON.stringify({ schemaVersion: 1, id: "doc_b19", title, size: { width: 1920, height: 1080 }, pages: Array.from({ length: pages }, (_, i) => pg(i + 1)), createdAt: "2026-12-26T00:00:00.000Z", updatedAt: "2026-12-26T00:00:00.000Z" });
  };
  const writeFx = (o) => FX && writeFileSync(FX, JSON.stringify(o));
  const upstreamLog = () => (FXLOG ? readFileSync(FXLOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  check("B19-0 harness: the share proxy's Google upstream is faked locally (fake-share-upstream preload)", !!FX && !!FXLOG, "start the server with NODE_OPTIONS=--import=…/scripts/fake-share-upstream.mjs");
  const pubId = "PUBb19_deck_link_0001";
  const ownerOnly = drive19.addForeignFile({ name: "Owner only", content: docJson("Owner only"), shares: [] });
  const asView = drive19.addForeignFile({ name: "Client deck (view)", content: docJson("Client deck (view)"), shares: [{ email: MIS.emailAddress, role: "reader" }] });
  const asEdit = drive19.addForeignFile({ name: "Client deck (edit)", content: docJson("Client deck (edit)"), shares: [{ email: MIS.emailAddress, role: "writer" }] });
  writeFx({ [pubId]: { body: docJson("Public B19 deck") }, [ownerOnly.id]: { private: true }, [asView.id]: { private: true }, [asEdit.id]: { private: true } });

  const ctx19 = async (o = {}) => {
    const c = await browser.newContext({ viewport: o.viewport ?? { width: 1440, height: 900 } });
    await routeFakeGoogle(c, () => drive19);
    await configureFakeGoogle(c, "kahanievents.in");
    const log = await routeFakeOAuthRedirect(c, {
      respond: (q) => new URLSearchParams({ access_token: FAKE_TOKEN + (q.scope.includes("auth/drive.readonly") ? "~ro" : ""), token_type: "Bearer", expires_in: "3599", scope: q.scope, state: q.state ?? "" }).toString(),
    });
    await c.addInitScript(() => {
      window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { scopedTokens: true });
      document.addEventListener("securitypolicyviolation", (e) => (window.__csp19 = [...(window.__csp19 ?? []), `${e.violatedDirective} ${e.blockedURI}`]));
    });
    const p = await c.newPage();
    p.on("pageerror", (e) => err19.push(String(e)));
    p.on("console", (m) => m.type() === "error" && !(/Failed to load resource/.test(m.text()) && /googleapis\.com|\/api\/share\/view/.test(m.location()?.url ?? "")) && err19.push(m.text()));
    return { c, p, log };
  };
  const done19 = async ({ c, p }) => {
    csp19.push(...(await p.evaluate(() => window.__csp19 ?? []).catch(() => [])));
    await c.close();
  };
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  // B19-1. "Anyone with the link": a fresh signed-out tab renders the multi-page design read-only at 375 and 1440 (no sign-in).
  const pub = [];
  for (const width of [375, 1440]) {
    const v = await ctx19({ viewport: { width, height: width === 375 ? 740 : 900 } });
    const res = v.p.waitForResponse((r) => r.url().includes(`/api/share/view?id=${pubId}`), { timeout: 20000 }).catch(() => null);
    await v.p.goto(`${BASE}/view/${pubId}`);
    const r = await res;
    await v.p.getByText(/^Page 1 \/ 3$/).waitFor({ timeout: 20000 });
    await v.p.getByRole("button", { name: "Next page" }).click();
    const page2 = await v.p.getByText(/^Page 2 \/ 3$/).count();
    await v.p.getByRole("button", { name: "Present" }).click();
    const presenting = await v.p.getByRole("dialog", { name: "Presentation" }).count();
    await v.p.keyboard.press("Escape");
    pub.push({ width, status: r?.status(), cc: r?.headers()["cache-control"], nosniff: r?.headers()["x-content-type-options"], page2, presenting, of: await overflow(v.p), gis: await v.p.evaluate(() => window.__FAKE_GIS__?.requests ?? 0), title: await v.p.title() });
    await done19(v);
  }
  check(
    "B19-1 public link: fresh tab, no sign-in → /api/share/view 200 (private, no-store, nosniff) → 3 pages, Next, Present; 0 px overflow at 375 and 1440",
    pub.every((x) => x.status === 200 && x.cc === "private, no-store" && x.nosniff === "nosniff" && x.page2 === 1 && x.presenting === 1 && x.of <= 0 && x.gis === 0 && /Public B19 deck/.test(x.title)),
    JSON.stringify(pub),
  );

  // Batch 22 → Batch 24: Canva-style view-only in the Kanvas studio on the public 3-page link (4 viewports): the editor's
  // purple top bar, light-gray stage with the white page, white bottom bar (Pages, zoom slider, Fit menu, Grid view), page
  // strip from 768 px, no editing tool; Copy link → "Copied!", F → dark cinema Present, Esc back; light sign-in card.
  {
    // A computed colour (Tailwind 4 gives oklch) composited on white, as sRGB luminance 0–255 (canvas does the conversion).
    const lum = (loc) =>
      loc.evaluate((e) => {
        const c = document.createElement("canvas").getContext("2d");
        const st = getComputedStyle(e);
        c.fillStyle = "#fff";
        c.fillRect(0, 0, 1, 1);
        c.fillStyle = st.backgroundColor;
        c.fillRect(0, 0, 1, 1);
        const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
        return Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
      });
    const b22 = [];
    for (const [width, height] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
      const v = await ctx19({ viewport: { width, height } });
      await v.c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
      await v.p.goto(`${BASE}/view/${pubId}`);
      await v.p.getByText(/^Page 1 \/ 3$/).waitFor({ timeout: 20000 });
      const art = await v.p.locator("[data-viewer-artboard]").boundingBox();
      const head = v.p.locator("[data-viewer-header]");
      const r = {
        width,
        wordmark: (await v.p.locator("[data-viewer-wordmark]").innerText()) === "Kanvas",
        bar: (await head.evaluate((e) => getComputedStyle(e).backgroundImage.startsWith("linear-gradient") && e.getBoundingClientRect().height === 56)) && !(await head.evaluate((e) => e.className.includes("kv-view-bar"))),
        stage: await lum(v.p.locator("[data-viewer-stage]")),
        bottom: (await lum(v.p.locator("[data-viewer-bottombar]"))) === 255 && (await v.p.locator("[data-viewer-bottombar]").evaluate((e) => e.getBoundingClientRect().height)) === 44,
        art: !!art && art.width > 120 && art.x >= 0 && art.x + art.width <= width,
        pill: (await v.p.locator("[data-viewer-role]").innerText().catch(() => "")) || (await v.p.locator("[data-viewer-role]").textContent()),
        tools: await v.p.evaluate(() => [...document.querySelectorAll("button,[role=menuitem],[role=tab]")].filter((b) => /^(Elements|Templates|Text|Uploads|Tools|Add page|Undo|Redo|Share)$/.test((b.getAttribute("aria-label") || b.textContent || "").trim())).length + document.querySelectorAll('[role="menubar"],[data-kv-topbar],[data-kv-rail],[contenteditable="true"]').length),
        tiles: width >= 768 ? await v.p.getByRole("list", { name: "Page thumbnails" }).getByRole("button").count() : (await v.p.locator("[data-viewer-filmstrip]").count()) === 0 ? 3 : -1,
      };
      // Zoom: the slider (from 768 px) or the Fit / zoom menu; the select follows the slider.
      if (width >= 768) {
        await v.p.getByRole("slider", { name: "Zoom" }).fill("150");
        r.zoom = (await v.p.getByRole("combobox", { name: "Zoom level" }).inputValue()) === "1.5" && (await v.p.locator("[data-viewer-artboard]").boundingBox()).width > art.width;
      } else {
        await v.p.getByRole("combobox", { name: "Zoom level" }).selectOption("1.5");
        r.zoom = (await v.p.locator("[data-viewer-artboard]").boundingBox()).width > art.width;
      }
      await v.p.getByRole("combobox", { name: "Zoom level" }).selectOption("fit");
      // Grid view: overview → page 2 → closes; Esc closes it too.
      await v.p.getByRole("button", { name: "Grid view", exact: true }).click();
      const gridOpen = await v.p.getByRole("region", { name: "All pages" }).isVisible();
      await v.p.getByRole("button", { name: "Open page 2" }).click();
      const jumped = (await v.p.getByText(/^Page 2 \/ 3$/).count()) === 1 && (await v.p.getByRole("region", { name: "All pages" }).count()) === 0;
      await v.p.getByRole("button", { name: "Grid view", exact: true }).click();
      await v.p.keyboard.press("Escape");
      r.grid = gridOpen && jumped && (await v.p.getByRole("region", { name: "All pages" }).count()) === 0;
      if (width >= 768) await v.p.getByRole("button", { name: "Go to page 3" }).click();
      else await v.p.getByRole("button", { name: "Next page" }).click();
      r.paged = (await v.p.getByText(/^Page 3 \/ 3$/).count()) === 1;
      await v.p.getByRole("button", { name: "Copy link" }).click();
      await v.p.waitForTimeout(200);
      r.copied = (await v.p.getByRole("button", { name: "Copy link" }).innerText()).includes("Copied!") && (await v.p.evaluate(() => navigator.clipboard.readText())) === `${BASE}/view/${pubId}`;
      await v.p.locator("[data-viewer-header] h1").click();
      await v.p.keyboard.press("f");
      r.present = (await v.p.getByRole("dialog", { name: "Presentation" }).isVisible().catch(() => false)) && (await lum(v.p.getByRole("dialog", { name: "Presentation" }))) < 20;
      await v.p.keyboard.press("Escape");
      await v.p.waitForTimeout(250);
      if (await v.p.getByRole("dialog", { name: "Presentation" }).count()) await v.p.keyboard.press("Escape");
      await v.p.waitForTimeout(150);
      r.exited = (await v.p.getByRole("dialog", { name: "Presentation" }).count()) === 0;
      r.of = await overflow(v.p);
      b22.push(r);
      await done19(v);
    }
    check(
      "B22-1 / B24-1 view-only in the Kanvas studio at 375 / 768 / 1024 / 1440: 0 px overflow, purple 56 px top bar + Kanvas wordmark, light stage, white 44 px bottom bar, View only badge, 0 editing tools, zoom (slider / menu), Grid view open → page 2 → Esc, strip (≥ 768) / bottom-bar paging, Copy link → Copied!, F → dark cinema, Esc back",
      b22.every((x) => x.of <= 0 && x.wordmark && x.bar && x.stage >= 200 && x.bottom && x.art && /View only/.test(x.pill ?? "") && x.tools === 0 && x.tiles === 3 && x.zoom && x.grid && x.paged && x.copied && x.present && x.exited),
      JSON.stringify(b22),
    );
    const g = await ctx19({ viewport: { width: 375, height: 812 } });
    await g.p.goto(`${BASE}/view/${asView.id}`);
    await g.p.getByRole("heading", { name: "Sign in to view this shared design" }).waitFor({ timeout: 20000 });
    const card22 = await g.p.locator("[data-view-card]").boundingBox();
    const gate22 = { of: await overflow(g.p), card: !!card22 && card22.x >= 0 && card22.x + card22.width <= 375, light: (await lum(g.p.locator("[data-view-card]"))) === 255 && (await lum(g.p.locator("[data-view-gate]"))) >= 240, google: await g.p.getByRole("button", { name: /Sign in with Google|Loading Google Sign-In/ }).isVisible(), here: await g.p.getByRole("button", { name: /Sign in in this tab/ }).isVisible() };
    check("B22-2 / B24-2 private link at 375: light Kanvas sign-in card (white on the soft studio canvas) fits (0 px overflow), Sign in with Google + in-tab fallback visible", gate22.of <= 0 && gate22.card && gate22.light && gate22.google && gate22.here, JSON.stringify(gate22));
    await done19(g);
  }

  // B19-2. Restricted (Can edit) shared by email to mis@: sign-in card → popup (drive.readonly) → design → Edit in Kanvas (drive) → editor → saves to the owner's file.
  const e = await ctx19();
  await e.p.goto(`${BASE}/view/${asEdit.id}`);
  await e.p.getByRole("heading", { name: "Sign in to view this shared design" }).waitFor({ timeout: 20000 });
  const card = await e.p.locator("[data-view-gate]").innerText();
  const signinBtn = e.p.getByRole("button", { name: "Sign in with Google" });
  await e.p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });
  await signinBtn.click();
  await e.p.getByText(/^Page 1 \/ 3$/).waitFor({ timeout: 20000 });
  const scope1 = await e.p.evaluate(() => window.__FAKE_GIS__.lastScope);
  await e.p.getByRole("button", { name: "Edit in Kanvas" }).click();
  await e.p.waitForURL((u) => u.pathname === "/" && !u.search.includes("file="), { timeout: 20000 });
  await e.p.locator("#canvas").waitFor({ timeout: 20000 });
  const scope2 = await e.p.evaluate(() => window.__FAKE_GIS__.lastScope);
  const titleBox19 = e.p.getByRole("textbox", { name: "Design title" });
  await e.p.waitForFunction(() => /Client deck \(edit\)/.test(document.querySelector('input[aria-label="Design title"]')?.value ?? ""), null, { timeout: 20000 });
  await titleBox19.fill("Client deck (edited by MIS)");
  await titleBox19.press("Enter");
  const t0 = Date.now();
  while (Date.now() - t0 < 15000 && !drive19.text(asEdit.id).includes("edited by MIS")) await e.p.waitForTimeout(200);
  const stored19 = await e.p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie + location.href);
  check(
    "B19-2 restricted Can edit (owner → mis@kahanievents.in): card → popup sign-in (drive.readonly) → design → Edit in Kanvas (drive, same click) → editor saves back to the shared file; token memory-only",
    /This design is private\. Sign in with your @kahanievents\.in Google account that has access\./.test(card) && /drive\.readonly/.test(scope1 ?? "") && /auth\/drive( |$)/.test(scope2 ?? "") && drive19.text(asEdit.id).includes("edited by MIS") && !stored19.includes(FAKE_TOKEN),
    JSON.stringify({ scope1, scope2, saved: drive19.text(asEdit.id).includes("edited by MIS") }),
  );
  await done19(e);

  // B19-3. Restricted (Can view) through the same-tab fallback: Google → /login#… → back on /view/<id> with the design; read-only + Make a copy.
  const r = await ctx19();
  await r.p.goto(`${BASE}/view/${asView.id}`);
  await r.p.getByRole("button", { name: /Pop-up blocked on laptop\? Sign in in this tab/ }).click();
  await r.p.waitForURL((u) => u.pathname === `/view/${asView.id}`, { timeout: 25000 });
  await r.p.getByText(/^Page 1 \/ 3$/).waitFor({ timeout: 20000 });
  const v3 = { url: r.p.url(), edit: await r.p.getByRole("button", { name: "Edit in Kanvas" }).count(), copy: await r.p.getByRole("button", { name: /Make a copy to my Drive/ }).count(), q: r.log[0] ?? {} };
  check(
    "B19-3 restricted Can view via 'Pop-up blocked on laptop? Sign in in this tab': redirect (next=/view/<id>, drive.readonly) lands back on /view/<id> with the design; no Edit, Make a copy offered",
    v3.url === `${BASE}/view/${asView.id}` && v3.edit === 0 && v3.copy === 1 && /drive\.readonly/.test(v3.q.scope ?? "") && v3.q.redirect_uri === `${BASE}/login`,
    JSON.stringify(v3),
  );
  await done19(r);

  // B19-4. Signed in, no access: who is signed in, Switch account, Open Kanvas.
  const d = await ctx19();
  await d.p.goto(`${BASE}/view/${ownerOnly.id}`);
  await d.p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });
  await d.p.getByRole("button", { name: "Sign in with Google" }).click();
  await d.p.locator('[data-view-gate="no-access"]').waitFor({ timeout: 20000 });
  const noAccess = await d.p.locator("[data-view-gate]").innerText();
  check(
    "B19-4 signed in without access: 'Signed in as mis@kahanievents.in — ask the owner…, or switch accounts' + Switch account + Open Kanvas",
    noAccess.includes("Signed in as mis@kahanievents.in — ask the owner to share this design with you, or switch accounts") && (await d.p.getByRole("button", { name: "Switch account" }).count()) === 1 && (await d.p.getByRole("button", { name: "Open Kanvas" }).count()) === 1,
    noAccess,
  );
  await done19(d);

  // B19-5. Proxy probes (local server only): 400 ids, SSRF hops 403 and never fetched, Google's HTML wall → AUTH_REQUIRED, 4 MB cap 413.
  writeFx({
    [pubId]: { body: docJson("Public B19 deck") },
    SSRFb19loop: { location: "http://127.0.0.1:3101/api/share/view?id=x" },
    SSRFb19meta: { location: "https://169.254.169.254/latest/meta-data/" },
    SSRFb19evil: { location: "https://evil.com/steal" },
    WALLb19html: { body: "<!DOCTYPE html><html><body>Sign in - Google Accounts</body></html>", type: "text/html; charset=utf-8" },
    BIGb19bytes: { bytes: 5 * 1024 * 1024 },
  });
  const before19 = upstreamLog().length;
  const probe = async (q) => {
    const res = await fetch(`${BASE}/api/share/view${q}`);
    return { q, status: res.status, body: await res.text(), cc: res.headers.get("cache-control") };
  };
  const probes = [];
  for (const q of ["?id=../etc", `?id=${encodeURIComponent("id?alt=media")}`, "?id=a%2fb", `?id=${"x".repeat(129)}`, "?id=SSRFb19loop", "?id=SSRFb19meta", "?id=SSRFb19evil", "?id=WALLb19html", "?id=BIGb19bytes"]) probes.push(await probe(q));
  const hosts19 = upstreamLog().slice(before19).map((x) => x.host);
  const want = [400, 400, 400, 400, 403, 403, 403, 403, 413];
  check(
    "B19-5 proxy probes: bad ids 400; 127.0.0.1 / 169.254.169.254 / evil.com hops 403 and never requested; HTML wall 403 AUTH_REQUIRED (no HTML relayed); 4 MB cap 413; all private, no-store",
    probes.every((x, i) => x.status === want[i] && x.cc === "private, no-store" && !/<html|stack|at \//i.test(x.body)) && JSON.parse(probes[7].body).code === "AUTH_REQUIRED" && hosts19.every((h) => /^drive(\.usercontent)?\.google\.com$/.test(h)),
    JSON.stringify({ probes: probes.map((x) => [x.q.slice(0, 24), x.status, x.body.slice(0, 40)]), hosts19 }),
  );

  // B19-6. Signed-in editor: Back / Forward stay on / (never /login or accounts.google.com); Home still works.
  const h = await ctx19();
  await h.p.goto(`${BASE}/login?next=${encodeURIComponent("/?view=editor")}`);
  await h.p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });
  await h.p.getByRole("button", { name: "Sign in with Google" }).click();
  await h.p.locator("#canvas").waitFor({ timeout: 20000 });
  const urls = [];
  for (const step of ["back", "back", "forward", "back"]) {
    await (step === "back" ? h.p.goBack() : h.p.goForward()).catch(() => null);
    await h.p.waitForTimeout(500);
    urls.push(new URL(h.p.url()).pathname + ((await h.p.locator("#canvas").count()) ? "#canvas" : ""));
  }
  await h.p.getByRole("menuitem", { name: "Home", exact: true }).or(h.p.getByRole("button", { name: "Home", exact: true })).first().click();
  await h.p.locator("[data-home]").waitFor({ timeout: 10000 }).catch(() => undefined);
  const homeOk = (await h.p.locator("[data-home]").count()) === 1 && (await h.p.locator("[data-kv-editor][inert]").count()) === 1;
  check("B19-6 signed in: Back / Back / Forward / Back all stay on / with the editor (never /login or Google); in-app navigation still works", urls.every((u) => u === "/#canvas") && homeOk, JSON.stringify(urls));

  // B19-7. Sign out: Cancel and Esc keep the session; confirm revokes → /login?signedOut=1; Back stays on /login.
  const openSignOut = async () => {
    await h.p.keyboard.press("Escape").catch(() => undefined);
    await h.p.getByRole("button", { name: /^Account: |^Google account:/ }).or(h.p.getByRole("menuitem", { name: /^Google account:/ })).first().click();
    await h.p.locator("[data-account-popover]").getByRole("button", { name: "Sign out" }).click();
    return h.p.getByRole("dialog", { name: "Sign out of Kanvas?" });
  };
  let dlg = await openSignOut();
  const dlgText = await dlg.innerText();
  const box = await dlg.boundingBox();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  const afterCancel = { dialogs: await h.p.getByRole("dialog", { name: "Sign out of Kanvas?" }).count(), revoked: (await h.p.evaluate(() => window.__FAKE_GIS__.revoked.length)), url: new URL(h.p.url()).pathname };
  dlg = await openSignOut();
  await h.p.keyboard.press("Escape");
  const afterEsc = { dialogs: await h.p.getByRole("dialog", { name: "Sign out of Kanvas?" }).count(), revoked: (await h.p.evaluate(() => window.__FAKE_GIS__.revoked.length)) };
  dlg = await openSignOut();
  await dlg.getByRole("button", { name: "Sign out" }).click();
  await h.p.waitForURL(/\/login\?signedOut=1/, { timeout: 15000 });
  const revoked = await h.p.evaluate(() => window.__FAKE_GIS__.revoked.length);
  const backs = [];
  for (let i = 0; i < 2; i++) {
    await h.p.goBack().catch(() => null);
    await h.p.waitForTimeout(600);
    backs.push(new URL(h.p.url()).pathname + ((await h.p.locator("#canvas").count()) ? "#canvas" : ""));
  }
  check(
    "B19-7 'Sign out of Kanvas?': email + Drive state, centered; Cancel / Esc keep the session (nothing revoked); confirm revokes → /login?signedOut=1; Back stays on /login",
    /Sign out of Kanvas\?/.test(dlgText) && /mis@kahanievents\.in/.test(dlgText) && /(All changes are saved to Google Drive\.|You have unsaved changes)/.test(dlgText) &&
      box && Math.abs(box.x + box.width / 2 - 720) < 4 && afterCancel.dialogs === 0 && afterCancel.revoked === 0 && afterCancel.url === "/" && afterEsc.dialogs === 0 && afterEsc.revoked === 0 && revoked > 0 && backs.every((b) => b === "/login"),
    JSON.stringify({ afterCancel, afterEsc, revoked, backs, box }),
  );
  await done19(h);

  // B19-8. Share popover: Copy view-only link → "Copied!" + ${origin}/view/<id> (saved first); add mis@ as Can view (notified); General access.
  const s = await ctx19();
  await s.c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await s.p.goto(`${BASE}/login?next=${encodeURIComponent("/?view=editor")}`);
  await s.p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });
  await s.p.getByRole("button", { name: "Sign in with Google" }).click();
  await s.p.locator("#canvas").waitFor({ timeout: 20000 });
  await s.p.getByRole("menuitem", { name: "Share", exact: true }).click();
  const sh19 = s.p.getByRole("dialog", { name: /Share/ }).first();
  await sh19.getByRole("button", { name: /Copy view-only link/ }).click();
  await sh19.getByRole("button", { name: "Copied!" }).waitFor({ timeout: 15000 });
  const clip19 = await s.p.evaluate(() => navigator.clipboard.readText());
  const fid = new URL(clip19).pathname.split("/view/")[1];
  await sh19.locator("[data-drive-share]:not([data-drive-share=''])").waitFor({ timeout: 15000 });
  await sh19.getByRole("textbox", { name: "Add people by email" }).fill("salman.shaikh@kahanievents.in");
  // Batch 23: the notify route's server-side Google check: MIS owns <fid>, salman.shaikh@ holds Can view.
  shareFx({ __userinfo__: { email: MIS.emailAddress, email_verified: true, hd: "kahanievents.in", name: "MIS Team" }, __files__: { [fid]: { name: "Untitled design.easel", ownedByMe: true, owners: [{ emailAddress: MIS.emailAddress }], permissions: [{ type: "user", role: "reader", emailAddress: "salman.shaikh@kahanievents.in" }] } } });
  const mails19 = smtpLog().length;
  await sh19.getByRole("button", { name: "Share", exact: true }).click();
  await s.p.waitForFunction(() => /Email sent|email (not configured|couldn't)/.test(document.querySelector("[data-share-done]")?.textContent ?? ""), null, { timeout: 20000 }).catch(() => {});
  const done1 = await sh19.locator("[data-share-done]").innerText();
  const mail19 = smtpLog().slice(mails19);
  const perm = drive19.files.get(fid)?.permissions.find((x) => x.emailAddress === "salman.shaikh@kahanievents.in");
  await sh19.getByRole("combobox", { name: "General access" }).selectOption("anyone");
  await s.p.waitForFunction(() => /Anyone with the link can now view/.test(document.querySelector("[data-share-done]")?.textContent ?? ""), null, { timeout: 15000 });
  check(
    "B19-8 Share: Copy view-only link → 'Copied!' + ${origin}/view/<id> (auto-saved to Drive first); Add people → Permissions API (Can view, Drive's own email off, Kanvas email sent), list refreshed; General access → Anyone with the link",
    clip19 === `${BASE}/view/${fid}` && !!drive19.files.get(fid) && perm?.role === "reader" && perm?.notified === false && done1 === "Added as Can view · Email sent." && mail19.length === 1 &&
      (await sh19.getByRole("list", { name: "People with access" }).innerText()).includes("salman.shaikh@kahanievents.in") && drive19.files.get(fid).permissions.some((x) => x.type === "anyone"),
    JSON.stringify({ clip19, perm, done1 }),
  );
  await done19(s);

  // ================= Batch 23 (B23-BRANDED-SHARE-EMAIL-NOTIFICATIONS): POST /api/share/notify =================
  // B23-1. The email B19-8 sent (captured by the harness's loopback SMTP sink, never relayed): branded, trusted link, Reply-To.
  {
    const m = mail19[0] ?? { to: [], from: "", data: "" };
    // MIME as sent: RFC 2047 encoded-word headers (folded) and quoted-printable parts, decoded byte-exactly.
    const qp = (t) => Buffer.from(t.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
    const d = qp(m.data.replace(/\r?\n[ \t]+/g, " ").replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?Q\?([^?]*)\?=/gi, (_, w) => w.replace(/_/g, " ")));
    check(
      "B23-1 branded share email: To the teammate only, From 'Kanvas · Kahani Events' <SMTP_USER>, Reply-To the verified owner, 'Open in Kanvas' → https://kanvas-kahani.vercel.app/view/<id> (no Drive / .easel link), Can view pill, footer",
      m.to.join() === "<salman.shaikh@kahanievents.in>" && /^<kanvas\.bot@kahanievents\.in>/.test(m.from) && /^Reply-To: mis@kahanievents\.in\r?$/im.test(d) && /^From: Kanvas · Kahani Events <kanvas\.bot@kahanievents\.in>\r?$/im.test(d) && /^Subject: MIS Team shared "Untitled design" with you\r?$/im.test(d) &&
        /href="https:\/\/kanvas-kahani\.vercel\.app\/view\/[A-Za-z0-9_-]+"/.test(d) && d.includes("Open in Kanvas") && d.includes("Can view") && d.includes("Sent via Kanvas") && !/drive\.google\.com|\.easel/.test(d) && !/^Bcc:/im.test(d),
      JSON.stringify({ to: m.to, from: m.from, head: d.slice(0, 400) }),
    );
  }
  // B23-2. Grey-box probes from outside a browser: every gate answers a bare code, private, no-store, no stack, nothing sent.
  {
    const before = smtpLog().length;
    const post = async (o) => {
      const res = await fetch(`${BASE}/api/share/notify`, { method: o.method ?? "POST", headers: { "content-type": "application/json", ...(o.headers ?? {}) }, body: o.method === "GET" ? undefined : (o.raw ?? JSON.stringify(o.body ?? { fileId: "FILEb23abc", recipientEmail: "salman.shaikh@kahanievents.in", role: "viewer" })) });
      return { status: res.status, cc: res.headers.get("cache-control"), nosniff: res.headers.get("x-content-type-options"), body: await res.text() };
    };
    const r = [
      await post({}), // 1 no Bearer → 401
      await post({ headers: { authorization: "Bearer not-a-google-token-xyz" } }), // 1 rejected by Google → 401
      await post({ headers: { authorization: `Bearer ${FAKE_TOKEN}`, "sec-fetch-site": "cross-site" } }), // 9 cross-site → 403
      await post({ raw: JSON.stringify({ pad: "x".repeat(9000) }) }), // 9 > 8 KB → 413
      await post({ headers: { "content-type": "text/plain" } }), // 9 non-JSON → 415
      await post({ body: { fileId: "FILEb23abc", recipientEmail: "victim@gmail.com", role: "viewer" } }), // 4 → 400
      await post({ body: { fileId: "FILEb23abc", recipientEmail: "a@kahanievents.in\r\nBcc:evil@x.com", role: "viewer" } }), // 6 → 400
      await post({ body: { fileId: "FILEb23abc", recipientEmail: "a@kahanievents.in,evil@gmail.com", role: "viewer" } }), // 5 → 400
      await post({ method: "PUT" }), // 405 (Batch 25: GET is the { smtpConfigured } probe, checked below)
      await post({ headers: { authorization: `Bearer ${FAKE_TOKEN}` }, body: { fileId: "NOTOWNEDb23", recipientEmail: "salman.shaikh@kahanievents.in", role: "viewer", linkUrl: "https://evil.com/phish" } }), // 3 unknown / not owned → 403
    ];
    const want = [401, 401, 403, 413, 415, 400, 400, 400, 405, 403];
    check(
      "B23-2 /api/share/notify probes: no / bad token 401, cross-site 403, > 8 KB 413, text/plain 415, gmail / CRLF / list recipients 400, PUT 405, not-owner 403; private, no-store, nosniff; no stack or secrets; 0 emails",
      r.every((x, i) => x.status === want[i] && x.cc === "private, no-store" && x.nosniff === "nosniff" && /^\{"sent":false,"code":"[A-Z_]+"\}$/.test(x.body)) && smtpLog().length === before,
      JSON.stringify(r.map((x, i) => [want[i], x.status, x.body])),
    );
    // B25-1. GET /api/share/notify: only { smtpConfigured } (this server runs with the SMTP sink), private, no-store; cross-site 403.
    const g1 = await fetch(`${BASE}/api/share/notify`);
    const g1b = await g1.text();
    const g2 = await fetch(`${BASE}/api/share/notify`, { headers: { "sec-fetch-site": "cross-site" } });
    check(
      "B25-1 GET /api/share/notify answers only {\"smtpConfigured\":true} (no SMTP host / user / password), private, no-store, nosniff; cross-site 403",
      g1.status === 200 && g1b === '{"smtpConfigured":true}' && g1.headers.get("cache-control") === "private, no-store" && g1.headers.get("x-content-type-options") === "nosniff" && g2.status === 403 && !/127\.0\.0\.1|2525|kanvas\.bot|local-sink/.test(g1b),
      JSON.stringify({ s: g1.status, b: g1b, x: g2.status }),
    );
  }

  // Batch 21: Owner / Editor / Viewer. Only the owner manages sharing; an editor edits + autosaves with a read-only
  // Share panel; a viewer's /?file=<id> goes to /view/<id> without a single write.
  {
    const ed21 = drive19.addForeignFile({ name: "B21 deck (edit)", content: docJson("B21 deck (edit)", 1), shares: [{ email: MIS.emailAddress, role: "writer" }, { email: "teammate@kahanievents.in", role: "reader" }] });
    const vw21 = drive19.addForeignFile({ name: "B21 deck (view)", content: docJson("B21 deck (view)", 1), shares: [{ email: MIS.emailAddress, role: "reader" }] });
    writeFx({ [ed21.id]: { private: true }, [vw21.id]: { private: true } });
    const w = await ctx19();
    const reqs = [];
    w.p.on("request", (r) => /googleapis\.com\/(upload\/)?drive/.test(r.url()) && reqs.push({ m: r.method(), u: r.url() }));
    await w.p.goto(`${BASE}/view/${ed21.id}`);
    await w.p.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled), null, { timeout: 20000 });
    await w.p.getByRole("button", { name: "Sign in with Google" }).click();
    await w.p.getByRole("button", { name: "Edit in Kanvas" }).click();
    await w.p.locator("#canvas").waitFor({ timeout: 20000 });
    await w.p.waitForFunction(() => /B21 deck \(edit\)/.test(document.querySelector('input[aria-label="Design title"]')?.value ?? ""), null, { timeout: 20000 });
    const tb = w.p.getByRole("textbox", { name: "Design title" });
    await tb.fill("B21 deck (editor change)");
    await tb.press("Enter");
    const t21 = Date.now();
    while (Date.now() - t21 < 15000 && !drive19.text(ed21.id).includes("editor change")) await w.p.waitForTimeout(200);
    const saved21 = drive19.text(ed21.id).includes("editor change");
    const n0 = reqs.length;
    await w.p.getByRole("menuitem", { name: "Share" }).click();
    const sh21 = w.p.getByRole("dialog", { name: /Share/ }).first();
    await sh21.locator("[data-share-owner-only]").waitFor({ timeout: 20000 });
    await sh21.getByText("teammate@kahanievents.in").waitFor({ timeout: 15000 });
    const ui21 = {
      remove: await sh21.getByRole("button", { name: /^Remove / }).count(),
      add: await sh21.getByRole("textbox", { name: "Add people by email" }).count(),
      general: await sh21.getByRole("combobox", { name: "General access" }).count(),
      note: (await sh21.locator("[data-share-owner-only]").innerText()).trim(),
      copy: await sh21.getByRole("button", { name: "Copy view-only link" }).count(),
      permWrites: reqs.slice(n0).filter((x) => x.m !== "GET" && /\/permissions/.test(x.u)).length,
    };
    check("B21-1 editor (Can edit, not owner): Edit in Kanvas → edits autosave to the owner's file", saved21, JSON.stringify({ saved21 }));
    check(
      "B21-2 editor Share is read-only: 0 Remove, 0 Add people, 0 General access dropdown, owner-only note, Copy view-only link kept, 0 permission writes",
      ui21.remove === 0 && ui21.add === 0 && ui21.general === 0 && ui21.note === "Only the design owner can manage sharing and remove people." && ui21.copy === 1 && ui21.permWrites === 0,
      JSON.stringify(ui21),
    );
    await done19(w);

    const v = await ctx19();
    const vreqs = [];
    v.p.on("request", (r) => /googleapis\.com\/(upload\/)?drive/.test(r.url()) && vreqs.push({ m: r.method(), u: r.url() }));
    const before21 = drive19.text(vw21.id);
    await v.p.goto(`${BASE}/?file=${vw21.id}`);
    await signInThroughLogin(v.p);
    await v.p.waitForURL((u) => u.pathname === `/view/${vw21.id}`, { timeout: 20000 }).catch(() => undefined);
    const vu = new URL(v.p.url());
    const vWrites = vreqs.filter((x) => x.m !== "GET" && x.u.includes(vw21.id)).length;
    check(
      "B21-3 viewer: /?file=<id> → /view/<id> (router.replace), never opened in the editor, 0 writes to the design",
      vu.pathname === `/view/${vw21.id}` && !vu.search.includes("file=") && vWrites === 0 && drive19.text(vw21.id) === before21,
      JSON.stringify({ url: vu.href, vWrites }),
    );
    await done19(v);
  }

  // B25-2. Home › Shared with me (drive.readonly at sign-in): the teammate designs shared with mis@, roles from Drive,
  // "Shared by …", type pills, 0 delete / trash; a Can view card opens /view/<id>, never the editor.
  {
    const sw = await ctx19({ viewport: { width: 375, height: 812 } });
    await sw.p.goto(`${BASE}/`);
    await signInThroughLogin(sw.p);
    const tab = sw.p.getByRole("tab", { name: /^Shared with me/ });
    await tab.click({ timeout: 20000 });
    const grid = sw.p.locator("[data-shared-with-me=grid]");
    await grid.locator("[data-shared-card]").first().waitFor({ timeout: 20000 }).catch(() => undefined);
    const roleOf = (name) => grid.locator(`[data-shared-card]:has(button[aria-label="Open shared design ${name}"]) [data-shared-role]`).innerText().catch(() => "");
    const r25 = {
      names: await grid.locator("[data-shared-card] button[aria-label^='Open shared design ']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label").slice("Open shared design ".length))),
      view: await roleOf("Client deck (view)"),
      edit: await roleOf(drive19.files.get(asEdit.id).name), // B19-2 renamed it in the editor
      types: await grid.locator("[data-shared-card] [data-design-type]").count(),
      by: await grid.getByText(/^Shared by /).count(),
      pill: await grid.locator('[data-design-type="Presentation (PPT)"]').count(),
      del: await grid.locator("button").evaluateAll((els) => els.filter((b) => /trash|delete|remove|rename|move/i.test(`${b.getAttribute("aria-label") ?? ""} ${b.textContent}`)).length),
      badge: await sw.p.locator("[data-shared-count]").innerText().catch(() => ""),
      of: await overflow(sw.p),
    };
    await grid.getByRole("button", { name: "Open shared design Client deck (view)" }).click();
    await sw.p.waitForURL((u) => u.pathname === `/view/${asView.id}`, { timeout: 20000 }).catch(() => undefined);
    const u25 = new URL(sw.p.url()).pathname;
    check(
      "B25-2 Home › Shared with me at 375: teammates' designs (Can view neutral / Can edit violet, 'Shared by', Presentation (PPT) pill, count badge), never 'Owner only'; 0 delete / trash; Can view → /view/<id>; 0 px overflow",
      r25.names.includes("Client deck (view)") && r25.names.includes(drive19.files.get(asEdit.id).name) && !r25.names.includes("Owner only") && r25.view === "Can view" && r25.edit === "Can edit" && r25.by === r25.names.length && r25.pill >= 1 && r25.types === r25.names.length && r25.del === 0 && r25.badge === String(r25.names.length) && r25.of <= 0 && u25 === `/view/${asView.id}`,
      JSON.stringify({ ...r25, u25 }),
    );
    await done19(sw);
  }

  check("B19-9 0 console / page errors and 0 CSP violations across the share, history and sign-out flows", err19.length === 0 && csp19.length === 0, [...err19, ...csp19].slice(0, 3).join(" | "));
}

// ================= Batch 26: F5 keeps the session, native Drive files, branded 404 =================
{
  const drive26 = createFakeDrive();
  const err26 = [];
  const mk = async (viewport) => {
    const ctx = await browser.newContext({ viewport });
    await routeFakeGoogle(ctx, () => drive26);
    await configureFakeGoogle(ctx);
    await ctx.addInitScript(() => {
      window.__csp26 = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__csp26.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const p = await ctx.newPage();
    // The 404 page's own document status (Chrome logs "Failed to load resource … 404" for it) is the point of B26-1.
    p.on("console", (m) => m.type() === "error" && !(/status of 404/.test(m.text()) && /\/this-route-does-not-exist-404$/.test(m.location()?.url ?? "")) && err26.push(`${m.text()} @ ${m.location()?.url ?? ""}`));
    p.on("pageerror", (e) => err26.push(String(e)));
    return { ctx, p };
  };
  const overflow26 = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  // B26-1. Branded 404: HTTP 404, the Kanvas card at 375 and 1440, 0 px overflow, "Stay here" holds, else / after 3 s.
  {
    const r404 = [];
    for (const vp of [{ width: 375, height: 812 }, { width: 1440, height: 900 }]) {
      const { ctx, p } = await mk(vp);
      const res = await p.goto(`${BASE}/this-route-does-not-exist-404`);
      await p.getByRole("heading", { name: "This page doesn't exist" }).waitFor();
      const look = await p.evaluate(() => ({
        bg: getComputedStyle(document.querySelector("[data-not-found]")).backgroundColor,
        logo: !!document.querySelector('img[src="/brand/kanvas-logo.png"]')?.complete,
        pill: [...document.querySelectorAll("span")].some((x) => x.textContent === "404"),
        count: document.querySelector("[data-not-found-countdown]")?.textContent ?? "",
      }));
      const of = await overflow26(p);
      if (vp.width === 375) {
        await p.getByRole("button", { name: "Stay here" }).click();
        await p.waitForTimeout(4000);
        r404.push({ vp: vp.width, status: res.status(), ...look, of, stayed: new URL(p.url()).pathname === "/this-route-does-not-exist-404" });
      } else {
        await p.waitForURL((u) => u.pathname === "/" || u.pathname === "/login", { timeout: 8000 }).catch(() => undefined);
        r404.push({ vp: vp.width, status: res.status(), ...look, of, went: new URL(p.url()).pathname });
      }
      err26.push(...(await p.evaluate(() => window.__csp26).catch(() => [])));
      await ctx.close();
    }
    check(
      "B26-1 /this-route-does-not-exist-404: HTTP 404, branded Kanvas card (#f4f5f8, logo, 404 pill, 3 s countdown), 0 px overflow at 375 / 1440; Stay here holds, otherwise → Kanvas Home",
      r404.every((r) => r.status === 404 && r.bg === "rgb(244, 245, 248)" && r.logo && r.pill && /Redirecting to Kanvas Home in [123]s…/.test(r.count) && r.of <= 0) && r404[0].stayed && ["/", "/login"].includes(r404[1].went),
      JSON.stringify(r404),
    );
  }

  // B26-2. Sign in, edit: the JSON goes to Easel Designs/.easel/, the real "<Title>.pptx" (PK bytes) to Easel Designs; F5 stays signed in.
  {
    const { ctx, p } = await mk({ width: 1440, height: 900 });
    await gotoSignedIn(p, `${BASE}/?view=editor`);
    await p.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
    const title = p.getByRole("textbox", { name: "Design title" });
    await title.fill("Pitch Deck");
    await title.press("Enter");
    await p.getByRole("tab", { name: "Uploads" }).click();
    await p.locator('input[type="file"]').setInputFiles(svgPath);
    await p.getByRole("button", { name: /photo\.svg/ }).click();
    const deadline = Date.now() + 20000;
    let n26 = [];
    while (Date.now() < deadline && !(n26 = [...drive26.files.values()].filter((f) => f.appProperties?.kanvasCompanion === "true" && !f.trashed && f.name === "Pitch Deck.pptx")).length) await p.waitForTimeout(250);
    const src26 = drive26.byRole("design").filter((f) => !f.trashed);
    const root26 = drive26.byRole("root")[0];
    const easel26 = src26[0] && drive26.files.get(src26[0].parents[0]);
    const pk = n26[0] ? [...n26[0].content.slice(0, 4)].join(",") : "";
    await p.waitForFunction(() => /\(PPTX synced\)/.test(document.querySelector("[data-sync]")?.getAttribute("title") ?? ""), null, { timeout: 8000 }).catch(() => undefined);
    const tip = await p.locator("[data-sync]").getAttribute("title");
    check(
      "B26-2 owner's 16:9 'Pitch Deck': JSON in Easel Designs/.easel/, one 'Pitch Deck.pptx' (PowerPoint MIME, PK\\x03\\x04) in Easel Designs, status 'Saved to Kanvas (PPTX synced)' (Batch 34 label; the Drive folder keeps its name)",
      n26.length === 1 && n26[0].mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation" && pk === "80,75,3,4" && n26[0].parents[0] === root26?.id && src26.length === 1 && easel26?.name === ".easel" && easel26.parents[0] === root26?.id && tip === "Saved to Kanvas (PPTX synced)",
      JSON.stringify({ natives: n26.map((f) => f.name), pk, easel: easel26?.name, tip }),
    );
    const id26 = new URL(p.url()).searchParams.get("file");
    // (the fake GIS counts requests per page load: 0 on the reloaded page = no Google popup)
    await reloadSignedIn(p);
    await p.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
    const after = await p.evaluate(() => ({ url: location.pathname + location.search, gis: window.__FAKE_GIS__?.requests ?? 0, cookie: document.cookie, store: JSON.stringify({ ...sessionStorage, ...localStorage }) }));
    const ck = (await ctx.cookies()).find((c) => c.name === "kanvas_session");
    check(
      "B26-3 F5 on /?file=<id>: still signed in on the same design (no /login, no Google popup); kanvas_session is HttpOnly + SameSite=Lax, absent from document.cookie; no access token in storage",
      !!id26 && after.url === `/?file=${id26}` && after.gis === 0 && (await title.inputValue()) === "Pitch Deck" && !after.cookie.includes("kanvas_session") && !after.store.includes(FAKE_TOKEN) && ck?.httpOnly === true && ck.sameSite === "Lax" && !ck.value.includes(FAKE_TOKEN),
      JSON.stringify({ ...after, store: after.store.length, tokenInStore: after.store.includes(FAKE_TOKEN), title: await title.inputValue().catch(() => "?"), id26, ck: ck ? { httpOnly: ck.httpOnly, sameSite: ck.sameSite, tok: ck.value.includes(FAKE_TOKEN) } : null }),
    );
    await p.getByRole("menuitem", { name: /^Google account:/ }).click();
    await p.getByRole("dialog", { name: "Google account" }).getByRole("button", { name: "Sign out" }).click();
    await confirmSignOut(p);
    await p.waitForURL(/\/login\?signedOut=1/, { timeout: 15000 });
    const gone = !(await ctx.cookies()).some((c) => c.name === "kanvas_session");
    await p.reload();
    await p.waitForTimeout(1500);
    await p.goto(`${BASE}/?view=editor`);
    await p.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
    check("B26-4 sign-out destroys the session cookie; F5 and reopening / stay on /login", gone && (await p.locator("#canvas").count()) === 0, String(gone));
    err26.push(...(await p.evaluate(() => window.__csp26).catch(() => [])));
    await ctx.close();
  }
  check("B26-5 0 console / page errors and 0 CSP violations across the 404, native-file and refresh flows", err26.length === 0, err26.slice(0, 3).join(" | "));
}

// ================= Batch 27: custom size per page, unified Elements search, Layers =================
{
  const drive27 = createFakeDrive();
  const err27 = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Hermetic: every non-loopback host is answered locally (registered first, so the Google / Drive fakes win).
  await ctx.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
    const url = route.request().url();
    if (/openverse/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"result_count":0,"page_count":0,"results":[]}' });
    if (/iconify/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" });
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
  });
  await ctx.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
  await routeFakeGoogle(ctx, () => drive27);
  await configureFakeGoogle(ctx);
  await ctx.addInitScript(() => {
    window.__csp27 = [];
    window.__unhandled27 = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp27.push(`${e.violatedDirective} ${e.blockedURI}`));
    window.addEventListener("unhandledrejection", (e) => window.__unhandled27.push(String(e.reason)));
  });
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err27.push(m.text().slice(0, 200)));
  p.on("pageerror", (e) => err27.push(String(e).slice(0, 200)));
  const saved27 = async () => {
    await p.waitForTimeout(900);
    return p.evaluate(() => JSON.parse(localStorage.getItem("easel:document:v1")));
  };
  // Real keystrokes one at a time; returns the field's value after each one.
  const typeEach = async (loc, text) => {
    await loc.click();
    await p.keyboard.press("Control+A");
    await p.keyboard.press("Backspace");
    const seen = [];
    for (const ch of text) {
      await p.keyboard.type(ch);
      seen.push(await loc.inputValue());
    }
    return seen.join();
  };
  const ratio27 = (b) => (b ? Math.round((b.width / b.height) * 100) / 100 : 0);
  const overflow27 = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const els27 = () => p.locator("[data-element-id]");
  const addShape27 = (i = 0) => p.locator('#elements-results section[aria-label="Shapes"] button[aria-label^="Add"]').nth(i).click();
  const tb27 = p.getByRole("toolbar", { name: "Selection toolbar" });

  // B27-1. The px=16 bug: Home Custom size, TopBar Resize, New page ▾ Custom and Inspector W / H keep every keystroke.
  await p.goto(`${BASE}/`);
  await signInThroughLogin(p);
  await p.locator("[data-home]").waitFor({ timeout: 20000 });
  await p.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: "Create a design" }).click();
  const cm = p.getByRole("dialog", { name: "Create a design" });
  const t = {};
  t.homeW = await typeEach(cm.getByRole("textbox", { name: "Custom width" }), "1920");
  t.homeH = await typeEach(cm.getByRole("textbox", { name: "Custom height" }), "1080");
  await sameTabLaunch(p);
  await cm.getByRole("button", { name: "Create new design" }).click();
  await p.locator("#canvas").waitFor({ timeout: 20000 });
  await p.getByRole("button", { name: "Fit to screen" }).click();
  const d0 = await saved27();
  await p.getByRole("menuitem", { name: "Resize" }).click();
  const rz = p.getByRole("region", { name: "Resize options" });
  await rz.getByRole("button", { name: /^Custom size/ }).click();
  t.rzW = await typeEach(rz.getByRole("spinbutton", { name: "Width" }), "1080");
  t.rzH = await typeEach(rz.getByRole("spinbutton", { name: "Height" }), "1920");
  // Out of range: the field keeps the draft while typing, shows the bounds and clamps on Enter; Escape reverts.
  t.over = await typeEach(rz.getByRole("spinbutton", { name: "Width" }), "99999");
  t.hint = (await rz.getByRole("status").allInnerTexts()).join("|");
  await p.keyboard.press("Enter");
  t.clamped = await rz.getByRole("spinbutton", { name: "Width" }).inputValue();
  await typeEach(rz.getByRole("spinbutton", { name: "Width" }), "1");
  await p.keyboard.press("Escape");
  t.reverted = await rz.getByRole("spinbutton", { name: "Width" }).inputValue();
  await typeEach(rz.getByRole("spinbutton", { name: "Width" }), "1080");
  await p.keyboard.press("Enter");
  await rz.getByRole("button", { name: "Resize", exact: true }).click();
  const d1 = await saved27();
  await p.keyboard.press("Control+z");
  const d1u = await saved27();
  check(
    "B27-1 px=16 fix: Home Custom size and TopBar Resize keep 1 → 19 → 192 → 1920 (no snap to 16); out of range shows the bounds, clamps on Enter, Escape reverts; Resize is one undo step",
    t.homeW === "1,19,192,1920" && t.homeH === "1,10,108,1080" && d0.size.width === 1920 && d0.size.height === 1080 &&
      t.rzW === "1,10,108,1080" && t.rzH === "1,19,192,1920" && t.over === "9,99,999,9999,99999" && /16 px – 10000 px/.test(t.hint) && t.clamped === "10000" && t.reverted === "10000" &&
      d1.size.width === 1080 && d1.size.height === 1920 && d1u.size.width === 1920 && d1u.size.height === 1080,
    JSON.stringify({ ...t, d1: d1.size, undo: d1u.size }),
  );

  // B27-2. Per-page size: ▾ → Custom 1080 × 1920 beside a 1920 × 1080 Page 1 on the stage, the thumbnails and /view.
  await p.getByRole("button", { name: "Custom size for a new page" }).click();
  const np = p.getByRole("dialog", { name: "New page size" });
  await np.waitFor();
  const npBox = await np.boundingBox();
  const npItems = await np.getByRole("button").allInnerTexts();
  await np.getByRole("button", { name: /^Custom size/ }).click();
  const npW = await typeEach(np.getByRole("textbox", { name: "New page width" }), "1080");
  const npH = await typeEach(np.getByRole("textbox", { name: "New page height" }), "1920");
  await np.getByRole("button", { name: "Add custom page" }).click();
  await p.getByRole("button", { name: "Fit to screen" }).click();
  await p.waitForTimeout(300);
  const d2 = await saved27();
  const stage2 = ratio27(await p.locator('#canvas [role="group"][aria-label^="Page "]').first().boundingBox());
  const th1 = ratio27(await p.getByRole("button", { name: "Page 1", exact: true }).boundingBox());
  const th2 = ratio27(await p.getByRole("button", { name: "Page 2", exact: true }).boundingBox());
  await p.keyboard.press("Control+z");
  const d2u = await saved27();
  await p.keyboard.press("Control+y");
  const d2r = await saved27();
  // Poll with evaluate (waitForFunction's rAF polling did not settle in this context): saved to Drive, ?file=<id>.
  for (let i = 0; i < 80; i++) {
    if (await p.evaluate(() => !!new URLSearchParams(location.search).get("file") && document.querySelector("[data-sync]")?.getAttribute("data-sync") === "saved")) break;
    await p.waitForTimeout(250);
  }
  const fileId27 = new URLSearchParams(new URL(p.url()).search).get("file");
  const v = await ctx.newPage();
  v.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err27.push(`view ${m.text().slice(0, 200)}`));
  await v.goto(`${BASE}/view/${fileId27}`);
  // The editor's session cookie (Batch 26) usually signs /view in directly; otherwise sign in on the card.
  let viewState = "";
  for (let i = 0; i < 80 && !viewState; i++) {
    viewState = await v.evaluate(() =>
      document.querySelector("[data-viewer-artboard]") ? "open" : [...document.querySelectorAll("button")].some((b) => /Sign in with Google/.test(b.textContent ?? "") && !b.disabled) ? "card" : "",
    );
    if (!viewState) await v.waitForTimeout(250);
  }
  if (viewState === "card") await v.getByRole("button", { name: "Sign in with Google" }).click();
  await v.locator("[data-viewer-artboard]").waitFor({ timeout: 20000 });
  await v.waitForTimeout(400);
  const a1 = ratio27(await v.locator("[data-viewer-artboard]").boundingBox());
  await v.keyboard.press("ArrowRight");
  await v.waitForTimeout(500);
  const a2 = ratio27(await v.locator("[data-viewer-artboard]").boundingBox());
  err27.push(...(await v.evaluate(() => window.__csp27).catch(() => [])));
  await v.close();
  check(
    "B27-2 per-page size: New page ▾ (viewport-clamped, Same as current + 6 presets + Custom) adds a 1080 × 1920 Page 2 beside 1920 × 1080 Page 1; stage, thumbnails and /view use each page's own size; undo / redo",
    npItems.length === 8 && npBox && npBox.y >= 0 && npBox.x >= 0 && npBox.x + npBox.width <= 1440 && npW === "1,10,108,1080" && npH === "1,19,192,1920" &&
      d2.pages.length === 2 && d2.pages[1].width === 1080 && d2.pages[1].height === 1920 && d2.pages[0].width === undefined && d2.size.width === 1920 &&
      Math.abs(stage2 - 0.56) < 0.03 && Math.abs(th1 - 1.78) < 0.1 && Math.abs(th2 - 0.56) < 0.06 && d2u.pages.length === 1 && d2r.pages[1]?.height === 1920 &&
      Math.abs(a1 - 1.78) < 0.05 && Math.abs(a2 - 0.56) < 0.03,
    JSON.stringify({ npItems: npItems.length, npW, npH, stage2, th1, th2, a1, a2 }),
  );

  // B27-3. Unified Elements search from the top box: several categories at once, ≤ 6 per section, See all, insert.
  await p.getByRole("button", { name: "Page 1", exact: true }).click();
  if ((await p.getByRole("tab", { name: "Elements" }).getAttribute("aria-selected")) !== "true") await p.getByRole("tab", { name: "Elements" }).click();
  const s27 = p.getByRole("searchbox", { name: "Search elements" });
  const L = {};
  for (const q of ["circle", "frame", "wedding"]) {
    await s27.fill("");
    await s27.pressSequentially(q, { delay: 30 });
    await p.locator("#elements-results section[aria-label]").first().waitFor({ timeout: 4000 });
    await p.waitForTimeout(400);
    L[q] = await p.locator("#elements-results section[aria-label]").evaluateAll((n) => {
      const secs = n.filter((x) => x.getAttribute("aria-label") !== "Matching categories");
      return { names: [...new Set(secs.map((x) => x.getAttribute("aria-label")))], maxTiles: Math.max(0, ...secs.map((x) => x.querySelectorAll("[data-graphic], [data-shape], [data-frame]").length)) };
    });
  }
  await s27.fill("circle");
  await p.waitForLoadState("networkidle");
  await p.waitForTimeout(1000);
  await p.locator("#elements-results").getByRole("button", { name: "See all graphics", exact: true }).click();
  const pill27 = await p.getByRole("tablist", { name: "Result type" }).getByRole("tab", { selected: true }).innerText();
  await p.getByRole("tablist", { name: "Result type" }).getByRole("tab", { name: "All", exact: true }).click();
  const c3 = await els27().count();
  await addShape27(0);
  await p.waitForTimeout(300);
  const c3b = await els27().count();
  await s27.fill("zzqxw");
  const empty27 = await p.locator("[data-empty-suggestions]").count();
  check(
    "B27-3 unified search: circle / frame / wedding hit several categories with no sub-category open (≤ 6 per section), See all opens that category, a result inserts, no-hit shows suggested tags",
    L.circle.names.length >= 3 && L.frame.names.includes("Frames") && L.wedding.names.length >= 2 && Object.values(L).every((x) => x.maxTiles <= 6) && pill27 === "Graphics" && c3b === c3 + 1 && empty27 >= 1,
    JSON.stringify({ L, pill27, inserted: c3b - c3, empty27 }),
  );

  // B27-4. Selection toolbar › Layers: tabs, arrange, drag reorder, hide (off canvas + export), lock (no move / delete), undo.
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Add page", exact: true }).click();
  await s27.fill("square");
  await p.waitForTimeout(300);
  for (let i = 0; i < 3; i++) await addShape27(i);
  await p.waitForTimeout(300);
  const n3 = await els27().count();
  const bottomId = await els27().first().getAttribute("data-element-id");
  await els27().last().click({ force: true });
  await tb27.getByRole("button", { name: "Layers" }).click();
  const lp = p.locator("[data-layers-panel]");
  await lp.waitFor();
  const tabs27 = await lp.getByRole("tab").allInnerTexts();
  const ids = () => lp.locator("[data-layer-id]").evaluateAll((n) => n.map((x) => x.getAttribute("data-layer-id")));
  const before = await ids();
  await lp.locator(`[data-layer-id="${bottomId}"]`).getByRole("button", { name: /^Select layer / }).click();
  const fwdOff0 = await lp.getByRole("button", { name: "Backward", exact: true }).isDisabled();
  await lp.getByRole("button", { name: "To front", exact: true }).click();
  const afterFront = await ids();
  const rows = lp.locator("[data-layer-id]");
  await rows.first().dragTo(rows.last(), { targetPosition: { x: 20, y: 30 } });
  await p.waitForTimeout(200);
  const afterDrag = await ids();
  const hideId = afterDrag[1];
  await lp.locator(`[data-layer-id="${hideId}"]`).getByRole("button", { name: /^Hide / }).click();
  const shown = await els27().count();
  const lockId = afterDrag[0];
  await lp.locator(`[data-layer-id="${lockId}"]`).getByRole("button", { name: /^Lock / }).click();
  await lp.locator(`[data-layer-id="${lockId}"]`).getByRole("button", { name: /^Select layer / }).click();
  const lockedEl = p.locator(`[data-element-id="${lockId}"]`);
  const b0 = await lockedEl.boundingBox();
  await p.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await p.mouse.down();
  await p.mouse.move(b0.x + b0.width / 2 + 80, b0.y + b0.height / 2 + 60, { steps: 6 });
  await p.mouse.up();
  const b1 = await lockedEl.boundingBox();
  await p.keyboard.press("Delete");
  const kept = await lockedEl.count();
  const delOff = await lp.locator(`[data-layer-id="${lockId}"]`).getByRole("button", { name: /^Delete / }).isDisabled();
  const d4 = await saved27();
  const pg4 = d4.pages.find((x) => x.elements.some((e) => e.id === hideId));
  await lp.locator(`[data-layer-id="${lockId}"]`).getByRole("button", { name: /^Unlock / }).click();
  await lp.locator(`[data-layer-id="${lockId}"]`).getByRole("button", { name: /^Delete / }).click();
  const gone = await lockedEl.count();
  await p.keyboard.press("Control+z");
  await p.waitForTimeout(200);
  const back = await lockedEl.count();
  check(
    "B27-4 Layers from the selection toolbar: All (3) / Overlapping tabs, Backward off at the bottom, To front, drag reorder, Hide (visible:false, off the stage), Lock blocks drag + Delete, Unlock → Delete, Ctrl+Z restores",
    n3 === 3 && tabs27[0] === "All (3)" && /^Overlapping \(\d\)$/.test(tabs27[1]) && fwdOff0 && before.at(-1) === bottomId && afterFront[0] === bottomId && afterDrag.at(-1) === afterFront[0] &&
      shown === 2 && pg4.elements.find((e) => e.id === hideId).visible === false && Math.abs(b1.x - b0.x) < 1 && Math.abs(b1.y - b0.y) < 1 && kept === 1 && delOff && gone === 0 && back === 1,
    JSON.stringify({ n3, tabs27, fwdOff0, shown, moved: [Math.round(b1.x - b0.x), Math.round(b1.y - b0.y)], kept, delOff, gone, back }),
  );

  // B27-5. Position popover (Inspector W / H) stays inside the viewport: focusing a field never scrolls the editor sideways.
  // Geometry that used to overflow: Elements panel open, one square selected, so Position sits at the toolbar's right end.
  // Batch 31: since Batch 30 the toolbar wraps inside the viewport, so the precondition only requires the trigger on screen.
  await p.getByRole("button", { name: "Add page", exact: true }).click();
  await p.getByRole("tab", { name: "Elements" }).click();
  await p.getByRole("searchbox", { name: "Search elements" }).fill("square");
  await p.waitForTimeout(300);
  await addShape27(0);
  await tb27.getByRole("button", { name: "Position" }).click();
  const trig27 = await tb27.getByRole("button", { name: "Position" }).boundingBox();
  await p.getByRole("textbox", { name: "Element height" }).click();
  const pos27 = await p.evaluate(() => {
    const d = document.querySelector('[role="dialog"][aria-label="Position"]').getBoundingClientRect();
    const scrolled = [...document.querySelectorAll("*")].filter((n) => n.scrollLeft > 0).length;
    return { left: Math.round(d.left), right: Math.round(d.right), iw: document.documentElement.clientWidth, scrolled };
  });
  pos27.trigger = Math.round(trig27.x + trig27.width / 2);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  check("B27-5 Position popover with W / H stays inside the viewport; focusing Element height scrolls nothing sideways", pos27.trigger >= 0 && pos27.trigger <= pos27.iw && pos27.left >= 8 && pos27.right <= pos27.iw - 8 && pos27.scrolled === 0, JSON.stringify(pos27));

  // B27-6. 375 / 768 / 1024 / 1440: 0 px horizontal overflow with New page ▾, unified search and Layers open.
  const vp27 = [];
  for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(400);
    await p.keyboard.press("Escape");
    if (w < 768 && (await p.locator("#rail-panel").count())) await p.getByRole("button", { name: "Collapse" }).click();
    await p.getByRole("button", { name: "Custom size for a new page" }).click();
    const menu = await p.getByRole("dialog", { name: "New page size" }).boundingBox();
    const ofMenu = await overflow27();
    await p.keyboard.press("Escape");
    const tab = p.getByRole("tab", { name: "Elements" });
    if ((await p.locator("#rail-panel").count()) === 0 || (await tab.getAttribute("aria-selected")) !== "true") await tab.click();
    await p.getByRole("searchbox", { name: "Search elements" }).fill("circle");
    await p.waitForTimeout(400);
    const ofSearch = await overflow27();
    const panel = await p.locator("#rail-panel").boundingBox();
    if (w < 768) await p.getByRole("button", { name: "Collapse" }).click();
    await els27().first().click({ force: true });
    const bar = await tb27.boundingBox();
    await tb27.getByRole("button", { name: "Layers" }).click();
    await p.locator("[data-layers-panel]").waitFor();
    const ofLayers = await overflow27();
    const layers = await p.locator("#rail-panel").boundingBox();
    const inside = (b) => !!b && b.x >= -0.5 && b.x + b.width <= w + 0.5;
    vp27.push({ w, ofMenu, ofSearch, ofLayers, inside: [menu, panel, bar, layers].map(inside).join("") });
  }
  check("B27-6 375 / 768 / 1024 / 1440: 0 px horizontal overflow and New page ▾, search panel, selection toolbar and Layers inside the viewport",
    vp27.every((x) => x.ofMenu <= 0 && x.ofSearch <= 0 && x.ofLayers <= 0 && x.inside === "truetruetruetrue"), JSON.stringify(vp27));

  const h27 = await p.evaluate(() => ({ csp: window.__csp27, unhandled: window.__unhandled27 }));
  check("B27-7 0 console / page errors, 0 CSP violations, 0 unhandled rejections across the Batch 27 flows", err27.length === 0 && h27.csp.length === 0 && h27.unhandled.length === 0, JSON.stringify({ err: err27.slice(0, 3), ...h27 }));
  await ctx.close();
}

// ================= Batch 30: viewport-safe toolbar, unified search repair, hybrid cloud AI (mock upstreams only) =================
{
  const drive30 = createFakeDrive();
  const err30 = [];
  const FX30 = process.env.KANVAS_FAKE_AI_FIXTURES ?? null; // the server's mock-AI fixture file (fake-ai-upstream.mjs), when shared
  const setFx30 = (o) => FX30 && writeFileSync(FX30, JSON.stringify(o));
  setFx30({});
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Hermetic: every non-loopback host is answered locally (registered first, so the Google / Drive fakes win).
  await ctx.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
    const url = route.request().url();
    if (/openverse/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"result_count":0,"page_count":0,"results":[]}' });
    if (/iconify/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" });
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
  });
  await ctx.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
  await routeFakeGoogle(ctx, () => drive30);
  await configureFakeGoogle(ctx);
  await ctx.addInitScript(() => {
    window.__EASEL_BG_REMOVER__ = "mock";
    window.__csp30 = [];
    window.__unhandled30 = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp30.push(`${e.violatedDirective} ${e.blockedURI}`));
    window.addEventListener("unhandledrejection", (e) => window.__unhandled30.push(String(e.reason)));
  });
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err30.push(m.text().slice(0, 200)));
  p.on("pageerror", (e) => err30.push(String(e).slice(0, 200)));
  const ai30 = [];
  p.on("request", (r) => r.url().startsWith(`${BASE}/api/image-ai`) && ai30.push(r.method()));
  const wait30 = async (fn, ms = 15000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      if (await fn().catch(() => false)) return true;
      await p.waitForTimeout(120);
    }
    return false;
  };

  // B30-1. /api/image-ai: request faults answered before any provider; GET says only which providers are configured.
  const probe30 = async (init) => {
    const r = await fetch(`${BASE}/api/image-ai`, init);
    return { s: r.status, cc: r.headers.get("cache-control"), ns: r.headers.get("x-content-type-options"), body: await r.text() };
  };
  const J30 = { "content-type": "application/json", "sec-fetch-site": "same-origin" };
  const pr30 = {
    unauth: await probe30({ method: "POST", headers: J30, body: '{"action":"remove-bg"}' }),
    cross: await probe30({ method: "POST", headers: { ...J30, "sec-fetch-site": "cross-site", authorization: `Bearer ${FAKE_TOKEN}` }, body: "{}" }),
    foreignOrigin: await probe30({ method: "POST", headers: { ...J30, origin: "https://evil.example", authorization: `Bearer ${FAKE_TOKEN}` }, body: "{}" }),
    text: await probe30({ method: "POST", headers: { ...J30, "content-type": "text/plain", authorization: `Bearer ${FAKE_TOKEN}` }, body: "x" }),
    action: await probe30({ method: "POST", headers: { ...J30, authorization: `Bearer ${FAKE_TOKEN}` }, body: '{"action":"drop-tables"}' }),
    svg: await probe30({ method: "POST", headers: { ...J30, authorization: `Bearer ${FAKE_TOKEN}` }, body: JSON.stringify({ action: "remove-bg", image: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+" }) }),
    put: await probe30({ method: "PUT", headers: J30, body: "{}" }),
    big: await probe30({ method: "POST", headers: { ...J30, authorization: `Bearer ${FAKE_TOKEN}` }, body: "x".repeat(6 * 1024 * 1024 + 64) }),
    get: await probe30({ headers: { "sec-fetch-site": "same-origin" } }),
    getCross: await probe30({ headers: { "sec-fetch-site": "cross-site" } }),
  };
  let cfg30 = null;
  try {
    cfg30 = JSON.parse(pr30.get.body);
  } catch {}
  check(
    "B30-1 /api/image-ai: unauthenticated 401, cross-site / foreign Origin 403, non-JSON 415, unknown action 400, SVG data URL 400, PUT 405, > 6 MB 413; GET = { configured: booleans } only, private no-store + nosniff; cross-site GET 403",
    pr30.unauth.s === 401 && pr30.cross.s === 403 && pr30.foreignOrigin.s === 403 && pr30.text.s === 415 && pr30.action.s === 400 && pr30.svg.s === 400 && pr30.put.s === 405 && pr30.big.s === 413 &&
      pr30.get.s === 200 && !!cfg30 && Object.keys(cfg30).join() === "configured" && Object.keys(cfg30.configured).sort().join() === "cloudflare,gemini,modal,ocrSpace" && Object.values(cfg30.configured).every((v) => typeof v === "boolean") &&
      pr30.get.cc === "private, no-store" && pr30.get.ns === "nosniff" && pr30.getCross.s === 403,
    JSON.stringify(Object.fromEntries(Object.entries(pr30).map(([k, v]) => [k, v.s]))),
  );

  await gotoSignedIn(p, `${BASE}/?view=editor`);
  await p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  await p.keyboard.press("Escape");
  // A 600×300 banner: two words of text and a disc of "artwork".
  const b64_30 = await p.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 300;
    const x = c.getContext("2d");
    x.fillStyle = "#1e1b4b";
    x.fillRect(0, 0, 600, 300);
    x.fillStyle = "#ffffff";
    x.font = "bold 44px sans-serif";
    x.fillText("SYMBOL", 60, 80);
    x.font = "bold 36px sans-serif";
    x.fillText("MOTIF", 60, 240);
    x.fillStyle = "#f59e0b";
    x.beginPath();
    x.arc(450, 150, 80, 0, Math.PI * 2);
    x.fill();
    return c.toDataURL("image/png").split(",")[1];
  });
  writeFileSync(join(OUT, "b30-banner.png"), Buffer.from(b64_30, "base64"));
  await p.getByRole("tab", { name: "Uploads" }).click();
  await p.locator('input[type="file"]').setInputFiles(join(OUT, "b30-banner.png"));
  await p.getByRole("button", { name: /b30-banner\.png/ }).first().click();
  const id30 = await p.locator("[data-element-id]").last().getAttribute("data-element-id");
  const photo30 = p.locator(`[data-element-id="${id30}"]`);
  const src30 = () => p.locator(`[data-element-id="${id30}"] img`).first().getAttribute("src");
  const tb30 = () => p.getByRole("toolbar", { name: "Selection toolbar" });
  const region30 = () => p.getByRole("region", { name: "Edit image", exact: true });

  // B30-2. With "Restore original" showing, every toolbar control stays visible, unclipped and clickable at 1440 / 1024 / 768 (Edit image floating over the stage) / 375, and Layers opens the Layers manager.
  await tb30().getByRole("button", { name: "BG Remover", exact: true }).click();
  await tb30().getByRole("button", { name: "Restore original" }).waitFor({ timeout: 30000 });
  const tbRows30 = [];
  for (const [w, h, edit] of [[1440, 900, false], [1024, 768, true], [768, 1024, true], [375, 812, false]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    if (!(await tb30().getByRole("button", { name: "Restore original" }).count())) {
      await p.keyboard.press("Escape");
      await photo30.click({ force: true });
    }
    if (edit && !(await region30().count())) await tb30().getByRole("button", { name: "Edit", exact: true }).click();
    await p.waitForTimeout(250);
    const m = await p.evaluate(() => {
      const t = document.querySelector('[role="toolbar"][aria-label="Selection toolbar"]');
      const ok = (names) => {
        const b = t && [...t.querySelectorAll("button")].find((x) => names.includes(x.getAttribute("aria-label")));
        if (!b) return false;
        const q = b.getBoundingClientRect();
        const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        return q.left >= 0 && q.right <= innerWidth && !!hit && (hit === b || b.contains(hit)) && ![...b.querySelectorAll("span")].some((s) => s.scrollWidth > s.clientWidth + 1);
      };
      return [["Restore original"], ["Layers"], ["Lock", "Unlock"], ["Duplicate (Ctrl+D)"], ["Delete (Del)"]].map(ok).join("");
    });
    const list = p.locator("[data-layers-panel]");
    if (await list.count()) await tb30().getByRole("button", { name: "Layers", exact: true }).click();
    await tb30().getByRole("button", { name: "Layers", exact: true }).click();
    const opens = await wait30(async () => (await list.count()) > 0 && (await list.first().isVisible()), 3000);
    await tb30().getByRole("button", { name: "Layers", exact: true }).click().catch(() => {});
    tbRows30.push({ w, m, opens });
  }
  check("B30-2 'Restore original' + Layers / Lock / Duplicate / Delete visible, never truncated ('Lay…') and clickable at 1440 / 1024 / 768 (Edit image panel over the stage) / 375; Layers opens the Layers manager",
    tbRows30.every((r) => r.m === "truetruetruetruetrue" && r.opens), JSON.stringify(tbRows30));
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(300);
  await p.keyboard.press("Escape");
  await photo30.click({ force: true });
  await tb30().getByRole("button", { name: "Restore original" }).click();

  // B30-3. Unified search: plurals, case, punctuation and multi-word queries answer from the local catalogue.
  await p.keyboard.press("Escape");
  const tab30 = p.getByRole("tab", { name: "Elements" });
  if ((await p.locator("#rail-panel").count()) === 0 || (await tab30.getAttribute("aria-selected")) !== "true") await tab30.click();
  const q30 = {};
  for (const q of ["circles", "Flowers", "arrows!", "3-D", "wedding card", "gold frame"]) {
    await p.getByRole("searchbox", { name: "Search elements" }).fill(q);
    await p.waitForTimeout(450);
    q30[q] = await p.locator("#elements-results [data-catalog-item], #elements-results [data-frame-tile], #elements-results [data-tile]").count();
  }
  await p.getByRole("button", { name: "Clear", exact: true }).first().click();
  check("B30-3 Elements search: 'circles', 'Flowers', 'arrows!', '3-D', 'wedding card', 'gold frame' all list local elements (plural / punctuation folding, closest matches for multi-word)", Object.values(q30).every((n) => n > 0), JSON.stringify(q30));
  await p.keyboard.press("Escape");

  // B30-4. Grab Text: cloud first, honest badge, numbered preview boxes; an unticked box is never converted or erased; ONE undo.
  const gemini30 = !!FX30;
  setFx30({ gemini: { blocks: [{ text: "SYMBOL", box_2d: [140, 90, 290, 330], colorHex: "#ffffff", fontWeight: "bold" }, { text: "MOTIF", box_2d: [680, 90, 820, 300], colorHex: "#ffffff", fontWeight: "bold" }] } });
  await photo30.click({ force: true });
  if (!(await region30().count())) await tb30().getByRole("button", { name: "Edit", exact: true }).click();
  await region30().waitFor();
  if (await region30().getByRole("button", { name: "Go back" }).count()) await region30().getByRole("button", { name: "Go back" }).first().click();
  await region30().locator('[data-tool-tile="Grab Text"]').click();
  const gt30 = region30().locator("[data-tool-view='grabtext']");
  await gt30.getByRole("button", { name: "Find text" }).click();
  await wait30(async () => (await gt30.locator("[data-grabtext-count]").count()) === 1, 120000);
  const g30 = {
    lines: Number((await gt30.locator("[data-grabtext-count]").getAttribute("data-grabtext-count").catch(() => "0")) ?? 0),
    badge: await gt30.locator("[data-engine-badge]").first().getAttribute("data-engine-label").catch(() => null),
    boxes: await gt30.locator("[data-grabtext-box]").count(),
  };
  const orig30 = await src30();
  const n30 = await p.locator("[data-element-id]").count();
  if (g30.boxes >= 2) await gt30.locator('[data-grabtext-box="1"]').click();
  g30.rows = await gt30.getByRole("list", { name: "Detected text" }).locator("li").evaluateAll((ns) => ns.map((n) => !!n.querySelector("input[type=checkbox]")?.checked));
  const want30 = g30.rows.filter(Boolean).length;
  await gt30.getByRole("button", { name: "Convert to editable text" }).click();
  await wait30(async () => (await p.locator("[data-element-id]").count()) === n30 + want30, 30000);
  g30.made = (await p.locator("[data-element-id]").count()) - n30;
  g30.texts = (await p.locator("[data-element-id] .easel-text").allInnerTexts()).slice(-2);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Control+z");
  g30.undone = await wait30(async () => (await p.locator("[data-element-id]").count()) === n30 && (await src30()) === orig30, 5000);
  check(
    gemini30
      ? "B30-4 Grab Text (mocked Gemini): 'Cloud AI · Gemini' badge, numbered preview boxes = lines; unticking box 2 keeps 'MOTIF' out of the conversion; Convert = 1 layer; ONE Ctrl+Z"
      : "B30-4 Grab Text (no cloud fixture: Gemini 401): honest 'Local mode' badge, numbered preview boxes = lines, ticked lines converted; ONE Ctrl+Z",
    g30.lines >= 1 && g30.boxes === g30.lines && g30.made === want30 && want30 >= 1 && g30.undone &&
      (gemini30 ? g30.badge === "Cloud AI · Gemini" && g30.lines === 2 && want30 === 1 && !g30.texts.some((t) => /MOTIF/.test(t)) : g30.badge === "Local mode"),
    JSON.stringify(g30),
  );
  setFx30({});

  // B30-5. BG Generator: 0 requests while the sheet is open; Generate (mock Cloudflare) → preview → Apply in place; ONE undo.
  await photo30.click({ force: true });
  if (!(await region30().count())) await tb30().getByRole("button", { name: "Edit", exact: true }).click();
  if (await region30().getByRole("button", { name: "Go back" }).count()) await region30().getByRole("button", { name: "Go back" }).first().click();
  const ai0 = ai30.length;
  await region30().locator('[data-tool-tile="BG Generator"]').click();
  const sheet30 = region30().locator("[data-tool-view='tier2']");
  await sheet30.waitFor();
  await p.waitForTimeout(400);
  const quiet30 = ai30.length === ai0;
  await sheet30.getByRole("textbox", { name: "Background prompt" }).fill("soft marigold bokeh");
  const before30 = await src30();
  await sheet30.getByRole("button", { name: "Generate", exact: true }).click();
  const prev30 = await wait30(async () => (await sheet30.locator('[data-bg-generate-preview="after"]').count()) === 1 || (await sheet30.locator("[data-bg-generate-error]").count()) === 1, 40000);
  const genErr30 = await sheet30.locator("[data-bg-generate-error]").innerText().catch(() => null);
  if (!genErr30) await sheet30.getByRole("button", { name: "Apply", exact: true }).click();
  const applied30 = await wait30(async () => (await src30()) !== before30, 10000);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Control+z");
  const undone30 = await wait30(async () => (await src30()) === before30, 5000);
  check("B30-5 BG Generator: honest Tier-2 sheet, 0 requests on open; Generate (mock Cloudflare) → before / after preview → Apply replaces the image in place; ONE Ctrl+Z restores", quiet30 && prev30 && !genErr30 && applied30 && undone30, JSON.stringify({ quiet30, prev30, genErr30, applied30, undone30 }));

  const h30 = await p.evaluate(() => ({ csp: window.__csp30, unhandled: window.__unhandled30 }));
  check("B30-6 0 console / page errors, 0 CSP violations, 0 unhandled rejections across the Batch 30 flows", err30.length === 0 && h30.csp.length === 0 && h30.unhandled.length === 0, JSON.stringify({ err: err30.slice(0, 3), ...h30 }));
  await ctx.close();
}

// ================= Batch 31: Canva-layout Adjust panel (pixel engine) + border-safe local inpainting =================
{
  const drive31 = createFakeDrive();
  const err31 = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
    const url = route.request().url();
    if (/openverse/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"result_count":0,"page_count":0,"results":[]}' });
    if (/iconify/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" });
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
  });
  await ctx.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
  await routeFakeGoogle(ctx, () => drive31);
  await configureFakeGoogle(ctx);
  await ctx.addInitScript(() => {
    window.__EASEL_BG_REMOVER__ = "mock";
    window.__csp31 = [];
    window.__unhandled31 = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp31.push(`${e.violatedDirective} ${e.blockedURI}`));
    window.addEventListener("unhandledrejection", (e) => window.__unhandled31.push(String(e.reason)));
  });
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err31.push(m.text().slice(0, 200)));
  p.on("pageerror", (e) => err31.push(String(e).slice(0, 200)));
  const wait31 = async (fn, ms = 20000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      if (await fn().catch(() => false)) return true;
      await p.waitForTimeout(120);
    }
    return false;
  };
  await gotoSignedIn(p, `${BASE}/?view=editor`);
  await p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  await p.keyboard.press("Escape");

  /** Draws a PNG in the page and saves it for the upload input. */
  const png31 = async (name, kind) => {
    const b64 = await p.evaluate((kind) => {
      const c = document.createElement("canvas");
      c.width = 400;
      c.height = 300;
      const x = c.getContext("2d");
      if (kind === "photo") {
        x.fillStyle = "#3a4a5c";
        x.fillRect(0, 0, 400, 300);
        x.fillStyle = "#c8782d";
        x.beginPath();
        x.arc(200, 150, 80, 0, Math.PI * 2);
        x.fill();
        x.fillStyle = "#2f8f3a";
        x.fillRect(300, 210, 70, 60);
      } else {
        for (let j = 0; j < 300; j += 10)
          for (let i = 0; i < 400; i += 10) {
            x.fillStyle = ((i + j) / 10) % 2 ? "#beb198" : "#d2c3a8";
            x.fillRect(i, j, 10, 10);
          }
        x.fillStyle = "#e6d5b8";
        x.fillRect(36, 36, 328, 228);
        x.fillStyle = "#c81e3c";
        x.beginPath();
        x.arc(200, 150, 50, 0, Math.PI * 2);
        x.fill();
      }
      return c.toDataURL("image/png").split(",")[1];
    }, kind);
    writeFileSync(join(OUT, name), Buffer.from(b64, "base64"));
    return join(OUT, name);
  };
  const upload31 = async (file, name) => {
    await p.getByRole("tab", { name: "Uploads" }).click();
    await p.locator('input[type="file"]').setInputFiles(file);
    await p.getByRole("button", { name: new RegExp(name.replace(".", "\\.")) }).first().click();
    const id = await p.locator("[data-element-id]").last().getAttribute("data-element-id");
    await wait31(async () => (await p.locator(`[data-element-id="${id}"] img`).first().getAttribute("src"))?.startsWith("data:image/"));
    return id;
  };
  const src31 = (id) => p.locator(`[data-element-id="${id}"] img`).first().getAttribute("src");
  const filter31 = (id) => p.locator(`[data-element-id="${id}"] img`).first().evaluate((n) => getComputedStyle(n.parentElement).filter);
  /** RGB at relative points (0..1) of an image source. */
  const px31 = (src, pts) =>
    p.evaluate(
      async ([src, pts]) => {
        const im = new Image();
        im.src = src;
        await im.decode();
        const c = document.createElement("canvas");
        c.width = im.naturalWidth;
        c.height = im.naturalHeight;
        const x = c.getContext("2d");
        x.drawImage(im, 0, 0);
        return pts.map(([u, v]) => [...x.getImageData(Math.min(c.width - 1, Math.floor(u * c.width)), Math.min(c.height - 1, Math.floor(v * c.height)), 1, 1).data.slice(0, 3)]);
      },
      [src, pts],
    );
  const tb31 = () => p.getByRole("toolbar", { name: "Selection toolbar" });
  const region31 = () => p.getByRole("region", { name: "Edit image", exact: true });
  const panel31 = () => p.locator("[data-adjust-panel]");
  const blur31 = () => p.evaluate(() => document.activeElement?.blur());
  const undo31 = async () => {
    await blur31();
    await p.keyboard.press("Control+z");
  };
  const openAdjust31 = async (id) => {
    if (!(await panel31().count())) {
      await p.locator(`[data-element-id="${id}"]`).click({ force: true });
      if (!(await region31().count())) await tb31().getByRole("button", { name: "Edit", exact: true }).click();
      await region31().getByRole("button", { name: "Adjust", exact: true }).click();
    }
    await panel31().waitFor({ timeout: 15000 });
  };

  // A dim photo: slate background, an orange disc (subject) and a green tag (second subject colour).
  const file31 = await png31("b31-photo.png", "photo");
  const id31 = await upload31(file31, "b31-photo.png");
  const base31 = await src31(id31);
  await openAdjust31(id31);

  // B31-1. Canva layout + every slider: area pills, Auto-adjust, 4 groups, 13 slider rows (range + number box), Invert switch, colour-edit swatches → HSL sliders recolour the canvas, Reset = 1 step.
  const layout31 = await p.evaluate(() => {
    const panel = document.querySelector("[data-adjust-panel]");
    const radios = [...panel.querySelectorAll('[role="radiogroup"][aria-label="Select area"] [role="radio"]')].map((r) => `${r.textContent}:${r.getAttribute("aria-checked")}`);
    const groups = [...panel.querySelectorAll("[data-adjust-group]")].map((g) => g.getAttribute("data-adjust-group"));
    const rows = [...panel.querySelectorAll("[data-adjust-row]")].map((r) => r.getAttribute("data-adjust-row"));
    const both = rows.every((n) => panel.querySelector(`input[type="range"][aria-label="${n}"]`) && panel.querySelector(`[role="spinbutton"][aria-label="${n}"]`));
    return { radios, groups, rows, both, auto: !!panel.querySelector("button") && [...panel.querySelectorAll("button")].some((b) => b.textContent.trim() === "Auto-adjust"), invert: !!panel.querySelector('[role="switch"][aria-label="Invert"]'), close: !!panel.querySelector('[aria-label="Close adjust"]'), back: !!panel.querySelector('[aria-label="Go back"]') };
  });
  await wait31(async () => (await p.locator("[data-swatch]:not([disabled])").count()) >= 3);
  const swatches31 = await p.locator("[data-swatch]").evaluateAll((n) => n.map((x) => x.getAttribute("data-swatch")));
  // Temperature +60 (pixel engine): warmer pixels after the settle commit.
  await panel31().getByRole("slider", { name: "Temperature" }).fill("60");
  const warmOk = await wait31(async () => (await src31(id31)) !== base31 && (await src31(id31)).startsWith("data:image/png"));
  const [bg0, warm] = [(await px31(base31, [[0.05, 0.05]]))[0], (await px31(await src31(id31), [[0.05, 0.05]]))[0]];
  const warmer = warm[0] - warm[2] > bg0[0] - bg0[2] + 10;
  // Number boxes: free typing, clamp on Enter, Escape reverts.
  const box = (n) => panel31().getByRole("spinbutton", { name: n, exact: true });
  await box("Shadows").click();
  await box("Shadows").fill("250");
  await box("Shadows").press("Enter");
  const clamped = await wait31(async () => (await box("Shadows").inputValue()) === "100" && (await panel31().getByRole("slider", { name: "Shadows" }).inputValue()) === "100", 3000);
  await box("Highlights").click();
  await box("Highlights").fill("77");
  await box("Highlights").press("Escape");
  const reverted = await wait31(async () => (await box("Highlights").inputValue()) === "0", 3000);
  // Double-click the thumb resets a slider to 0.
  await panel31().getByRole("slider", { name: "Shadows" }).dblclick();
  const dbl = await wait31(async () => (await panel31().getByRole("slider", { name: "Shadows" }).inputValue()) === "0", 3000);
  // Colour edit: the orange swatch → HSL sliders → Hue +80 recolours the disc, the background stays.
  const orange = swatches31.find((h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    return r > 150 && g > 80 && g < 160 && b < 90;
  });
  let hueOk = false;
  let hueDetail = {};
  if (orange) {
    await p.locator(`[data-swatch="${orange}"]`).click();
    await p.locator("[data-colour-edit-sliders]").waitFor({ timeout: 5000 });
    const before = await src31(id31);
    await blur31();
    await p.waitForTimeout(700);
    const stable = await src31(id31);
    await panel31().getByRole("slider", { name: "Selected colour hue" }).fill("80");
    await wait31(async () => (await src31(id31)) !== stable);
    await p.waitForTimeout(900);
    const [d0, b0] = await px31(stable, [[0.5, 0.5], [0.05, 0.05]]);
    const [d1, b1] = await px31(await src31(id31), [[0.5, 0.5], [0.05, 0.05]]);
    const dd = Math.max(...d0.map((v, i) => Math.abs(v - d1[i])));
    const db = Math.max(...b0.map((v, i) => Math.abs(v - b1[i])));
    hueOk = dd > 30 && db < 4 && (await p.locator("[data-colour-edit-sliders]").getByRole("slider").count()) === 3 && (await p.getByRole("button", { name: "Reset colour" }).isEnabled());
    hueDetail = { before: before.length, d0, d1, b0, b1 };
  }
  // Legacy Brightness (All) is still the CSS path; Reset adjustments restores base + filter in ONE step, and ONE Ctrl+Z brings everything back.
  await panel31().getByRole("slider", { name: "Brightness" }).fill("30");
  const cssB = (await filter31(id31)).includes("brightness(1.3)");
  await blur31();
  await p.waitForTimeout(900);
  const adjSrc = await src31(id31);
  await p.getByRole("button", { name: "Reset adjustments" }).click();
  const resetOk = await wait31(async () => (await src31(id31)) === base31 && (await filter31(id31)) === "none", 5000);
  const resetDisabled = await p.getByRole("button", { name: "Reset adjustments" }).isDisabled();
  await undo31();
  const undoOk = await wait31(async () => (await src31(id31)) === adjSrc && (await filter31(id31)).includes("brightness(1.3)"), 5000);
  check(
    "B31-1 Adjust (Canva layout): ← Adjust + ×, All / Background / Foreground pills (All selected), Auto-adjust, White balance · Light · Colour · Texture, 13 slider rows each with range + number box, Invert switch; Temperature warms real pixels (lossless PNG); number box clamps on Enter / reverts on Escape; double-click resets; colour swatches → Hue moves the orange disc only; Brightness stays CSS; Reset = base in 1 step, 1 Ctrl+Z restores",
    layout31.radios.join() === "All:true,Background:false,Foreground:false" && layout31.groups.join() === "White balance,Light,Colour,Texture" && layout31.rows.length === 13 && layout31.both && layout31.auto && layout31.invert && layout31.close && layout31.back &&
      swatches31.length >= 3 && warmOk && warmer && clamped && reverted && dbl && hueOk && cssB && resetOk && resetDisabled && undoOk,
    JSON.stringify({ layout31, swatches31, warmOk, warmer, clamped, reverted, dbl, hueOk, hueDetail, cssB, resetOk, resetDisabled, undoOk }),
  );

  // B31-2. Auto-adjust populates sliders (legacy + pixel in ONE step), Invert, Background area (subject untouched), atomic undo, and F5 keeps the baked pixels + CSS.
  await p.getByRole("button", { name: "Reset adjustments" }).click();
  await wait31(async () => (await src31(id31)) === base31, 5000);
  await p.getByRole("button", { name: "Auto-adjust" }).click();
  const autoOk = await wait31(async () => Number(await panel31().getByRole("slider", { name: "Brightness" }).inputValue()) > 0 && (await filter31(id31)).includes("brightness("), 8000);
  await p.waitForTimeout(900);
  const autoSrc = await src31(id31);
  await undo31();
  const autoUndo = await wait31(async () => (await src31(id31)) === base31 && (await filter31(id31)) === "none", 5000);
  await p.keyboard.press("Control+y");
  await wait31(async () => (await src31(id31)) === autoSrc, 5000);
  await p.getByRole("switch", { name: "Invert" }).click();
  const invOk = await wait31(async () => (await src31(id31)) !== autoSrc && (await p.getByRole("switch", { name: "Invert" }).getAttribute("aria-checked")) === "true", 8000);
  await p.waitForTimeout(700);
  const invSrc = await src31(id31);
  const [ia, ib] = [(await px31(autoSrc, [[0.05, 0.05]]))[0], (await px31(invSrc, [[0.05, 0.05]]))[0]];
  const invMath = ia.every((v, i) => Math.abs(255 - v - ib[i]) <= 2);
  await undo31();
  await wait31(async () => (await src31(id31)) === autoSrc, 5000);
  await p.getByRole("radio", { name: "Background" }).click();
  const bgArea = await wait31(async () => (await p.getByRole("radio", { name: "Background" }).getAttribute("aria-checked")) === "true", 15000);
  await panel31().getByRole("slider", { name: "Brightness" }).fill("60");
  const bgOk = await wait31(async () => (await src31(id31)) !== autoSrc, 8000);
  await p.waitForTimeout(900);
  const bgSrc = await src31(id31);
  const [[s0, c0], [s1, c1]] = [await px31(autoSrc, [[0.5, 0.5], [0.05, 0.05]]), await px31(bgSrc, [[0.5, 0.5], [0.05, 0.05]])];
  const subjectSame = s0.every((v, i) => v === s1[i]);
  const bgBrighter = c1.reduce((a, v) => a + v, 0) > c0.reduce((a, v) => a + v, 0) + 40;
  const cssKept = (await filter31(id31)).includes("brightness(");
  await undo31();
  const bgUndo = await wait31(async () => (await src31(id31)) === autoSrc, 5000);
  await p.keyboard.press("Control+y");
  const bgRedo = await wait31(async () => (await src31(id31)) === bgSrc, 5000);
  await p.waitForTimeout(1200);
  await reloadSignedIn(p);
  await p.locator(`[data-element-id="${id31}"]`).waitFor({ timeout: 20000 });
  const reloadOk = await wait31(async () => (await src31(id31)) === bgSrc && (await filter31(id31)).includes("brightness("), 10000);
  await openAdjust31(id31);
  const areaKept = (await p.getByRole("radio", { name: "Background" }).getAttribute("aria-checked")) === "true";
  check(
    "B31-2 Auto-adjust fills Brightness (CSS) + pixel sliders in ONE step (1 Ctrl+Z = original); Invert = 255 − value; Background area brightens the background while the subject stays byte-identical; ONE Ctrl+Z undoes / Ctrl+Y redoes the area edit; F5 keeps baked pixels, CSS and the area",
    autoOk && autoUndo && invOk && invMath && bgArea && bgOk && subjectSame && bgBrighter && cssKept && bgUndo && bgRedo && reloadOk && areaKept,
    JSON.stringify({ autoOk, autoUndo, invOk, invMath, ia, ib, bgArea, bgOk, subjectSame, s0, s1, c0, c1, bgBrighter, cssKept, bgUndo, bgRedo, reloadOk, areaKept }),
  );

  // B31-3. Magic Grab on a framed-beige photo (local engine, no Modal): the patched interior is clean beige — no frame pattern copied in.
  // The mock subject model keys on the top-left colour, so the frame is a tan checker (within its background range) around a beige field.
  await p.keyboard.press("Escape");
  const fr31 = await png31("b31-framed.png", "framed");
  const idF = await upload31(fr31, "b31-framed.png");
  const before3 = await p.locator("[data-element-id]").count();
  await p.locator(`[data-element-id="${idF}"]`).click({ force: true });
  if (!(await region31().count())) await tb31().getByRole("button", { name: "Edit", exact: true }).click();
  if (await panel31().count()) await panel31().getByRole("button", { name: "Go back" }).click();
  await region31().locator('[data-tool-tile="Magic Grab"]').click();
  await region31().getByRole("button", { name: "Grab subject" }).click();
  const grabbed = await wait31(async () => (await p.locator("[data-element-id]").count()) === before3 + 1, 60000);
  const bgF = await src31(idF);
  const clean = await p.evaluate(async (src) => {
    const im = new Image();
    im.src = src;
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.naturalWidth;
    c.height = im.naturalHeight;
    const x = c.getContext("2d");
    x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const k = c.width / 400;
    let n = 0;
    let good = 0;
    let leak = 0;
    for (let y = 0; y < c.height; y++)
      for (let xx = 0; xx < c.width; xx++) {
        if ((xx / k - 200) ** 2 + (y / k - 150) ** 2 > 54 * 54) continue;
        const i = (y * c.width + xx) * 4;
        const e = Math.max(Math.abs(d[i] - 0xe6), Math.abs(d[i + 1] - 0xd5), Math.abs(d[i + 2] - 0xb8));
        n++;
        if (e < 25) good++;
        if (e > 30) leak++;
      }
    return { n, good: good / n, leak };
  }, bgF);
  check("B31-3 Magic Grab on a framed beige photo (local border-safe inpainting): > 98 % of the old subject area is beige (max RGB error < 25), 0 frame-coloured pixels copied in", grabbed && clean.good > 0.98 && clean.leak === 0, JSON.stringify({ grabbed, clean }));
  await undo31();

  // B31-4. Adjust open at 375 / 768 / 1024 / 1440: 0 px horizontal overflow, the panel inside the viewport; 0 console / CSP errors overall.
  await openAdjust31(id31);
  const vp31 = [];
  for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [375, 812]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(400);
    vp31.push(
      await p.evaluate(() => {
        const r = document.querySelector("[data-adjust-panel]")?.getBoundingClientRect();
        const iw = document.documentElement.clientWidth;
        return { w: iw, over: document.documentElement.scrollWidth - iw, open: !!r, inside: !!r && r.left >= -0.5 && r.right <= iw + 0.5 };
      }),
    );
  }
  check("B31-4 Adjust open at 1440 / 1024 / 768 / 375: 0 px horizontal overflow and the panel inside the viewport", vp31.every((v) => v.over <= 0 && v.open && v.inside), JSON.stringify(vp31));
  const h31 = await p.evaluate(() => ({ csp: window.__csp31, unhandled: window.__unhandled31 }));
  check("B31-5 0 console / page errors, 0 CSP violations, 0 unhandled rejections across the Batch 31 flows", err31.length === 0 && h31.csp.length === 0 && h31.unhandled.length === 0, JSON.stringify({ err: err31.slice(0, 3), ...h31 }));
  await ctx.close();
}

// ================= Batch 32: shared Kahani Team library (Kanvas), Canva frames, no text highlight, frame delete, Page menu =================
{
  const TEAM_DIR = process.env.KANVAS_TEAM_DRIVE_LOCAL_DIR;
  check("B32-0 harness: team library on the local test driver + server-side fake Google", !!TEAM_DIR && !!process.env.KANVAS_FAKE_SHARE_FIXTURES, "start with KANVAS_TEAM_DRIVE_LOCAL_DIR and the fake-share preload");
  const TOK_A = `${FAKE_TOKEN}-a32`;
  const TOK_B = `${FAKE_TOKEN}-b32`;
  const A32 = { displayName: "Salman", emailAddress: "salman@kahanievents.in" };
  const B32 = { displayName: "Designer", emailAddress: "designer@kahanievents.in" };
  const who = (u) => ({ email: u.emailAddress, email_verified: true, hd: "kahanievents.in", name: u.displayName });
  shareFx({ __userinfo_by_token__: { [TOK_A]: who(A32), [TOK_B]: who(B32) } });
  const folder32 = `B32 Sharma Wedding ${Date.now().toString(36).slice(-5)}`;
  const err32 = [];
  const ctx32 = async (user, token, viewport = { width: 1440, height: 900 }) => {
    const drive = createFakeDrive({ user, tokens: [token] });
    const c = await browser.newContext({ viewport, teamTab: true });
    await c.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
      const url = route.request().url();
      if (/openverse|iconify/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: /openverse/.test(url) ? '{"result_count":0,"page_count":0,"results":[]}' : "{}" });
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
    });
    await c.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
    await routeFakeGoogle(c, () => drive);
    await configureFakeGoogle(c);
    await c.addInitScript((t) => {
      window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { token: t });
      window.__csp32 = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__csp32.push(`${e.violatedDirective} ${e.blockedURI}`));
    }, token);
    const p = await c.newPage();
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err32.push(m.text().slice(0, 200)));
    p.on("pageerror", (e) => err32.push(String(e).slice(0, 200)));
    return { c, p };
  };
  /** A viewport point on the grey pasteboard that no element, drawer or overlay covers (scanned in from the corners). */
  const emptyPoint32 = (p) =>
    p.evaluate(() => {
      const el = document.querySelector("[data-stage-scroll]");
      const sc = el.getBoundingClientRect();
      const ok = (x, y) => {
        const t = document.elementFromPoint(x, y);
        return !!t && (t === el || (el.contains(t) && !!t.dataset.stageBackdrop));
      };
      for (let k = 24; k < 260; k += 6)
        for (const [x, y] of [[sc.right - k, sc.bottom - k], [sc.left + k, sc.bottom - k], [sc.right - k, sc.top + k], [sc.left + k, sc.top + k]]) if (ok(x, y)) return [x, y];
      return null;
    });
  /** Click the grey pasteboard (stage backdrop): nothing selected. */
  const deselect32 = async (p) => {
    const [x, y] = await emptyPoint32(p);
    await p.mouse.click(x, y);
    await p.waitForTimeout(100);
  };
  const wait32 = async (p, fn, ms = 20000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      if (await fn().catch(() => false)) return true;
      await p.waitForTimeout(120);
    }
    return false;
  };
  const tab32 = async (p, name) => {
    const t = p.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name, exact: true });
    if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
  };
  const title32 = (p) => p.getByLabel("Design title").inputValue();
  const pages32 = async (p) => {
    await p.waitForTimeout(300);
    return p.evaluate(() => [...document.querySelectorAll('ol[aria-label="Pages"] button[aria-label]')].filter((b) => /^Page \d+(: .*)?$/.test(b.getAttribute("aria-label"))).length);
  };
  const api32 = (p, method, path, token) => p.evaluate(async ([m, u, t]) => {
    const r = await fetch(u, { method: m, credentials: "omit", headers: t ? { authorization: `Bearer ${t}` } : {} });
    return { status: r.status, cc: r.headers.get("cache-control"), body: (await r.text()).slice(0, 300) };
  }, [method, path, token]);

  // ---- User A uploads to Kahani Team, makes a team folder and saves a design into it.
  const A = await ctx32(A32, TOK_A);
  await gotoSignedIn(A.p, `${BASE}/?view=editor`);
  await A.p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  await tab32(A.p, "Uploads");
  const libTabs = A.p.getByRole("tablist", { name: "Uploads library" });
  const teamTabSel = await libTabs.getByRole("tab", { name: "Kahani Team" }).getAttribute("aria-selected");
  const venue32 = `b32-venue-${folder32.slice(-5)}.png`;
  const png32 = join(OUT, venue32);
  writeFileSync(png32, makePng(320, 200, [200, 60, 90]));
  await A.p.getByLabel("Upload images to Kahani Team").setInputFiles(png32);
  const tileA = A.p.locator("[data-team-upload]").filter({ has: A.p.getByRole("button", { name: `Add ${venue32} from Kahani Team` }) });
  await tileA.first().waitFor({ timeout: 20000 });
  const uploadId = await tileA.first().getAttribute("data-team-upload");
  const aCanDelete = await A.p.getByRole("button", { name: `Delete ${venue32} from Kahani Team` }).count();
  await tab32(A.p, "Projects");
  await A.p.getByRole("tablist", { name: "Projects view" }).getByRole("tab", { name: "Kahani Team" }).click();
  await A.p.locator("[data-team-projects]").waitFor({ timeout: 15000 });
  await A.p.getByRole("button", { name: "New folder", exact: true }).click();
  await A.p.getByLabel("New team folder name").fill(folder32);
  await A.p.getByRole("button", { name: "Create", exact: true }).click();
  await A.p.getByRole("button", { name: `Open team folder ${folder32}` }).click();
  await A.p.getByRole("navigation", { name: "Team folder path" }).getByText(folder32, { exact: true }).waitFor({ timeout: 15000 });
  const titleA = `B32 Mandap moodboard ${folder32.slice(-5)}`;
  await A.p.getByLabel("Design title").fill(titleA);
  await A.p.keyboard.press("Enter");
  await A.p.getByRole("button", { name: "Save to Kahani Team" }).click();
  await A.p.getByRole("button", { name: `Open team design ${titleA}` }).waitFor({ timeout: 15000 });
  check("B32-1a User A: Uploads opens on Kahani Team; the PNG upload, a team folder and a saved design land in Kanvas", teamTabSel === "true" && !!uploadId && aCanDelete === 1, JSON.stringify({ teamTabSel, uploadId, aCanDelete, titleA }));

  // ---- User B (another teammate, another browser) sees all of it; can't delete A's items.
  const B = await ctx32(B32, TOK_B);
  await gotoSignedIn(B.p, `${BASE}/`);
  await B.p.getByRole("tab", { name: "Kahani Team" }).first().click();
  const homeFolder = await B.p.getByRole("button", { name: `Open team folder ${folder32}` }).waitFor({ timeout: 15000 }).then(() => true, () => false);
  await B.p.goto(`${BASE}/?view=editor`);
  await B.p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  await tab32(B.p, "Uploads");
  const tileB = B.p.locator(`[data-team-upload="${uploadId}"]`);
  await tileB.waitFor({ timeout: 20000 });
  const thumbOk = await wait32(B.p, () => tileB.locator("img").evaluate((i) => i.complete && i.naturalWidth === 320));
  const thumbSrc = await tileB.locator("img").getAttribute("src");
  const bDeleteBtn = await B.p.getByRole("button", { name: `Delete ${venue32} from Kahani Team` }).count();
  const uploader = await tileB.locator("[data-uploader]").textContent();
  const delB = await api32(B.p, "DELETE", `/api/team-drive/item/${uploadId}`, TOK_B);
  const anon = await api32(B.p, "GET", `/api/team-drive/file/${uploadId}`, null);
  const anonList = await api32(B.p, "GET", "/api/team-drive/uploads", null);
  const qsTok = await api32(B.p, "GET", `/api/team-drive/uploads?access_token=${TOK_B}`, null);
  const cross = await B.p.request.get(`${BASE}/api/team-drive/uploads`, { headers: { authorization: `Bearer ${TOK_B}`, "sec-fetch-site": "cross-site" } });
  const idor = await api32(B.p, "GET", "/api/team-drive/file/..%2F..%2Fetc%2Fpasswd", TOK_B);
  const leak = [delB, anon, anonList, qsTok, idor].map((r) => r.body).join(" ");
  check("B32-1b User B sees A's upload (by Salman, real bytes through the same-origin cookie proxy) and A's folder on Home", homeFolder && thumbOk && thumbSrc === `/api/team-drive/file/${uploadId}` && /Salman/.test(uploader ?? ""), JSON.stringify({ homeFolder, thumbOk, thumbSrc, uploader }));
  check(
    "B32-1c API: B can't delete A's upload (403 FORBIDDEN), anonymous 401, ?access_token= ignored, cross-site 403, ../ 400/404, no-store, no leaked tokens",
    bDeleteBtn === 0 && delB.status === 403 && /FORBIDDEN/.test(delB.body) && anon.status === 401 && anonList.status === 401 && qsTok.status === 401 && cross.status() === 403 && [400, 404].includes(idor.status) && delB.cc === "private, no-store" && !/fake-access-token|eyJ|PRIVATE KEY|at \w+ \(/.test(leak),
    JSON.stringify({ bDeleteBtn, delB, anon: anon.status, anonList: anonList.status, qsTok: qsTok.status, cross: cross.status(), idor: idor.status }),
  );
  await tab32(B.p, "Projects");
  await B.p.getByRole("tablist", { name: "Projects view" }).getByRole("tab", { name: "Kahani Team" }).click();
  await B.p.getByRole("button", { name: `Open team folder ${folder32}` }).click();
  await B.p.getByRole("button", { name: `Open team design ${titleA}` }).click();
  const openedB = await wait32(B.p, async () => (await title32(B.p)) === titleA);
  const bDelDesign = await B.p.getByRole("button", { name: `Delete team design ${titleA}` }).count();
  check("B32-1d B opens A's team design from Kanvas (read-only for B: no delete)", openedB && bDelDesign === 0, JSON.stringify({ openedB, bDelDesign }));
  await A.c.close();

  // ---- B32-2 Canva frames: click-fill, panel drag-fill, canvas image drag into a frame (ring + preview, 1 undo step).
  const p = B.p;
  const elsB = () => p.locator("#canvas [data-element-id]");
  await p.getByRole("button", { name: "Add page" }).waitFor();
  await p.keyboard.press("Escape");
  await tab32(p, "Elements");
  await p.getByRole("region", { name: "Browse categories" }).getByRole("button", { name: "Frames", exact: true }).click();
  await p.getByRole("tabpanel", { name: "Elements" }).getByRole("button", { name: "Add Circle frame to the canvas", exact: true }).first().click();
  const frameId = await elsB().last().getAttribute("data-element-id");
  const frame = p.locator(`[data-element-id="${frameId}"]`);
  const n0 = await elsB().count();
  await tab32(p, "Uploads");
  await tileB.getByRole("button").first().click();
  const clickFill = await wait32(p, async () => (await frame.locator('[data-frame="filled"]').count()) === 1);
  const n1 = await elsB().count();
  await p.keyboard.press("Control+z");
  const clickUndo = await wait32(p, async () => (await frame.locator('[data-frame="empty"]').count()) === 1);
  // drag the team tile from the panel onto the frame
  await tileB.getByRole("button").first().hover();
  await wait32(p, async () => (await tileB.getByRole("button").first().getAttribute("draggable")) === "true");
  await tileB.getByRole("button").first().dragTo(frame, { force: true });
  const dragFill = await wait32(p, async () => (await frame.locator('[data-frame="filled"]').count()) === 1);
  const n2 = await elsB().count();
  await p.keyboard.press("Control+z");
  await wait32(p, async () => (await frame.locator('[data-frame="empty"]').count()) === 1);
  check("B32-2a clicking a team upload fills the selected frame; dragging it from the panel onto the frame fills it (1 step each)", clickFill && clickUndo && dragFill && n1 === n0 && n2 === n0, JSON.stringify({ clickFill, clickUndo, dragFill, n0, n1, n2 }));
  // move the frame off the centre (a click-add over a frame at the centre fills it, since Batch 3), insert a standalone
  // copy at the centre (nothing selected), then drag that image into the frame
  let fb = await frame.boundingBox();
  await p.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await p.mouse.down();
  await p.mouse.move(fb.x + fb.width / 2 - 320, fb.y + fb.height / 2, { steps: 8 });
  await p.mouse.up();
  await deselect32(p);
  await tileB.getByRole("button").first().click();
  const inserted = await wait32(p, async () => (await elsB().count()) === n0 + 1);
  const imgId = await elsB().last().getAttribute("data-element-id");
  const img = p.locator(`[data-element-id="${imgId}"]`);
  fb = await frame.boundingBox();
  const ib = await img.boundingBox();
  await p.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await p.mouse.down();
  await p.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2, { steps: 10 });
  await p.waitForTimeout(150);
  const mid = await p.evaluate((id) => ({ ring: document.querySelector("[data-frame-drop-target]")?.getAttribute("data-frame-drop-target") ?? null, preview: !!document.querySelector(`[data-element-id="${id}"] [data-frame="filled"]`) }), frameId);
  await p.mouse.up();
  const dropped = await wait32(p, async () => (await frame.locator('[data-frame="filled"]').count()) === 1 && (await p.locator(`[data-element-id="${imgId}"]`).count()) === 0);
  const ringGone = (await p.locator("[data-frame-drop-target]").count()) === 0;
  await p.keyboard.press("Control+z");
  const dropUndo = await wait32(p, async () => (await frame.locator('[data-frame="empty"]').count()) === 1 && (await p.locator(`[data-element-id="${imgId}"]`).count()) === 1);
  check("B32-2b dragging a canvas image over a frame shows the purple ring + live preview; the drop fills it and removes the image (1 undo step)", inserted && mid.ring === frameId && mid.preview && dropped && ringGone && dropUndo, JSON.stringify({ inserted, mid, dropped, ringGone, dropUndo }));

  // ---- B32-3 no blue text highlight while dragging across the stage / pasteboard.
  const sc = await p.locator("[data-stage-scroll]").boundingBox();
  await p.mouse.move(sc.x + 6, sc.y + 6);
  await p.mouse.down();
  await p.mouse.move(sc.x + sc.width - 20, sc.y + sc.height - 20, { steps: 12 });
  await p.mouse.up();
  const sel = await p.evaluate(() => ({ text: getSelection().toString(), us: getComputedStyle(document.querySelector("[data-stage-scroll]")).userSelect }));
  await deselect32(p);
  check("B32-3 marquee / drags over the stage never leave a browser text selection (user-select: none on the stage)", sel.text === "" && sel.us === "none", JSON.stringify(sel));

  // ---- B32-4 deleting a filled frame: toolbar popover, Delete key twice, right-click Detach.
  await img.click({ force: true });
  await p.keyboard.press("Delete");
  await wait32(p, async () => (await img.count()) === 0, 4000);
  await frame.click({ force: true });
  await tileB.getByRole("button").first().click();
  await wait32(p, async () => (await frame.locator('[data-frame="filled"]').count()) === 1);
  const nF = await elsB().count();
  await p.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: "Delete (Del)" }).click();
  const dm = p.getByRole("menu", { name: "Delete options" });
  await dm.waitFor({ timeout: 5000 });
  const dmBox = await dm.boundingBox();
  const topBar = await p.locator("[data-kv-topbar]").boundingBox();
  const dmItems = await dm.getByRole("menuitem").allTextContents();
  await dm.getByRole("menuitem", { name: /Delete image/ }).click();
  const popImg = (await frame.locator('[data-frame="empty"]').count()) === 1 && (await elsB().count()) === nF;
  await p.keyboard.press("Control+z");
  await wait32(p, async () => (await frame.locator('[data-frame="filled"]').count()) === 1);
  check("B32-4a toolbar Trash on a filled frame: a clamped popover 'Delete image' / 'Delete frame'; Delete image keeps the frame", popImg && dmItems.some((t) => /Delete image/.test(t)) && dmItems.some((t) => /Delete frame/.test(t)) && dmBox.y >= topBar.y + topBar.height + 8 - 0.5, JSON.stringify({ dmItems, dmBox, topBar }));
  await frame.click({ force: true });
  await p.keyboard.press("Delete");
  const key1 = (await frame.locator('[data-frame="empty"]').count()) === 1 && (await p.locator(`[data-element-id="${frameId}"]`).count()) === 1;
  await p.keyboard.press("Delete");
  const key2 = (await p.locator(`[data-element-id="${frameId}"]`).count()) === 0;
  await p.keyboard.press("Control+z");
  const u1 = await wait32(p, async () => (await p.locator(`[data-element-id="${frameId}"] [data-frame="empty"]`).count()) === 1, 4000);
  await p.keyboard.press("Control+z");
  const u2 = await wait32(p, async () => (await p.locator(`[data-element-id="${frameId}"] [data-frame="filled"]`).count()) === 1, 4000);
  check("B32-4b Delete key: 1st press clears only the image, 2nd deletes the empty frame; each is 1 undo step", key1 && key2 && u1 && u2, JSON.stringify({ key1, key2, u1, u2 }));
  await frame.click({ button: "right", force: true });
  const em = p.getByRole("menu", { name: "Element actions" });
  await em.waitFor({ timeout: 5000 });
  const emItems = await em.locator('[role^="menuitem"]').evaluateAll((n) => n.map((x) => x.getAttribute("aria-label")));
  await em.getByRole("menuitem", { name: "Detach image", exact: true }).click();
  const detached = (await frame.locator('[data-frame="empty"]').count()) === 1 && (await elsB().count()) === nF + 1;
  await p.keyboard.press("Control+z");
  const detachUndo = await wait32(p, async () => (await frame.locator('[data-frame="filled"]').count()) === 1 && (await elsB().count()) === nF, 4000);
  check("B32-4c right-click a filled frame: Detach image / Delete image / Delete frame; Detach = image + empty frame in 1 step", ["Detach image", "Delete image", "Delete frame"].every((l) => emItems.includes(l)) && detached && detachUndo, JSON.stringify({ emItems, detached, detachUndo }));

  // ---- B32-5 the Page menu on the grey pasteboard and the empty page; clamped below the top bar at 1440 and 375.
  await deselect32(p);
  await tab32(p, "Uploads"); // toggles the drawer closed: the whole stage is reachable
  await p.waitForTimeout(300);
  const pm = p.locator("[data-page-menu]");
  const openPageMenu = async (x, y) => {
    const prevented = await p.evaluate(([x, y]) => {
      const t = document.elementFromPoint(x, y);
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 });
      t.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, [x, y]);
    await pm.waitFor({ timeout: 5000 }).catch(() => {});
    return prevented;
  };
  const g1 = await emptyPoint32(p);
  const greyPrevented = await openPageMenu(g1[0], g1[1]);
  const pmItems = await pm.locator('[role^="menuitem"]').evaluateAll((n) => n.map((x) => `${x.getAttribute("aria-label")}${x.getAttribute("aria-disabled") ? ":off" : ""}`));
  const fit = async () => {
    const r = await pm.boundingBox({ timeout: 3000 }).catch(() => null);
    const tb = await p.locator("[data-kv-topbar]").boundingBox();
    const vp = p.viewportSize();
    return !!r && r.y >= tb.y + tb.height + 8 - 0.5 && r.y + r.height <= vp.height - 8 + 0.5 && r.x >= 8 - 0.5 && r.x + r.width <= vp.width - 8 + 0.5;
  };
  const fit1440 = await fit();
  const pages0 = (await pages32(p));
  await pm.getByRole("menuitem", { name: "Add page", exact: true }).click();
  const pages1 = (await pages32(p));
  const pg = await p.evaluate(() => {
    const r = document.querySelector("[data-stage-scroll] [style*='scale(']")?.getBoundingClientRect();
    return r ? [r.left + 3, r.top + 3] : null;
  });
  const pageHit = await p.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest("[data-element-id]"), pg);
  const pagePrevented = (await openPageMenu(pg[0], pg[1])) && pageHit;
  const delEnabled = !(await pm.getByRole("menuitem", { name: "Delete page", exact: true }).getAttribute("aria-disabled"));
  await pm.getByRole("menuitem", { name: "Delete page", exact: true }).click();
  const pages2 = (await pages32(p));
  const nativeInInput = await p.evaluate(() => {
    const i = document.querySelector('input[aria-label="Design title"]');
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    i.dispatchEvent(ev);
    return !ev.defaultPrevented;
  });
  await p.setViewportSize({ width: 375, height: 812 });
  await p.waitForTimeout(400);
  await p.keyboard.press("Escape");
  const g3 = await emptyPoint32(p);
  const opened375 = !!g3 && (await openPageMenu(g3[0], g3[1]));
  const fit375 = opened375 && (await pm.count()) === 1 && (await fit());
  await p.keyboard.press("Escape");
  check(
    "B32-5 right-click on the grey pasteboard / empty page: Chrome's menu suppressed, Kanvas Page menu (Paste, Select all, Add / Duplicate / Delete page, Page colour, rulers) clamped at 1440 and 375; inputs keep the native menu",
    greyPrevented && pagePrevented && ["Paste", "Select all", "Add page", "Duplicate page", "Delete page:off", "Page colour", "Show rulers & guides"].every((l) => pmItems.includes(l) || pmItems.includes(`${l}:off`)) && pmItems.includes("Delete page:off") && fit1440 && fit375 && pages1 === pages0 + 1 && delEnabled && pages2 === pages0 && nativeInInput,
    JSON.stringify({ greyPrevented, pagePrevented, pmItems, fit1440, fit375, pages: [pages0, pages1, pages2], delEnabled, nativeInInput }),
  );

  // ---- B32-6 layout + hygiene: Uploads (Kahani Team) open at 375 / 768 / 1024 / 1440 → 0 px overflow; 0 errors / CSP.
  await tab32(p, "Uploads");
  const vp32 = [];
  for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(350);
    vp32.push(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
  }
  const csp32 = await p.evaluate(() => window.__csp32);
  const unh32 = await p.evaluate(() => window.__unhandled ?? []);
  check("B32-6 Kahani Team uploads at 375 / 768 / 1024 / 1440: 0 px horizontal overflow; 0 console / CSP errors, 0 unhandled rejections", vp32.every((o) => o <= 0) && err32.length === 0 && csp32.length === 0 && unh32.length === 0, JSON.stringify({ vp32, err: err32.slice(0, 3), csp32, unh32: unh32.slice(0, 2) }));
  await B.c.close();
}

// ================= Batch 33: admin activity dashboard (/admin), audit capture, hidden _kanvas_system store =================
// (The OAuth refresh-token Drive driver is proven against a mocked token endpoint in tests/batch33-*.test.ts.)
{
  const TEAM_DIR = process.env.KANVAS_TEAM_DRIVE_LOCAL_DIR;
  const ADMIN33 = "salman.shaikh@kahanievents.in";
  check("B33-0 harness: local team store + server-side fake Google (server started with KANVAS_TEAM_ADMIN_EMAILS=" + ADMIN33 + ")", !!TEAM_DIR && !!process.env.KANVAS_FAKE_SHARE_FIXTURES, "start with KANVAS_TEAM_DRIVE_LOCAL_DIR, the fake-share preload and KANVAS_TEAM_ADMIN_EMAILS");
  const TOK_D = `${FAKE_TOKEN}-d33`;
  const TOK_S = `${FAKE_TOKEN}-s33`;
  const D33 = { displayName: "Designer", emailAddress: "designer@kahanievents.in" };
  const S33 = { displayName: "Salman Shaikh", emailAddress: ADMIN33 };
  const who = (u) => ({ email: u.emailAddress, email_verified: true, hd: "kahanievents.in", name: u.displayName });
  shareFx({ __userinfo_by_token__: { [TOK_D]: who(D33), [TOK_S]: who(S33) } });
  const FX33 = process.env.KANVAS_FAKE_AI_FIXTURES ?? null;
  if (FX33) writeFileSync(FX33, JSON.stringify({ gemini: { blocks: [{ text: "Udaipur Gala", box_2d: [100, 100, 300, 800] }] } }));
  const sfx = Date.now().toString(36).slice(-5);
  const err33 = [];
  const ctx33 = async (user, token, viewport = { width: 1440, height: 900 }) => {
    const drive = createFakeDrive({ user, tokens: [token] });
    const c = await browser.newContext({ viewport, teamTab: true, acceptDownloads: true });
    await c.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
      const url = route.request().url();
      if (/openverse|iconify/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: /openverse/.test(url) ? '{"result_count":0,"page_count":0,"results":[]}' : "{}" });
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
    });
    await c.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
    await routeFakeGoogle(c, () => drive);
    await configureFakeGoogle(c);
    await c.addInitScript((t) => {
      window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { token: t });
      window.__csp33 = [];
      window.__unh33 = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__csp33.push(`${e.violatedDirective} ${e.blockedURI}`));
      window.addEventListener("unhandledrejection", (e) => window.__unh33.push(String(e.reason).slice(0, 160)));
    }, token);
    const p = await c.newPage();
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err33.push(m.text().slice(0, 200)));
    p.on("pageerror", (e) => err33.push(String(e).slice(0, 200)));
    return { c, p };
  };
  const tab33 = async (p, name) => {
    const t = p.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name, exact: true });
    if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
  };
  const api33 = (p, method, path, token, body) =>
    p.evaluate(async ([m, u, t, b]) => {
      const h = t ? { authorization: `Bearer ${t}` } : {};
      if (b !== null) h["content-type"] = "application/json";
      const r = await fetch(u, { method: m, credentials: "omit", headers: h, body: b === null ? undefined : JSON.stringify(b) });
      return { status: r.status, cc: r.headers.get("cache-control"), text: await r.text() };
    }, [method, path, token, body ?? null]);
  const statusOf = (p) => p.waitForResponse((r) => new URL(r.url()).pathname === "/api/admin/status", { timeout: 30000 }).then(async (r) => ({ status: r.status(), json: await r.json().catch(() => null) })).catch(() => null);
  const overflow33 = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  // ---- Designer (regular teammate): no Admin link; /admin shows "Admin Access Only" (403 from the API, no data).
  const D = await ctx33(D33, TOK_D);
  const dStatusP = statusOf(D.p);
  await gotoSignedIn(D.p, `${BASE}/?view=editor`);
  await D.p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  const dStatus = await dStatusP;
  await D.p.waitForTimeout(300);
  const dLinks = await D.p.locator("[data-admin-link]").count();
  // Activity: upload a PNG to Kahani Team, create "Udaipur Gala", run cloud Grab Text, plus a formula-named folder.
  await tab33(D.p, "Uploads");
  const decor = `b33-stage-decor-${sfx}.png`;
  const png33 = join(OUT, decor);
  writeFileSync(png33, makePng(240, 160, [40, 120, 200]));
  await D.p.getByLabel("Upload images to Kahani Team").setInputFiles(png33);
  await D.p.getByRole("button", { name: `Add ${decor} from Kahani Team` }).waitFor({ timeout: 20000 });
  const gala = `Udaipur Gala ${sfx}`;
  await tab33(D.p, "Projects");
  await D.p.getByRole("tablist", { name: "Projects view" }).getByRole("tab", { name: "Kahani Team" }).click();
  await D.p.locator("[data-team-projects]").waitFor({ timeout: 15000 });
  await D.p.getByRole("button", { name: "New folder", exact: true }).click();
  await D.p.getByLabel("New team folder name").fill(gala);
  await D.p.getByRole("button", { name: "Create", exact: true }).click();
  await D.p.getByRole("button", { name: `Open team folder ${gala}` }).waitFor({ timeout: 15000 });
  const projText = await D.p.locator("[data-team-projects]").innerText();
  const formula = `=SUM(1+1) ${sfx}`;
  const fRes = await api33(D.p, "POST", "/api/team-drive/folders", TOK_D, { name: formula });
  const ocrImg = `data:image/png;base64,${makePng(320, 120, [250, 250, 250]).toString("base64")}`;
  const aiRes = await api33(D.p, "POST", "/api/image-ai", TOK_D, { action: "grab-text-ocr", image: ocrImg });
  const dLogs = await api33(D.p, "GET", "/api/admin/logs", TOK_D);
  const dLogsAnon = await api33(D.p, "GET", "/api/admin/logs", null);
  const dFolders = await api33(D.p, "GET", "/api/team-drive/folders", TOK_D);
  const dUploads = await api33(D.p, "GET", "/api/team-drive/uploads", TOK_D);
  const dLogsResp = D.p.waitForResponse((r) => new URL(r.url()).pathname === "/api/admin/logs", { timeout: 30000 }).then((r) => r.status()).catch(() => null);
  await gotoSignedIn(D.p, `${BASE}/admin`);
  await D.p.locator("[data-admin-gate]").waitFor({ timeout: 20000 });
  const dGate = await D.p.locator("[data-admin-gate]").innerText();
  const dGateStatus = await dLogsResp;
  const dBody = await D.p.locator("body").innerText();
  check(
    "B33-1a regular teammate: /api/admin/status {isAdmin:false}, no Admin link; /admin shows 'Admin Access Only' + Back to Kanvas (API 403 ADMIN_ONLY, anonymous 401, no log data)",
    dStatus?.status === 200 && dStatus.json?.isAdmin === false && Object.keys(dStatus.json).length === 1 && dLinks === 0 && /Admin Access Only/.test(dGate) && /Back to Kanvas/.test(dGate) && dGateStatus === 403 && dLogs.status === 403 && /ADMIN_ONLY/.test(dLogs.text) && dLogsAnon.status === 401 && !/Udaipur|stage-decor|salman/i.test(dBody),
    JSON.stringify({ dStatus, dLinks, dGate: dGate.slice(0, 80), dGateStatus, dLogs: dLogs.status, anon: dLogsAnon.status }),
  );

  // ---- Admin: Admin link on Home and in the editor; the timeline shows the designer's actions in plain English.
  const S = await ctx33(S33, TOK_S);
  const sStatusP = statusOf(S.p);
  await gotoSignedIn(S.p, `${BASE}/`);
  const sStatus = await sStatusP;
  const railLink = S.p.locator("[data-home] [data-admin-link]");
  const railShown = await railLink.waitFor({ timeout: 15000 }).then(() => true, () => false);
  const sFolders = await api33(S.p, "GET", "/api/team-drive/folders", TOK_S);
  const sUploads = await api33(S.p, "GET", "/api/team-drive/uploads", TOK_S);
  const apiAll = await api33(S.p, "GET", "/api/admin/logs?range=7d&limit=500", TOK_S);
  const all = JSON.parse(apiAll.text);
  await railLink.click();
  await S.p.waitForURL((u) => u.pathname === "/admin", { timeout: 15000 });
  await S.p.locator("[data-admin-dashboard]").waitFor({ timeout: 20000 });
  const feed = S.p.locator("[data-admin-feed] > li");
  await feed.first().waitFor({ timeout: 20000 });
  const summaries = await S.p.locator("[data-admin-feed] [data-summary]").allInnerTexts();
  const chip = S.p.locator('[data-person-chip="designer@kahanievents.in"]');
  const chipCount = Number(await chip.locator("[data-person-count]").innerText());
  const apiDesigner = all.people?.find((x) => x.email === "designer@kahanievents.in")?.count;
  const cards = await S.p.locator("[data-admin-card]").allInnerTexts();
  const health = await S.p.locator("[data-health]").allInnerTexts();
  const wantSummaries = [`Uploaded "${decor}" to Kahani Team`, `Created team folder "${gala}"`];
  const aiRow = summaries.find((s) => /^Used Grab Text|^Grab Text/.test(s));
  check(
    "B33-1b admin: status {isAdmin:true}, Admin link on Home → /admin; summary cards + health pills; the designer's upload, 'Udaipur Gala' folder and Grab Text run are in the plain-English feed; chip count = API count",
    sStatus?.json?.isAdmin === true && railShown && apiAll.status === 200 && apiAll.cc === "private, no-store" && wantSummaries.every((w) => summaries.includes(w)) && !!aiRow && chipCount === apiDesigner && chipCount >= 3 && cards.length === 4 && /Active teammates today/.test(cards[0]) && health.length === 4 && /Universal Drive\s*Local test store/.test(health[0]) && !/AIza|Bearer|fake-access-token|kanvasroot|SECRET/i.test(apiAll.text),
    JSON.stringify({ sStatus, railShown, top: summaries.slice(0, 6), aiRow, chipCount, apiDesigner, cards, health, ai: aiRes.status }),
  );

  // ---- Filters: person chip, category pills, search; a row expands into readable details.
  await chip.click();
  await S.p.waitForTimeout(700);
  const actors = await S.p.locator("[data-admin-feed] > li").evaluateAll((n) => n.map((x) => x.getAttribute("data-actor")));
  await S.p.getByRole("group", { name: "Category" }).getByRole("button", { name: "Uploads", exact: true }).click();
  await S.p.waitForTimeout(700);
  const upActions = await S.p.locator("[data-admin-feed] > li").evaluateAll((n) => n.map((x) => x.getAttribute("data-admin-event")));
  await S.p.getByRole("group", { name: "Category" }).getByRole("button", { name: "AI Tools", exact: true }).click();
  await S.p.waitForTimeout(700);
  const aiActions = await S.p.locator("[data-admin-feed] > li").evaluateAll((n) => n.map((x) => x.getAttribute("data-admin-event")));
  await S.p.getByRole("group", { name: "Category" }).getByRole("button", { name: "All", exact: true }).click();
  await S.p.getByLabel("Search activity").fill(gala);
  await S.p.waitForTimeout(1100);
  const searched = await S.p.locator("[data-admin-feed] [data-summary]").allInnerTexts();
  await S.p.locator("[data-admin-feed] > li button").first().click();
  const details = await S.p.locator("[data-admin-details]").innerText().catch(() => "");
  check(
    "B33-1c filters: the designer chip shows only the designer's rows; Uploads / AI Tools pills filter by category; search finds the 'Udaipur Gala' row; a row expands into readable details",
    actors.length > 0 && actors.every((a) => a === "designer@kahanievents.in") && upActions.length > 0 && upActions.every((a) => a === "upload_image" || a === "delete_item") && aiActions.length > 0 && aiActions.every((a) => /^ai_/.test(a)) && searched.length === 1 && searched[0] === `Created team folder "${gala}"` && /Item:\s*Udaipur Gala/.test(details) && /Exact time:/.test(details),
    JSON.stringify({ actors: [...new Set(actors)], upActions: [...new Set(upActions)], aiActions: [...new Set(aiActions)], searched, details: details.slice(0, 120) }),
  );

  // ---- Download CSV: a real attachment, formula cells neutralized.
  await S.p.getByLabel("Search activity").fill("");
  await S.p.waitForTimeout(1100);
  const dl = S.p.waitForEvent("download", { timeout: 20000 });
  await S.p.getByRole("button", { name: "Download CSV" }).click();
  const file = await dl;
  const csvPath = join(OUT, "b33-activity.csv");
  await file.saveAs(csvPath);
  const csv = readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");
  const lines = csv.split("\r\n").filter(Boolean);
  const cells = lines.flatMap((l) => l.slice(1, -1).split('","'));
  check(
    "B33-1d Download CSV: kanvas-activity-logs.csv with a header + the designer's rows; the '=SUM(1+1)' folder name is neutralized ('=…); no cell starts with = + - @",
    file.suggestedFilename() === "kanvas-activity-logs.csv" && fRes.status === 200 && /^"Time \(IST\)","Time \(UTC\)","Person","Email"/.test(lines[0]) && csv.includes(`Uploaded ""${decor}"" to Kahani Team`) && csv.includes(`"'${formula}"`) && cells.every((c) => !/^[=+\-@]/.test(c)),
    JSON.stringify({ name: file.suggestedFilename(), lines: lines.length, head: lines[0]?.slice(0, 60), formula: csv.includes(`"'${formula}"`) }),
  );

  // ---- Live Check 2: the hidden system store exists but nobody sees it (Projects / Uploads, both users, API + UI).
  const sysOnDisk = (() => {
    try {
      return readdirSync(join(TEAM_DIR, "items")).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(TEAM_DIR, "items", n), "utf8"))).filter((m) => m.name === "_kanvas_system" || m.name === "_kanvas_audit_log.json").map((m) => `${m.name}:${m.kind}`);
    } catch {
      return [];
    }
  })();
  const hiddenApi = [dFolders, dUploads, sFolders, sUploads].every((r) => r.status === 200 && !/_kanvas_system|_kanvas_audit_log/.test(r.text));
  const sysId = (() => {
    try {
      return readdirSync(join(TEAM_DIR, "items")).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(TEAM_DIR, "items", n), "utf8"))).find((m) => m.name === "_kanvas_audit_log.json")?.id ?? null;
    } catch {
      return null;
    }
  })();
  const delSys = sysId ? await api33(S.p, "DELETE", `/api/team-drive/item/${sysId}`, TOK_S) : null;
  const getSys = sysId ? await api33(S.p, "GET", `/api/team-drive/file/${sysId}`, TOK_S) : null;
  check(
    "B33-2 _kanvas_system / _kanvas_audit_log.json exist in the team store but never appear in Projects or Uploads (designer + admin, API and UI); DELETE / GET on them → 403 even for an admin",
    sysOnDisk.includes("_kanvas_system:system") && sysOnDisk.includes("_kanvas_audit_log.json:system") && hiddenApi && !/_kanvas/.test(projText) && delSys?.status === 403 && getSys?.status === 403,
    JSON.stringify({ sysOnDisk, hiddenApi, delSys: delSys?.status, getSys: getSys?.status }),
  );

  // ---- Live Check 4: /admin and / at 375 / 768 / 1024 / 1440 → 0 px horizontal overflow; Admin link in the editor top bar; 0 errors / CSP.
  const vpAdmin = [];
  for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await S.p.setViewportSize({ width: w, height: h });
    await S.p.waitForTimeout(350);
    vpAdmin.push(await overflow33(S.p));
  }
  await S.p.getByRole("link", { name: /Back to Kanvas/ }).first().click();
  await S.p.waitForURL((u) => u.pathname === "/", { timeout: 15000 });
  await S.p.locator("[data-home]").waitFor({ timeout: 20000 }).catch(() => {});
  const vpHome = [];
  for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await S.p.setViewportSize({ width: w, height: h });
    await S.p.waitForTimeout(350);
    vpHome.push(await overflow33(S.p));
  }
  await gotoSignedIn(S.p, `${BASE}/?view=editor`);
  const topLink = await S.p.locator("[data-kv-topbar] [data-admin-link]").waitFor({ timeout: 15000 }).then(() => true, () => false);
  const csp33 = [...(await D.p.evaluate(() => window.__csp33)), ...(await S.p.evaluate(() => window.__csp33))];
  const unh33 = [...(await D.p.evaluate(() => window.__unh33)), ...(await S.p.evaluate(() => window.__unh33))];
  check(
    "B33-3 /admin and / at 375 / 768 / 1024 / 1440: 0 px horizontal overflow; the admin also gets the Admin link in the editor top bar; 0 console / CSP errors, 0 unhandled rejections",
    vpAdmin.every((o) => o <= 0) && vpHome.every((o) => o <= 0) && topLink && err33.length === 0 && csp33.length === 0 && unh33.length === 0,
    JSON.stringify({ vpAdmin, vpHome, topLink, err: err33.slice(0, 3), csp33, unh33: unh33.slice(0, 2) }),
  );
  if (FX33) writeFileSync(FX33, "{}");
  await D.c.close();
  await S.c.close();
}

// ================= Batch 34: account popovers + Kanvas rebrand, Projects name search, Canva File menu, Canva Home =================
{
  const TEAM_DIR = process.env.KANVAS_TEAM_DRIVE_LOCAL_DIR;
  const ADMIN34 = "salman.shaikh@kahanievents.in";
  const TOK_D = `${FAKE_TOKEN}-d34`;
  const TOK_S = `${FAKE_TOKEN}-s34`;
  const D34 = { displayName: "Designer Four", emailAddress: "designer34@kahanievents.in" };
  const S34 = { displayName: "Salman Shaikh", emailAddress: ADMIN34 };
  const who = (u) => ({ email: u.emailAddress, email_verified: true, hd: "kahanievents.in", name: u.displayName });
  shareFx({ __userinfo_by_token__: { [TOK_D]: who(D34), [TOK_S]: who(S34) } });
  const sfx = Date.now().toString(36).slice(-5);
  const err34 = [];
  const ctx34 = async (user, token, viewport = { width: 1440, height: 900 }) => {
    const drive = createFakeDrive({ user, tokens: [token] });
    const c = await browser.newContext({ viewport, teamTab: true, acceptDownloads: true });
    await c.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
      const url = route.request().url();
      if (/openverse|iconify/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: /openverse/.test(url) ? '{"result_count":0,"page_count":0,"results":[]}' : "{}" });
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
    });
    await c.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
    await routeFakeGoogle(c, () => drive);
    await configureFakeGoogle(c);
    await c.addInitScript((t) => {
      window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { token: t });
      window.__csp34 = [];
      window.__unh34 = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__csp34.push(`${e.violatedDirective} ${e.blockedURI}`));
      window.addEventListener("unhandledrejection", (e) => window.__unh34.push(String(e.reason).slice(0, 160)));
    }, token);
    const p = await c.newPage();
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err34.push(m.text().slice(0, 200)));
    p.on("pageerror", (e) => err34.push(String(e).slice(0, 200)));
    return { c, p, drive };
  };
  const tab34 = async (p, name) => {
    const t = p.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name, exact: true });
    if ((await t.getAttribute("aria-selected")) !== "true") await t.click();
  };
  const api34 = (p, method, path, token, body) =>
    p.evaluate(async ([m, u, t, b]) => {
      const h = t ? { authorization: `Bearer ${t}` } : {};
      if (b !== null) h["content-type"] = "application/json";
      const r = await fetch(u, { method: m, credentials: "omit", headers: h, body: b === null ? undefined : JSON.stringify(b) });
      return { status: r.status, cc: r.headers.get("cache-control"), nosniff: r.headers.get("x-content-type-options"), text: await r.text() };
    }, [method, path, token, body ?? null]);
  const overflow34 = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const ok = (pr) => pr.then(() => true, () => false);
  const bWait34 = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  };
  const popClean = async (pop) => {
    await bWait34(async () => /Kanvas Drive ready/.test(await pop.locator("[data-drive-sync]").innerText()), 10000);
    const t = await pop.innerText();
    return (
      !/Easel|Copy email|Copy view-only link|Open Projects|Back to the editor/.test(t) &&
      /Kanvas Drive ready/.test(await pop.locator("[data-drive-sync]").innerText()) &&
      (await pop.getByRole("button", { name: "Use another account" }).count()) === 1 &&
      (await pop.getByRole("button", { name: "Sign out" }).count()) === 1 &&
      /Signing out keeps unsaved changes in this browser\./.test(t)
    );
  };
  check("B34-0 harness: local team store, fake Google + fake AI + SMTP sink (server-side), admin env", !!TEAM_DIR && !!process.env.KANVAS_FAKE_SHARE_FIXTURES);

  // ---- Live Check 1: both account popovers (admin and designer) + no "Easel Designs" anywhere visible.
  const S = await ctx34(S34, TOK_S);
  await gotoSignedIn(S.p, `${BASE}/?view=editor`);
  await S.p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  await S.p.waitForTimeout(400);
  await S.p.getByRole("menuitem", { name: /^Google account:/ }).click();
  const ePop = S.p.locator("[data-account-popover]");
  await ePop.waitFor();
  const eAdmin = await ok(ePop.getByRole("link", { name: "Admin Dashboard" }).waitFor({ timeout: 10000 }));
  const eClean = await popClean(ePop);
  await S.p.keyboard.press("Escape");
  const statusLine = (await S.p.locator("[data-kv-topbar]").innerText()).replace(/\s+/g, " ");
  await S.p.getByRole("menuitem", { name: "Home" }).click();
  await S.p.locator("[data-home]").waitFor();
  await S.p.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: /^Account: / }).click();
  const hPop = S.p.locator("[data-home] [data-account-popover]");
  await hPop.waitFor();
  const hAdmin = await ok(hPop.getByRole("link", { name: "Admin Dashboard" }).waitFor({ timeout: 10000 }));
  const hClean = await popClean(hPop);
  const hBox = await hPop.boundingBox();
  await S.p.keyboard.press("Escape");
  const D = await ctx34(D34, TOK_D);
  await gotoSignedIn(D.p, `${BASE}/?view=editor`);
  await D.p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 20000 });
  await D.p.waitForTimeout(400);
  await D.p.getByRole("menuitem", { name: /^Google account:/ }).click();
  const dPop = D.p.locator("[data-account-popover]");
  await dPop.waitFor();
  await D.p.waitForTimeout(600);
  const dClean = await popClean(dPop);
  const dNoAdmin = (await dPop.getByRole("link", { name: "Admin Dashboard" }).count()) === 0;
  await D.p.keyboard.press("Escape");
  const bodyEasel = /Easel Designs/.test(await D.p.locator("body").innerText());
  check(
    "B34-1 account popovers (editor top-right + Home rail): profile, 'Kanvas Drive ready', Use another account, Sign out + caption; Admin Dashboard for the admin only; no Copy email / view-only link / Open Projects / Back to the editor / Easel; status line never says Easel Designs",
    eClean && hClean && dClean && eAdmin && hAdmin && dNoAdmin && !bodyEasel && !/Easel/.test(statusLine) && !!hBox && hBox.y >= 0,
    JSON.stringify({ eClean, hClean, dClean, eAdmin, hAdmin, dNoAdmin, bodyEasel, statusLine }),
  );

  // ---- Live Check 2: Projects layout (no truncation / clipping) + recursive name search with breadcrumbs; _kanvas hidden.
  await tab34(D.p, "Projects");
  await D.p.getByRole("tablist", { name: "Projects view" }).getByRole("tab", { name: "Kahani Team" }).click();
  await D.p.locator("[data-team-projects]").waitFor({ timeout: 15000 });
  const tabsFit = await D.p.locator("[data-projects-tab]").evaluateAll((ns) => ns.map((n) => ({ t: n.textContent, fit: n.scrollWidth <= n.clientWidth, w: n.clientWidth })));
  const saveFit = await D.p.locator("[data-team-save]").evaluate((n) => ({ fit: n.scrollWidth <= n.clientWidth, h: n.getBoundingClientRect().height, text: n.innerText }));
  const fUd = await api34(D.p, "POST", "/api/team-drive/folders", TOK_D, { name: `Udaipur ${sfx}` });
  const udId = JSON.parse(fUd.text).folder?.id;
  const fSa = await api34(D.p, "POST", "/api/team-drive/folders", TOK_D, { parentId: udId, name: `Sangeet ${sfx}` });
  const saId = JSON.parse(fSa.text).folder?.id;
  await D.p.getByRole("textbox", { name: "Design title" }).fill(`Sangeet Stage ${sfx}`);
  // The folders were made through the API: reopen the Team tab so the list reloads.
  await D.p.getByRole("tablist", { name: "Projects view" }).getByRole("tab", { name: "Designs" }).click();
  await D.p.getByRole("tablist", { name: "Projects view" }).getByRole("tab", { name: "Kahani Team" }).click();
  await D.p.locator("[data-team-projects]").waitFor({ timeout: 15000 });
  await D.p.getByRole("button", { name: `Open team folder Udaipur ${sfx}` }).click();
  await D.p.getByRole("button", { name: `Open team folder Sangeet ${sfx}` }).click();
  await D.p.locator(`[data-team-projects="${saId}"]`).waitFor({ timeout: 15000 });
  await D.p.locator("[data-team-save]").click();
  await D.p.getByRole("button", { name: `Open team design Sangeet Stage ${sfx}` }).waitFor({ timeout: 15000 });
  await D.p.getByLabel("Search Kahani Team by name").fill(`Sangeet`);
  const hit = D.p.locator(`[data-team-hit="design"][data-team-hit] nav[data-team-hit-path="Kanvas › Udaipur ${sfx} › Sangeet ${sfx}"]`);
  const hitOk = await ok(hit.waitFor({ timeout: 15000 }));
  const folderHit = await D.p.locator(`[data-team-hit="folder"]`).filter({ hasText: `Sangeet ${sfx}` }).count();
  await D.p.getByRole("textbox", { name: "Design title" }).fill(`Something else ${sfx}`);
  await D.p.getByRole("button", { name: `Open team design Sangeet Stage ${sfx}` }).click();
  const opened = await ok(D.p.waitForFunction((t) => document.querySelector('input[aria-label="Design title"]')?.value === t, `Sangeet Stage ${sfx}`, { timeout: 15000 }));
  await D.p.getByLabel("Search Kahani Team by name").fill("_kanvas");
  const zero = await ok(D.p.locator('[data-team-search-count="0"]').waitFor({ timeout: 15000 }));
  const sApi = await api34(D.p, "GET", `/api/team-drive/search?q=${encodeURIComponent("_kanvas")}`, TOK_D);
  const aApi = await api34(D.p, "GET", "/api/team-drive/search?q=audit", TOK_D);
  const anon = await api34(D.p, "GET", "/api/team-drive/search?q=Sangeet", null);
  const inj = await api34(D.p, "GET", `/api/team-drive/search?q=${encodeURIComponent("a' or '1'='1")}`, TOK_D);
  const long = await api34(D.p, "GET", `/api/team-drive/search?q=${"S".repeat(400)}`, TOK_D);
  await D.p.getByRole("button", { name: "Clear search" }).first().click();
  check(
    "B34-2 Projects › Team: Designs / Shared / Team / Trash tabs and 'Save to Kahani Team' never truncate or wrap; nested 'Udaipur › Sangeet › Sangeet Stage' found by 'Sangeet' with breadcrumb Kanvas › Udaipur › Sangeet and opens in one click; '_kanvas' / 'audit' → 0; anonymous 401; injection / 400-char q answer cleanly; no-store + nosniff",
    tabsFit.length === 4 && tabsFit.every((t) => t.fit) && saveFit.fit && saveFit.h <= 40 && hitOk && folderHit >= 1 && opened && zero && JSON.parse(sApi.text).total === 0 && JSON.parse(aApi.text).total === 0 && anon.status === 401 && inj.status === 200 && long.status === 200 && sApi.cc === "private, no-store" && sApi.nosniff === "nosniff",
    JSON.stringify({ tabsFit, saveFit, hitOk, folderHit, opened, zero, s: sApi.text.slice(0, 80), a: aApi.text.slice(0, 80), anon: anon.status, inj: inj.status, long: long.status }),
  );

  // ---- Live Check 3: the Canva File menu.
  const fileMenu = () => D.p.locator("[data-file-menu]");
  const openFile = async () => {
    if ((await fileMenu().count()) === 0) await D.p.getByRole("menuitem", { name: "File" }).click();
    await fileMenu().waitFor();
  };
  const fmItem = (name) => fileMenu().getByRole("menuitem", { name });
  await openFile();
  await fmItem("Create new design").hover();
  await D.p.getByRole("menuitem", { name: /^Presentation/ }).click();
  await D.p.waitForFunction(() => document.querySelector('input[aria-label="Design title"]') && !document.querySelector("[data-file-menu]"), null, { timeout: 15000 });
  await D.p.waitForTimeout(600);
  await openFile();
  const meta = await fileMenu().locator("[data-file-meta]").innerText();
  const groups = await fileMenu().locator('[role^="menuitem"]').allInnerTexts();
  await fileMenu().locator("[data-file-title]").fill(`B34 Deck ${sfx}`);
  const titleSynced = (await D.p.getByRole("textbox", { name: "Design title" }).inputValue()) === `B34 Deck ${sfx}`;
  await fmItem(/^Star$/).click();
  await openFile();
  const starred = (await fmItem(/^Starred ★/).count()) === 1;
  await fmItem("Page view").hover();
  await D.p.getByRole("menuitemcheckbox", { name: "Grid view" }).click();
  const grid = await ok(D.p.getByRole("main", { name: "Pages grid" }).waitFor({ timeout: 8000 }));
  await openFile();
  await fmItem("Page view").hover();
  await D.p.getByRole("menuitemcheckbox", { name: "Hide thumbnails" }).click();
  await D.p.getByRole("main", { name: "Canvas" }).waitFor();
  const hidden = (await D.p.getByRole("button", { name: "Add page" }).count()) === 0;
  await openFile();
  await fmItem("Page view").hover();
  await D.p.getByRole("menuitemcheckbox", { name: "Show thumbnails" }).click();
  const shown = await ok(D.p.getByRole("button", { name: "Add page" }).waitFor({ timeout: 8000 }));
  await openFile();
  await fmItem("Rulers and guides").hover();
  await D.p.getByRole("menuitemcheckbox", { name: "Show margins" }).click();
  const margins = (await D.p.locator('[data-overlay="margins"]').count()) === 1;
  await openFile();
  await fmItem("Rulers and guides").hover();
  await D.p.getByRole("menuitemcheckbox", { name: "Show margins" }).click();
  await openFile();
  await fmItem("Download").click();
  const download = await ok(D.p.getByRole("dialog", { name: "Download" }).waitFor({ timeout: 8000 }));
  await D.p.keyboard.press("Escape");
  await openFile();
  await fmItem("Version history").click();
  const vh = D.p.getByRole("dialog", { name: "Version history" });
  await vh.waitFor({ timeout: 15000 });
  await vh.getByRole("button", { name: "Save version now" }).click();
  await vh.locator("[data-version]").first().waitFor();
  await D.p.getByRole("textbox", { name: "Design title" }).fill(`B34 Mutated ${sfx}`);
  await vh.getByRole("button", { name: /^Restore version from/ }).first().click();
  const restored = await ok(D.p.waitForFunction((t) => document.querySelector('input[aria-label="Design title"]')?.value === t, `B34 Deck ${sfx}`, { timeout: 8000 }));
  await vh.getByRole("button", { name: "Close version history" }).click();
  await D.p.getByRole("menuitem", { name: "Undo" }).click();
  const undone = await ok(D.p.waitForFunction((t) => document.querySelector('input[aria-label="Design title"]')?.value === t, `B34 Mutated ${sfx}`, { timeout: 8000 }));
  await D.p.getByRole("menuitem", { name: "Redo" }).click();
  await openFile();
  await fmItem("Help").hover();
  await D.p.getByRole("menuitem", { name: /^Keyboard shortcuts/ }).click();
  const shortcuts = await ok(D.p.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor({ timeout: 15000 }));
  await D.p.keyboard.press("Escape");
  await openFile();
  await fmItem("Settings").hover();
  const settings = await D.p.locator("[data-kv-submenu]").last().locator('[role^="menuitem"]').allInnerTexts();
  await D.p.keyboard.press("Escape");
  check(
    "B34-3 File menu: editable title + 'Your projects · Presentation · By … · 1920px × 1080px'; Create new design › Presentation; Star ⇄ Starred ★; Page view (Grid / Hide / Show thumbnails); Show margins; Download panel; Version history save → mutate → restore (1 undo step); Help › Keyboard shortcuts; Settings keeps Import / Export JSON; no desktop-app / offline items",
    /1920px × 1080px/.test(meta) && /Presentation/.test(meta) && /By Designer Four/.test(meta) && titleSynced && starred && grid && hidden && shown && margins && download && restored && undone && shortcuts &&
      /Snap to guides[\s\S]*Auto-save[\s\S]*Import JSON…[\s\S]*Export JSON/.test(settings.join("|")) && !/desktop app|offline/i.test(groups.join("|")) &&
      ["Create new design", "Upload files", "Page view", "Rulers and guides", "Save as Brand Template…", "Move", "Print", "Move to trash", "Find and replace text", "Accessibility", "Help"].every((g) => groups.some((x) => x.startsWith(g))),
    JSON.stringify({ meta, titleSynced, starred, grid, hidden, shown, margins, download, restored, undone, shortcuts, settings }),
  );

  // ---- Live Check 4: the Canva Home.
  const seed = D.drive.byRole("design")[0];
  if (seed) for (let i = 0; i < 11; i++) D.drive.files.set(`seed34x${i}FakeId`, { ...seed, id: `seed34x${i}FakeId`, name: `Seed ${i} ${sfx}`, appProperties: { ...seed.appProperties, docId: `seed34doc${i}` }, modifiedTime: new Date(Date.parse("2026-11-01T10:00:00Z") + i * 1000).toISOString() });
  await D.p.getByRole("menuitem", { name: "Home" }).click();
  const H = D.p.locator("[data-home]");
  await H.waitFor();
  const rail = D.p.getByRole("navigation", { name: "Main menu" });
  const railAi = (await rail.getByRole("button", { name: "Kanvas AI" }).count()) === 1 && (await rail.getByRole("button", { name: "Starred" }).count()) === 1;
  const strip = H.getByRole("region", { name: "Quick create" });
  const tiles = (await strip.locator('[data-quick-launch="photo-editor"]').count()) === 1 && (await strip.locator('[data-quick-create="business-card"]').count()) === 1 && (await strip.locator('[data-quick-create="whiteboard"]').count()) === 1 && (await strip.locator('[data-quick-create="poster"]').count()) === 1;
  const stripScroll = await strip.locator("ul").evaluate((n) => n.scrollWidth > n.clientWidth && getComputedStyle(n).overflowX === "auto");
  await H.locator("[data-design-card]").first().waitFor({ timeout: 15000 });
  const cardsShown = await H.locator("[data-design-card]").count();
  const more = H.locator("[data-home-show-more]");
  const moreOk = (await more.count()) === 1 && cardsShown === 10;
  await more.click();
  const expanded = (await H.locator("[data-design-card]").count()) > 10 && (await more.getAttribute("data-home-show-more")) === "less";
  await more.click();
  const frame = await H.locator("[data-design-card] [data-card-thumb]").first().evaluate((n) => { const cs = getComputedStyle(n); return { bw: cs.borderTopWidth, bc: cs.borderTopColor, bg: cs.backgroundColor }; });
  const framed = frame.bw === "1px" && frame.bg !== "rgb(255, 255, 255)" && frame.bg !== "rgba(0, 0, 0, 0)";
  // An unstarred card (the newest is the deck starred from the File menu in B34-3: same star, so ★ would unstar it).
  const c0name = await H.locator("[data-design-card]").filter({ has: D.p.locator('[data-star="off"]') }).first().getAttribute("aria-label");
  const c0 = H.getByRole("group", { name: c0name, exact: true }).first();
  await c0.hover();
  const actionsVisible = await bWait34(() => c0.getByRole("button", { name: `More options for ${c0name}` }).evaluate((n) => getComputedStyle(n.parentElement).opacity === "1"), 3000);
  await c0.getByRole("button", { name: `Star ${c0name}` }).click();
  await c0.getByRole("button", { name: `More options for ${c0name}` }).click();
  const cm = H.getByRole("menu", { name: `Actions for ${c0name}` });
  const cmItems = await cm.getByRole("menuitem").allInnerTexts();
  const cmBox = await cm.boundingBox();
  await D.p.keyboard.press("Escape");
  await rail.getByRole("button", { name: "Starred" }).click();
  await H.locator('[data-designs-tab="starred"][aria-selected="true"]').waitFor();
  const starredCards = await H.locator("[data-starred-card]").allInnerTexts();
  await H.locator('[data-designs-tab="mine"]').click();
  await H.getByRole("searchbox", { name: "Search your designs and templates" }).fill(`Sangeet Stage ${sfx}`);
  const heroHit = await ok(H.locator('[data-home-team-search] [data-team-hit="design"]').first().waitFor({ timeout: 15000 }));
  await H.getByRole("button", { name: "Clear search" }).click();
  await rail.getByRole("button", { name: /dark appearance/ }).click();
  const dark = await H.evaluate((n) => ({ attr: n.getAttribute("data-home-theme"), bg: getComputedStyle(n).backgroundColor }));
  const darkFrame = await H.locator("[data-card-thumb]").first().evaluate((n) => getComputedStyle(n).backgroundColor);
  await rail.getByRole("button", { name: /light appearance/ }).click();
  const light = await H.getAttribute("data-home-theme");
  const pngPath = join(OUT, `b34-photo-${sfx}.png`);
  writeFileSync(pngPath, makePng(240, 160, [200, 90, 40]));
  await H.getByLabel("Open a photo to edit", { exact: true }).setInputFiles(pngPath);
  const photoOk = await ok(D.p.getByRole("button", { name: "Edit panel open" }).first().waitFor({ timeout: 20000 }));
  await D.p.getByRole("menuitem", { name: "File" }).click();
  const photoDoc = /240px × 160px/.test(await fileMenu().locator("[data-file-meta]").innerText());
  await D.p.keyboard.press("Escape");
  await D.p.getByRole("menuitem", { name: "Home" }).click();
  await H.waitFor();
  // Batch 35: Kanvas AI opens the editor's AI panel in a new tab (Home stays); then this tab goes on to the editor.
  const [aiTab] = await Promise.all([D.c.waitForEvent("page", { timeout: 15000 }), rail.getByRole("button", { name: "Kanvas AI" }).click()]);
  await aiTab.waitForURL((u) => u.href.startsWith(BASE), { timeout: 15000 });
  await signInThroughLogin(aiTab).catch(() => undefined);
  const aiOpen =
    (await bWait34(async () => (await aiTab.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name: "AI", exact: true }).getAttribute("aria-selected")) === "true", 20000)) &&
    (await aiTab.evaluate(() => window.opener === null)) &&
    (await H.count()) === 1;
  await aiTab.close();
  await rail.getByRole("button", { name: "Projects" }).click();
  await H.waitFor({ state: "detached" });
  check(
    "B34-4 Home: Kanvas AI + Starred rail; squircle strip (Photo editor, Poster, Business Card, Whiteboard…) scrolls; 10 cards + Show more / Show less; framed thumbnails (1px border, neutral stage); hover ★ + ⋯ (Open / Rename / Make a copy / Move to folder / Move to trash, in viewport); Starred tab; hero search finds the nested team design; dark ⇄ light; Photo editor → 240 × 160 canvas + Edit panel; Kanvas AI opens the AI panel",
    railAi && tiles && stripScroll && moreOk && expanded && framed && actionsVisible && cmItems.join("|") === "Open|Rename…|Make a copy|Move to folder…|Move to trash" && !!cmBox && cmBox.x + cmBox.width <= 1440 &&
      starredCards.some((t) => t.includes(c0name)) && starredCards.some((t) => t.includes(`B34 Deck ${sfx}`)) && heroHit && dark.attr === "dark" && dark.bg !== "rgb(255, 255, 255)" && darkFrame !== "rgb(255, 255, 255)" && light === "light" && photoOk && photoDoc && aiOpen,
    JSON.stringify({ railAi, tiles, stripScroll, cardsShown, moreOk, expanded, frame, actionsVisible, cmItems, cmBox, starredCards: starredCards.slice(0, 4), heroHit, dark, darkFrame, light, photoOk, photoDoc, aiOpen }),
  );

  // ---- Live Check 5: 0 px horizontal overflow on Home + editor at 375 / 768 / 1024 / 1440; 0 console / CSP errors.
  const vp = [];
  for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await D.p.setViewportSize({ width: w, height: h });
    await D.p.waitForTimeout(300);
    const ed = await overflow34(D.p);
    await D.p.getByRole("menuitem", { name: "File" }).click();
    await fileMenu().waitFor();
    const fm = await fileMenu().evaluate((n) => { const r = n.getBoundingClientRect(); return r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5; });
    await D.p.keyboard.press("Escape");
    await D.p.getByRole("menuitem", { name: "Home" }).click();
    await H.waitFor();
    await D.p.waitForTimeout(300);
    const ho = await overflow34(D.p);
    await D.p.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: /^Account: / }).click();
    const pop = await D.p.locator("[data-home] [data-account-popover]").evaluate((n) => { const r = n.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5; });
    await D.p.keyboard.press("Escape");
    await D.p.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: "Projects" }).click();
    await H.waitFor({ state: "detached" });
    vp.push({ w, ed, ho, fm, pop });
  }
  await D.p.setViewportSize({ width: 1440, height: 900 });
  const csp34 = [...(await D.p.evaluate(() => window.__csp34)), ...(await S.p.evaluate(() => window.__csp34))];
  const unh34 = [...(await D.p.evaluate(() => window.__unh34)), ...(await S.p.evaluate(() => window.__unh34))];
  check(
    "B34-5 375 / 768 / 1024 / 1440: 0 px horizontal overflow on Home and the editor; File menu and the Home account popover stay inside the viewport; 0 console / CSP errors, 0 unhandled rejections",
    vp.every((v) => v.ed <= 0 && v.ho <= 0 && v.fm && v.pop) && err34.length === 0 && csp34.length === 0 && unh34.length === 0,
    JSON.stringify({ vp, err: err34.slice(0, 3), csp34, unh34: unh34.slice(0, 2) }),
  );
  await D.c.close();
  await S.c.close();
}

// ================= Batch 35: universal upload & PDF import, open-in-new-tab from Home, post-login Back guard =================
{
  const TEAM_DIR = process.env.KANVAS_TEAM_DRIVE_LOCAL_DIR;
  check("B35-0 harness: local team store + server-side fake Google (fake AI, SMTP sink, admin env)", !!TEAM_DIR && !!process.env.KANVAS_FAKE_SHARE_FIXTURES);
  const U35 = { displayName: "Designer Five", emailAddress: "designer35@kahanievents.in" };
  const TOK35 = `${FAKE_TOKEN}-d35`;
  shareFx({ __userinfo_by_token__: { [TOK35]: { email: U35.emailAddress, email_verified: true, hd: "kahanievents.in", name: U35.displayName } } });
  const sfx = Date.now().toString(36).slice(-5);
  // Seed the local team store like Google Drive would hold it: 160 images in Uploads (2 / 3 dropped in Drive by hand,
  // no uploader), an image subfolder, and a 3-page PDF with no uploader in a team folder.
  const items35 = join(TEAM_DIR, "items");
  const all35 = readdirSync(items35).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(items35, n), "utf8")));
  const root35 = JSON.parse(readFileSync(join(TEAM_DIR, "root.json"), "utf8")).rootId;
  const uploads35 = all35.find((i) => i.name === "Uploads" && i.parentId === root35);
  const id35 = () => `b35${sfx}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`.slice(0, 24).padEnd(24, "x");
  let t35 = Date.now() - 86_400_000;
  const put35 = (meta, bin) => {
    const now = new Date((t35 += 1000)).toISOString();
    const it = { id: id35(), size: bin ? bin.length : 0, createdTime: now, modifiedTime: now, creatorEmail: null, creatorName: null, ...meta };
    writeFileSync(join(items35, `${it.id}.json`), JSON.stringify(it));
    if (bin) writeFileSync(join(items35, `${it.id}.bin`), bin);
    return it;
  };
  const pdf35 = (pages) => {
    const objs = [];
    const kids = [];
    objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
    let n = 4;
    for (let q = 0; q < pages; q++) {
      const content = `0.${q + 3} 0.2 0.5 rg 60 60 720 420 re f BT /F1 48 Tf 1 1 1 rg 120 300 Td (Sangeet page ${q + 1}) Tj ET`;
      objs[n] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
      objs[n + 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> /Contents ${n} 0 R >>`;
      kids.push(`${n + 1} 0 R`);
      n += 2;
    }
    objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`;
    let out = "%PDF-1.4\n";
    const offs = [];
    for (let i = 1; i < objs.length; i++) {
      offs[i] = out.length;
      out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
    }
    const x = out.length;
    out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
    return Buffer.from(`${out}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`, "latin1");
  };
  const PNG35 = makePng(8, 8, [120, 60, 200]);
  for (let i = 0; i < 160; i++) put35({ name: `archive-${sfx}-${String(i).padStart(3, "0")}.png`, kind: "upload", mimeType: "image/png", parentId: uploads35.id, ...(i % 3 ? {} : { creatorEmail: U35.emailAddress, creatorName: U35.displayName }) }, PNG35);
  const haldi35 = put35({ name: `Haldi ${sfx}`, kind: "folder", mimeType: "application/vnd.google-apps.folder", parentId: uploads35.id });
  for (let i = 0; i < 3; i++) put35({ name: `haldi-${i}.png`, kind: "upload", mimeType: "image/png", parentId: haldi35.id }, PNG35);
  const backup35 = put35({ name: `Canva Backup ${sfx}`, kind: "folder", mimeType: "application/vnd.google-apps.folder", parentId: root35 });
  const PDF35 = pdf35(3);
  const deck35 = put35({ name: "Sangeet Night.pdf", kind: "pdf", mimeType: "application/pdf", parentId: backup35.id }, PDF35);

  const err35 = [];
  const out35 = [];
  const ctx35 = async (viewport = { width: 1440, height: 900 }, { redirect = false } = {}) => {
    const drive = createFakeDrive({ user: U35, tokens: [TOK35] });
    const c = await browser.newContext({ viewport, teamTab: true });
    await c.route((u) => u.hostname !== "127.0.0.1" && u.hostname !== "localhost", (route) => {
      const url = route.request().url();
      if (!/accounts\.google\.com\/gsi\/client|googleapis\.com|accounts\.google\.com\/o\/oauth2/.test(url)) out35.push(url.slice(0, 120));
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
    });
    await c.route((u) => u.pathname.startsWith("/api/stock/"), (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"total":0,"totalHits":0,"hits":[]}' }));
    await routeFakeGoogle(c, () => drive);
    if (redirect) await routeFakeOAuthRedirect(c, { token: TOK35 });
    await configureFakeGoogle(c);
    await c.addInitScript(([tk, blocked]) => {
      window.__FAKE_GIS__ = Object.assign(window.__FAKE_GIS__ || { revoked: [], requests: 0 }, { token: tk, popupBlocked: blocked });
      window.__csp35 = [];
      window.__unh35 = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__csp35.push(`${e.violatedDirective} ${e.blockedURI}`));
      window.addEventListener("unhandledrejection", (e) => window.__unh35.push(String(e.reason).slice(0, 160)));
    }, [TOK35, redirect]);
    c.on("page", (pg) => {
      pg.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && err35.push(m.text().slice(0, 200)));
      pg.on("pageerror", (e) => !/about:blank/.test(pg.url()) && err35.push(String(e).slice(0, 200)));
    });
    return { c, p: await c.newPage() };
  };
  const w35 = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn().catch(() => false)) return true;
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  };
  const ov35 = (pg) => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const pages35 = (pg) => pg.locator('ol[aria-label="Pages"]').first().locator(":scope > li").count();
  const health35 = (pg) => pg.evaluate(() => ({ csp: window.__csp35 ?? [], unh: window.__unh35 ?? [] }));
  const newTab35 = async (c, click) => {
    const [tab] = await Promise.all([c.waitForEvent("page", { timeout: 15000 }), click()]);
    await tab.waitForURL((u) => u.href.startsWith(BASE), { timeout: 15000 });
    await tab.waitForLoadState("domcontentloaded");
    return tab;
  };

  // B35-1. File › Upload files: a PDF's pages as slides (range picker, ≤ 30), an image, a disguised file refused.
  {
    const { c, p } = await ctx35();
    await p.goto(`${BASE}/?view=editor`);
    await signInThroughLogin(p);
    await p.locator('ol[aria-label="Pages"]').first().waitFor({ timeout: 20000 });
    const before = await pages35(p);
    const openModal = async () => {
      await p.getByRole("menuitem", { name: "File", exact: true }).click();
      await p.getByRole("menuitem", { name: "Upload files" }).click();
    };
    await openModal();
    const dlg = p.getByRole("dialog", { name: "Upload & Import" });
    await dlg.waitFor({ timeout: 10000 });
    const worker = [];
    p.on("request", (r) => /pdfjs|pdf\.worker/.test(r.url()) && worker.push(r.url().replace(BASE, "")));
    await dlg.getByLabel("Choose files to upload or import").setInputFiles({ name: "Sangeet Night.pdf", mimeType: "application/pdf", buffer: PDF35 });
    const thumbs = await w35(async () => (await dlg.locator("[data-pdf-thumbs] img").count()) >= 3, 20000);
    const range0 = await dlg.getByLabel("Pages to import").inputValue();
    await dlg.getByLabel("Pages to import").fill("1-31");
    const no31 = await w35(async () => dlg.locator("[data-upload-run]").isDisabled(), 3000);
    await dlg.getByLabel("Pages to import").fill("2-3");
    await dlg.locator('input[name="upload-dest"][value="current"]').check();
    await dlg.locator("[data-upload-run]").click();
    const closed = await w35(async () => (await dlg.count()) === 0, 30000);
    const after = await pages35(p);
    await openModal();
    await dlg.waitFor();
    await dlg.getByLabel("Choose files to upload or import").setInputFiles([
      { name: "haldi.png", mimeType: "image/png", buffer: PNG35 },
      { name: "evil.png", mimeType: "image/png", buffer: Buffer.from("<html><script>alert(1)</script></html>") },
    ]);
    const refused = await w35(async () => /evil\.png/.test(await dlg.locator("[data-upload-rejected]").innerText()), 5000);
    await p.setViewportSize({ width: 375, height: 812 });
    const fits = await w35(async () => (await ov35(p)) <= 0 && (await dlg.boundingBox()).width <= 375, 3000);
    await p.setViewportSize({ width: 1440, height: 900 });
    await dlg.locator('input[name="upload-dest"][value="new"]').check();
    await dlg.locator("[data-upload-run]").click();
    await w35(async () => (await dlg.count()) === 0, 20000);
    const fresh = await pages35(p);
    const h = await health35(p);
    check(
      "B35-1 File › Upload files: PDF thumbnails, default range 1–3, 31 pages refused, pages 2–3 become 2 slides in the current design, pdf.js only from /pdfjs/, PNG into a new design, disguised .png refused, fits 375 px",
      thumbs && range0 === "1–3" && no31 && closed && after === before + 2 && worker.length > 0 && worker.every((u) => u.startsWith("/pdfjs/")) && refused && fits && fresh === 1 && h.csp.length === 0 && h.unh.length === 0,
      JSON.stringify({ thumbs, range0, no31, closed, before, after, worker: worker.slice(0, 3), refused, fits, fresh, h }),
    );
    await c.close();
  }

  // B35-2. Kahani Team at scale: 160+ uploads with Load more, a Drive subfolder, a PDF row (Kahani Drive, no delete for a
  // teammate) whose Import opens a noopener tab on /?importTeamPdf=, scrubbed; the PDF stream is private / no-store.
  {
    const { c, p } = await ctx35();
    await p.goto(`${BASE}/?view=editor`);
    await signInThroughLogin(p);
    await p.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name: "Uploads", exact: true }).click();
    await w35(async () => (await p.locator("[data-team-upload-count]").count()) > 0, 15000);
    const uploadBtn = await p.locator("[data-uploads-upload]").isVisible();
    const n1 = await p.locator("[data-team-upload]").count();
    const more = p.locator("[data-load-more]").first();
    const hasMore = await more.isVisible().catch(() => false);
    if (hasMore) await more.click();
    const grew = await w35(async () => (await p.locator("[data-team-upload]").count()) > n1, 10000);
    const sub = p.getByRole("button", { name: `Open team upload folder Haldi ${sfx}` });
    const subOk = (await sub.count()) === 1;
    if (subOk) await sub.click();
    const inSub = await w35(async () => (await p.locator("[data-team-upload]").count()) === 3, 8000);
    await p.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name: "Projects", exact: true }).click();
    await p.getByRole("tab", { name: /Kahani Team/ }).click();
    await p.getByRole("button", { name: `Open team folder Canva Backup ${sfx}` }).first().click();
    const row = p.locator(`[data-team-pdf="${deck35.id}"], [data-team-pdf]`).first();
    await row.waitFor({ timeout: 10000 });
    const rowText = await row.innerText();
    const noDelete = (await row.getByRole("button", { name: /Delete/ }).count()) === 0;
    const tab = await newTab35(c, () => row.locator("[data-team-pdf-import]").click());
    const opener = await tab.evaluate(() => window.opener === null);
    await signInThroughLogin(tab).catch(() => undefined);
    const tdlg = tab.getByRole("dialog", { name: "Upload & Import" });
    const picker = await w35(async () => (await tdlg.locator("[data-pdf-thumbs] img").count()) >= 3, 25000);
    const scrubbed = !/importTeamPdf/.test(tab.url());
    check(
      "B35-2 Kahani Team: 160+ uploads paged with Load more, Drive subfolder (3 images), PDF row 'Kahani Drive' with no Delete for a teammate, Import opens a noopener tab that scrubs ?importTeamPdf and shows the page picker",
      uploadBtn && hasMore && grew && subOk && inSub && /Kahani Drive/.test(rowText) && /PDF/.test(rowText) && noDelete && opener && picker && scrubbed,
      JSON.stringify({ uploadBtn, n1, hasMore, grew, subOk, inSub, rowText: rowText.slice(0, 80), noDelete, opener, picker, url: tab.url().replace(BASE, "") }),
    );
    await c.close();
  }

  // B35-3. Home: launches open a new noopener tab; Home stays; rail tabs stay; a blocked pop-up falls back to this tab.
  {
    const { c, p } = await ctx35();
    await p.goto(`${BASE}/`);
    await signInThroughLogin(p);
    await p.locator("[data-quick-create]").first().waitFor({ timeout: 20000 });
    const home = p.url();
    const tab = await newTab35(c, () => p.locator('[data-quick-create="presentation"]').first().click());
    const opener = await tab.evaluate(() => window.opener === null);
    await signInThroughLogin(tab).catch(() => undefined);
    const editor = await w35(async () => (await tab.locator('ol[aria-label="Pages"]').count()) > 0 && !/new=/.test(tab.url()), 20000);
    const ai = await newTab35(c, () => p.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: "Kanvas AI" }).click());
    const aiOpener = await ai.evaluate(() => window.opener === null);
    await signInThroughLogin(ai).catch(() => undefined);
    const aiPanel = await w35(async () => (await ai.getByRole("tablist", { name: "Side Panel" }).getByRole("tab", { name: "AI", exact: true }).getAttribute("aria-selected")) === "true", 20000);
    // The one-shot ?panel=ai is scrubbed once it has run (a reload never re-runs it).
    const aiOk = aiOpener && (await w35(async () => !/[?&]panel=/.test(ai.url()), 5000));
    await ai.close();
    await tab.close();
    const stayed = p.url() === home;
    const n = c.pages().length;
    await p.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: "Projects" }).click();
    const railSame = await w35(async () => (await p.locator("[data-home]").count()) === 0 && c.pages().length === n, 8000);
    await p.goto(`${BASE}/`);
    await p.locator("[data-quick-create]").first().waitFor({ timeout: 20000 });
    await sameTabLaunch(p);
    await p.locator('[data-quick-create="presentation"]').first().click();
    const fallback = await w35(async () => (await p.locator('ol[aria-label="Pages"]').count()) > 0 && c.pages().length === n, 15000);
    check(
      "B35-3 Home: a squircle opens the editor in a new noopener tab (/?new= scrubbed), Kanvas AI opens the AI panel in a new tab, Home stays, rail tabs stay in-tab, a blocked pop-up falls back to this tab",
      opener && editor && aiOk && aiPanel && stayed && railSame && fallback,
      JSON.stringify({ opener, editor, aiOk, aiUrl: ai.url().replace(BASE, ""), aiPanel, stayed, railSame, fallback }),
    );
    await c.close();
  }

  // B35-4. Back after signing in never returns to /login (popup) or accounts.google.com (same-tab redirect).
  {
    const A = await ctx35();
    await A.p.goto(`${BASE}/?view=editor`);
    await signInThroughLogin(A.p);
    await A.p.locator('ol[aria-label="Pages"]').first().waitFor({ timeout: 20000 });
    await A.p.goBack().catch(() => undefined);
    await A.p.waitForTimeout(1500);
    const urlA = A.p.url();
    const formA = await A.p.getByRole("button", { name: "Sign in with Google" }).count();
    await A.p.goto(`${BASE}/login?next=%2F%3Fview%3Deditor`);
    const bounced = await w35(async () => new URL(A.p.url()).pathname === "/", 15000);
    await A.p.goto(`${BASE}/login?next=%2F%2Fevil.example`);
    const safe = await w35(async () => new URL(A.p.url()).host === new URL(BASE).host && new URL(A.p.url()).pathname === "/", 15000);
    await A.p.goto(`${BASE}/login?switch=1`);
    const switchForm = await w35(async () => (await A.p.getByRole("button", { name: "Sign in with Google" }).count()) === 1, 15000);
    const cc = (await A.p.request.get(`${BASE}/login`)).headers()["cache-control"];
    await A.c.close();
    const R = await ctx35({ width: 1440, height: 900 }, { redirect: true });
    await R.p.goto(`${BASE}/?view=editor`);
    await R.p.waitForURL((u) => u.pathname === "/login", { timeout: 20000 });
    const btn = R.p.getByRole("button", { name: "Sign in with Google" });
    await w35(async () => !(await btn.isDisabled()), 15000);
    await btn.click();
    await R.p.getByRole("button", { name: /Sign in in this tab/ }).first().click({ timeout: 3000 }).catch(() => undefined);
    const landed = await w35(async () => new URL(R.p.url()).pathname === "/" && (await R.p.locator('ol[aria-label="Pages"], [data-home]').count()) > 0, 25000);
    await R.p.goBack().catch(() => undefined);
    await R.p.waitForTimeout(2000);
    const urlB = R.p.url();
    const formB = await R.p.getByRole("button", { name: "Sign in with Google" }).count();
    await R.p.goto(`${BASE}/?view=editor`);
    await R.p.locator('ol[aria-label="Pages"]').first().waitFor({ timeout: 20000 }).catch(() => undefined);
    await R.p.getByRole("menuitem", { name: /^Google account:/ }).first().click();
    await R.p.getByRole("dialog", { name: "Google account" }).getByRole("button", { name: "Sign out" }).click();
    if (await w35(async () => (await R.p.getByRole("dialog", { name: "Sign out of Kanvas?" }).count()) > 0, 4000)) await confirmSignOut(R.p);
    const signedOut = await w35(async () => /\/login/.test(R.p.url()) && (await R.p.getByRole("button", { name: "Sign in with Google" }).count()) === 1, 15000);
    check(
      "B35-4 Back after sign-in: popup path never lands on /login, redirect path never on accounts.google.com; /login while signed in bounces with no form, //evil next → /, ?switch=1 and Sign out keep the form, /login no-store",
      !/\/login/.test(new URL(urlA).pathname) && formA === 0 && bounced && safe && switchForm && landed && !/accounts\.google/.test(urlB) && formB === 0 && signedOut && /no-store/.test(cc ?? ""),
      JSON.stringify({ urlA: urlA.replace(BASE, ""), formA, bounced, safe, switchForm, landed, urlB: urlB.replace(BASE, ""), formB, signedOut, cc }),
    );
    await R.c.close();
  }

  // B35-5. Layout, console, CSP, outbound.
  {
    const { c, p } = await ctx35({ width: 375, height: 812 });
    await p.goto(`${BASE}/`);
    await signInThroughLogin(p);
    await p.locator("[data-quick-create]").first().waitFor({ timeout: 20000 });
    const home375 = await ov35(p);
    await p.goto(`${BASE}/login?switch=1`);
    await p.waitForTimeout(800);
    const login375 = await ov35(p);
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(`${BASE}/`);
    await p.locator("[data-quick-create]").first().waitFor({ timeout: 20000 });
    const home1440 = await ov35(p);
    const h = await health35(p);
    check(
      "B35-5 0 px overflow (Home + /login at 375×812 and 1440×900), 0 console errors, 0 CSP violations, 0 unhandled rejections, 0 requests leaving 127.0.0.1",
      home375 <= 0 && login375 <= 0 && home1440 <= 0 && err35.length === 0 && h.csp.length === 0 && h.unh.length === 0 && out35.length === 0,
      JSON.stringify({ home375, login375, home1440, err: err35.slice(0, 3), h, out: out35.slice(0, 3) }),
    );
    await c.close();
  }
}

{
  const unhandledEnd = await page.evaluate(() => window.__unhandled?.slice() ?? []).catch(() => []);
  check("no unhandled promise rejections (Batch 0)", unhandledEnd.length === 0, unhandledEnd.slice(0, 2).join(" | "));
}
check("no console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
if (errors.length && failedRequests.length) console.log("failed requests:\n  " + [...failedRequests.filter((f) => !/ERR_ABORTED/.test(f)), ...failedRequests.filter((f) => /ERR_ABORTED/.test(f))].slice(0, 16).join("\n  "));
closingBrowser = true;
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshot: ${join(OUT, "editor.png")}`);
process.exit(failed.length ? 1 : 0);
