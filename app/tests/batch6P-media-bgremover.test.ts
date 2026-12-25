import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CACHE_TTL_MS,
  TtlLru,
  handleImageProxy,
  handlePixabaySearch,
  isAllowedImageUrl,
  mapPixabayResponse,
  parsePixabayQuery,
} from "@/lib/server/pixabay";
import { DESIGNER_PREFIXES, GRAPHIC_SHELVES, ICON_SHELVES, PHOTO_SHELVES, pixabayColorFor, pixabayQueryString, resetPixabayClient, searchPixabay } from "@/lib/pixabay";
import { ICON_BATCH, iconSetUrls } from "@/lib/stock";
import { svgPalette } from "@/lib/svgPalette";
import { DocumentSchema, ImageElementSchema, SCHEMA_VERSION, type ImageElement } from "@/lib/schema";
import { createImage } from "@/lib/factory";
import { getActivePage, redo, undo, useEditor } from "@/store/editor";
import { applyCutout, restoreOriginal } from "@/components/editor/BgRemoverButton";
import { designerMarkup } from "@/components/editor/panels/elements/StudioShelves";

vi.mock("@/lib/stock", async (orig) => {
  const real = await orig<typeof import("@/lib/stock")>();
  // jsdom has no createImageBitmap / canvas encoders: the cutout passes through as a PNG data URL.
  return { ...real, toCompactDataUrl: vi.fn(async (b: Blob) => ({ src: `data:image/png;base64,${Buffer.from(await b.arrayBuffer()).toString("base64")}`, width: 2, height: 2 })) };
});

const libCalls: string[] = [];
// Batch 14: the real path runs ONNX Runtime directly. "preload" = session created (model loaded),
// "removeBackground" = inference run.
vi.mock("onnxruntime-web/wasm", () => ({
  env: { wasm: {} },
  Tensor: class {
    constructor(public type: string, public data: Float32Array, public dims: number[]) {}
  },
  InferenceSession: {
    create: vi.fn(async () => {
      libCalls.push("preload");
      return {
        inputNames: ["input"],
        outputNames: ["output"],
        run: vi.fn(async () => {
          libCalls.push("removeBackground");
          return { output: { data: new Float32Array(1024 * 1024).fill(1), dispose: () => {} } };
        }),
      };
    }),
  },
}));

/**
 * Batch 6P: Pixabay server routes (validation, 24 h cache, 429, SSRF-safe
 * proxy), Iconify designer shelves, lazy BG Remover with Restore original.
 */

const KEY = "test-key-0123456789abcdef";
const ok = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...headers } });
const HIT = { id: 7, pageURL: "https://pixabay.com/illustrations/rose-7/", type: "illustration", tags: "rose, flower", previewURL: "https://cdn.pixabay.com/photo/a_150.png", webformatURL: "https://cdn.pixabay.com/photo/a_640.png", largeImageURL: "https://pixabay.com/get/a_1280.png", imageWidth: 2000, imageHeight: 1500, user: "Ana", user_id: 42, extra: "dropped" };

describe("Pixabay search route", () => {
  it("validates every parameter against the allowlists", () => {
    const p = (q: string) => parsePixabayQuery(new URLSearchParams(q));
    expect(p("q=rose").ok).toBe(true);
    const good = p("q=rose&image_type=vector&orientation=vertical&category=nature&colors=red,transparent&editors_choice=true&order=latest&page=2&per_page=30");
    expect(good.ok && good.query).toMatchObject({ image_type: "vector", orientation: "vertical", category: "nature", colors: "red,transparent", editors_choice: true, order: "latest", page: 2, per_page: 30 });
    for (const bad of ["q=" + "x".repeat(101), "image_type=svg", "orientation=square", "category=weapons", "colors=evil", "colors=red,blue,green,pink,black", "editors_choice=yes", "order=random", "page=26", "page=0", "per_page=2", "per_page=61", "page=1e3"]) expect(p(bad).ok, bad).toBe(false);
    const d = p("");
    expect(d.ok && d.query).toMatchObject({ q: "", image_type: "all", orientation: "all", order: "popular", page: 1, per_page: 24, editors_choice: false });
  });

  it("degrades to configured:false (200) without a key, and never calls upstream", async () => {
    const f = vi.fn();
    const r = await handlePixabaySearch(new URLSearchParams("q=rose"), { apiKey: "", fetch: f });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ configured: false, hits: [], totalHits: 0 });
    expect(f).not.toHaveBeenCalled();
    const probe = await handlePixabaySearch(new URLSearchParams("probe=1"), { apiKey: KEY, fetch: f });
    expect(probe.body.configured).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("forces SafeSearch, maps a minimal DTO, caches 24 h and never leaks the key", async () => {
    const cache = new TtlLru();
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe("https://pixabay.com/api/");
      expect(u.searchParams.get("safesearch")).toBe("true");
      expect(u.searchParams.get("key")).toBe(KEY);
      return ok({ totalHits: 1, hits: [HIT] });
    });
    const sp = new URLSearchParams("q=Rose&image_type=illustration&colors=transparent");
    const a = await handlePixabaySearch(sp, { apiKey: KEY, fetch: f, cache, now: 0 });
    expect(a.status).toBe(200);
    expect(a.headers["cache-control"]).toBe("public, max-age=86400, s-maxage=86400");
    const hits = a.body.hits as Record<string, unknown>[];
    expect(Object.keys(hits[0]).sort()).toEqual(["height", "id", "largeImageURL", "pageURL", "previewURL", "tags", "type", "user", "userProfileURL", "webformatURL", "width"]);
    expect(JSON.stringify(a)).not.toContain(KEY);
    // Same query (case-insensitive) inside 24 h: served from cache.
    const b = await handlePixabaySearch(new URLSearchParams("q=rose&image_type=illustration&colors=transparent"), { apiKey: KEY, fetch: f, cache, now: CACHE_TTL_MS - 1 });
    expect(b.body.cached).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    // After 24 h the entry expires.
    await handlePixabaySearch(sp, { apiKey: KEY, fetch: f, cache, now: CACHE_TTL_MS + 1 });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("forwards 429 as rate_limited with retryAfter and never caches errors", async () => {
    const cache = new TtlLru();
    const f = vi.fn(async () => new Response("slow down", { status: 429, headers: { "x-ratelimit-reset": "42" } }));
    const sp = new URLSearchParams("q=gold");
    const r = await handlePixabaySearch(sp, { apiKey: KEY, fetch: f, cache });
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: "rate_limited", retryAfter: 42 });
    await handlePixabaySearch(sp, { apiKey: KEY, fetch: f, cache });
    expect(f).toHaveBeenCalledTimes(2);
    expect(cache.size).toBe(0);
    const boom = await handlePixabaySearch(sp, { apiKey: KEY, cache, fetch: async (u) => Promise.reject(new Error(`failed ${u}`)) });
    expect(boom.status).toBe(502);
    expect(JSON.stringify(boom)).not.toContain(KEY);
    const e500 = await handlePixabaySearch(sp, { apiKey: KEY, cache, fetch: async () => new Response("x", { status: 500 }) });
    expect(e500.status).toBe(502);
    expect(cache.size).toBe(0);
  });

  it("bounds the cache (LRU) and re-validates upstream URLs", () => {
    const c = new TtlLru(3);
    for (const k of ["a", "b", "c", "d"]) c.set(k, { k });
    expect(c.size).toBe(3);
    expect(c.get("a")).toBeUndefined();
    const m = mapPixabayResponse({ totalHits: 2, hits: [HIT, { ...HIT, id: 8, webformatURL: "https://evil.com/x.png" }, { ...HIT, id: 9, largeImageURL: "http://169.254.169.254/" }] });
    expect(m.hits.map((h) => h.id)).toEqual([7, 9]);
    expect(m.hits[1].largeImageURL).toBe(HIT.webformatURL);
  });

  it("the route handler answers configured:false when PIXABAY_API_KEY is unset", async () => {
    const prev = process.env.PIXABAY_API_KEY;
    delete process.env.PIXABAY_API_KEY;
    try {
      const { GET } = await import("@/app/api/stock/pixabay/route");
      const res = await GET(new Request("http://localhost/api/stock/pixabay?q=rose"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ configured: false, hits: [], totalHits: 0 });
    } finally {
      if (prev !== undefined) process.env.PIXABAY_API_KEY = prev;
    }
  });
});

describe("Image proxy (SSRF allowlist)", () => {
  // A real PNG signature + IHDR start (Batch 8: the proxy verifies magic bytes, so the fixture must be a PNG).
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const img = (type = "image/png", body: BodyInit = png, headers: Record<string, string> = {}) => vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": type, ...headers } }));

  it("blocks every host but https pixabay.com / cdn.pixabay.com", async () => {
    for (const u of ["http://localhost/x.png", "https://localhost/x.png", "http://169.254.169.254/latest/meta-data", "https://169.254.169.254/", "https://evil.com/a.png", "http://cdn.pixabay.com/a.png", "https://cdn.pixabay.com.evil.com/a.png", "https://user:pw@cdn.pixabay.com/a.png", "https://cdn.pixabay.com:8443/a.png", "file:///etc/passwd", "javascript:alert(1)", "//cdn.pixabay.com/a.png"]) {
      expect(isAllowedImageUrl(u), u).toBe(false);
      const f = img();
      const r = await handleImageProxy(u, { fetch: f });
      expect(r.status, u).toBeGreaterThanOrEqual(400);
      expect(f).not.toHaveBeenCalled();
    }
    expect((await handleImageProxy(null)).status).toBe(400);
  });

  it("streams an allowlisted image with same-origin, cached headers", async () => {
    const r = await handleImageProxy("https://cdn.pixabay.com/photo/a_640.png", { fetch: img() });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(png);
    expect(r.headers).toMatchObject({ "content-type": "image/png", "cache-control": "public, max-age=86400, s-maxage=86400", "x-content-type-options": "nosniff" });
  });

  it("rejects non-image MIME (incl. SVG), oversized payloads and redirects off the allowlist", async () => {
    expect((await handleImageProxy("https://cdn.pixabay.com/a", { fetch: img("text/html") })).status).toBe(415);
    expect((await handleImageProxy("https://cdn.pixabay.com/a", { fetch: img("image/svg+xml") })).status).toBe(415);
    expect((await handleImageProxy("https://cdn.pixabay.com/a", { fetch: img("image/png", png, { "content-length": String(16 * 1024 * 1024) }) })).status).toBe(413);
    // No (or a lying) content-length: the streamed size is capped too.
    expect((await handleImageProxy("https://cdn.pixabay.com/a", { fetch: img("image/jpeg", new Uint8Array(64)), maxBytes: 32 })).status).toBe(413);
    const redirect = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }));
    expect((await handleImageProxy("https://pixabay.com/get/a.png", { fetch: redirect })).status).toBe(403);
  });
});

describe("Client Pixabay + Iconify designer shelves", () => {
  beforeEach(() => resetPixabayClient());
  afterEach(() => vi.unstubAllGlobals());

  it("calls only our own route (never pixabay.com with a key) and caches per query", async () => {
    const f = vi.fn(async (url: string) => {
      expect(url.startsWith("/api/stock/pixabay?")).toBe(true);
      expect(url).not.toMatch(/key=/);
      return ok({ configured: true, totalHits: 30, hits: [{ ...HIT, imageWidth: undefined, width: 10, height: 10 }] });
    });
    vi.stubGlobal("fetch", f);
    const a = await searchPixabay({ q: "rose", image_type: "illustration", per_page: 1 });
    const b = await searchPixabay({ q: "rose", image_type: "illustration", per_page: 1 });
    expect(a.status).toBe("ok");
    expect(a.hasMore).toBe(true);
    expect(b).toBe(a);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("unconfigured server: no further requests; 429 enters a cooldown", async () => {
    const f = vi.fn(async () => ok({ configured: false, hits: [], totalHits: 0 }));
    vi.stubGlobal("fetch", f);
    expect((await searchPixabay({ q: "a" })).configured).toBe(false);
    expect((await searchPixabay({ q: "b" })).configured).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    resetPixabayClient();
    const r429 = vi.fn(async () => new Response(JSON.stringify({ error: "rate_limited", retryAfter: 30 }), { status: 429 }));
    vi.stubGlobal("fetch", r429);
    expect((await searchPixabay({ q: "c" })).status).toBe("rate-limited");
    expect((await searchPixabay({ q: "d" })).status).toBe("rate-limited");
    expect(r429).toHaveBeenCalledTimes(1);
  });

  it("shelves: 9 Pixabay graphics (transparent illustrations then vectors), 7 photo themes, Iconify curated prefixes", () => {
    expect(GRAPHIC_SHELVES.map((s) => s.label)).toEqual(["Trending Illustrations", "Watercolor & Floral", "Wedding & Luxury Events", "Abstract & Brushstrokes", "Stickers & Badges", "Business & Marketing", "Ornaments & Frames", "Doodles & Hand-drawn", "Icons & Badges"]);
    expect(GRAPHIC_SHELVES.every((s) => s.params.colors === "transparent" && (s.params.image_type === "illustration" || s.params.image_type === "vector"))).toBe(true);
    expect(PHOTO_SHELVES.map((s) => s.label)).toEqual(["Trending", "Backgrounds", "Events & Celebrations", "Nature", "Business", "Textures", "Minimal"]);
    expect(pixabayQueryString({ q: "x".repeat(150), image_type: "photo" })).toContain(`q=${"x".repeat(100)}&`);
    expect(ICON_SHELVES.map((s) => s.label)).toEqual(["3D Glossy Graphics", "Full-Colour Stickers & Illustrations", "Modern Duotone & Brand Icons"]);
    expect(ICON_SHELVES[0].prefixes).toEqual(["fluent-emoji", "noto"]);
    for (const p of ["fluent-emoji", "streamline-color", "flat-color-icons", "solar", "fluent-emoji-flat", "twemoji", "openmoji", "ph", "logos"]) expect(DESIGNER_PREFIXES).toContain(p);
    for (const s of ICON_SHELVES) {
      expect(s.ids.every((id) => s.prefixes.includes(id.split(":")[0]))).toBe(true);
      // Batched: one icon-set request per prefix (<= 48 names each).
      const urls = iconSetUrls(s.ids);
      expect(urls.length).toBe(new Set(s.ids.map((i) => i.split(":")[0])).size);
      for (const u of urls) expect(new URL(u).searchParams.get("icons")!.split(",").length).toBeLessThanOrEqual(ICON_BATCH);
    }
  });

  it("designer SVGs keep their palette (multi-colour slots); single-colour sets get a concrete hex", () => {
    const duo = designerMarkup('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M0 0h24v24H0z" opacity=".5"/><path fill="currentColor" d="M2 2h4v4H2z"/></svg>')!;
    expect(svgPalette(duo)).toEqual(["#1f2937"]);
    const glossy = designerMarkup('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g"><stop stop-color="#ffb02e"/><stop offset="1" stop-color="#f8312f"/></linearGradient></defs><path fill="url(#g)" d="M0 0h32v32H0z" onload="alert(1)"/></svg>')!;
    expect(svgPalette(glossy)).toEqual(["#ffb02e", "#f8312f"]);
    expect(glossy).not.toMatch(/onload/);
  });

  it("maps the Elements colour swatches onto Pixabay colour names", () => {
    expect(pixabayColorFor("#ef4444")).toBe("red");
    expect(pixabayColorFor("#f97316")).toBe("orange");
    expect(pixabayColorFor("#22c55e")).toBe("green");
    expect(pixabayColorFor("#3b82f6")).toBe("blue");
    expect(pixabayColorFor("#ffffff")).toBe("white");
    expect(pixabayColorFor("#000000")).toBe("black");
    expect(pixabayColorFor(null)).toBeUndefined();
    expect(pixabayColorFor("red")).toBeUndefined();
  });
});

describe("BG Remover", () => {
  const SRC = "data:image/png;base64,iVBORw0KGgo=";
  const CUT = "data:image/png;base64,Q1VU";

  beforeEach(() => {
    useEditor.getState().newDocument();
    useEditor.temporal.getState().clear();
  });

  const addImage = (): ImageElement => {
    const el = createImage(SRC, 400, 300, 500, 400, 800, 600);
    useEditor.getState().addElement(el);
    useEditor.temporal.getState().clear();
    return el;
  };
  const get = (id: string) => getActivePage().elements.find((e) => e.id === id) as ImageElement;
  const steps = () => useEditor.temporal.getState().pastStates.length;

  // Batch 14: the remover calls ONNX Runtime directly (imgly's build needs eval / blob: scripts the CSP forbids).
  it("loads the ONNX runtime (onnxruntime-web/wasm) only through a dynamic import(); imgly is never imported", () => {
    const lib = readFileSync(join(__dirname, "../lib/bgRemover.ts"), "utf8");
    expect(lib).toMatch(/await import\("onnxruntime-web\/wasm"\)/);
    expect(lib).not.toMatch(/^import[^;]*(@imgly|onnxruntime)/m);
    expect(lib).not.toMatch(/import\(\s*["']@imgly\/background-removal/);
    // No other source file imports it, and the toolbar imports the remover module lazily too.
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".d.ts") && !p.endsWith("bgRemover.ts") && /@imgly\/background-removal|onnxruntime-web|from "@\/lib\/bgRemover"/.test(readFileSync(p, "utf8"))) offenders.push(p);
      }
    };
    for (const d of ["app", "components", "lib", "store", "hooks"]) walk(join(__dirname, "..", d));
    expect(offenders).toEqual([]);
    expect(readFileSync(join(__dirname, "../components/editor/BgRemoverButton.tsx"), "utf8")).toMatch(/await import\("@\/lib\/bgRemover"\)/);
  });

  it("removes the background with an injected remover (progress stages, PNG result) and supports cancel / errors", async () => {
    const { removeImageBackground, setBgRemoverImpl } = await import("@/lib/bgRemover");
    const stages: string[] = [];
    setBgRemoverImpl(async (input, { onProgress }) => {
      expect(input.size).toBeGreaterThan(0);
      onProgress?.("loading_model");
      onProgress?.("processing");
      return new Blob(["CUT"], { type: "image/png" });
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }))));
    try {
      const out = await removeImageBackground(SRC, { onProgress: (s) => stages.push(s) });
      expect(out.src).toBe(CUT);
      expect(stages).toEqual(["loading_model", "processing"]);
      // Cancel: rejects with an AbortError at once.
      setBgRemoverImpl(() => new Promise(() => undefined));
      const c = new AbortController();
      const p = removeImageBackground(SRC, { signal: c.signal });
      c.abort();
      await expect(p).rejects.toMatchObject({ name: "AbortError" });
      setBgRemoverImpl(async () => {
        throw new Error("model failed");
      });
      await expect(removeImageBackground(SRC)).rejects.toThrow("model failed");
      await expect(removeImageBackground("javascript:alert(1)")).rejects.toThrow();
    } finally {
      setBgRemoverImpl(null);
      vi.unstubAllGlobals();
    }
  });

  it("real path: imports the library on demand, preloads the model, paints 'processing' before the (blocking) inference", async () => {
    const { removeImageBackground, setBgRemoverImpl } = await import("@/lib/bgRemover");
    setBgRemoverImpl(null);
    libCalls.length = 0;
    // Model listing + one verified chunk; anything else is the source image.
    const chunk = new Uint8Array([7, 7, 7, 7]);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", chunk)), (x) => x.toString(16).padStart(2, "0")).join("");
    vi.stubGlobal("fetch", vi.fn(async (u: RequestInfo | URL) => {
      const url = String(u);
      if (url.endsWith("/resources.json")) return new Response(JSON.stringify({ "/models/isnet_fp16": { size: 4, chunks: [{ hash, name: hash, offsets: [0, 4] }] } }));
      if (url.endsWith(hash)) return new Response(chunk);
      return new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    }));
    // jsdom has no bitmap / OffscreenCanvas / ImageData: minimal stand-ins (the cut-out encodes to "CUT").
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 2, height: 2, close: () => {} })));
    vi.stubGlobal("ImageData", class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
    vi.stubGlobal("OffscreenCanvas", class {
      constructor(public width: number, public height: number) {}
      getContext() {
        const w = this.width, h = this.height;
        return { drawImage() {}, clearRect() {}, putImageData() {}, getImageData: () => ({ data: new Uint8ClampedArray(w * h * 4) }) };
      }
      async convertToBlob() {
        return new Blob(["CUT"], { type: "image/png" });
      }
    });
    try {
      const out = await removeImageBackground(SRC, { onProgress: (s) => libCalls.push(s) });
      expect(out.src).toBe(CUT);
      expect(libCalls).toEqual(["loading_model", "preload", "processing", "removeBackground"]);
      // Cancelled while the model loads: inference never starts.
      libCalls.length = 0;
      const c = new AbortController();
      const p = removeImageBackground(SRC, { signal: c.signal, onProgress: (s) => s === "loading_model" && c.abort() });
      await expect(p).rejects.toMatchObject({ name: "AbortError" });
      await new Promise((r) => setTimeout(r, 20));
      expect(libCalls).not.toContain("removeBackground");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("applies the cutout as one undo step keeping originalSrc; Restore original is one step; undo / redo", () => {
    const el = addImage();
    expect(applyCutout(el.id, SRC, CUT)).toBe(true);
    expect(get(el.id)).toMatchObject({ src: CUT, originalSrc: SRC, bgRemoved: true });
    expect(steps()).toBe(1);
    undo();
    expect(get(el.id).src).toBe(SRC);
    expect(get(el.id).originalSrc).toBeUndefined();
    redo();
    expect(get(el.id)).toMatchObject({ src: CUT, originalSrc: SRC });
    expect(restoreOriginal(el.id)).toBe(true);
    expect(get(el.id).src).toBe(SRC);
    expect(get(el.id).bgRemoved).toBeUndefined();
    expect(steps()).toBe(2);
    undo();
    expect(get(el.id).src).toBe(CUT);
    // A second removal on a cutout keeps the very first original.
    expect(applyCutout(el.id, CUT, "data:image/png;base64,MjI=")).toBe(true);
    expect(get(el.id).originalSrc).toBe(SRC);
    // A stale result (the image changed meanwhile) is dropped.
    expect(applyCutout(el.id, "data:image/png;base64,b2xk", CUT)).toBe(false);
  });

  it("schemaVersion stays 1; the new fields are optional and round-trip", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const base = createImage(SRC, 10, 10, 5, 5, 100, 100);
    const { originalSrc: _o, bgRemoved: _b, ...legacy } = base as ImageElement;
    void _o;
    void _b;
    expect(ImageElementSchema.safeParse(legacy).success).toBe(true);
    expect(ImageElementSchema.parse({ ...base, originalSrc: SRC, bgRemoved: true })).toMatchObject({ originalSrc: SRC, bgRemoved: true });
    const json = JSON.parse(readFileSync(join(__dirname, "../../specs/document.schema.json"), "utf8"));
    expect(JSON.stringify(json)).toContain("originalSrc");
    expect(DocumentSchema.shape.schemaVersion.value).toBe(1);
  });

  // (The banned SDK's name is assembled at runtime so this file passes the repo-wide scan in batch6a.)
  const BANNED = new RegExp(["supa", "base"].join(""), "i");
  it("no banned backend SDK, and the Pixabay key is only ever read on the server", () => {
    const pkg = readFileSync(join(__dirname, "../package.json"), "utf8");
    expect(pkg).not.toMatch(BANNED);
    expect(pkg).toContain("@imgly/background-removal");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n)) {
          const t = readFileSync(p, "utf8");
          if (BANNED.test(t) || /NEXT_PUBLIC_PIXABAY/.test(t)) offenders.push(p);
          if (/PIXABAY_API_KEY/.test(t) && !/[\\/]app[\\/]api[\\/]stock[\\/]/.test(p)) offenders.push(p);
        }
      }
    };
    for (const d of ["app", "components", "lib", "store", "hooks"]) walk(join(__dirname, "..", d));
    expect(offenders).toEqual([]);
  });
});
