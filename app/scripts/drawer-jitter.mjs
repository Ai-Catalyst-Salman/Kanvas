// Drawer stability probe: toggles / switches left-rail panels and samples the
// stage, page and bars every animation frame. A stable shell settles within
// two frames of the click and never oscillates (A -> B -> A).
// Usage: node scripts/drawer-jitter.mjs [baseUrl]   (exit 1 on jitter)
import { chromium } from "@playwright/test";

const BASE = process.argv[2] ?? "http://localhost:3100";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
await page.goto(BASE);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.getByRole("banner").waitFor();
await page.getByRole("button", { name: "Add Square graphic to the canvas" }).first().click();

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
