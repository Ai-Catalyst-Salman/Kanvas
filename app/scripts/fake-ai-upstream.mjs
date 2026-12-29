/**
 * Batch 30 harness only (never imported by the app): a Node preload that stands in for the cloud AI providers
 * /api/image-ai calls server-side, so the hybrid router runs end to end without any request leaving 127.0.0.1.
 * Load it AFTER scripts/fake-share-upstream.mjs (which refuses every other non-Google host):
 *
 *   NODE_OPTIONS="--import=file:///…/fake-share-upstream.mjs --import=file:///…/fake-ai-upstream.mjs"
 *   KANVAS_FAKE_AI_FIXTURES=<json file>   re-read per request:
 *     { "gemini":     { "status"?: number, "blocks"?: [{ text, box_2d, colorHex?, fontWeight?, align? }], "raw"?: string },
 *       "ocrspace":   { "status"?: number, "lines"?: [{ text, left, top, width, height }] },
 *       "cloudflare": { "status"?: number, "format"?: "binary" | "json" },
 *       "modal":      { "status"?: number } }
 *   KANVAS_FAKE_AI_LOG=<file>             one JSON line per intercepted request: host, path, model, whether the
 *                                          credential header was present and whether any credential was in the URL
 *                                          (never the credential itself).
 *
 * Gemini answers 401 unless a "gemini" fixture is set (so a default run exercises the local fallback);
 * Cloudflare answers a PNG of the requested size; Modal echoes the posted PNG; OCR.space answers 401 by default.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const FIXTURES = process.env.KANVAS_FAKE_AI_FIXTURES;
const LOG = process.env.KANVAS_FAKE_AI_LOG;

const AI_HOST = (h) => h === "generativelanguage.googleapis.com" || h === "api.cloudflare.com" || h === "api.ocr.space" || h.endsWith(".modal.run");

/** A gradient PNG (warm top → cool bottom), used as the generated background. */
export function gradientPng(w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const t = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) raw.set([Math.round(250 - 120 * t), Math.round(170 - 40 * t), Math.round(60 + 150 * t), 255], y * (w * 4 + 1) + 1 + x * 4);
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

if (FIXTURES) {
  const below = globalThis.fetch;
  const fixtures = () => {
    try {
      return JSON.parse(readFileSync(FIXTURES, "utf8"));
    } catch {
      return {};
    }
  };
  const log = (o) => {
    if (LOG) appendFileSync(LOG, JSON.stringify({ t: Date.now(), ...o }) + "\n");
  };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
  const bodyText = async (init) => (typeof init?.body === "string" ? init.body : init?.body ? await new Response(init.body).text() : "");

  globalThis.fetch = async function fakeAiFetch(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let u;
    try {
      u = new URL(url);
    } catch {
      return below(input, init);
    }
    const host = u.hostname.toLowerCase();
    if (!AI_HOST(host)) return below(input, init);
    const h = new Headers(init?.headers);
    const credInUrl = [...u.searchParams.keys()].some((k) => /key|token/i.test(k));
    const entry = { host, path: u.pathname.replace(/\/accounts\/[^/]+\//, "/accounts/<id>/"), method: init?.method ?? "GET", redirect: init?.redirect ?? null, credInUrl };
    if (u.protocol !== "https:") {
      log({ ...entry, refused: "protocol" });
      throw new TypeError("fake-ai-upstream: refused non-https");
    }
    const fx = fixtures();
    if (host === "generativelanguage.googleapis.com") {
      const keyHeader = !!h.get("x-goog-api-key");
      const model = /\/models\/([^:/]+):generateContent$/.exec(u.pathname)?.[1] ?? null;
      log({ ...entry, provider: "gemini", model, keyHeader });
      const g = fx.gemini;
      if (!keyHeader) return json(401, { error: { code: 401, status: "UNAUTHENTICATED" } });
      if (!g) return json(401, { error: { code: 401, message: "API key not valid (fake)", status: "UNAUTHENTICATED" } });
      if (g.status && g.status !== 200) return json(g.status, { error: { code: g.status, message: "fake upstream failure with secret-looking echo sk-should-never-leak" } });
      const text = typeof g.raw === "string" ? g.raw : JSON.stringify({ blocks: g.blocks ?? [] });
      return json(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });
    }
    if (host === "api.ocr.space") {
      const keyHeader = !!h.get("apikey");
      log({ ...entry, provider: "ocrspace", keyHeader });
      const o = fx.ocrspace;
      if (!o || !keyHeader) return json(401, { IsErroredOnProcessing: true, ErrorMessage: ["Invalid API key (fake)"] });
      if (o.status && o.status !== 200) return json(o.status, { IsErroredOnProcessing: true });
      const Lines = (o.lines ?? []).map((l) => ({ LineText: l.text, MaxHeight: l.height, MinTop: l.top, Words: [{ WordText: l.text, Left: l.left, Top: l.top, Width: l.width, Height: l.height }] }));
      return json(200, { IsErroredOnProcessing: false, ParsedResults: [{ TextOverlay: { Lines } }] });
    }
    if (host === "api.cloudflare.com") {
      const keyHeader = /^Bearer \S+$/.test(h.get("authorization") ?? "");
      const model = /\/ai\/run\/(.+)$/.exec(u.pathname)?.[1] ?? null;
      log({ ...entry, provider: "cloudflare", model, keyHeader });
      const c = fx.cloudflare ?? {};
      if (!keyHeader) return json(401, { success: false, errors: [{ code: 10000, message: "Authentication error" }] });
      if (c.status && c.status !== 200) return json(c.status, { success: false, errors: [{ code: c.status, message: "fake failure" }] });
      let body = {};
      try {
        body = JSON.parse(await bodyText(init));
      } catch {
        /* multipart or empty */
      }
      const w = Math.max(16, Math.min(1024, Number(body.width) || 512));
      const ht = Math.max(16, Math.min(1024, Number(body.height) || 512));
      const png = gradientPng(w, ht);
      if (c.format === "json") return json(200, { success: true, result: { image: png.toString("base64") } });
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    }
    // *.modal.run
    const keyHeader = !!h.get("x-kanvas-ai-key");
    log({ ...entry, provider: "modal", keyHeader });
    const m = fx.modal ?? {};
    if (!keyHeader) return json(401, { error: "unauthorized" });
    if (m.status && m.status !== 200) return json(m.status, { error: "fake failure" });
    let body = {};
    try {
      body = JSON.parse(await bodyText(init));
    } catch {
      /* ignore */
    }
    const b64 = typeof body.image === "string" ? body.image.split(",")[1] ?? "" : "";
    const bytes = Buffer.from(b64, "base64");
    const out = bytes.subarray(0, 4).toString("hex") === "89504e47" ? bytes : gradientPng(64, 64);
    if (u.pathname === "/grab-cutout") return json(200, { cutout: out.toString("base64"), background: out.toString("base64") });
    return new Response(out, { status: 200, headers: { "content-type": "image/png" } });
  };
}
