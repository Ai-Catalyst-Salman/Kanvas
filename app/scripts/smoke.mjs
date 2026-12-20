// Browser smoke test for Milestone 1 + Batch 2 (left-rail creative tools) + Batch 3 (images, frames, templates) + Batch 4 (export, present, view-only) + 4A (pro canvas) + 4B (tables, grids, charts) + 4C (animations, transitions) + 4D (find & replace, stock media, presenter view, SVG / GIF export) + 4E-1 (Elements pills, graphics library, stickers, recents) + 4E-2/4E-3 (font drawer, extended Google Fonts catalogue). Usage: node scripts/smoke.mjs [baseUrl]
// Uses the locally installed Google Chrome (channel "chrome") with a throwaway profile.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { join } from "node:path";
import { createFakeDrive, FAKE_API_KEY, FAKE_CLIENT_ID, FAKE_GIS_SCRIPT, FAKE_TOKEN } from "./fake-drive.mjs";

const BASE = process.argv[2] ?? "http://localhost:3100";
const OUT = join(process.cwd(), ".smoke");
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
// The build may carry a real NEXT_PUBLIC_GOOGLE_CLIENT_ID (.env.local). Smoke stays hermetic: every context starts
// "not configured" (runtime config replaces build-time values); the Batch 5 section opts in with the fake ids.
{
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts) => {
    const ctx = await newContext(opts);
    await ctx.addInitScript(() => {
      window.__EASEL_GOOGLE__ ??= {};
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
const stockHits = { openverse: 0, iconify: 0 };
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
await context.route("https://api.iconify.design/**", (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === "/search") {
    stockHits.iconify++;
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ icons: ["mdi:home", "mdi:star"], total: 2, collections: { mdi: { name: "Material Design Icons", license: { title: "Apache 2.0" } } } }) });
  }
  return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "image/svg+xml" }, body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)"><path fill="currentColor" d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>' });
});

// Batch 5: Google Identity Services and the Drive v3 API are routed to an in-memory fake (scripts/fake-drive.mjs).
// Nothing reaches Google; the app only uses them once a client id is configured (Batch 5 section).
const drive = createFakeDrive();
async function routeDrive(ctx) {
  await ctx.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({ status: 200, headers: { "content-type": "text/javascript" }, body: FAKE_GIS_SCRIPT }));
  await ctx.route("https://www.googleapis.com/**", async (route) => {
    const req = route.request();
    const buf = req.postDataBuffer();
    const r = drive.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: buf ? new Uint8Array(buf) : null });
    return route.fulfill({ status: r.status, headers: { ...r.headers, ...drive.CORS }, body: typeof r.body === "string" ? r.body : Buffer.from(r.body) });
  });
}
await routeDrive(context);

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
// Drive error statuses (401 / 403 / 404) are injected on purpose in the Batch 5 section; the browser logs those loads.
page.on("console", (m) => m.type() === "error" && !(/Failed to load resource/.test(m.text()) && (m.location()?.url ?? "").startsWith("https://www.googleapis.com/")) && errors.push(m.text()));
const failedRequests = [];
page.on("requestfailed", (r) => failedRequests.push(`${r.failure()?.errorText} ${r.url().slice(0, 120)}`));

const els = () => page.locator("[data-element-id]");
const style = async (loc) =>
  loc.evaluate((n) => ({ left: parseFloat(n.style.left), top: parseFloat(n.style.top), width: parseFloat(n.style.width), transform: n.style.transform }));
const box = (loc) => loc.boundingBox();

await page.goto(BASE);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.getByRole("banner").waitFor();

// 1. Shell
check("4 landmarks", (await page.getByRole("banner").count()) === 1 && (await page.getByRole("complementary").count()) === 1 && (await page.getByRole("main").count()) === 1 && (await page.getByRole("contentinfo").count()) === 1);
check("9 rail tabs", (await page.getByRole("tablist", { name: "Side Panel" }).getByRole("tab").count()) === 9);
await page.getByRole("tab", { name: "Elements" }).click(); // toggles closed (default tab)
check("drawer collapses", (await page.getByRole("tabpanel").count()) === 0);
await page.getByRole("tab", { name: "Elements" }).click();
check("drawer reopens", (await page.getByRole("tabpanel").count()) === 1);

// 2. Shapes
await page.getByRole("button", { name: "Add Square graphic to the canvas" }).first().click();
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
await page.reload();
await page.getByRole("banner").waitFor();
check("autosave restores after reload", (await els().count()) === 4);

// Templates + present mode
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
await page.getByRole("tab", { name: "Graphics", exact: true }).click(); // batch 4E-1: icons live under Graphics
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
await page.getByRole("tab", { name: "All", exact: true }).click();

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
await page.reload();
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
// IE1. Tools: Enhance (Adjust, Auto enhance, Blur) and Edit (Crop, Flip H, Flip V, Shadows)
const toolNames = async (group) => (await editRegion().getByRole("group", { name: group }).getByRole("button").allInnerTexts()).map((t) => t.trim()).join(",");
check("IE1 Tools: Enhance and Edit groups", (await toolNames("Enhance")) === "Adjust,Auto enhance,Blur" && (await toolNames("Edit")) === "Crop,Flip H,Flip V,Shadows", `${await toolNames("Enhance")} | ${await toolNames("Edit")}`);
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
await openTab("Elements");
await page.getByRole("button", { name: "Add Circle frame to the canvas" }).first().click();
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
await page.getByRole("button", { name: "Resumes", exact: true }).click();
check("C7 category pill filters", (await page.getByRole("button", { name: /^Open template / }).count()) === 1);
await page.getByRole("button", { name: "All", exact: true }).click();
check("C7 ten templates listed", (await page.getByRole("button", { name: /^Open template / }).count()) === 10);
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
check("D8 view-only link copied", /\/view\?preview=1$/.test(copiedUrl), copiedUrl);
await page.keyboard.press("Escape");
const vctx = await browser.newContext({ viewport: { width: docSize.width + 120, height: docSize.height + 200 }, acceptDownloads: true });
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
await page.getByRole("menuitem", { name: /^New presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();

// E1. Rulers (Shift+R), File > Rulers and guides submenu, unit switch
await page.locator("#canvas").click({ position: { x: 5, y: 300 } });
await page.keyboard.press("Shift+R");
check("E1 Shift+R shows rulers", (await page.locator('[data-ruler="x"]').count()) === 1 && (await page.locator('[data-ruler="y"]').count()) === 1);
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: "Rulers and guides" }).hover();
const rgItems = await page.getByRole("menu", { name: "Rulers and guides" }).locator('[role^="menuitem"]').allInnerTexts();
const rulerCb = page.getByRole("menuitemcheckbox", { name: /Show rulers and guides/ });
check("E1 submenu: Show rulers and guides (checked, Shift+R) / Add guides / Show margins / Show print bleed",
  rgItems.length === 4 && (await rulerCb.getAttribute("aria-checked")) === "true" && rgItems[0].includes("Shift+R") && /Add guides/.test(rgItems[1]) && /Show margins/.test(rgItems[2]) && /Show print bleed/.test(rgItems[3]), rgItems.join(" | "));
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
await page.getByRole("button", { name: "Add Square graphic to the canvas" }).first().click();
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
await page.reload();
await page.getByRole("banner").waitFor();
check("E11 rulers/margins persist after reload", (await page.locator('[data-ruler="x"]').count()) === 1 && (await page.locator('[data-overlay="margins"]').count()) === 1);
await page.screenshot({ path: join(OUT, "batch4a-editor.png") });
await page.keyboard.press("Shift+R");

// ================= Batch 4B: tables, photo grids, charts =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: /^New presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
const openElements4b = async () => {
  await page.getByRole("tab", { name: "Elements" }).click();
  if (!(await page.getByRole("region", { name: "Tables" }).count())) await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByRole("region", { name: "Tables" }).waitFor();
};
await openElements4b();

// F1. Elements: Tables / Grids / Charts sections
check("F1 Elements has 7 tables, 12 grids, 8 chart categories",
  (await page.getByRole("region", { name: "Tables" }).getByRole("button").count()) === 7 &&
  (await page.getByRole("region", { name: "Grids" }).getByRole("button", { name: /^Grid, \d+ cells?$/ }).count()) === 12 &&
  (await page.getByRole("region", { name: "Charts" }).locator("[data-chart-preset]").count()) === 8);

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
await openElements4b();
await page.getByRole("region", { name: "Charts" }).locator('[data-chart-preset="bar"]').click();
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
await page.getByRole("menuitem", { name: /^New presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
await openElements4b();
const chartsRoot = page.getByRole("region", { name: "Charts" });
await chartsRoot.getByRole("button", { name: "See all" }).click();
const lib = page.getByRole("tabpanel");
await lib.getByRole("heading", { name: "Charts", exact: true }).waitFor();
const catNames = ["Bar charts", "Line charts", "Pie and donut charts", "Area charts", "Scatter and dot charts", "Hierarchy charts", "Infographic charts", "Other charts"];
const catCounts = [];
for (const n of catNames) catCounts.push(await lib.getByRole("region", { name: n }).locator("[data-chart-preset]").count());
check("G1 Charts library: back, search, Start with data, 8 categories", (await lib.getByRole("button", { name: "Go back" }).count()) === 1 && (await lib.getByRole("searchbox", { name: "Search charts" }).or(lib.getByLabel("Search charts")).count()) === 1 && (await lib.getByRole("button", { name: "Start with data" }).count()) === 1 && catCounts.join() === "5,4,3,2,2,2,3,3", catCounts.join());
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
check("G5 type dropdown lists every type; switch to radar keeps the data", typeOptions === 20 && g5.chartType === "radar" && JSON.stringify(g5.data) === JSON.stringify(g4.data) && (await page.locator('[data-element-id] [data-chart="radar"]').count()) === 1, `${typeOptions} types`);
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
check("G6 9 colour themes", (await themes.count()) === 9);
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
await openElements4b();
await chartsRoot.getByRole("button", { name: "See all" }).click();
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
await page.getByRole("menuitem", { name: /^New presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
await openTab("Text");
await page.getByRole("button", { name: "Add a heading" }).click();
await page.keyboard.press("Escape");
await openTab("Elements");
await page.getByRole("button", { name: "Add Square graphic to the canvas" }).first().click();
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
  "H1 Animate panel: Page | Text tabs, Text tiles, 10 General tiles, 340 px",
  (await h_anim.getByRole("tab", { name: "Page" }).count()) === 1 &&
    (await h_anim.getByRole("tab", { name: "Text" }).getAttribute("aria-selected")) === "true" &&
    (await h_anim.getByRole("region", { name: "Text animations" }).getByRole("switch").count()) === 2 &&
    (await h_anim.getByRole("region", { name: "General animations" }).getByRole("switch").count()) === 10 &&
    Math.abs(h_animBox.width - 340) <= 2,
  `w=${Math.round(h_animBox.width)}`,
);

// H2. Hover preview animates the element on canvas without a document edit
const h_before2 = JSON.stringify((await savedDoc()).pages);
await h_anim.getByRole("switch", { name: "Pop" }).hover();
await page.waitForTimeout(120);
const h_running2 = await h_stageAnims(h_heading);
await h_anim.getByRole("button", { name: "Play page" }).hover();
await page.waitForTimeout(120);
const h_left2 = await h_stageAnims(h_heading);
const h_after2 = JSON.stringify((await savedDoc()).pages);
check("H2 hovering a tile previews it on canvas; leaving restores; no edit", h_running2 > 0 && h_left2 === 0 && h_after2 === h_before2, `running=${h_running2} left=${h_left2} edit=${h_after2 !== h_before2}`);

// H3. Apply Rise (one undo step) -> options inset
await h_anim.getByRole("switch", { name: "Rise" }).click();
let h_d3 = await savedDoc();
const h_opts = h_anim.getByRole("group", { name: "Rise options" });
check(
  "H3 Rise applied with options inset (Animate, Speed, Direction, Delay, Order, Reverse exit)",
  h_d3.pages[0].elements[0].animation?.kind === "rise" &&
    (await h_anim.getByRole("switch", { name: "Rise" }).getAttribute("aria-checked")) === "true" &&
    (await h_opts.getByRole("group", { name: "Animate" }).getByRole("button").count()) === 3 &&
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
await openTab("Elements");
await page.getByRole("button", { name: "Add Square graphic to the canvas" }).first().click();
await page.getByRole("button", { name: /^Page 1/ }).click();
await settle();
await page.keyboard.press("Escape");
await page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("button", { name: /^Animate/ }).click();
const h_pageAnim = page.getByRole("region", { name: "Page Animations", exact: true });
await h_pageAnim.waitFor();
check("H5 no selection shows Page Animations with 6 featured presets", (await h_pageAnim.getByRole("region", { name: "Featured page animations" }).getByRole("switch").count()) === 6 && (await h_pageAnim.getByRole("tab").count()) === 0);
await h_pageAnim.getByRole("switch", { name: "Simple" }).click();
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
const h_marker = page.getByRole("button", { name: "Add transition after page 1" });
check("H7 marker between thumbnails (none after the last page)", (await h_marker.count()) === 1 && (await page.getByRole("button", { name: /transition after page 2/ }).count()) === 0);
await h_marker.click();
const h_trans = page.getByRole("region", { name: "Transitions", exact: true });
await h_trans.waitFor();
const h_tiles7 = await h_trans.getByRole("group", { name: "Transitions" }).getByRole("button").allInnerTexts();
check("H7 8 transition tiles", h_tiles7.map((t) => t.trim()).join("|") === "None|Dissolve|Slide|Circle Wipe|Colour Wipe|Line Wipe|Flow|Stack", h_tiles7.join("|"));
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
await page.reload();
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

// J1. Elements: Photos section (instant curated) and Photos category
await page.getByRole("button", { name: /^Page 1/ }).click();
await openTab("Elements");
const photosRegion = () => page.getByRole("tabpanel").getByRole("region", { name: "Photos" });
await photosRegion().waitFor();
const hits0 = stockHits.openverse;
check("J1 Elements shows 4 curated photos instantly (no network)", (await photosRegion().getByRole("button", { name: /^Add photo / }).count()) === 4 && stockHits.openverse === hits0);
await photosRegion().getByRole("button", { name: "See all" }).click();
await page.getByRole("searchbox", { name: "Search photos" }).waitFor();
check("J1 Photos category: search, 8 topic chips, 16 curated items", (await page.getByRole("group", { name: "Photo topics" }).getByRole("button").count()) === 8 && (await page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Add photo / }) }).count()) === 16);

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
await page.getByRole("button", { name: "Go back" }).click();
await page.locator('[data-layout="2-cols"]').click();
const grid4 = page.locator("[data-element-id]").filter({ has: page.locator("[data-slot]") });
await photosRegion().getByRole("button", { name: "See all" }).click();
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
await page.getByRole("button", { name: "Go back" }).click();
await page.getByRole("tab", { name: "Graphics", exact: true }).click();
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
await page.keyboard.press("Delete");
await page.getByRole("button", { name: "Go back" }).click();
await page.getByRole("tab", { name: "All", exact: true }).click();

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
await page.getByRole("menuitem", { name: /^New presentation/ }).click();
await page.getByRole("button", { name: "Fit to screen" }).click();
await settle();
const nElTab = page.getByRole("tab", { name: "Elements" });
if ((await nElTab.getAttribute("aria-selected")) === "true" && (await page.getByRole("tabpanel").count())) await nElTab.click();
await nElTab.click();
const nPanel = page.getByRole("tabpanel", { name: "Elements" });
const nPill = (name) => nPanel.getByRole("tab", { name, exact: true });
const nRegion = (name) => nPanel.getByRole("region", { name, exact: true });

// N1. Pills + All view sections
const pillNames = await nPanel.getByRole("tablist", { name: "Element categories" }).getByRole("tab").allInnerTexts();
check("N1 category pills: All, Graphics, Photos, Shapes, Lines, Frames, Grids, Charts, Stickers", pillNames.join(",") === "All,Graphics,Photos,Shapes,Lines,Frames,Grids,Charts,Stickers", pillNames.join(","));
const allSections = [];
for (const n of ["Graphics", "Photos", "Basic shapes", "Lines", "Frames", "Stickers", "Tables", "Grids", "Charts"]) allSections.push(await nRegion(n).count());
check("N1 All view: Graphics (8), Photos, Shapes, Lines, Frames, Stickers (4), Tables, Grids, Charts",
  allSections.every((c) => c === 1) && (await nRegion("Graphics").locator("[data-graphic]").count()) === 8 && (await nRegion("Stickers").locator("[data-sticker]").count()) === 4, allSections.join(","));

// N2. Graphics pill: 6 categories with SVG previews, See all expands in place, Icons section
await nPill("Graphics").click();
const gCats = ["Illustrations", "Badges", "Arrows", "Ribbons", "Dividers", "Decorative"];
const gCounts = [];
for (const n of gCats) gCounts.push(await nRegion(n).locator("[data-graphic] svg").count());
check("N2 Graphics: 6 categories x 4 SVG previews", gCounts.every((c) => c === 4), gCounts.join(","));
await nPanel.getByRole("button", { name: "See all badges" }).click();
check("N2 See all expands a category in place (6 badges)", (await nRegion("Badges").locator("[data-graphic]").count()) === 6);
await nRegion("Icons").getByRole("button", { name: /icon to the canvas$/ }).first().waitFor({ timeout: 10000 });
check("N2 Icons section under Graphics", (await nRegion("Icons").getByRole("button", { name: /icon to the canvas$/ }).count()) === 18);

// N3. Insert a graphic (one step) + multi-colour palette tint (one step per colour)
let c4e = (await savedDoc()).pages[0].elements.length;
await nPanel.getByRole("button", { name: "Add Star badge graphic to the canvas" }).click();
let d4e = await savedDoc();
const badge = d4e.pages[0].elements.at(-1);
check("N3 graphic inserted as sanitized multi-colour SVG", d4e.pages[0].elements.length === c4e + 1 && badge.type === "svg" && badge.recolor === false && badge.name === "Star badge" && !/on\w+=|<script/i.test(badge.markup));
const palGroup = page.getByRole("toolbar", { name: "Selection toolbar" }).getByRole("group", { name: "Graphic colours" });
const swatchCount = await palGroup.locator('input[type="color"]').count();
check("N3 toolbar shows one swatch per palette colour (star badge: blue + yellow)", swatchCount === 2, String(swatchCount));
await palGroup.locator('input[type="color"]').first().fill("#13a5c8");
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
await nPill("Frames").click();
await nPanel.getByRole("button", { name: "Add Circle frame to the canvas" }).click();
await page.keyboard.press("Escape");
const nFrame = page.locator("[data-element-id]").filter({ has: page.locator('[data-frame="empty"]') });
await nFrame.waitFor();
c4e = (await savedDoc()).pages[0].elements.length;
await nPill("Graphics").click();
await nPanel.getByRole("button", { name: "Add Flower graphic to the canvas" }).dragTo(nFrame);
await page.waitForTimeout(300);
d4e = await savedDoc();
const filledFrame = d4e.pages[0].elements.find((e) => e.type === "frame");
check("N4 graphic dropped on a frame fills it with an SVG picture", d4e.pages[0].elements.length === c4e && filledFrame?.image?.src.startsWith("data:image/svg+xml") === true);

// N5. Stickers carry an animation
await nPill("Stickers").click();
check("N5 Stickers pill lists 8 animated stickers", (await nPanel.locator("[data-sticker]").count()) === 8);
await nPanel.getByRole("button", { name: "Add Pop heart sticker to the canvas" }).click();
d4e = await savedDoc();
check("N5 sticker inserted with its Pop animation", d4e.pages[0].elements.at(-1).type === "svg" && d4e.pages[0].elements.at(-1).animation?.kind === "pop");
await page.keyboard.press("Escape");

// N6. Instant search filtered by pill
const nSearch = nPanel.getByRole("searchbox", { name: "Search elements" });
await nPill("All").click();
await nSearch.fill("arrow");
check("N6 searching turns the pills into result tabs; arrow graphics found instantly",
  (await nPanel.getByRole("tablist", { name: "Result type" }).count()) === 1 && (await nRegion("Graphics").locator("[data-graphic]").count()) === 6);
await nPill("Graphics").click();
check("N6 Graphics tab: only matching graphics", (await nPanel.locator("[data-graphic]").count()) === 6 && (await nRegion("Arrows").count()) === 1 && (await nRegion("Badges").count()) === 0);
await nSearch.fill("pie");
await nPill("Charts").click();
const pieHits = await nPanel.locator("[data-chart-preset]").count();
check("N6 Charts tab filters the chart library", pieHits > 0 && pieHits < 24, String(pieHits));
await nPill("Grids").click();
check("N6 no-match message", (await nPanel.getByText(/No grids or tables match/).count()) === 1);
await nSearch.fill("");

// N7. Charts pill: the whole library inline (24 types) + Start with data
await nPill("Charts").click();
check("N7 Charts pill: 24 chart types and Start with data", (await nPanel.locator("[data-chart-preset] svg[data-chart]").count()) === 24 && (await nPanel.getByRole("button", { name: "Start with data" }).count()) === 1);

// N8. Recently used persists across reload
await nPill("All").click();
const recentKeys = () => nRegion("Recently used").locator("[data-recent]").evaluateAll((ns) => ns.map((n) => n.dataset.recent));
const r8 = await recentKeys();
await page.waitForTimeout(800);
await page.reload();
await page.getByRole("banner").waitFor();
await page.getByRole("tab", { name: "Elements" }).waitFor();
if ((await page.getByRole("tabpanel", { name: "Elements" }).count()) === 0) await page.getByRole("tab", { name: "Elements" }).click();
const r8b = await recentKeys();
const stored8 = await page.evaluate(() => JSON.parse(localStorage.getItem("easel:recents:v1") ?? "null"));
check("N8 Recently used: newest first, persisted across reload (versioned envelope)",
  r8[0] === "sticker:pop-heart" && r8.includes("graphic:star-badge") && r8b.join() === r8.join() && stored8?.version === 1, `before=${r8.join(",")} after=${r8b.join(",")} v=${stored8?.version}`);

// N9. Switching pills never moves the stage, bars, search box or pill row
async function pillSteps(act) {
  await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const pick = { stage: "main .overflow-auto", page: 'main [role="group"]', top: '[role="banner"]', bottom: '[role="contentinfo"]', search: '#rail-panel input[type="search"]', pills: '#rail-panel [role="tablist"]', drawer: "#rail-panel" };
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
  });
  await act();
  const { rows, cls } = await page.evaluate(() => window.__pillProbe);
  const moved = Object.keys(rows[0]).filter((k) => rows.some((r) => r[k] !== rows[0][k]));
  return { moved, cls };
}
// The drawer has just reopened after the reload: let its 160 ms content slide-in finish first.
await page.waitForFunction(() => !document.querySelector("[data-drawer-content]")?.getAnimations().length, null, { timeout: 5000 });
const n9 = [];
for (const name of ["Graphics", "Photos", "Shapes", "Lines", "Frames", "Grids", "Charts", "Stickers", "All"]) n9.push([name, await pillSteps(() => nPill(name).click())]);
const n9bad = n9.filter(([, r]) => r.moved.length || r.cls > 0.001);
check("N9 switching Elements pills: stage, page, bars, drawer, search box and pills never move; CLS 0", n9bad.length === 0, n9bad.map(([n, r]) => `${n}:${r.moved.join("+")}/${r.cls}`).join(" ") || `${n9.length} switches`);
await page.screenshot({ path: join(OUT, "batch4e1-elements.png") });

// ================= Batch 4E-2: Font drawer, preview, recents, pairings, typography, uploads =================
page.once("dialog", (d) => d.accept().catch(() => {}));
await page.getByRole("menuitem", { name: "File" }).click();
await page.getByRole("menuitem", { name: /^New presentation/ }).click();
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
check("Q1 Size offers 1×, 2×, 3×", (await sizeGroup.getByRole("radio").allInnerTexts()).join(",") === "1×,2×,3×");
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
  const signInBtn = () => page.getByRole("menuitem", { name: "Sign in with Google" });
  const undoBtn = () => page.getByRole("menuitem", { name: "Undo" });
  // The fake account is test.user@example.com, so the Workspace domain hint is example.com.
  const withConfig = (ctx) => ctx.addInitScript(([clientId, apiKey]) => (window.__EASEL_GOOGLE__ = { clientId, apiKey, domain: "example.com" }), [FAKE_CLIENT_ID, FAKE_API_KEY]);
  await page.keyboard.press("Escape");

  // R0. No OAuth client id: browser-only, nothing sent to Google.
  check("R0 no client id: Sign in disabled, no request to Google", (await signInBtn().isDisabled()) && drive.calls.length === 0, `${drive.calls.length} calls`);
  await openTab("Projects");
  check("R0 Projects explains browser-only storage", (await projects().getByText(/isn.t set up for this site/).count()) === 1);

  // R1. Configured, signed out.
  await withConfig(page);
  await page.reload();
  await titleBox().waitFor();
  check("R1 configured + signed out: Sign in enabled, saved in this browser", (await signInBtn().isEnabled()) && /Saved in this browser/.test(await statusText()), await statusText());
  await openTab("Projects");
  check(
    "R1 Workspace domain is stated (Sign in tooltip and Projects)",
    /with your @example\.com Google account/.test((await signInBtn().getAttribute("title")) ?? "") && (await projects().locator('[data-workspace-domain="example.com"]').count()) === 1,
  );
  await page.getByRole("menuitem", { name: "File" }).click();
  check("R1 File menu offers Sign in to save to Google Drive", (await page.getByRole("menuitem", { name: "Sign in to save to Google Drive…" }).count()) === 1);
  await page.keyboard.press("Escape");

  // R2. Sign in: account badge, Easel Designs root, open design saved, no undo step, no top-bar shift, token in sessionStorage only.
  const titleRect0 = await titleBox().boundingBox();
  const undo0 = await undoBtn().isDisabled();
  const doc0 = await savedDoc();
  await signInBtn().click();
  await page.getByRole("menuitem", { name: "Google account: Test User" }).waitFor();
  await waitFor(async () => (await syncState()) === "saved" && designs().length === 1);
  const rootId = drive.byRole("root")[0]?.id;
  const d0 = designs()[0];
  check("R2 GIS asked with the Workspace hd hint", (await page.evaluate(() => window.__FAKE_GIS__?.lastHd)) === "example.com");
  check("R2 sign in: badge, Easel Designs folder, open design saved to Drive", drive.byRole("root").length === 1 && drive.files.get(rootId).name === "Easel Designs" && d0?.name === doc0.title && d0.parents[0] === rootId && d0.appProperties.docId === doc0.id, `${d0?.name} / ${doc0.title}`);
  check("R2 Drive file: validated design JSON, schemaVersion 1, PNG thumbnail", JSON.parse(drive.text(d0.id)).id === doc0.id && d0.appProperties.schemaVersion === "1" && d0.mimeType === "application/vnd.easel.design+json" && /^data:image\/png;base64,/.test(d0.thumbnailLink ?? ""));
  check("R2 signing in adds no undo step and doesn't move the top bar", (await undoBtn().isDisabled()) === undo0 && JSON.stringify(await titleBox().boundingBox()) === JSON.stringify(titleRect0));
  const st = await page.evaluate(() => ({ local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage) }));
  check("R2 access token in sessionStorage only (never localStorage)", st.session.includes(FAKE_TOKEN) && !st.local.includes(FAKE_TOKEN));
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
  check("R4 Projects lists the open design in Easel Designs", (await projects().getByText("Open now").count()) === 1 && (await projects().getByRole("navigation", { name: "Folder path" }).innerText()).includes("Easel Designs"));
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
  check("R5 design moved to Clients › Acme (single parent), gone from the root list", JSON.stringify(drive.files.get(d0.id).parents) === JSON.stringify([acme.id]) && (await row("Drive Q4 Review").count()) === 0);

  // R6. Folder navigation + rename from Projects (one undo step).
  await projects().getByRole("button", { name: "Open folder Clients" }).click();
  await projects().getByRole("button", { name: "Open folder Acme" }).click();
  await row("Drive Q4 Review").waitFor();
  check("R6 breadcrumbs follow the folders", /Easel Designs[\s\S]*Clients[\s\S]*Acme/.test(await projects().getByRole("navigation", { name: "Folder path" }).innerText()));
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
  check("R7 Make a copy: new file in the same folder, editor on the copy, new design id", copyF?.parents[0] === acme.id && (await titleBox().inputValue()) === "Q4 Review (client)" && JSON.parse(drive.text(copyF.id)).id !== JSON.parse(drive.text(d0.id)).id);

  // R8. Open the original from Projects.
  await row("Q4 Review").click();
  await waitFor(async () => (await titleBox().inputValue()) === "Q4 Review");
  const opened = await savedDoc();
  check("R8 Open from Drive loads the design with a fresh undo history", opened.id === JSON.parse(drive.text(d0.id)).id && opened.pages.length === JSON.parse(drive.text(d0.id)).pages.length && (await undoBtn().isDisabled()));

  // R9. New design inside the current folder.
  await projects().getByRole("button", { name: "New design" }).click();
  await waitFor(() => designs().length === 3);
  const blank = designs().find((f) => f.id !== d0.id && f.id !== copyF.id);
  check("R9 New design: blank canvas, created in the current Drive folder", (await count()) === 0 && blank?.parents[0] === acme.id, blank?.name);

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
    await p2.goto(BASE);
    const before2 = designs().length;
    await p2.getByRole("menuitem", { name: "Sign in with Google" }).click();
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
  await sh.getByRole("textbox", { name: "Add people by email" }).fill("Friend@Example.com");
  await sh.getByRole("combobox", { name: "Permission for new people" }).selectOption("writer");
  await sh.getByRole("button", { name: "Share", exact: true }).click();
  await sh.getByText("friend@example.com").waitFor();
  const perm = drive.files.get(fileId).permissions.find((p) => p.emailAddress === "friend@example.com");
  check("R13 person added as editor with a Google notification", fileId === cur.id && perm?.role === "writer" && perm.notified === true);
  await sh.getByRole("combobox", { name: "General access" }).selectOption("anyone");
  check("R13 General access → Anyone with the link can view", await waitFor(() => drive.files.get(fileId).permissions.some((p) => p.type === "anyone" && p.role === "reader")));
  await sh.getByRole("button", { name: "Copy view-only link" }).click();
  await waitFor(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes("/view/"));
  check("R13 Copy view-only link gives /view/<fileId>", (await page.evaluate(() => navigator.clipboard.readText())) === `${BASE}/view/${fileId}`);
  await sh.getByRole("button", { name: "Remove friend@example.com" }).click();
  check("R13 Remove person", await waitFor(() => !drive.files.get(fileId).permissions.some((p) => p.emailAddress === "friend@example.com")));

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
    await vp.getByText(/isn.t shared with you/).waitFor();
    check("R14 restricted design: clear message, no crash", vErr.length === 0, vErr.join(" | "));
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
  await reconnect.click();
  check("R16 reconnect resumes Drive saves", await waitFor(() => drive.files.get(fileId).name === "Expired edit"));

  // R17. Drawer stability with the Drive-backed Projects panel.
  const r17 = [];
  for (const name of ["Projects", "Uploads", "Projects"]) r17.push([name, await drawerSteps(() => page.getByRole("tab", { name }).click())]);
  const r17bad = r17.filter(([, r]) => r.stage.moves > 1 || r.page.moves > 1 || r.top.moves || r.bottom.moves || r.stage.revisits || r.page.revisits);
  check("R17 Projects drawer open / switch: stage moves at most once, bars never move", r17bad.length === 0, r17bad.map(([n, r]) => `${n}:${JSON.stringify(r)}`).join(" "));

  // R18. Sign out: revoked, session / binding / account hint gone, design kept in this browser.
  await page.getByRole("menuitem", { name: /^Google account:/ }).click();
  await page.getByRole("dialog", { name: "Google account" }).getByRole("button", { name: "Sign out" }).click();
  await signInBtn().waitFor();
  const out = await page.evaluate(() => ({ s: sessionStorage.getItem("easel:drive:session:v1"), b: localStorage.getItem("easel:drive:binding:v1"), a: localStorage.getItem("easel:drive:account:v1"), revoked: window.__FAKE_GIS__.revoked }));
  check(
    "R18 sign out: token revoked; session, binding and account hint cleared; design kept locally",
    !out.s && !out.b && !out.a && out.revoked.includes("renewed-token") && (await savedDoc()).title === "Expired edit" && /Saved in this browser/.test(await statusText()),
    JSON.stringify({ ...out, status: await statusText() }),
  );

  // ================= Batch 5B: no dev badge, Home dashboard, account popover, element context menu =================
  const home = () => page.locator("[data-home]");
  const homeBtn = () => page.getByRole("menuitem", { name: "Home", exact: true });
  const toast = () => page.locator("[data-toast]");
  const clipText = () => page.evaluate(() => navigator.clipboard.readText());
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
    (await page.getByRole("heading", { name: "What will you design today?" }).count()) === 1 &&
      (await page.getByRole("searchbox", { name: "Search your designs and templates" }).count()) === 1 &&
      (await rail.getByRole("button").allInnerTexts()).map((t) => t.trim()).filter(Boolean).join(",") === "Create,Home,Projects,Templates,Brand" &&
      (await rail.getByRole("button", { name: "Account" }).count()) === 1 &&
      (await page.getByRole("region", { name: "Quick create" }).locator("[data-quick-create]").count()) === 7 &&
      (await page.locator("[inert]").count()) === 1 &&
      /gradient/.test(await page.locator("section[aria-labelledby=home-hero]").evaluate((n) => getComputedStyle(n).backgroundImage)),
  );

  // S2. Signed out: Continue designing falls back to the design in this browser, with the reason.
  const contSec = () => page.locator("section[aria-labelledby=home-continue]");
  check(
    "S2 signed out: Continue designing shows this browser's design and says why",
    (await contSec().getAttribute("data-designs-source")) === "browser" && /Sign in with Google/.test(await page.locator("[data-home-notice]").innerText()) && (await card("Expired edit").count()) === 1,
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

  // S5. Account popover signed out → sign in from Home; Continue designing goes live from Drive.
  await rail.getByRole("button", { name: "Account" }).click();
  check(
    "S5 account popover signed out: status, Copy email disabled, Sign in offered",
    /Signed out/.test(await acct().locator("[data-drive-sync]").innerText()) && (await acct().getByRole("button", { name: "Copy email" }).isDisabled()) && (await acct().getByRole("button", { name: "Copy view-only link" }).isDisabled()),
  );
  await acct().getByRole("button", { name: "Sign in with Google" }).click();
  await waitFor(async () => (await contSec().getAttribute("data-designs-source")) === "drive", 10000);
  // Signing in again saves the open design as a new Drive file (R18 forgot the old binding): find it through the binding.
  const boundId = () => page.evaluate(() => JSON.parse(localStorage.getItem("easel:drive:binding:v1") ?? "null")?.fileId ?? null);
  await waitFor(async () => !!(await boundId()));
  const expiredFile = drive.files.get(await boundId());
  const firstCard = () => home().locator("[data-design-card]").first().getAttribute("data-design-card");
  check(
    "S5 signed in: Continue designing lists Drive designs (Easel Designs/), newest first",
    !!expiredFile && (await waitFor(async () => (await firstCard()) === expiredFile.id && (await home().locator('[data-design-card="local"]').count()) === 0)) && (await home().locator("[data-design-card]").count()) === designs().length,
    `${await firstCard()} / ${expiredFile?.id}`,
  );

  // S6. Account popover signed in: who, sync state, Copy email / Copy view-only link with toasts.
  await rail.getByRole("button", { name: "Account: Test User" }).click();
  const a6 = acct();
  check(
    "S6 account popover: name, email, Easel Designs/ ready",
    (await a6.locator("[data-account-name]").innerText()) === "Test User" && (await a6.locator("[data-account-email]").innerText()) === "test.user@example.com" && /Easel Designs\/ ready/.test(await a6.locator("[data-drive-sync]").innerText()),
  );
  await a6.getByRole("button", { name: "Copy email" }).click();
  await toast().filter({ hasText: "Email copied" }).waitFor();
  check("S6 Copy email → clipboard + toast", (await clipText()) === "test.user@example.com");
  await a6.getByRole("button", { name: "Copy view-only link" }).click();
  await toast().filter({ hasText: "View-only link copied" }).waitFor();
  check("S6 Copy view-only link → /view/<fileId> + toast", (await clipText()) === `${BASE}/view/${expiredFile.id}`, await clipText());
  await page.keyboard.press("Escape");
  check("S6 Escape closes the popover", (await acct().count()) === 0);

  // S7. Quick create: exact size, new Drive design, editor opens with a fresh history.
  const before7 = designs().length;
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
  await home().getByRole("button", { name: `Rename ${post.name}`, exact: true }).click();
  await dlg("Rename design").getByRole("textbox").fill("Home Post");
  await dlg("Rename design").getByRole("button", { name: "Rename" }).click();
  check("S8 Rename from a Home card renames the Drive file", await waitFor(() => drive.files.get(post.id).name === "Home Post"));
  await card("Home Post").waitFor();
  await home().getByRole("button", { name: "Make a copy of Home Post", exact: true }).click();
  await card("Copy of Home Post").waitFor();
  const copy8 = designs().find((f) => f.name === "Copy of Home Post");
  check("S8 Make a copy from a Home card", !!copy8 && copy8.parents[0] === post.parents[0]);
  await home().getByRole("button", { name: "Move Copy of Home Post to trash", exact: true }).click();
  check("S8 Move to trash from a Home card", (await waitFor(() => drive.files.get(copy8.id).trashed)) && (await waitFor(async () => (await card("Copy of Home Post").count()) === 0)));

  // S9. Create menu (rail) → Custom size.
  await rail.getByRole("button", { name: "Create a design" }).click();
  const cm = page.getByRole("dialog", { name: "Create a design" });
  await cm.getByRole("textbox", { name: "Custom width" }).fill("1200");
  await cm.getByRole("textbox", { name: "Custom height" }).fill("628");
  await cm.getByRole("button", { name: "Create new design" }).click();
  await home().waitFor({ state: "detached" });
  check("S9 Create › Custom size 1200 × 628 opens the editor at that size", await waitFor(async () => (await savedDoc()).size.width === 1200 && designs().some((f) => f.appProperties.w === "1200" && f.appProperties.h === "628")));

  // S10. Templates for you → Use template (new design at the template's size, fresh history).
  await goHomeNow();
  const t10 = tplCards().first();
  const t10name = await t10.getAttribute("aria-label");
  await t10.hover();
  await t10.getByRole("button", { name: `Use template ${t10name}` }).click();
  await home().waitFor({ state: "detached" });
  await waitFor(async () => (await titleBox().inputValue()) === t10name);
  check("S10 Use template: new design named after the template, content in place, no undo step", (await titleBox().inputValue()) === t10name && (await count()) > 0 && (await undoBtn().isDisabled()));

  // S11. Open a card → editor on that design; Home/navigation added no undo steps.
  await goHomeNow();
  await card("Home Post").click();
  await home().waitFor({ state: "detached" });
  check("S11 Open from Continue designing loads the design", await waitFor(async () => (await titleBox().inputValue()) === "Home Post"));
  check("S11 Home ↔ editor switching adds no undo step", (await undoBtn().isDisabled()) === true && undoS1 !== undefined);

  // S12. Landing: a restored session lands on Home; ?view=editor keeps the direct editor route.
  await page.reload();
  await home().waitFor({ timeout: 10000 });
  check("S12 reload with a Google session lands on Home", (await home().count()) === 1);
  await page.goto(`${BASE}/?view=editor`);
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
  await showTab("Elements", addSquare);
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
    "M1 right-click selects the element and opens Clipboard / Layer / Element groups at the pointer",
    groups.join("|") === "Clipboard and edit|Layer|Element" &&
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

  // M7. Right-click away from elements keeps the browser's own menu.
  const prevented = await page.evaluate(() => {
    const stage = document.querySelector("main .overflow-auto");
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: stage.getBoundingClientRect().left + 3, clientY: stage.getBoundingClientRect().top + 3 });
    stage.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  check("M7 right-click on empty canvas: no element menu, native menu kept", !prevented && (await menu().count()) === 0);
}

check("no console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
if (errors.length && failedRequests.length) console.log("failed requests:\n  " + failedRequests.slice(0, 12).join("\n  "));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshot: ${join(OUT, "editor.png")}`);
process.exit(failed.length ? 1 : 0);
