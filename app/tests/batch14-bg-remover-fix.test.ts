import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { COOP, buildCsp, securityHeaders } from "@/lib/securityHeaders";
import { BG_OFFLINE_MESSAGE, BG_RUNTIME_MESSAGE, MODEL_BASE, MODEL_RES, ORT_MJS_PATH, ORT_WASM_PATH, bgRemoverErrorMessage, fetchModelBytes, maskToRgba, rgbaToNchw, setBgRemoverImpl } from "@/lib/bgRemover";
import { BgRemoverButton } from "@/components/editor/BgRemoverButton";
import { createImage } from "@/lib/factory";

/**
 * Batch 14: the real BG Remover failed under the production CSP:
 * 1. `no available backend found ... Failed to fetch dynamically imported module: blob:`:
 *    @imgly/background-removal hands ONNX Runtime its WASM glue as a blob: URL (script-src-elem).
 * 2. With blob: allowed, `Evaluating a string as JavaScript violates ... 'unsafe-eval'`:
 *    imgly's inlined ndarray compiles views with `new Function()`.
 * Fix: call onnxruntime-web/wasm directly with its glue + .wasm self-hosted in /ort/ (same origin,
 * so no blob: copy) on 1 thread, so the CSP stays exactly as Batch 8 left it.
 */

const ROOT = join(__dirname, "..");
const directives = (csp: string) => Object.fromEntries(csp.split("; ").map((d) => { const [k, ...v] = d.split(" "); return [k, v]; }));
const sha256 = async (b: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b)), (x) => x.toString(16).padStart(2, "0")).join("");

describe("Batch 14: the CSP is unchanged (no blob: script, no eval)", () => {
  const d = directives(buildCsp());

  it("script-src is exactly the Batch 8 list; no script-src-elem override; no blob:, data:, wildcard or 'unsafe-eval'", () => {
    expect(d["script-src"]).toEqual(["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", "https://accounts.google.com", "https://staticimgly.com"]);
    expect(d["script-src-elem"]).toBeUndefined();
    for (const bad of ["blob:", "data:", "*", "https:", "http:", "'unsafe-eval'"]) expect(d["script-src"], bad).not.toContain(bad);
    expect(buildCsp()).not.toContain("'unsafe-eval'");
  });

  it("every Batch 8 hardening directive and header is unchanged", () => {
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'self'"]);
    expect(d["form-action"]).toEqual(["'self'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["frame-src"]).toEqual(["https://accounts.google.com"]);
    expect(d["worker-src"]).toEqual(["'self'", "blob:"]);
    const h = Object.fromEntries(securityHeaders().map((x) => [x.key, x.value]));
    expect(COOP).toBe("same-origin-allow-popups");
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin-allow-popups");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
  });

  it("the model host is reachable under connect-src (https:), the runtime is same-origin ('self')", () => {
    expect(d["connect-src"]).toContain("https:");
    expect(new URL(MODEL_BASE).protocol).toBe("https:");
    expect(ORT_WASM_PATH).toBe("/ort/ort-wasm-simd-threaded.wasm");
    expect(ORT_MJS_PATH).toBe("/ort/ort-wasm-simd-threaded.mjs");
  });
});

describe("Batch 14: runtime configuration", () => {
  const src = readFileSync(join(ROOT, "lib/bgRemover.ts"), "utf8");

  it("loads onnxruntime-web/wasm lazily, same-origin glue + wasm (no blob: / eval), single-threaded, no proxy worker", () => {
    expect(src).toMatch(/await import\("onnxruntime-web\/wasm"\)/);
    expect(src).toMatch(/ort\.env\.wasm\.numThreads = 1;/);
    expect(src).toMatch(/ort\.env\.wasm\.proxy = false;/);
    expect(src).toMatch(/wasmPaths = \{ mjs: new URL\(ORT_MJS_PATH, location\.origin\)\.href, wasm: new URL\(ORT_WASM_PATH, location\.origin\)\.href \}/);
    expect(src).not.toMatch(/import\(\s*["']@imgly/);
    expect(src).not.toMatch(/new Function|\beval\(/);
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : /\.tsx?$/.test(n) && !n.endsWith(".d.ts") ? [join(dir, n)] : []));
    const statics = ["app", "components", "lib", "store", "hooks"].flatMap((x) => files(join(ROOT, x))).filter((f) => /^import\s[^(]*from\s+["'](@imgly\/background-removal|onnxruntime-web)/m.test(readFileSync(f, "utf8")));
    expect(statics).toEqual([]);
  });

  it("the ORT bundle and the glue it imports are eval-free; the self-hosted files are copied from the same package", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "node_modules/onnxruntime-web/package.json"), "utf8"));
    expect(pkg.exports["./wasm"].import).toBe("./dist/ort.wasm.bundle.min.mjs");
    const bundle = readFileSync(join(ROOT, "node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs"), "utf8");
    expect(bundle).not.toMatch(/new Function|[^\w$.]eval\(|[^\w$.]Function\(/);
    // Main-thread glue: a cross-origin copy would be turned into a blob: URL; same-origin is import()ed directly.
    expect(bundle).toMatch(/let o="ort-wasm-simd-threaded\.mjs"/);
    const glue = readFileSync(join(ROOT, "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs"), "utf8");
    expect(glue).not.toMatch(/new Function|[^\w$.]eval\(|[^\w$.]Function\(/);
    const copy = readFileSync(join(ROOT, "scripts/copy-ort-assets.mjs"), "utf8");
    expect(copy).toContain('"node_modules", "onnxruntime-web", "dist", name');
    expect(copy).toContain('["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]');
    expect(copy).toContain('"public", "ort", name');
    const scripts = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;
    expect(scripts.prebuild).toContain("copy-ort-assets.mjs");
    expect(scripts.predev).toContain("copy-ort-assets.mjs");
  });

  it("pre/post-processing match ISNet: (v - 128) / 256 NCHW in, 0..1 mask -> alpha out", () => {
    const px = new Uint8ClampedArray([0, 128, 255, 255, 64, 192, 32, 255]);
    expect(Array.from(rgbaToNchw(px, 2))).toEqual([-0.5, -0.25, 0, 0.25, 0.49609375, -0.375]);
    const a = maskToRgba([0, 0.5, 1, 2, -1], 5);
    expect([a[3], a[7], a[11], a[15], a[19]]).toEqual([0, 128, 255, 255, 0]);
    expect(MODEL_RES).toBe(1024);
  });
});

describe("Batch 14: model download integrity", () => {
  const BASE = "https://cdn.test/data/";
  const fake = (files: Record<string, BodyInit | object>): typeof fetch =>
    (async (u: RequestInfo | URL) => {
      const name = String(u).slice(BASE.length);
      if (!(name in files)) return new Response("nope", { status: 404 });
      const f = files[name];
      return name === "resources.json" ? new Response(JSON.stringify(f)) : new Response(f as BodyInit);
    }) as typeof fetch;

  it("assembles verified chunks in offset order", async () => {
    const c1 = new Uint8Array([1, 2, 3]), c2 = new Uint8Array([4, 5]);
    const [h1, h2] = [await sha256(c1), await sha256(c2)];
    const res = { m: { size: 5, chunks: [{ hash: h2, name: h2, offsets: [3, 5] }, { hash: h1, name: h1, offsets: [0, 3] }] } };
    const bytes = await fetchModelBytes(undefined, BASE, "m", fake({ "resources.json": res, [h1]: c1, [h2]: c2 }));
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5]);
  });

  it("rejects a tampered chunk, a wrong size, a non-hash name and a missing listing", async () => {
    const good = new Uint8Array([9, 9, 9]);
    const h = await sha256(good);
    const list = (chunks: object[], size = 3) => ({ m: { size, chunks } });
    await expect(fetchModelBytes(undefined, BASE, "m", fake({ "resources.json": list([{ hash: h, name: h, offsets: [0, 3] }]), [h]: new Uint8Array([9, 9, 8]) }))).rejects.toThrow(/corrupted/);
    await expect(fetchModelBytes(undefined, BASE, "m", fake({ "resources.json": list([{ hash: h, name: h, offsets: [0, 2] }]), [h]: good }))).rejects.toThrow(/corrupted|incomplete/);
    await expect(fetchModelBytes(undefined, BASE, "m", fake({ "resources.json": list([{ hash: h, name: "../evil.js", offsets: [0, 3] }]) }))).rejects.toThrow(/invalid/);
    await expect(fetchModelBytes(undefined, BASE, "m", fake({}))).rejects.toThrow(/metadata/);
    await expect(fetchModelBytes(undefined, BASE, "absent", fake({ "resources.json": list([]) }))).rejects.toThrow(/metadata/);
  });
});

describe("Batch 14: clear error messages", () => {
  it("maps raw failures to clear, untruncated messages", () => {
    expect(bgRemoverErrorMessage(new TypeError("Failed to fetch"))).toBe(BG_OFFLINE_MESSAGE);
    expect(bgRemoverErrorMessage(new Error("Resource metadata not found."))).toBe(BG_OFFLINE_MESSAGE);
    expect(bgRemoverErrorMessage(new Error("The background-removal model download was corrupted."))).toBe(BG_OFFLINE_MESSAGE);
    expect(bgRemoverErrorMessage(new Error("anything"), false)).toBe(BG_OFFLINE_MESSAGE);
    const raw = 'Failed to create session: "Error: no available backend found. ERR: [wasm] TypeError: Failed to fetch dynamically imported module: blob:http://localhost:3101/x". Please check if the publicPath is set correctly.';
    expect(bgRemoverErrorMessage(new Error(raw))).toBe(BG_RUNTIME_MESSAGE);
    expect(bgRemoverErrorMessage(new Error("Could not encode the cutout."))).toBe("Could not encode the cutout.");
    expect(bgRemoverErrorMessage(undefined)).toBe("Background removal failed.");
  });
});

describe("Batch 14: BG Remover error never widens the toolbar", () => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    setBgRemoverImpl(null);
    await cleanup?.();
    cleanup = null;
  });

  it("error: same button (data-bg-remover=error), full message + Retry + Dismiss in an absolutely positioned alert", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const long = "A deliberately long failure message that must stay readable in full instead of being truncated to 180 px inside the toolbar row.";
    let calls = 0;
    setBgRemoverImpl(async () => {
      calls++;
      throw new Error(long);
    });
    const el = createImage("data:image/png;base64,iVBORw0KGgo=", 100, 100, 500, 400, 1000, 800);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
    await act(async () => root.render(createElement(BgRemoverButton, { el })));
    const button = () => host.querySelector<HTMLButtonElement>('button[aria-label="BG Remover"]')!;
    expect(button().dataset.bgRemover).toBe("idle");
    // fetch() of a data: URL works in jsdom, so the injected impl runs and fails.
    await act(async () => { button().click(); await new Promise((r) => setTimeout(r, 50)); });
    expect(button().dataset.bgRemover).toBe("error");
    expect(button().querySelector(".easel-tb-label")?.textContent).toBe("BG Remover"); // same label, same width
    const alert = host.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.textContent).toContain(long);
    expect(alert.className).toMatch(/\babsolute\b/);
    expect(alert.className).not.toMatch(/\btruncate\b/);
    expect(button().getAttribute("aria-describedby")).toBe(alert.id);
    // The only in-flow children of the wrapper: the button (the popover is out of flow).
    const flow = [...button().parentElement!.children].filter((c) => !/\babsolute\b/.test((c as HTMLElement).className));
    expect(flow).toEqual([button()]);
    // Retry runs again; Dismiss clears.
    const retry = [...alert.querySelectorAll("button")].find((b) => b.textContent === "Retry")!;
    await act(async () => { retry.click(); await new Promise((r) => setTimeout(r, 50)); });
    expect(calls).toBe(2);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss error"]')!.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(button().dataset.bgRemover).toBe("idle");
  });
});
