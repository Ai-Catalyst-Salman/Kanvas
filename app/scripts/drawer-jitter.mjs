// Drawer stability probe: toggles / switches left-rail panels and samples the
// stage, page and bars every animation frame. A stable shell settles within
// two frames of the click and never oscillates (A -> B -> A).
// Usage: node scripts/drawer-jitter.mjs [baseUrl]   (exit 1 on jitter)
import { chromium } from "@playwright/test";
import { createFakeDrive } from "./fake-drive.mjs";
import { configureFakeGoogle, gotoSignedIn, routeFakeGoogle } from "./harness-auth.mjs";

const BASE = process.argv[2] ?? "http://localhost:3100";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
// Batch 6P: hermetic stock fixtures (no real Pixabay / Iconify calls): Pixabay "configured", proxy images, icon sets.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
await ctx.route((u) => u.pathname === "/api/stock/pixabay", (route) => {
  const sp = new URL(route.request().url()).searchParams;
  const per = Number(sp.get("per_page") ?? 24);
  const page = Number(sp.get("page") ?? 1);
  const hits = sp.get("probe") ? [] : Array.from({ length: per }, (_, i) => ({ id: page * 1000 + i + 1, pageURL: "https://pixabay.com/", type: "illustration", tags: `fixture ${i}`, previewURL: `https://cdn.pixabay.com/x-${i}_150.png`, webformatURL: `https://cdn.pixabay.com/x-${i}_640.png`, largeImageURL: `https://cdn.pixabay.com/x-${i}_1280.png`, width: 640, height: 480, user: "Kai", userProfileURL: "" }));
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: true, totalHits: 100, hits }) });
});
await ctx.route((u) => u.pathname === "/api/stock/proxy", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
await ctx.route("https://api.iconify.design/**", (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === "/search") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ icons: [], total: 0 }) });
  const prefix = url.pathname.slice(1).replace(/\.json$/, "");
  const icons = Object.fromEntries((url.searchParams.get("icons") ?? "").split(",").filter(Boolean).map((n) => [n, { body: '<path fill="#ffb02e" d="M2 2h20v20H2z"/>' }]));
  return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ prefix, width: 24, height: 24, icons }) });
});
// Batch 17: Kanvas is sign-in only. The probe signs in through /login like a user, with Google routed to the
// in-memory fake (scripts/harness-auth.mjs): no production bypass exists or is used.
const drive = createFakeDrive();
await routeFakeGoogle(ctx, () => drive);
await configureFakeGoogle(ctx);
const page = await ctx.newPage();
await page.goto(`${BASE}/login`);
await page.evaluate(() => localStorage.clear());
await gotoSignedIn(page, `${BASE}/?view=editor`);
await page.getByRole("banner").waitFor();
// Batch 6R: the landing view is search + the 3 x 3 grid, so the Square comes from the Shapes drill-down.
const elPanel = () => page.getByRole("tabpanel", { name: "Elements" });
const elTile = (name) => elPanel().getByRole("region", { name: "Browse categories" }).getByRole("button", { name, exact: true });
await elTile("Shapes").click();
await page.getByRole("button", { name: "Add Square graphic to the canvas" }).first().click();
await page.getByRole("button", { name: "Back to all elements" }).click();

/** Click, then sample rects for `ms`; returns per-key metrics. */
async function sample(action, label, ms = 700) {
  await page.evaluate((ms) => {
    const q = (s) => document.querySelector(s);
    const keys = {
      stage: () => q("main .overflow-auto"),
      page: () => q('main [role="group"]'),
      topbar: () => q('[role="banner"]'),
      bottombar: () => q('[role="contentinfo"]'),
      toolbar: () => q('[role="toolbar"][aria-label="Selection toolbar"]'),
      drawer: () => q("#rail-panel"),
      ruler: () => q('[data-ruler="x"]'),
    };
    const rows = [];
    const t0 = performance.now();
    let shifts = 0;
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (shifts += e.value))).observe({ type: "layout-shift", buffered: false });
    } catch {}
    window.__probe = new Promise((done) => {
      const tick = () => {
        const r = {};
        for (const [k, f] of Object.entries(keys)) {
          const n = f();
          if (!n) continue;
          const b = n.getBoundingClientRect();
          r[k] = [Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10, Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10];
          if (k === "stage") r.client = [n.clientWidth, n.clientHeight, n.scrollWidth, n.scrollHeight];
        }
        rows.push(r);
        if (performance.now() - t0 < ms) requestAnimationFrame(tick);
        else done({ rows, shifts });
      };
      requestAnimationFrame(tick);
    });
  }, ms);
  await action();
  const { rows, shifts } = await page.evaluate(() => window.__probe);
  const out = { label, frames: rows.length, cls: Math.round(shifts * 1000) / 1000, keys: {} };
  const ser = (v) => JSON.stringify(v ?? null);
  for (const k of ["stage", "client", "page", "topbar", "bottombar", "toolbar", "drawer", "ruler"]) {
    const seq = rows.map((r) => ser(r[k]));
    let changes = 0, lastChange = -1;
    for (let i = 1; i < seq.length; i++)
      if (seq[i] !== seq[i - 1]) {
        changes++;
        lastChange = i;
      }
    // oscillation: a value seen before reappears after a different value
    const distinct = [];
    for (const s of seq) if (distinct[distinct.length - 1] !== s) distinct.push(s);
    const revisits = distinct.length - new Set(distinct).size;
    out.keys[k] = { changes, lastChange, revisits };
  }
  return out;
}

const tab = (name) => page.getByRole("tab", { name });
const tplPanel = () => page.getByRole("tabpanel", { name: "Templates" });
const fontPanel = () => page.locator("#rail-panel");
const steps = [
  ["close Elements", () => tab("Elements").click()],
  ["open Elements", () => tab("Elements").click()],
  ["switch -> Brand (560px)", () => tab("Brand").click()],
  ["switch -> Templates (340px)", () => tab("Templates").click()],
  ["switch -> Text (300px)", () => tab("Text").click()],
  ["close Text", () => tab("Text").click()],
  ["open Uploads", () => tab("Uploads").click()],
  ["collapse button", () => page.getByRole("button", { name: "Collapse" }).click()],
  ["open Elements again", () => tab("Elements").click()],
  // Batch 6R / 10 / 11: every parent drill-down of the 13-tile landing (3D, Animations, Sheets, Forms top-level), the nested
  // "See all Mockups" (Frames), each back transition.
  ...["Shapes", "Graphics", "Photos", "Videos", "Audio", "3D", "Animations", "Tables", "Sheets", "Forms", "Charts", "Frames", "Grids"].flatMap((name) => [
    [`open ${name}`, () => elTile(name).click()],
    ...({ Frames: ["Mockups"] }[name] ?? []).flatMap((kid) => [
      [`${name} > See all ${kid}`, () => elPanel().getByRole("button", { name: `See all ${kid}`, exact: true }).click()],
      [`back ${kid} -> ${name}`, () => elPanel().getByRole("button", { name: `Back to ${name}` }).click()],
    ]),
    [`back ${name}`, () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  ]),
  // Batch 6S: Shapes carousels (paging), every sub-category's See all grid, its style chips and Back to Shapes.
  ["open Shapes (6S)", () => elTile("Shapes").click()],
  ["Shapes next page", () => elPanel().getByRole("button", { name: "Next page of Basic Geometric", exact: true }).click()],
  ["Shapes previous page", () => elPanel().getByRole("button", { name: "Previous page of Basic Geometric", exact: true }).click()],
  ...["Lines & Connectors", "Basic Geometric", "Polygons", "Stars & Bursts", "Arrows & Pointers", "Flowchart", "Speech Bubbles & Callouts", "Banners, Ribbons & Badges", "Organic, Clouds, Hearts & Symbols"].flatMap((name) => [
    [`See all ${name}`, () => elPanel().getByRole("button", { name: `See all ${name}`, exact: true }).click()],
    ...["Filled", "Outline", "Lines", "All"].map((v) => [`${name} chip ${v}`, () => elPanel().getByRole("tablist", { name: `${name} styles` }).getByRole("tab", { name: v, exact: true }).click()]),
    [`back ${name} -> Shapes`, () => elPanel().getByRole("button", { name: "Back to Shapes", exact: true }).click()],
  ]),
  ["back Shapes (6S)", () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  // Batch 6B: Graphics carousels (paging), each section's See all grid, its style chips, the Filters popover and Back to Graphics.
  ["open Graphics (6B)", () => elTile("Graphics").click()],
  ["Graphics next page", () => elPanel().getByRole("button", { name: "Next page of Featured & Recommended", exact: true }).click()],
  ["Graphics previous page", () => elPanel().getByRole("button", { name: "Previous page of Featured & Recommended", exact: true }).click()],
  ...["Featured & Recommended", "Lines & Dividers", "Arrows & Pointers", "Badges & Ribbons", "Abstract & Organic Blobs", "Geometric & Patterns", "Floral & Botanical", "Event & Celebration", "Business & Infographic", "Social & UI Elements", "Hand-drawn & Doodles", "Decorative Borders & Corners + Stickers & Reactions"].flatMap((name) => [
    [`See all ${name}`, () => elPanel().getByRole("button", { name: `See all ${name}`, exact: true }).click()],
    ...["Hand-drawn", "All"].map((v) => [`${name} chip ${v}`, () => elPanel().getByRole("tablist", { name: `${name} styles` }).getByRole("tab", { name: v, exact: true }).click()]),
    [`back ${name} -> Graphics`, () => elPanel().getByRole("button", { name: "Back to Graphics", exact: true }).click()],
  ]),
  ["Graphics filters open", () => elPanel().getByRole("button", { name: /^Filters/ }).click()],
  ["Graphics filter Hand-drawn", () => page.getByRole("dialog", { name: "Element filters" }).getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Hand-drawn" }).click()],
  ["Graphics filters clear all", () => page.getByRole("dialog", { name: "Element filters" }).getByRole("button", { name: "Clear all" }).click()],
  ["Graphics filters close", () => elPanel().getByRole("button", { name: /^Filters/ }).click()],
  ["back Graphics (6B)", () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  // Batch 6P: Pixabay + Iconify studio shelves (paging, See all, back), Photos carousels, Editor's choice, See all.
  ["open Graphics (6P)", () => elTile("Graphics").click()],
  ["Studio shelf next page", () => elPanel().getByRole("button", { name: "Next page of Trending Illustrations", exact: true }).click()],
  ["Studio shelf previous page", () => elPanel().getByRole("button", { name: "Previous page of Trending Illustrations", exact: true }).click()],
  ["See all Watercolor & Floral", () => elPanel().getByRole("button", { name: "See all Watercolor & Floral", exact: true }).click()],
  ["back Watercolor -> Graphics", () => elPanel().getByRole("button", { name: "Back to Graphics", exact: true }).click()],
  ["See all 3D Glossy Graphics", () => elPanel().getByRole("button", { name: "See all 3D Glossy Graphics", exact: true }).click()],
  ["back 3D Glossy -> Graphics", () => elPanel().getByRole("button", { name: "Back to Graphics", exact: true }).click()],
  ["back Graphics (6P)", () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  ["open Photos (6P)", () => elTile("Photos").click()],
  ["Photos See all Nature", () => elPanel().getByRole("button", { name: "See all Nature", exact: true }).click()],
  ["back Nature -> Photos", () => elPanel().getByRole("button", { name: "Back to Photos", exact: true }).click()],
  ["Photos Editor's choice on", () => elPanel().getByRole("button", { name: "Editor's choice" }).click()],
  ["Photos Editor's choice off", () => elPanel().getByRole("button", { name: "Editor's choice" }).click()],
  ["back Photos (6P)", () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  ["filters open", () => elPanel().getByRole("button", { name: /^Filters/ }).click()],
  ["filters close", () => elPanel().getByRole("button", { name: /^Filters/ }).click()],
  // Batch 7T / 10: Elements › 3D is top-level (lazy pack index, reserved tiles): its "See all" grids, chips and back.
  ["open 3D (B10)", () => elTile("3D").click()],
  ["3D See all Business 3D Icon Pack", () => elPanel().getByRole("button", { name: "See all Business 3D Icon Pack", exact: true }).click()],
  ["3D chip All", () => elPanel().getByRole("tablist", { name: "3D collections" }).getByRole("tab", { name: "All", exact: true }).click()],
  ["3D See all 3D Glossy Graphics", () => elPanel().getByRole("button", { name: "See all 3D Glossy Graphics", exact: true }).click()],
  ["3D chip All (glossy)", () => elPanel().getByRole("tablist", { name: "3D collections" }).getByRole("tab", { name: "All", exact: true }).click()],
  ["back 3D (B10)", () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  // Batch 10: Tables / Sheets / Forms catalogues (reserved-height sections) and their chips.
  ...[["Tables", ["Corporate & Pricing", "Invoices & Budgets", "All"]], ["Sheets", ["Finance", "Trackers", "All"]], ["Forms", ["Events", "Feedback", "All"]]].flatMap(([name, chips]) => [
    [`open ${name} (B10)`, () => elTile(name).click()],
    ...chips.map((c) => [`${name} chip ${c}`, () => elPanel().getByRole("tablist", { name: `${name} collections` }).getByRole("tab", { name: c, exact: true }).click()]),
    [`back ${name} (B10)`, () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  ]),
  // Batch 11: Animations chips, 3D procedural packs + search "Load more", Charts chips, Frames A–Z / 0–9 / Mockups, Grids chips.
  ...[
    ["Animations", ["Page Combos", "Basic", "Text", "Emphasis", "Transitions", "All"]],
    ["Charts", ["Bar & Column", "KPI & Infographic", "All"]],
    ["Frames", ["Letters A–Z", "Numbers 0–9", "Mockups", "All"]],
    ["Grids", ["2 photos", "Editorial", "All"]],
  ].flatMap(([name, chips]) => [
    [`open ${name} (B11)`, () => elTile(name).click()],
    [null, () => page.waitForTimeout(400)], // lazy catalogue chunk lands (reserved rows meanwhile)
    ...chips.map((c) => [`${name} chip ${c} (B11)`, () => elPanel().getByRole("tablist", { name: `${name} collections` }).getByRole("tab", { name: c, exact: true }).click()]),
    [`back ${name} (B11)`, () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  ]),
  ["open 3D (B11)", () => elTile("3D").click()],
  [null, () => elPanel().locator("[data-3d-procedural]").first().waitFor({ timeout: 15000 })],
  ["3D chip Shapes & Solids (B11)", () => elPanel().getByRole("tablist", { name: "3D collections" }).getByRole("tab", { name: "Shapes & Solids", exact: true }).click()],
  ["3D chip All (B11)", () => elPanel().getByRole("tablist", { name: "3D collections" }).getByRole("tab", { name: "All", exact: true }).click()],
  [null, async () => {
    await elPanel().getByRole("searchbox", { name: "Search 3d" }).focus();
    await page.keyboard.type("3d");
    await elPanel().locator("[data-load-more]").waitFor({ timeout: 8000 });
  }],
  ["3D Load more (B11)", () => elPanel().locator("[data-load-more]").click()],
  [null, async () => {
    await elPanel().getByRole("searchbox", { name: "Search 3d" }).focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
  }],
  ["back 3D (B11)", () => elPanel().getByRole("button", { name: "Back to all elements" }).click()],
  // Batch 7T: Templates carousels (Next / Previous), "See all" with its sticky back header, chips and the Saved tab.
  ["switch -> Templates (7T)", () => tab("Templates").click()],
  ["Templates next Business", () => tplPanel().getByRole("button", { name: "Next Business", exact: true }).click()],
  ["Templates previous Business", () => tplPanel().getByRole("button", { name: "Previous Business", exact: true }).click()],
  ...["Events & Wedding", "Social Media", "Presentations", "Business"].flatMap((name) => [
    [`Templates See all ${name}`, () => tplPanel().getByRole("button", { name: `See all ${name}`, exact: true }).click()],
    [`Templates back from ${name}`, () => tplPanel().getByRole("button", { name: "Back to Templates", exact: true }).click()],
  ]),
  ["Templates chip Presentations", () => tplPanel().getByRole("button", { name: "Presentations", exact: true }).click()],
  ["Templates chip Brand / Saved", () => tplPanel().getByRole("button", { name: "Brand / Saved", exact: true }).click()],
  ["Templates chip All", () => tplPanel().getByRole("button", { name: "All", exact: true }).click()],
  // Batch 15: 8 studio shelves, category / format chips, Starred, chunked "Load more", multi-page deck drill-down.
  ...["Posters & Flyers", "Invitations & Cards", "Menus & Forms", "Infographics"].flatMap((name) => [
    [`Templates See all ${name} (B15)`, () => tplPanel().getByRole("button", { name: `See all ${name}`, exact: true }).click()],
    [`Templates back from ${name} (B15)`, () => tplPanel().getByRole("button", { name: "Back to Templates", exact: true }).click()],
  ]),
  ["Templates chip Infographics (B15)", () => tplPanel().getByRole("group", { name: "Template categories" }).getByRole("button", { name: "Infographics", exact: true }).click()],
  ["Templates chip Starred (B15)", () => tplPanel().getByRole("group", { name: "Template categories" }).getByRole("button", { name: "Starred", exact: true }).click()],
  ["Templates chip All (B15)", () => tplPanel().getByRole("group", { name: "Template categories" }).getByRole("button", { name: "All", exact: true }).click()],
  ["Templates format 16:9 Deck (B15)", () => tplPanel().getByRole("group", { name: "Template formats" }).getByRole("button", { name: "16:9 Deck", exact: true }).click()],
  ["Templates format Multi-page (B15)", () => tplPanel().getByRole("group", { name: "Template formats" }).getByRole("button", { name: "Multi-page", exact: true }).click()],
  ["Templates Load more (B15)", () => tplPanel().getByRole("button", { name: /^Load more \(\d+ remaining\)$/ }).click()],
  ["Templates format 9:16 Story (B15)", () => tplPanel().getByRole("group", { name: "Template formats" }).getByRole("button", { name: "9:16 Story", exact: true }).click()],
  ["Templates format All sizes (B15)", () => tplPanel().getByRole("group", { name: "Template formats" }).getByRole("button", { name: "All sizes", exact: true }).click()],
  ["Templates open deck (B15)", () => tplPanel().getByRole("button", { name: "Open template Startup Investor Pitch Deck", exact: true }).click()],
  ["Templates deck back (B15)", () => tplPanel().getByRole("button", { name: "Go back", exact: true }).click()],
  ["switch -> Elements (7T)", () => tab("Elements").click()],
  // Batch 7F: the Font drawer (full catalogue): open, category filter, search, scroll the list, nothing selected (browse), close.
  [null, async () => {
    await tab("Text").click();
    await page.getByRole("button", { name: "Add a heading" }).click();
    await page.waitForTimeout(300);
  }],
  ["open Font drawer (7F)", () => page.getByRole("button", { name: /^Toggle font selector, current font: / }).click()],
  [null, () => page.locator("[data-font-list-total]").first().waitFor()],
  ["Font category Serif", () => fontPanel().getByRole("tablist", { name: "Font categories" }).getByRole("tab", { name: "Serif", exact: true }).click()],
  ["Font category All", () => fontPanel().getByRole("tablist", { name: "Font categories" }).getByRole("tab", { name: "All", exact: true }).click()],
  // Typed like a user (key events): the browse sections giving way to Results is input-driven, as CLS defines it
  // (Playwright's fill() sets the value without key events, so the browser would not attribute that change to input).
  [null, () => fontPanel().getByRole("searchbox", { name: "Search fonts" }).focus()],
  ["Font search", () => page.keyboard.type("mono")],
  ["Font search cleared", async () => {
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
  }],
  ["Font list scroll", () => page.locator("#rail-panel [data-rail-body]").evaluate((n) => n.scrollBy(0, 2400))],
  ["Font drawer, nothing selected (browse)", () => page.locator("#canvas").click({ position: { x: 5, y: 300 } })],
  ["Font drawer -> Text panel", () => tab("Text").click()],
  // Setup (not measured): rulers on, so the ruler rect is tracked too.
  [null, async () => {
    await page.locator("#canvas").click({ position: { x: 5, y: 300 } });
    await page.keyboard.press("Shift+R");
  }],
  ["close Elements (rulers)", () => tab("Elements").click()],
  ["open Brand (rulers)", () => tab("Brand").click()],
  ["switch -> Text (rulers)", () => tab("Text").click()],
];
let bad = 0;
for (const [label, act] of steps) {
  if (!label) {
    await act();
    continue;
  }
  const r = await sample(act, label);
  // Stable = each box moves at most once (one layout step, no animated width, no
  // observer follow-up), never revisits a value, and the top / bottom bars never move.
  const unstable = Object.entries(r.keys).filter(([k, v]) => v.revisits > 0 || v.changes > 1 || (["topbar", "bottombar"].includes(k) && v.changes > 0));
  if (unstable.length || r.cls > 0.01) bad++;
  console.log(`${unstable.length || r.cls > 0.01 ? "JITTER" : "STABLE"}  ${label}  frames=${r.frames} cls=${r.cls}  ${Object.entries(r.keys).map(([k, v]) => `${k}:${v.changes}/${v.lastChange}/${v.revisits}`).join(" ")}`);
}
await browser.close();
console.log(bad ? `\n${bad} unstable transition(s)` : "\nAll drawer transitions stable");
process.exit(bad ? 1 : 0);
