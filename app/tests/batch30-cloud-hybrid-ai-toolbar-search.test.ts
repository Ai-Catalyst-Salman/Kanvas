import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import {
  IMAGE_AI_MAX_BYTES,
  checkImageDataUrl,
  cloudflareDims,
  handleImageAiRequest,
  handleImageAiStatus,
  imageAiConfigured,
  parseGeminiBlocks,
  runCloudflareGenerateBg,
  runGeminiGrabText,
  runModalGpuAction,
  sanitizeOcrBlocks,
  validateImageAiRequest,
  validateModalEndpoint,
  type ImageAiDeps,
} from "@/lib/server/imageAi";
import { LOCAL, withCloud } from "@/lib/image/cloudClient";
import { cloudBlocksToLines, dropGraphicFalsePositives, planCheckedGrabText } from "@/lib/image/grabText";
import { normalizeTerms, singular, unifiedSearch } from "@/lib/elementsSearch";
import { searchCatalog } from "@/lib/elements";
import { toolbarInsets, toolbarInside } from "@/lib/toolbarSafeArea";
import { rgba, type Rgba } from "@/lib/imageTools/core";
import { createImage } from "@/lib/factory";
import { getActivePage, useEditor } from "@/store/editor";
import { commitGrabText } from "@/components/editor/tools/toolActions";
import type { ImageElement } from "@/lib/schema";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

// ---------------------------------------------------------------- fixtures (fake secrets: never real ones)

const ENV = {
  GEMINI_API_KEY: "gk-test-secret-0123456789",
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  CLOUDFLARE_API_TOKEN: "cf-test-token-0123456789",
  KANVAS_MODAL_AI_URL: "https://kanvas--web.modal.run",
  KANVAS_MODAL_AI_KEY: "modal-test-key-0123456789",
  OCR_SPACE_API_KEY: "ocr-test-key-0123456789",
};
const SECRETS = [ENV.GEMINI_API_KEY, ENV.CLOUDFLARE_ACCOUNT_ID, ENV.CLOUDFLARE_API_TOKEN, ENV.KANVAS_MODAL_AI_KEY, ENV.OCR_SPACE_API_KEY, "modal.run", "flux", "gemini-"];

function png(w: number, h: number, rgbaPx: [number, number, number, number] = [200, 30, 30, 255]): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgbaPx, y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const pngUrl = (w = 40, h = 30) => `data:image/png;base64,${png(w, h).toString("base64")}`;
/** A PNG header claiming a huge size (enough for the size check; never decoded). */
const hugePngUrl = () => {
  const b = png(4, 4);
  b.writeUInt32BE(5000, 16);
  return `data:image/png;base64,${b.toString("base64")}`;
};

const USERS: Record<string, Record<string, unknown>> = {
  "good-token-1": { email: "test.user@kahanievents.in", email_verified: true, hd: "kahanievents.in" },
  "gmail-token-1": { email: "someone@gmail.com", email_verified: true },
  "unverified-tok": { email: "x@kahanievents.in", email_verified: false, hd: "kahanievents.in" },
  "nohd-token-11": { email: "x@kahanievents.in", email_verified: true },
};
type Call = { url: string; init?: RequestInit };
function fakeFetch(providers: { gemini?: (model: string) => Response | Promise<Response>; ocr?: () => Response; cf?: (init?: RequestInit) => Response; modal?: (path: string) => Response } = {}) {
  const calls: Call[] = [];
  const f = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.hostname === "www.googleapis.com") {
      const tok = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "") ?? "";
      const who = USERS[tok];
      return who ? Response.json({ sub: "1", ...who }) : Response.json({ error: "invalid_token" }, { status: 401 });
    }
    if (u.hostname === "generativelanguage.googleapis.com") return providers.gemini ? providers.gemini(/models\/([^:]+)/.exec(u.pathname)![1]) : Response.json({}, { status: 401 });
    if (u.hostname === "api.ocr.space") return providers.ocr ? providers.ocr() : Response.json({}, { status: 401 });
    if (u.hostname === "api.cloudflare.com") return providers.cf ? providers.cf(init) : new Response(new Uint8Array(png(64, 48)), { headers: { "content-type": "image/png" } });
    if (u.hostname.endsWith(".modal.run")) return providers.modal ? providers.modal(u.pathname) : new Response(new Uint8Array(png(40, 30)), { headers: { "content-type": "image/png" } });
    throw new TypeError("blocked host " + u.hostname);
  };
  return { f, calls };
}
const geminiOk = (blocks: unknown[]) => () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ blocks }) }] } }] });

const URL0 = "http://127.0.0.1:3101/api/image-ai";
function req(body: unknown, o: { token?: string | null; headers?: Record<string, string>; method?: string; raw?: BodyInit; type?: string } = {}) {
  const headers: Record<string, string> = { "content-type": o.type ?? "application/json", "sec-fetch-site": "same-origin", ...(o.token === null ? {} : { authorization: `Bearer ${o.token ?? "good-token-1"}` }), ...o.headers };
  const init: RequestInit & { duplex?: string } = { method: o.method ?? "POST", headers, body: o.raw ?? JSON.stringify(body) };
  if (o.raw instanceof ReadableStream) init.duplex = "half";
  return new Request(URL0, init);
}
let deps: ImageAiDeps;
const fresh = (fetch: ReturnType<typeof fakeFetch>["f"], env: Record<string, string | undefined> = ENV): ImageAiDeps => ({
  fetch,
  env,
  userLimiter: new RateLimiter(30, 600_000),
  generateLimiter: new RateLimiter(10, 600_000),
  ipLimiter: new RateLimiter(10_000, 60_000),
  inFlight: new InFlightLimiter(6),
});
const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, unknown>;

// ---------------------------------------------------------------- 1. API security matrix

describe("B30 /api/image-ai security matrix", () => {
  beforeEach(() => {
    deps = fresh(fakeFetch().f);
  });

  it("1. GET answers booleans only (no key, account, URL or model), private no-store + nosniff; cross-site → 403", () => {
    const r = handleImageAiStatus(new Request(URL0, { headers: { "sec-fetch-site": "same-origin" } }), deps);
    expect(r.status).toBe(200);
    expect(json(r)).toEqual({ configured: { gemini: true, cloudflare: true, modal: true, ocrSpace: true } });
    for (const s of SECRETS) expect(r.body).not.toContain(s);
    expect(r.headers["cache-control"]).toBe("private, no-store");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(handleImageAiStatus(new Request(URL0, { headers: { "sec-fetch-site": "cross-site" } }), deps).status).toBe(403);
    expect(handleImageAiStatus(new Request(URL0, { headers: { origin: "https://evil.example" } }), deps).status).toBe(403);
    expect(imageAiConfigured({})).toEqual({ gemini: false, cloudflare: false, modal: false, ocrSpace: false });
    expect(imageAiConfigured({ ...ENV, KANVAS_MODAL_AI_URL: "https://evil.com" }).modal).toBe(false);
  });

  it("2. missing / malformed / rejected Bearer → 401 (no body read without a token)", async () => {
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { token: null }), deps)).status).toBe(401);
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { headers: { authorization: "Basic abc" } }), deps)).status).toBe(401);
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { token: "stolen-or-expired" }), deps)).status).toBe(401);
  });

  it("3. @gmail.com, unverified email and missing hd → 403 NOT_WORKSPACE", async () => {
    for (const token of ["gmail-token-1", "unverified-tok", "nohd-token-11"]) {
      const r = await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { token }), deps);
      expect(r.status, token).toBe(403);
      expect(json(r).error).toBe("NOT_WORKSPACE");
    }
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }), deps)).status).toBe(200);
  });

  it("4. cross-site (Sec-Fetch-Site or foreign Origin) → 403; non-POST → 405", async () => {
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { headers: { "sec-fetch-site": "cross-site" } }), deps)).status).toBe(403);
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { headers: { "sec-fetch-site": "same-site" } }), deps)).status).toBe(403);
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { headers: { origin: "https://evil.example" } }), deps)).status).toBe(403);
    expect((await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }, { headers: { origin: "http://127.0.0.1:3101" } }), deps)).status).toBe(200);
    // Behind a proxy (or `next start`) request.url may name another host: the Host / X-Forwarded-Host the browser used counts.
    const proxied = (origin: string, host: string) => new Request("http://localhost:3000/api/image-ai", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin, host, "x-forwarded-host": host, authorization: "Bearer good-token-1" }, body: JSON.stringify({ action: "remove-bg", image: pngUrl() }) });
    expect((await handleImageAiRequest(proxied("https://kanvas.example.app", "kanvas.example.app"), deps)).status).toBe(200);
    expect((await handleImageAiRequest(proxied("https://evil.example", "kanvas.example.app"), deps)).status).toBe(403);
    expect((await handleImageAiRequest(proxied("null", "kanvas.example.app"), deps)).status).toBe(403);
    expect((await handleImageAiRequest(new Request(URL0, { method: "PUT", body: "{}", headers: { "content-type": "application/json" } }), deps)).status).toBe(405);
  });

  it("5. non-JSON content type → 415", async () => {
    expect((await handleImageAiRequest(req(null, { raw: "action=remove-bg", type: "application/x-www-form-urlencoded" }), deps)).status).toBe(415);
    expect((await handleImageAiRequest(req(null, { raw: "<x/>", type: "text/xml" }), deps)).status).toBe(415);
  });

  it("6. > 6 MB body → 413, also when Content-Length lies and when the body is streamed", async () => {
    const big = "x".repeat(IMAGE_AI_MAX_BYTES + 10);
    expect((await handleImageAiRequest(req(null, { raw: big }), deps)).status).toBe(413);
    expect((await handleImageAiRequest(req(null, { raw: big, headers: { "content-length": "100" } }), deps)).status).toBe(413);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent > IMAGE_AI_MAX_BYTES + 200_000) return c.close();
        sent += 65536;
        c.enqueue(new Uint8Array(65536).fill(32));
      },
    });
    expect((await handleImageAiRequest(req(null, { raw: stream, headers: { "content-length": "64" } }), deps)).status).toBe(413);
    expect(sent).toBeLessThan(IMAGE_AI_MAX_BYTES + 200_000); // reading stopped at the cap
  });

  it("7. unknown / missing action and bad JSON → 400", async () => {
    for (const action of ["delete-everything", "", null, "GRAB-TEXT-OCR", "__proto__"]) {
      const r = await handleImageAiRequest(req({ action, image: pngUrl() }), deps);
      expect(r.status).toBe(400);
      expect(json(r).error).toBe("INVALID_ACTION");
    }
    expect((await handleImageAiRequest(req(null, { raw: "{not json" }), deps)).status).toBe(400);
  });

  it("8. SVG / HTML / remote URL / mislabelled / oversized images → 400 (no XSS, no SSRF via the image field)", async () => {
    const bad = [
      "data:image/svg+xml;base64," + Buffer.from("<svg onload=alert(1)>").toString("base64"),
      "data:text/html;base64," + Buffer.from("<script>alert(1)</script>").toString("base64"),
      "https://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
      `data:image/jpeg;base64,${png(8, 8).toString("base64")}`, // PNG bytes labelled JPEG
      "data:image/png;base64,AAAA",
      hugePngUrl(),
    ];
    for (const image of bad) {
      const r = await handleImageAiRequest(req({ action: "remove-bg", image }), deps);
      expect(r.status, image.slice(0, 30)).toBe(400);
      expect(["INVALID_IMAGE", "IMAGE_TOO_LARGE"]).toContain(json(r).error);
    }
    expect(checkImageDataUrl(pngUrl(12, 9))).toMatchObject({ ok: true, value: { width: 12, height: 9, mime: "image/png" } });
    expect(validateImageAiRequest({ action: "upscale", image: pngUrl(), scale: 3 })).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(validateImageAiRequest({ action: "generate-bg", prompt: "x".repeat(401), width: 512, height: 512 })).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(validateImageAiRequest({ action: "inpaint", image: pngUrl(40, 30), mask: pngUrl(20, 30) })).toEqual({ ok: false, code: "INVALID_INPUT" });
  });

  it("9. Modal SSRF allowlist: https://*.modal.run only (loopback only with the harness flag), never private / metadata hosts", async () => {
    const refused = ["http://169.254.169.254", "https://169.254.169.254", "https://evil.com", "https://modal.run.evil.com", "https://x.modal.run.evil.com", "https://user:pw@x.modal.run", "https://x.modal.run:8443", "http://x.modal.run", "https://x.modal.run/?u=1", "http://10.0.0.5:9000", "http://192.168.1.4:9000", "file:///etc/passwd", "http://127.0.0.1:9000", "http://localhost:9000"];
    for (const u of refused) expect(validateModalEndpoint(u, {}), u).toBeNull();
    expect(validateModalEndpoint("https://kanvas--kanvas-ai-kanvasai-web.modal.run", {})).toBe("https://kanvas--kanvas-ai-kanvasai-web.modal.run");
    expect(validateModalEndpoint("http://127.0.0.1:9000", { KANVAS_AI_ALLOW_LOCALHOST: "1" })).toBe("http://127.0.0.1:9000");
    for (const u of ["http://169.254.169.254:80", "http://10.0.0.5:9000", "http://localhost:9000"]) expect(validateModalEndpoint(u, { KANVAS_AI_ALLOW_LOCALHOST: "1" }), u).toBeNull();
    const { f, calls } = fakeFetch();
    const r = await runModalGpuAction("remove-bg", { image: pngUrl() }, { fetch: f, env: { ...ENV, KANVAS_MODAL_AI_URL: "http://169.254.169.254" } });
    expect(r).toEqual({ ok: false, code: "PROVIDER_NOT_CONFIGURED" });
    expect(calls).toHaveLength(0);
    const ok = await runModalGpuAction("remove-bg", { image: pngUrl() }, { fetch: f, env: ENV });
    expect(ok.ok).toBe(true);
    expect(calls[0].init?.redirect).toBe("error");
  });

  it("10. per-user limit 30 / 10 min and generate-bg 10 / 10 min → 429 + Retry-After; in-flight cap → 503 BUSY", async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }), deps)).status;
    expect(last).toBe(429);
    const r = await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }), deps);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    deps = fresh(fakeFetch().f);
    const gen = { action: "generate-bg", prompt: "marigold bokeh", width: 800, height: 600 };
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await handleImageAiRequest(req(gen), deps)).status);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
    const busy = await handleImageAiRequest(req({ action: "remove-bg", image: pngUrl() }), { ...fresh(fakeFetch().f), inFlight: new InFlightLimiter(0) });
    expect(busy.status).toBe(503);
    expect(json(busy).error).toBe("BUSY");
  });

  it("11. upstream failures become bare codes: no upstream body, key, token or account id ever echoed", async () => {
    const leaky = () => new Response(`internal error key=${ENV.GEMINI_API_KEY} token=${ENV.CLOUDFLARE_API_TOKEN} at /srv/app.js:12`, { status: 500 });
    const cases: [ImageAiDeps, Record<string, unknown>, string][] = [
      [fresh(fakeFetch({ gemini: leaky, ocr: leaky }).f), { action: "grab-text-ocr", image: pngUrl() }, "PROVIDER_ERROR"],
      [fresh(fakeFetch({ gemini: () => new Response("nope", { status: 403 }) }).f, { ...ENV, OCR_SPACE_API_KEY: undefined }), { action: "grab-text-ocr", image: pngUrl() }, "PROVIDER_AUTH_FAILED"],
      [fresh(fakeFetch({ cf: leaky }).f), { action: "generate-bg", prompt: "garden", width: 400, height: 300 }, "PROVIDER_ERROR"],
      [fresh(fakeFetch({ cf: () => new Response("slow down", { status: 429 }) }).f), { action: "generate-bg", prompt: "garden", width: 400, height: 300 }, "PROVIDER_RATE_LIMITED"],
      [fresh(fakeFetch({ modal: leaky }).f), { action: "inpaint", image: pngUrl(), mask: pngUrl() }, "PROVIDER_ERROR"],
      [fresh(fakeFetch().f, {}), { action: "upscale", image: pngUrl(), scale: 2 }, "PROVIDER_NOT_CONFIGURED"],
    ];
    for (const [d, body, code] of cases) {
      const r = await handleImageAiRequest(req(body), d);
      expect(r.status).toBe(200);
      expect(json(r)).toEqual({ ok: false, error: code, fallback: true });
      for (const s of [...SECRETS, "good-token-1", "/srv/app.js", "internal error"]) expect(r.body).not.toContain(s);
    }
  });

  it("route file: GET/POST from lib/server/imageAi, no runtime export, no NEXT_PUBLIC AI keys anywhere in the client", () => {
    const route = read("app/api/image-ai/route.ts");
    expect(route).toMatch(/handleImageAiRequest/);
    expect(route).not.toMatch(/export const (runtime|dynamic)\b/);
    for (const f of ["lib/image/cloudClient.ts", "lib/image/cloudImages.ts", "components/editor/tools/CloudAiViews.tsx", "components/editor/panels/tools/ToolViews.tsx"]) {
      const src = read(f);
      expect(src, f).not.toMatch(/GEMINI_API_KEY|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|KANVAS_MODAL_AI_KEY|OCR_SPACE_API_KEY|lib\/server\//);
    }
    expect(read("lib/server/imageAi.ts")).not.toMatch(/NEXT_PUBLIC_/);
    // The Gemini key goes in a header, never a query parameter.
    expect(read("lib/server/imageAi.ts")).toMatch(/"x-goog-api-key": key/);
    expect(read("lib/server/imageAi.ts")).not.toMatch(/\?key=/);
  });
});

// ---------------------------------------------------------------- 2. providers + fallback

describe("B30 cloud providers and local fallback", () => {
  it("Gemini: valid JSON blocks → pixel boxes; artwork-sized box and symbol-only text dropped; key only in x-goog-api-key", async () => {
    const { f, calls } = fakeFetch({
      gemini: geminiOk([
        { text: "SYMBOL & MOTIF", box_2d: [100, 200, 200, 800], colorHex: "#FFFFFF", fontWeight: "bold", align: "center" },
        { text: "🕊", box_2d: [300, 100, 900, 600] }, // the dove: no letters
        { text: "ok", box_2d: [0, 0, 1000, 1000] }, // a "text" box over the whole banner
        { text: "Since 2010", box_2d: [850, 400, 900, 600], colorHex: "red" },
      ]),
    });
    const r = await runGeminiGrabText(pngUrl(), 1000, 500, { fetch: f, env: ENV });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.map((b) => b.text)).toEqual(["SYMBOL & MOTIF", "Since 2010"]);
    expect(r.value[0]).toMatchObject({ x: 200, y: 50, w: 600, h: 50, color: "#ffffff", bold: true, align: "center" });
    expect(r.value[1].color).toBeUndefined();
    expect(new Headers(calls[0].init?.headers).get("x-goog-api-key")).toBe(ENV.GEMINI_API_KEY);
    expect(calls[0].url).not.toContain(ENV.GEMINI_API_KEY);
    expect(calls[0].init?.redirect).toBe("error");
  });

  it("Gemini: 401 stops at once (PROVIDER_AUTH_FAILED); 404 / 429 try the next model; malformed JSON → INVALID_OUTPUT", async () => {
    const a = fakeFetch({ gemini: () => new Response("", { status: 401 }) });
    expect(await runGeminiGrabText(pngUrl(), 40, 30, { fetch: a.f, env: ENV })).toEqual({ ok: false, code: "PROVIDER_AUTH_FAILED" });
    expect(a.calls.filter((c) => c.url.includes("generativelanguage"))).toHaveLength(1);
    const seen: string[] = [];
    const b = fakeFetch({ gemini: (m) => (seen.push(m), m === "gemini-3.8-flash" ? new Response("", { status: 404 }) : geminiOk([{ text: "Hi", box_2d: [0, 0, 100, 100] }])()) });
    const rb = await runGeminiGrabText(pngUrl(), 40, 30, { fetch: b.f, env: ENV });
    expect(rb.ok && rb.value[0].text).toBe("Hi");
    expect(seen).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    const c = fakeFetch({ gemini: () => new Response("", { status: 429 }) });
    expect(await runGeminiGrabText(pngUrl(), 40, 30, { fetch: c.f, env: ENV })).toEqual({ ok: false, code: "PROVIDER_RATE_LIMITED" });
    const d = fakeFetch({ gemini: () => Response.json({ candidates: [{ content: { parts: [{ text: "Sure! Here is the text: KAHANI" }] } }] }) });
    expect(await runGeminiGrabText(pngUrl(), 40, 30, { fetch: d.f, env: ENV })).toEqual({ ok: false, code: "INVALID_OUTPUT" });
    expect(parseGeminiBlocks("```json\n[{\"text\":\"A1\",\"box_2d\":[0,0,500,500]}]\n```", 100, 100)).toEqual([{ text: "A1", x: 0, y: 0, w: 50, h: 50, confidence: 95 }]);
    const t = fakeFetch({ gemini: () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })) });
    expect((await runGeminiGrabText(pngUrl(), 40, 30, { fetch: t.f, env: ENV })).ok).toBe(false);
    expect(await runGeminiGrabText(pngUrl(), 40, 30, { fetch: t.f, env: {} })).toEqual({ ok: false, code: "PROVIDER_NOT_CONFIGURED" });
  });

  it("Grab Text route: Gemini fails → OCR.space backup answers (fallbackReason kept)", async () => {
    const ocr = () => Response.json({ IsErroredOnProcessing: false, ParsedResults: [{ TextOverlay: { Lines: [{ LineText: "KAHANI EVENTS", Words: [{ WordText: "KAHANI", Left: 2, Top: 3, Width: 20, Height: 8 }, { WordText: "EVENTS", Left: 24, Top: 3, Width: 12, Height: 8 }] }] } }] });
    const d = fresh(fakeFetch({ gemini: () => new Response("", { status: 401 }), ocr }).f);
    const r = json(await handleImageAiRequest(req({ action: "grab-text-ocr", image: pngUrl() }), d));
    expect(r).toMatchObject({ ok: true, provider: "ocrspace", fallbackReason: "PROVIDER_AUTH_FAILED", width: 40, height: 30 });
    expect((r.blocks as { text: string; x: number; w: number }[])[0]).toMatchObject({ text: "KAHANI EVENTS", x: 2, w: 34 });
  });

  it("sanitizeOcrBlocks: clamps to the image, drops empty / symbol-only / degenerate / graphic-swallowing boxes, validates colours", () => {
    const out = sanitizeOcrBlocks(
      [
        { text: "  Hello\u0007 world ", x: -10, y: 5, w: 60, h: 20, color: "#AbCdEf" },
        { text: "", x: 0, y: 0, w: 10, h: 10 },
        { text: "® | ~", x: 0, y: 0, w: 10, h: 10 },
        { text: "Hi", x: 0, y: 0, w: 90, h: 90 }, // 81 % of the image, 2 letters
        { text: "x", x: 5, y: 5, w: 1, h: 1 },
        { text: "Price", x: 10, y: 60, w: 200, h: 20, color: "javascript:alert(1)" },
        null,
        "nope",
      ],
      100,
      100,
    );
    expect(out.map((b) => b.text)).toEqual(["Hello world", "Price"]);
    expect(out[0]).toMatchObject({ x: 0, w: 50, color: "#abcdef" });
    expect(out[1]).toMatchObject({ x: 10, y: 60, w: 90, h: 20 });
    expect(out[1].color).toBeUndefined();
  });

  it("Cloudflare: raw PNG and JSON base64 answers parsed; size ≤ 1024 and a multiple of 16; FLUX.2 gets multipart; non-image → INVALID_OUTPUT", async () => {
    expect(cloudflareDims(4000, 3000)).toEqual({ width: 1024, height: 768 });
    expect(cloudflareDims(600, 400)).toEqual({ width: 1024, height: 688 });
    expect(cloudflareDims(100, 4000)).toEqual({ width: 256, height: 1024 });
    for (const d of [cloudflareDims(1234, 777), cloudflareDims(17, 19)]) expect(d.width % 16 + (d.height % 16)).toBe(0);
    const a = fakeFetch();
    const ra = await runCloudflareGenerateBg("marigold bokeh", 4000, 3000, { fetch: a.f, env: ENV });
    expect(ra).toMatchObject({ ok: true, provider: "cloudflare", value: { width: 64, height: 48 } });
    expect(a.calls[0].url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ENV.CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`);
    expect(a.calls[0].init?.body).toBeInstanceOf(FormData);
    expect((a.calls[0].init?.body as FormData).get("width")).toBe("1024");
    expect(new Headers(a.calls[0].init?.headers).get("authorization")).toBe(`Bearer ${ENV.CLOUDFLARE_API_TOKEN}`);
    const b = fakeFetch({ cf: () => Response.json({ success: true, result: { image: png(32, 32).toString("base64") } }) });
    expect(await runCloudflareGenerateBg("x", 32, 32, { fetch: b.f, env: ENV })).toMatchObject({ ok: true, value: { width: 32, height: 32 } });
    const c = fakeFetch({ cf: () => new Response("<svg onload=alert(1)>", { headers: { "content-type": "image/svg+xml" } }) });
    expect(await runCloudflareGenerateBg("x", 32, 32, { fetch: c.f, env: ENV })).toEqual({ ok: false, code: "INVALID_OUTPUT" });
    expect(await runCloudflareGenerateBg("x", 32, 32, { fetch: c.f, env: { ...ENV, CLOUDFLARE_ACCOUNT_ID: "../../evil" } })).toEqual({ ok: false, code: "PROVIDER_NOT_CONFIGURED" });
    const j = fakeFetch();
    await runCloudflareGenerateBg("x", 32, 32, { fetch: j.f, env: { ...ENV, CLOUDFLARE_IMAGE_MODEL: "@cf/black-forest-labs/flux-1-schnell" } });
    expect(typeof j.calls[0].init?.body).toBe("string");
  });

  it("Modal: PNG magic bytes required; 503 / timeout → codes (the browser then runs Batch 28/29 locally)", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
    const a = fakeFetch({ modal: () => new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/png" } }) });
    expect(await runModalGpuAction("upscale", { image: pngUrl(), scale: 2 }, { fetch: a.f, env: ENV })).toEqual({ ok: false, code: "INVALID_OUTPUT" });
    const b = fakeFetch({ modal: () => new Response("", { status: 503 }) });
    expect(await runModalGpuAction("inpaint", { image: pngUrl(), mask: pngUrl() }, { fetch: b.f, env: ENV })).toEqual({ ok: false, code: "PROVIDER_ERROR" });
    const t = fakeFetch({ modal: () => { throw Object.assign(new Error("slow"), { name: "TimeoutError" }); } });
    expect(await runModalGpuAction("remove-bg", { image: pngUrl() }, { fetch: t.f, env: ENV })).toEqual({ ok: false, code: "PROVIDER_TIMEOUT" });
    const g = fakeFetch({ modal: () => Response.json({ cutout: png(4, 4).toString("base64"), background: png(4, 4).toString("base64") }) });
    const rg = await runModalGpuAction("grab-cutout", { image: pngUrl() }, { fetch: g.f, env: ENV });
    expect(rg.ok && rg.value.cutout?.startsWith("data:image/png;base64,")).toBe(true);
    expect(new Headers(g.calls[0].init?.headers).get("x-kanvas-ai-key")).toBe(ENV.KANVAS_MODAL_AI_KEY);
    expect(g.calls[0].url).toBe("https://kanvas--web.modal.run/grab-cutout");
  });

  it("client withCloud: cloud ok → Cloud AI label; failure or unconfigured → the local engine with an honest reason", async () => {
    const local = async () => "local-pixels";
    const a = await withCloud("upscale", async () => ({ ok: true, data: "cloud-pixels", provider: "modal" }), local);
    expect(a).toMatchObject({ value: "cloud-pixels", engine: "cloud", providerLabel: "Cloud AI · Modal GPU" });
    const b = await withCloud("grab-text-ocr", async () => ({ ok: false, reason: "PROVIDER_AUTH_FAILED" }), local);
    expect(b).toMatchObject({ value: "local-pixels", engine: "local", providerLabel: LOCAL.providerLabel, fallbackReason: "PROVIDER_AUTH_FAILED" });
    const c = await withCloud("inpaint", async () => null, local);
    expect(c).toEqual({ value: "local-pixels", engine: "local", providerLabel: "Local mode" });
    const d = await withCloud("inpaint", async () => { throw new Error("boom"); }, local);
    expect(d.engine).toBe("local");
  });
});

// ---------------------------------------------------------------- 3. UI + search fixes

describe("B30 viewport-safe selection toolbar", () => {
  it("keeps clear of a rail panel floating over the stage (768–1023 px) and inside the viewport", () => {
    // 768 px: stage 65..768, Edit image panel floating at 64..404.
    const host = { left: 65, right: 768 };
    const ins = toolbarInsets(host, [{ left: 64, right: 404 }]);
    expect(ins).toEqual({ left: 347, right: 0 });
    // A 340 px toolbar centred in what is left is fully visible and clickable.
    const free = { left: host.left + ins.left, right: host.right - ins.right };
    const tb = { left: (free.left + free.right) / 2 - 170, right: (free.left + free.right) / 2 + 170 };
    expect(tb.left).toBeGreaterThanOrEqual(404);
    expect(toolbarInside(tb, host, ins, 768)).toBe(true);
    // Right-hand overlay, docked (non-overlapping) panel, phone-width sheet, nothing open.
    expect(toolbarInsets({ left: 0, right: 1000 }, [{ left: 700, right: 1000 }])).toEqual({ left: 0, right: 308 });
    expect(toolbarInsets({ left: 412, right: 1024 }, [{ left: 72, right: 412 }])).toEqual({ left: 0, right: 0 });
    expect(toolbarInsets({ left: 0, right: 375 }, [{ left: 0, right: 375 }])).toEqual({ left: 0, right: 0 });
    expect(toolbarInsets({ left: 0, right: 1440 }, [])).toEqual({ left: 0, right: 0 });
    expect(toolbarInside({ left: 300, right: 800 }, host, ins, 768)).toBe(false);
  });

  it("Shell: clamped to 100% − 24 px, controls never shrink (no 'Lay…'), host measures floating panels", () => {
    const src = read("components/editor/ContextToolbar.tsx");
    const shell = src.slice(src.indexOf("function Shell("), src.indexOf("const ALIGN_CYCLE"));
    expect(shell).toMatch(/max-w-\[calc\(100%-24px\)\]/);
    expect(shell).toMatch(/\[&>\*\]:shrink-0/);
    expect(shell).toMatch(/flex-wrap/);
    expect(src).toMatch(/toolbarInsets\(\{ left: h\.left, right: h\.right \}, panels\)/);
    expect(src).toMatch(/\[data-kv-panel\]/);
    // A press that closes a floating panel must not move the toolbar before its click lands (re-measure after release).
    expect(src).toMatch(/if \(press\.current\.down\) \{\s*press\.current\.pending = true;\s*return;/);
    // The Layers / Lock / Duplicate / Delete controls stay in the (wrapping) toolbar itself: one click away.
    const image = src.slice(src.indexOf('first.type === "image" || first.type === "frame"'));
    expect(image.indexOf("<LayersButton />")).toBeGreaterThan(0);
    expect(image.indexOf('label="Delete (Del)"')).toBeGreaterThan(image.indexOf("<LayersButton />"));
  });
});

describe("B30 unified Elements search", () => {
  it("plurals, case, punctuation and 3-D fold to the catalogue's words; exact Batch 27 results unchanged", () => {
    expect(["flowers", "berries", "boxes", "glass", "circles", "bus", "3d"].map(singular)).toEqual(["flower", "berry", "box", "glass", "circle", "bus", "3d"]);
    expect(normalizeTerms("  Wedding-Card!!  3-D ")).toEqual(["wedding", "card", "3d"]);
    const exact = unifiedSearch("circle");
    expect(exact.tier).toBe("exact");
    expect(exact.total).toBe(searchCatalog({ query: "circle" }).length);
    const plural = unifiedSearch("circles");
    expect(plural.total).toBeGreaterThanOrEqual(exact.total);
    expect(plural.groups.some((g) => g.id === "shapes")).toBe(true);
    for (const q of ["squares", "flowers", "Arrows", "CHARTS", "stars!"]) expect(unifiedSearch(q).total, q).toBeGreaterThan(0);
  });

  it("multi-word queries that no single element fully matches still answer (best matches first), grouped by category", () => {
    for (const q of ["wedding card", "gold frame", "red circle arrow"]) {
      const r = unifiedSearch(q);
      expect(r.total, q).toBeGreaterThan(0);
      expect(r.tier, q).toMatch(/exact|stem|synonyms|some/);
    }
    const r = unifiedSearch("gold frame");
    expect(r.groups.map((g) => g.id)).toContain("frames");
    expect(unifiedSearch("zzqx qqzz").total).toBe(0);
    expect(unifiedSearch("   ").groups).toEqual([]);
  });

  it("local results never depend on the stock (network) searches; pills, See all, clear and insert stay wired", () => {
    const panel = read("components/editor/panels/ElementsPanel.tsx");
    const hits = panel.slice(panel.indexOf("const unified = useMemo"), panel.indexOf("const animationHits"));
    expect(hits).not.toMatch(/photoSearch|iconSearch|useStock|fetch\(/);
    expect(panel).toMatch(/usePhotoSearch\(wantPhotos \? query : null\)/);
    expect(panel).toMatch(/onSeeAll=\{\(\) => setPill\("graphics"\)\}/);
    expect(panel).toMatch(/data-search-relaxed/);
    expect(read("components/editor/panels/elements/SearchFilter.tsx")).toMatch(/aria-label="Clear" onClick=\{\(\) => onChange\(""\)\}/);
    expect(read("lib/elementsSearch.ts")).toMatch(/STOCK_DEBOUNCE_MS = 280/);
  });
});

// ---------------------------------------------------------------- 4. Grab Text: reviewed boxes only

const banner = (): Rgba => {
  // 200×80 dark banner: white "text" bars in two rows (rows 10–20 and 50–60).
  const img = rgba(200, 80);
  for (let p = 0; p < 200 * 80; p++) img.data.set([30, 27, 75, 255], p * 4);
  for (const [y0, y1] of [[10, 20], [50, 60]]) for (let y = y0; y < y1; y++) for (let x = 20; x < 180; x++) if (x % 6 < 4) img.data.set([255, 255, 255, 255], (y * 200 + x) * 4);
  return img;
};

describe("B30 Grab Text: box overlay review + graphic protection", () => {
  it("an unticked box is neither erased nor converted; ticked ones are (planCheckedGrabText)", () => {
    const img = banner();
    const el = { ...createImage("data:image/png;base64,BANNER", 200, 80, 0, 0, 400, 160), x: 0, y: 0, width: 400, height: 160, rotation: 0, fit: "fill" } as ImageElement;
    const lines = [
      { text: "SYMBOL", confidence: 95, bbox: { x0: 18, y0: 8, x1: 182, y1: 22 }, on: true },
      { text: "MOTIF", confidence: 95, bbox: { x0: 18, y0: 48, x1: 182, y1: 62 }, on: false },
    ];
    const plan = planCheckedGrabText(el, img, lines, 1);
    expect(plan.texts.map((t) => t.html.replace(/<[^>]+>/g, ""))).toEqual(["SYMBOL"]);
    const at = (x: number, y: number) => plan.mask[y * 200 + x];
    expect(at(21, 15)).toBe(1); // glyph of the ticked line
    expect(at(21, 55)).toBe(0); // glyph of the unticked line: never erased
    expect(plan.mask.slice(40 * 200, 80 * 200).some(Boolean)).toBe(false);
    const both = planCheckedGrabText(el, img, lines.map((l) => ({ ...l, on: true })), 1);
    expect(both.texts).toHaveLength(2);
    expect(both.mask[55 * 200 + 21]).toBe(1);
  });

  it("local OCR hardening drops artwork read as text (dove / handshake / border) but keeps small low-confidence fragments", () => {
    const L = (text: string, confidence: number, x0: number, y0: number, x1: number, y1: number) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });
    const kept = dropGraphicFalsePositives(
      [
        L("SYMBOL & MOTIF", 91, 100, 20, 700, 80),
        L("Since 2010", 88, 300, 520, 500, 550),
        L("® |", 41, 720, 30, 740, 50), // Batch 10's fragment: small, stays (unticked later)
        L("@%/~\\", 38, 50, 150, 450, 500), // the dove circle
        L("((()))", 55, 500, 200, 760, 420), // the handshake
        L("lI", 30, 0, 0, 800, 600), // the whole border
      ],
      800,
      600,
    );
    expect(kept.map((l) => l.text)).toEqual(["SYMBOL & MOTIF", "Since 2010", "® |"]);
    const mapped = cloudBlocksToLines([{ text: "MOTIF", x: 10, y: 5, w: 50, h: 10, align: "center", confidence: 95 }], 2);
    expect(mapped).toEqual([{ text: "MOTIF", confidence: 95, bbox: { x0: 20, y0: 10, x1: 120, y1: 30 }, align: "center" }]);
  });

  it("the convert step stays ONE undo step (cleaned background + N text layers)", () => {
    const img = banner();
    const el = createImage("data:image/png;base64,ORIG30", 200, 80, 100, 80, 400, 160);
    useEditor.getState().addElement(el);
    useEditor.temporal.getState().clear();
    const page0 = getActivePage().elements.length;
    const plan = planCheckedGrabText(el as ImageElement, img, [{ text: "SYMBOL", confidence: 95, bbox: { x0: 18, y0: 8, x1: 182, y1: 22 }, on: true }], 1);
    expect(commitGrabText(el.id, el.src, { src: "data:image/png;base64,CLEAN30", width: 200, height: 80, mime: "image/png" }, plan.texts)).toBe(true);
    expect(getActivePage().elements.length).toBe(page0 + 1);
    expect(useEditor.temporal.getState().pastStates).toHaveLength(1);
    useEditor.temporal.getState().undo();
    expect(getActivePage().elements.length).toBe(page0);
  });

  it("BG Generator stays an honest Reimagine sheet (badge, 0 network calls on open); generation only on Generate", () => {
    const views = read("components/editor/panels/tools/ToolViews.tsx");
    const tier2 = views.slice(views.indexOf("function Tier2View"), views.indexOf("// ---------------------------------------------------------------- dispatcher"));
    expect(tier2).toMatch(/Requires AI API \/ GPU/);
    expect(tier2).toMatch(/<BgGeneratePanel el=\{el\} \/>/);
    const cloud = read("components/editor/tools/CloudAiViews.tsx");
    const panel = cloud.slice(cloud.indexOf("export function BgGeneratePanel"));
    expect(panel).toMatch(/onClick=\{\(\) => void generate\(\)\}/);
    expect(cloud).toMatch(/Cloud AI background generator unavailable right now/);
    expect(panel).toMatch(/commitImagePixels\(el\.id, result\.fromSrc, result\.enc\)/);
    // No status probe / request while the sheet is merely open (EngineBadge only with a finished run's info).
    expect(panel).not.toMatch(/<EngineBadge action=/);
  });
});
