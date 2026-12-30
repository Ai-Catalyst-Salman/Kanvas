/**
 * Batch 30: the hybrid cloud AI router behind /api/image-ai (server-only: imported by the route alone, never by
 * a client module; every key comes from server-only env and is never exposed to the browser).
 *
 *   grab-text-ocr  Gemini Vision (structured JSON, readable text only) → OCR.space (optional backup)
 *   generate-bg    Cloudflare Workers AI (FLUX.2 klein 4B by default)
 *   remove-bg / inpaint / upscale / grab-cutout   optional Modal serverless GPU (modal/modal_kanvas_ai.py)
 *
 * The browser keeps the Batch 28/29 local engines as the fallback: any provider failure is answered as
 * `{ ok: false, error: <code>, fallback: true }` (HTTP 200: the request was valid; only the provider failed) with
 * one of the bare codes below — never an upstream body, stack, key or token. Request faults keep real statuses:
 * 405 method, 403 cross-site / not Workspace, 429 + Retry-After, 415 type, 401 token, 413 size, 400 input, 503 busy.
 */
import { InFlightLimiter, RateLimiter, clientKey, sniffImageMime } from "../security";
import { USERINFO_URL, isAllowedWorkspaceIdentity } from "../drive/config";
import { googleJson, readCapped, type FetchLike } from "./shareEmail";
import { crossSite } from "./pixabay";
import { recordAuditEvent, type AuditAction } from "./auditLog";

export const IMAGE_AI_ACTIONS = ["grab-text-ocr", "remove-bg", "inpaint", "upscale", "grab-cutout", "generate-bg"] as const;
export type ImageAiAction = (typeof IMAGE_AI_ACTIONS)[number];
/** Largest request body (streamed and counted; a lying Content-Length changes nothing). */
export const IMAGE_AI_MAX_BYTES = 6 * 1024 * 1024;
/** Largest decoded input image and largest input edge. */
export const IMAGE_AI_MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const IMAGE_AI_MAX_EDGE = 4096;
export const IMAGE_AI_PROMPT_MAX = 400;
/** Largest provider answer read into memory. */
export const PROVIDER_MAX_BYTES = 40 * 1024 * 1024;
export const GEMINI_TIMEOUT_MS = 15_000;
export const OCR_SPACE_TIMEOUT_MS = 12_000;
export const CLOUDFLARE_TIMEOUT_MS = 25_000;
export const MODAL_TIMEOUT_MS = 30_000;
export const USERINFO_TIMEOUT_MS = 8_000;
export const DEFAULT_GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
export const DEFAULT_CLOUDFLARE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
export const OCR_SPACE_ENDPOINT = "https://api.ocr.space/parse/image";
export const CLOUDFLARE_ENDPOINT = "https://api.cloudflare.com/client/v4/accounts";

export type ProviderCode = "PROVIDER_NOT_CONFIGURED" | "PROVIDER_AUTH_FAILED" | "PROVIDER_RATE_LIMITED" | "PROVIDER_TIMEOUT" | "PROVIDER_ERROR" | "INVALID_OUTPUT";
export type RequestCode =
  | "METHOD_NOT_ALLOWED"
  | "CROSS_SITE"
  | "RATE_LIMITED"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UNAUTHENTICATED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_JSON"
  | "INVALID_ACTION"
  | "INVALID_IMAGE"
  | "IMAGE_TOO_LARGE"
  | "INVALID_INPUT"
  | "NOT_WORKSPACE"
  | "BUSY"
  | "UPSTREAM_ERROR"
  | "INTERNAL";
export type Env = { readonly [k: string]: string | undefined };
export type Provider<T> = { ok: true; value: T; provider: string } | { ok: false; code: ProviderCode };

// ---------------------------------------------------------------- limits (in-memory, per server instance)

/** Per signed-in user: 30 requests / 10 min; generate-bg also 10 / 10 min. */
export const userLimiter = new RateLimiter(30, 10 * 60_000);
export const generateLimiter = new RateLimiter(10, 10 * 60_000);
/** Per client before any token check (protects the userinfo call). */
export const ipLimiter = new RateLimiter(60, 60_000);
export const aiInFlight = new InFlightLimiter(6);

// ---------------------------------------------------------------- configuration

/** True for a Modal base URL the router may call: https://<app>.modal.run only (plus loopback in the test harness). */
export function validateModalEndpoint(rawUrl: unknown, env: Env = process.env): string | null {
  if (typeof rawUrl !== "string" || !rawUrl || rawUrl.length > 300) return null;
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, "");
  if (path && !/^(\/[A-Za-z0-9._-]+){0,3}$/.test(path)) return null;
  if (u.protocol === "https:" && !u.port && /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)*\.modal\.run$/.test(host)) return `https://${host}${path}`;
  if (env.KANVAS_AI_ALLOW_LOCALHOST === "1" && u.protocol === "http:" && host === "127.0.0.1" && /^\d{2,5}$/.test(u.port)) return `http://127.0.0.1:${u.port}${path}`;
  return null;
}

const CF_ACCOUNT = /^[a-f0-9]{32}$/;
const CF_MODEL = /^@cf\/[a-z0-9._-]{1,64}\/[a-z0-9._-]{1,96}$/;
const GEMINI_MODEL = /^[a-z0-9][a-z0-9.-]{0,63}$/;

export function geminiModels(env: Env = process.env): string[] {
  const raw = env.GEMINI_VISION_MODELS ?? env.GEMINI_VISION_MODEL ?? "";
  const list = raw
    .split(",")
    .map((m) => m.trim().replace(/^models\//, ""))
    .filter((m) => GEMINI_MODEL.test(m));
  return (list.length ? list : DEFAULT_GEMINI_MODELS).slice(0, 3);
}

export function cloudflareModel(env: Env = process.env): string {
  const m = (env.CLOUDFLARE_IMAGE_MODEL ?? "").trim();
  return CF_MODEL.test(m) ? m : DEFAULT_CLOUDFLARE_MODEL;
}

/** Which providers are set up: booleans only (the GET answer). */
export function imageAiConfigured(env: Env = process.env) {
  return {
    gemini: !!env.GEMINI_API_KEY?.trim(),
    cloudflare: CF_ACCOUNT.test(env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "") && !!env.CLOUDFLARE_API_TOKEN?.trim(),
    modal: validateModalEndpoint(env.KANVAS_MODAL_AI_URL, env) !== null && (env.KANVAS_MODAL_AI_KEY?.trim().length ?? 0) >= 16,
    ocrSpace: !!env.OCR_SPACE_API_KEY?.trim(),
  };
}

// ---------------------------------------------------------------- input validation

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** Pixel size from the image header (PNG IHDR, JPEG SOFn, WebP VP8 / VP8L / VP8X), or null. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const mime = sniffImageMime(b);
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  if (mime === "image/png") return b.length >= 24 && b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52 ? { width: u32(16), height: u32(20) } : null;
  if (mime === "image/jpeg") {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null;
      const m = b[o + 1];
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
        o += 2;
        continue;
      }
      const len = (b[o + 2] << 8) | b[o + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: (b[o + 5] << 8) | b[o + 6], width: (b[o + 7] << 8) | b[o + 8] };
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }
  if (mime === "image/webp" && b.length >= 30) {
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === "VP8 ") return { width: ((b[27] << 8) | b[26]) & 0x3fff, height: ((b[29] << 8) | b[28]) & 0x3fff };
    if (kind === "VP8L") {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8X") return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  }
  return null;
}

export type CheckedImage = { dataUrl: string; mime: "image/png" | "image/jpeg" | "image/webp"; bytes: Uint8Array; width: number; height: number };

/** A data:image/(png|jpeg|webp);base64 URL whose bytes really are that type, ≤ 6 MB and ≤ 4096 px a side. */
export function checkImageDataUrl(v: unknown): { ok: true; value: CheckedImage } | { ok: false; code: "INVALID_IMAGE" | "IMAGE_TOO_LARGE" } {
  if (typeof v !== "string" || v.length > IMAGE_AI_MAX_BYTES * 1.4) return { ok: false, code: typeof v === "string" ? "IMAGE_TOO_LARGE" : "INVALID_IMAGE" };
  const m = DATA_URL.exec(v);
  if (!m) return { ok: false, code: "INVALID_IMAGE" };
  const bytes = new Uint8Array(Buffer.from(m[2], "base64"));
  if (!bytes.length) return { ok: false, code: "INVALID_IMAGE" };
  if (bytes.length > IMAGE_AI_MAX_IMAGE_BYTES) return { ok: false, code: "IMAGE_TOO_LARGE" };
  const mime = `image/${m[1]}` as CheckedImage["mime"];
  if (sniffImageMime(bytes) !== mime) return { ok: false, code: "INVALID_IMAGE" };
  const size = imageSize(bytes);
  if (!size || size.width < 1 || size.height < 1) return { ok: false, code: "INVALID_IMAGE" };
  if (size.width > IMAGE_AI_MAX_EDGE || size.height > IMAGE_AI_MAX_EDGE) return { ok: false, code: "IMAGE_TOO_LARGE" };
  return { ok: true, value: { dataUrl: v, mime, bytes, ...size } };
}

export type ImageAiInput =
  | { action: "grab-text-ocr" | "remove-bg" | "grab-cutout"; image: CheckedImage }
  | { action: "inpaint"; image: CheckedImage; mask: CheckedImage }
  | { action: "upscale"; image: CheckedImage; scale: 2 | 4 }
  | { action: "generate-bg"; prompt: string; width: number; height: number };

const cleanPrompt = (v: unknown) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    : "";

/** Strict request schema: a known action, allow-listed image data URLs, scale 2 | 4, prompt ≤ 400 chars. */
export function validateImageAiRequest(body: unknown): { ok: true; value: ImageAiInput } | { ok: false; code: RequestCode } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, code: "INVALID_INPUT" };
  const b = body as Record<string, unknown>;
  const action = b.action;
  if (typeof action !== "string" || !(IMAGE_AI_ACTIONS as readonly string[]).includes(action)) return { ok: false, code: "INVALID_ACTION" };
  if (action === "generate-bg") {
    const prompt = cleanPrompt(b.prompt);
    if (!prompt || typeof b.prompt !== "string" || b.prompt.length > IMAGE_AI_PROMPT_MAX) return { ok: false, code: "INVALID_INPUT" };
    const w = Number(b.width);
    const h = Number(b.height);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w > IMAGE_AI_MAX_EDGE || h > IMAGE_AI_MAX_EDGE) return { ok: false, code: "INVALID_INPUT" };
    return { ok: true, value: { action, prompt, width: w, height: h } };
  }
  const img = checkImageDataUrl(b.image);
  if (!img.ok) return { ok: false, code: img.code };
  if (action === "inpaint") {
    const mask = checkImageDataUrl(b.mask);
    if (!mask.ok) return { ok: false, code: mask.code };
    if (mask.value.width !== img.value.width || mask.value.height !== img.value.height) return { ok: false, code: "INVALID_INPUT" };
    return { ok: true, value: { action, image: img.value, mask: mask.value } };
  }
  if (action === "upscale") {
    const scale = b.scale;
    if (scale !== 2 && scale !== 4) return { ok: false, code: "INVALID_INPUT" };
    if (Math.max(img.value.width, img.value.height) * scale > 8192) return { ok: false, code: "IMAGE_TOO_LARGE" };
    return { ok: true, value: { action, image: img.value, scale } };
  }
  return { ok: true, value: { action: action as "grab-text-ocr" | "remove-bg" | "grab-cutout", image: img.value } };
}

// ---------------------------------------------------------------- OCR blocks

export interface OcrBlock {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color?: string;
  bold?: boolean;
  align?: "left" | "center" | "right";
  confidence: number;
}

/** Largest share of the image one text block may cover unless it is dense, real text. */
export const GRAPHIC_AREA_SHARE = 0.45;
export const MAX_OCR_BLOCKS = 60;

/**
 * Clean provider text blocks: control characters and empty / symbol-only text dropped, boxes clamped to the image,
 * colours must be #rrggbb, and a box over 45 % of the image is refused unless its text is long and dense enough to
 * fill it (a "text" box around a dove, a handshake or a border is a graphic, and erasing it would destroy art).
 */
export function sanitizeOcrBlocks(raw: unknown, imgW: number, imgH: number): OcrBlock[] {
  if (!Array.isArray(raw) || !(imgW > 0) || !(imgH > 0)) return [];
  const out: OcrBlock[] = [];
  for (const r of raw.slice(0, 200)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[ \t]+/g, " ").trim().slice(0, 500) : "";
    const alnum = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
    if (!text || alnum === 0) continue;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
    let x0 = num(o.x);
    let y0 = num(o.y);
    let x1 = x0 + num(o.w);
    let y1 = y0 + num(o.h);
    if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
    x0 = Math.max(0, Math.min(imgW, x0));
    x1 = Math.max(0, Math.min(imgW, x1));
    y0 = Math.max(0, Math.min(imgH, y0));
    y1 = Math.max(0, Math.min(imgH, y1));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 2 || h < 2) continue;
    const lines = Math.max(1, text.split("\n").length);
    const lineH = h / lines;
    const density = (alnum * 0.55 * lineH * lineH) / (w * h);
    if ((w * h) / (imgW * imgH) > GRAPHIC_AREA_SHARE && (alnum < 8 || density < 0.12)) continue;
    const color = typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color.toLowerCase() : undefined;
    const align = o.align === "left" || o.align === "center" || o.align === "right" ? o.align : undefined;
    const conf = num(o.confidence);
    out.push({ text, x: Math.round(x0), y: Math.round(y0), w: Math.round(w), h: Math.round(h), ...(color ? { color } : {}), ...(typeof o.bold === "boolean" ? { bold: o.bold } : {}), ...(align ? { align } : {}), confidence: Number.isFinite(conf) ? Math.max(0, Math.min(100, conf)) : 90 });
    if (out.length >= MAX_OCR_BLOCKS) break;
  }
  return out;
}

// ---------------------------------------------------------------- outbound calls

type Deps = { fetch?: FetchLike; env?: Env };

/** One outbound call: fixed timeout, never a redirect, never cached; failures become bare codes. */
async function call(f: FetchLike, url: string, init: RequestInit, timeoutMs: number): Promise<{ ok: true; res: Response } | { ok: false; code: ProviderCode }> {
  let res: Response;
  try {
    res = await f(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    return { ok: false, code: (e as { name?: string })?.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "PROVIDER_ERROR" };
  }
  if (res.ok) return { ok: true, res };
  await res.body?.cancel().catch(() => undefined);
  return { ok: false, code: res.status === 401 || res.status === 403 ? "PROVIDER_AUTH_FAILED" : res.status === 429 ? "PROVIDER_RATE_LIMITED" : res.status === 408 || res.status === 504 ? "PROVIDER_TIMEOUT" : "PROVIDER_ERROR" };
}

/** The body as bytes, refusing more than `max`. */
async function readBytes(res: Response, max = PROVIDER_MAX_BYTES): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    let r: ReadableStreamReadResult<Uint8Array>;
    try {
      r = await reader.read();
    } catch {
      return null;
    }
    if (r.done) break;
    n += r.value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(r.value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.byteLength;
  }
  return all;
}

const asJson = (bytes: Uint8Array | null): unknown => {
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};

export const GEMINI_PROMPT = [
  "You are the OCR engine of a design editor. Find every line of REAL, readable text in this image.",
  'Answer ONLY with JSON: {"blocks":[{"text":string,"box_2d":[ymin,xmin,ymax,xmax],"colorHex":"#rrggbb","fontWeight":"normal"|"bold","align":"left"|"center"|"right"}]}.',
  "box_2d holds integers 0-1000 relative to the image height (y) and width (x) and tightly encloses the letters of one visual line.",
  "Include ONLY text made of letters or digits (headlines, words, numbers, dates), including light text on dark backgrounds.",
  "NEVER include icons, illustrations, birds or doves, hands or handshakes, people, logos or emblems without letters, decorative borders, frames, ornaments, dividers, patterns or background shapes.",
  "Do not guess text that is not clearly legible. colorHex is the fill colour of the letters.",
  'If there is no readable text, answer {"blocks":[]}.',
].join("\n");

/** Gemini answer text → pixel-space blocks (box_2d is [ymin, xmin, ymax, xmax] in 0..1000). */
export function parseGeminiBlocks(text: string, imgW: number, imgH: number): OcrBlock[] | null {
  const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return null;
  }
  const list = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { blocks?: unknown }).blocks) ? (v as { blocks: unknown[] }).blocks : null;
  if (!list) return null;
  const raw = list.map((b) => {
    const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const box = Array.isArray(o.box_2d) && o.box_2d.length === 4 && o.box_2d.every((n) => typeof n === "number" && Number.isFinite(n)) ? (o.box_2d as number[]) : null;
    if (!box) return null;
    const [y0, x0, y1, x1] = box.map((n) => Math.max(0, Math.min(1000, n)) / 1000);
    return {
      text: o.text,
      x: Math.min(x0, x1) * imgW,
      y: Math.min(y0, y1) * imgH,
      w: Math.abs(x1 - x0) * imgW,
      h: Math.abs(y1 - y0) * imgH,
      color: o.colorHex,
      bold: o.fontWeight === "bold" ? true : o.fontWeight === "normal" ? false : undefined,
      align: o.align,
      confidence: 95,
    };
  });
  return sanitizeOcrBlocks(raw, imgW, imgH);
}

/** Gemini Vision text extraction, trying each configured model in turn (404 / 429 / 5xx → next model). */
export async function runGeminiGrabText(imageDataUrl: string, imgW: number, imgH: number, deps: Deps = {}): Promise<Provider<OcrBlock[]>> {
  const env = deps.env ?? process.env;
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return { ok: false, code: "PROVIDER_NOT_CONFIGURED" };
  const m = DATA_URL.exec(imageDataUrl);
  if (!m) return { ok: false, code: "INVALID_OUTPUT" };
  const f = deps.fetch ?? (fetch as FetchLike);
  let last: ProviderCode = "PROVIDER_ERROR";
  for (const model of geminiModels(env)) {
    const r = await call(
      f,
      `${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: GEMINI_PROMPT }, { inlineData: { mimeType: `image/${m[1]}`, data: m[2] } }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      },
      GEMINI_TIMEOUT_MS,
    );
    if (!r.ok) {
      if (r.code === "PROVIDER_AUTH_FAILED") return r; // the key is wrong for every model
      last = r.code;
      continue;
    }
    const json = asJson(await readBytes(r.res, 2 * 1024 * 1024)) as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] } | null;
    const text = json?.candidates?.[0]?.content?.parts?.map((p) => (typeof p?.text === "string" ? p.text : "")).join("") ?? "";
    const blocks = text ? parseGeminiBlocks(text, imgW, imgH) : null;
    if (!blocks) {
      last = "INVALID_OUTPUT";
      continue;
    }
    return { ok: true, value: blocks, provider: "gemini" };
  }
  return { ok: false, code: last };
}

/** OCR.space Engine 2 backup (optional: needs OCR_SPACE_API_KEY). */
export async function runOcrSpaceBackup(imageDataUrl: string, imgW: number, imgH: number, deps: Deps = {}): Promise<Provider<OcrBlock[]>> {
  const env = deps.env ?? process.env;
  const key = env.OCR_SPACE_API_KEY?.trim();
  if (!key) return { ok: false, code: "PROVIDER_NOT_CONFIGURED" };
  const f = deps.fetch ?? (fetch as FetchLike);
  const form = new URLSearchParams({ base64Image: imageDataUrl, OCREngine: "2", isOverlayRequired: "true", scale: "true" });
  const r = await call(f, OCR_SPACE_ENDPOINT, { method: "POST", headers: { apikey: key, "content-type": "application/x-www-form-urlencoded" }, body: form.toString() }, OCR_SPACE_TIMEOUT_MS);
  if (!r.ok) return r;
  const json = asJson(await readBytes(r.res, 2 * 1024 * 1024)) as { IsErroredOnProcessing?: unknown; ParsedResults?: { TextOverlay?: { Lines?: unknown[] } }[] } | null;
  if (!json || json.IsErroredOnProcessing === true || !Array.isArray(json.ParsedResults)) return { ok: false, code: json ? "PROVIDER_ERROR" : "INVALID_OUTPUT" };
  const raw = (json.ParsedResults[0]?.TextOverlay?.Lines ?? []).map((l) => {
    const line = (l && typeof l === "object" ? l : {}) as { LineText?: unknown; Words?: { Left?: number; Top?: number; Width?: number; Height?: number }[] };
    const words = Array.isArray(line.Words) ? line.Words.filter((w) => [w?.Left, w?.Top, w?.Width, w?.Height].every((n) => typeof n === "number" && Number.isFinite(n))) : [];
    if (!words.length) return null;
    const x0 = Math.min(...words.map((w) => w.Left!));
    const y0 = Math.min(...words.map((w) => w.Top!));
    const x1 = Math.max(...words.map((w) => w.Left! + w.Width!));
    const y1 = Math.max(...words.map((w) => w.Top! + w.Height!));
    return { text: line.LineText, x: x0, y: y0, w: x1 - x0, h: y1 - y0, confidence: 80 };
  });
  return { ok: true, value: sanitizeOcrBlocks(raw, imgW, imgH), provider: "ocrspace" };
}

/** Cloudflare FLUX size: the requested aspect, longest side ≤ 1024, each side a multiple of 16 in 256..1024. */
export function cloudflareDims(width: number, height: number): { width: number; height: number } {
  const w0 = Math.max(1, width);
  const h0 = Math.max(1, height);
  const k = 1024 / Math.max(w0, h0);
  const fit = (v: number) => Math.max(256, Math.min(1024, Math.round((v * k) / 16) * 16));
  return { width: fit(w0), height: fit(h0) };
}

const toDataUrl = (bytes: Uint8Array, mime: string) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

/** Decode a provider image (raw bytes or base64) and accept PNG / JPEG / WebP only. */
export function providerImage(v: Uint8Array | string | null | undefined): { dataUrl: string; mime: string; bytes: Uint8Array } | null {
  if (!v) return null;
  let bytes: Uint8Array;
  if (typeof v === "string") {
    const b64 = v.startsWith("data:") ? (v.split(",")[1] ?? "") : v;
    if (!/^[A-Za-z0-9+/\s]+={0,2}$/.test(b64)) return null;
    bytes = new Uint8Array(Buffer.from(b64, "base64"));
  } else bytes = v;
  const mime = sniffImageMime(bytes);
  if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") return null;
  return { dataUrl: toDataUrl(bytes, mime), mime, bytes };
}

/** Background generation on Cloudflare Workers AI (FLUX.2 takes multipart form data; FLUX.1 JSON). */
export async function runCloudflareGenerateBg(prompt: string, width: number, height: number, deps: Deps = {}): Promise<Provider<{ image: string; width: number; height: number }>> {
  const env = deps.env ?? process.env;
  const account = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const token = env.CLOUDFLARE_API_TOKEN?.trim();
  if (!CF_ACCOUNT.test(account) || !token) return { ok: false, code: "PROVIDER_NOT_CONFIGURED" };
  const model = cloudflareModel(env);
  const dims = cloudflareDims(width, height);
  const text = cleanPrompt(prompt).slice(0, IMAGE_AI_PROMPT_MAX);
  if (!text) return { ok: false, code: "PROVIDER_ERROR" };
  const multipart = /flux-2/.test(model);
  let body: BodyInit;
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (multipart) {
    const form = new FormData();
    form.append("prompt", text);
    form.append("width", String(dims.width));
    form.append("height", String(dims.height));
    body = form;
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify({ prompt: text, width: dims.width, height: dims.height, steps: 4 });
  }
  const r = await call(deps.fetch ?? (fetch as FetchLike), `${CLOUDFLARE_ENDPOINT}/${account}/ai/run/${model}`, { method: "POST", headers, body }, CLOUDFLARE_TIMEOUT_MS);
  if (!r.ok) return r;
  const bytes = await readBytes(r.res, 16 * 1024 * 1024);
  if (!bytes) return { ok: false, code: "INVALID_OUTPUT" };
  let img = providerImage(bytes);
  if (!img) {
    const j = asJson(bytes) as { result?: { image?: unknown }; image?: unknown } | null;
    const b64 = j?.result?.image ?? j?.image;
    img = typeof b64 === "string" ? providerImage(b64) : null;
  }
  if (!img) return { ok: false, code: "INVALID_OUTPUT" };
  const size = imageSize(img.bytes);
  if (!size) return { ok: false, code: "INVALID_OUTPUT" };
  return { ok: true, value: { image: img.dataUrl, ...size }, provider: "cloudflare" };
}

export const MODAL_ROUTES: Record<"remove-bg" | "inpaint" | "upscale" | "grab-cutout", string> = { "remove-bg": "/remove-bg", inpaint: "/inpaint", upscale: "/upscale", "grab-cutout": "/grab-cutout" };
const PNG = (b: Uint8Array) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

/** Optional Modal GPU call; every image it returns must be a PNG (magic bytes checked). */
export async function runModalGpuAction(
  action: keyof typeof MODAL_ROUTES,
  payload: { image: string; mask?: string; scale?: 2 | 4 },
  deps: Deps = {},
): Promise<Provider<{ image?: string; cutout?: string; background?: string }>> {
  const env = deps.env ?? process.env;
  const base = validateModalEndpoint(env.KANVAS_MODAL_AI_URL, env);
  const key = env.KANVAS_MODAL_AI_KEY?.trim();
  if (!base || !key || key.length < 16) return { ok: false, code: "PROVIDER_NOT_CONFIGURED" };
  const r = await call(deps.fetch ?? (fetch as FetchLike), `${base}${MODAL_ROUTES[action]}`, { method: "POST", headers: { "content-type": "application/json", "x-kanvas-ai-key": key }, body: JSON.stringify(payload) }, MODAL_TIMEOUT_MS);
  if (!r.ok) return r;
  const bytes = await readBytes(r.res);
  if (!bytes) return { ok: false, code: "INVALID_OUTPUT" };
  const png = (v: unknown) => {
    const img = typeof v === "string" || v instanceof Uint8Array ? providerImage(v) : null;
    return img && PNG(img.bytes) ? img.dataUrl : null;
  };
  if (action === "grab-cutout") {
    const j = asJson(bytes) as { cutout?: unknown; background?: unknown } | null;
    const cutout = png(j?.cutout);
    const background = png(j?.background);
    return cutout && background ? { ok: true, value: { cutout, background }, provider: "modal" } : { ok: false, code: "INVALID_OUTPUT" };
  }
  let image = PNG(bytes) ? png(bytes) : null;
  if (!image) image = png((asJson(bytes) as { image?: unknown } | null)?.image);
  return image ? { ok: true, value: { image }, provider: "modal" } : { ok: false, code: "INVALID_OUTPUT" };
}

// ---------------------------------------------------------------- the route

export type AiResult = { status: number; body: string; headers: Record<string, string> };
const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): AiResult => ({ status, body: JSON.stringify(body), headers: { ...HEADERS, ...extra } });
export const aiError = (status: number, code: RequestCode, extra: Record<string, string> = {}) => reply(status, { ok: false, error: code }, extra);
/** A valid request whose provider failed: the browser falls back to its local engine. */
export const providerFailed = (code: ProviderCode) => reply(200, { ok: false, error: code, fallback: true });

export type ImageAiDeps = Deps & { userLimiter?: RateLimiter; generateLimiter?: RateLimiter; ipLimiter?: RateLimiter; inFlight?: InFlightLimiter };

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{8,4096}=*)$/;

/** Cross-site: a browser's Sec-Fetch-Site other than same-origin / none, or an Origin header naming another origin. */
export function notSameOrigin(request: Request): boolean {
  if (crossSite(request.headers)) return true;
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  try {
    if (origin === "null") return true;
    // The host the browser addressed (Vercel / proxies pass it on; `next start` may rewrite request.url's host).
    const o = new URL(origin);
    const hosts = [request.headers.get("x-forwarded-host"), request.headers.get("host"), new URL(request.url).host].filter((h): h is string => !!h).map((h) => h.split(",")[0].trim().toLowerCase());
    return !/^https?:$/.test(o.protocol) || !hosts.includes(o.host.toLowerCase());
  } catch {
    return true;
  }
}

/** GET /api/image-ai: which providers are configured, as booleans only. */
export function handleImageAiStatus(request: Request, deps: ImageAiDeps = {}): AiResult {
  try {
    if (request.method !== "GET") return aiError(405, "METHOD_NOT_ALLOWED", { allow: "GET, POST" });
    if (notSameOrigin(request)) return aiError(403, "CROSS_SITE");
    const burst = (deps.ipLimiter ?? ipLimiter).check(clientKey(request.headers));
    if (!burst.ok) return aiError(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    return reply(200, { configured: imageAiConfigured(deps.env ?? process.env) });
  } catch {
    return aiError(500, "INTERNAL");
  }
}

// Batch 33: the admin activity log entry of one cloud AI run (action, engine and provider names only, never image data or prompt).
const AI_AUDIT: Record<ImageAiAction, [AuditAction, string]> = {
  "grab-text-ocr": ["ai_grab_text", "Grab Text"],
  "generate-bg": ["ai_bg_generate", "BG Generate"],
  "remove-bg": ["ai_remove_bg", "BG Remover"],
  inpaint: ["ai_inpaint", "Magic Eraser"],
  upscale: ["ai_upscale", "Upscaler"],
  "grab-cutout": ["ai_grab_cutout", "Magic Grab"],
};
const PROVIDER_NAME: Record<string, string> = { gemini: "Gemini", ocrspace: "OCR.space", cloudflare: "Cloudflare", modal: "Modal GPU" };

function auditAi(email: string, name: unknown, action: ImageAiAction, r: { ok: true; provider: string } | { ok: false; code: string }) {
  const [tag, label] = AI_AUDIT[action];
  const who = { actorEmail: email, actorName: typeof name === "string" ? name : "", category: "ai" as const, action: tag };
  if (r.ok) recordAuditEvent({ ...who, summary: `Used ${label} (Cloud AI · ${PROVIDER_NAME[r.provider] ?? r.provider})`, meta: { engine: "cloud", provider: PROVIDER_NAME[r.provider] ?? r.provider } });
  else recordAuditEvent({ ...who, status: "error", summary: `${label}: cloud AI unavailable, the in-browser engine was used`, meta: { engine: "local-fallback", code: r.code } });
}

/** POST /api/image-ai. Gate order: method, site, burst, type, token, size, JSON, input, in-flight, identity, quota, provider. */
export async function handleImageAiRequest(request: Request, deps: ImageAiDeps = {}): Promise<AiResult> {
  try {
    if (request.method !== "POST") return aiError(405, "METHOD_NOT_ALLOWED", { allow: "GET, POST" });
    if (notSameOrigin(request)) return aiError(403, "CROSS_SITE");
    const burst = (deps.ipLimiter ?? ipLimiter).check(clientKey(request.headers));
    if (!burst.ok) return aiError(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return aiError(415, "UNSUPPORTED_MEDIA_TYPE");
    const m = BEARER.exec(request.headers.get("authorization") ?? "");
    if (!m) return aiError(401, "UNAUTHENTICATED", { "www-authenticate": "Bearer" });
    const text = await readCapped(request, IMAGE_AI_MAX_BYTES);
    if (text === null) return aiError(413, "PAYLOAD_TOO_LARGE");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return aiError(400, "INVALID_JSON");
    }
    const input = validateImageAiRequest(body);
    if (!input.ok) return aiError(400, input.code);

    const release = (deps.inFlight ?? aiInFlight).acquire();
    if (!release) return aiError(503, "BUSY", { "retry-after": "2" });
    try {
      const f = deps.fetch ?? (fetch as FetchLike);
      const env = deps.env ?? process.env;
      const who = await googleJson(f, USERINFO_URL, m[1], USERINFO_TIMEOUT_MS);
      if (who.status === 401 || who.status === 403) return aiError(401, "UNAUTHENTICATED", { "www-authenticate": "Bearer" });
      if (!who.json) return aiError(502, "UPSTREAM_ERROR");
      const id = isAllowedWorkspaceIdentity({ email: who.json.email, emailVerified: who.json.email_verified, hd: who.json.hd, driveEmail: who.json.email });
      if (!id.ok) return aiError(403, "NOT_WORKSPACE");
      const quota = (deps.userLimiter ?? userLimiter).check(`ai:${id.email}`);
      if (!quota.ok) return aiError(429, "RATE_LIMITED", { "retry-after": String(quota.retryAfter) });
      const v = input.value;
      if (v.action === "generate-bg") {
        const g = (deps.generateLimiter ?? generateLimiter).check(`gen:${id.email}`);
        if (!g.ok) return aiError(429, "RATE_LIMITED", { "retry-after": String(g.retryAfter) });
        const r = await runCloudflareGenerateBg(v.prompt, v.width, v.height, { fetch: f, env });
        auditAi(id.email, who.json.name, v.action, r);
        return r.ok ? reply(200, { ok: true, engine: "cloud", provider: r.provider, ...r.value }) : providerFailed(r.code);
      }
      if (v.action === "grab-text-ocr") {
        const g = await runGeminiGrabText(v.image.dataUrl, v.image.width, v.image.height, { fetch: f, env });
        if (g.ok) auditAi(id.email, who.json.name, v.action, g);
        if (g.ok) return reply(200, { ok: true, engine: "cloud", provider: g.provider, width: v.image.width, height: v.image.height, blocks: g.value });
        const o = await runOcrSpaceBackup(v.image.dataUrl, v.image.width, v.image.height, { fetch: f, env });
        auditAi(id.email, who.json.name, v.action, o.ok ? o : { ok: false, code: g.code === "PROVIDER_NOT_CONFIGURED" ? o.code : g.code });
        if (o.ok) return reply(200, { ok: true, engine: "cloud", provider: o.provider, width: v.image.width, height: v.image.height, blocks: o.value, fallbackReason: g.code });
        return providerFailed(g.code === "PROVIDER_NOT_CONFIGURED" ? o.code : g.code);
      }
      const payload = v.action === "inpaint" ? { image: v.image.dataUrl, mask: v.mask.dataUrl } : v.action === "upscale" ? { image: v.image.dataUrl, scale: v.scale } : { image: v.image.dataUrl };
      const r = await runModalGpuAction(v.action, payload, { fetch: f, env });
      auditAi(id.email, who.json.name, v.action, r);
      return r.ok
 ? reply(200, { ok: true, engine: "cloud", provider: r.provider, ...r.value }) : providerFailed(r.code);
    } finally {
      release();
    }
  } catch {
    return aiError(500, "INTERNAL");
  }
}
