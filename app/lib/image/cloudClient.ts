import { aiToken } from "./aiToken";

/**
 * Batch 30: browser side of the hybrid cloud AI router. Loaded lazily (Image Studio chunks and dynamic imports
 * only, never the startup bundle). Every tool runs Cloud Primary → Local Batch 28/29 Fallback and reports which
 * engine really ran (`Cloud AI · Gemini`, `Cloud AI · Cloudflare`, `Cloud AI · Modal GPU` or `Local mode`), so the
 * studio badge is honest. Nothing here throws to the caller: a missing token, an unconfigured provider, a rate limit,
 * a timeout or a server error all mean "use the local engine". The access token goes only in the Authorization
 * header of a same-origin POST; keys never reach the browser (GET /api/image-ai answers booleans only).
 */

export type AiStatus = { gemini: boolean; cloudflare: boolean; modal: boolean; ocrSpace: boolean };
export type EngineInfo = { engine: "cloud" | "local"; providerLabel: string; fallbackReason?: string };
export type AiAction = "grab-text-ocr" | "remove-bg" | "inpaint" | "upscale" | "grab-cutout" | "generate-bg";

export const AI_STATUS_TTL_MS = 60_000;
export const AI_REQUEST_TIMEOUT_MS = 45_000;
export const OFFLINE: AiStatus = { gemini: false, cloudflare: false, modal: false, ocrSpace: false };
export const PROVIDER_LABELS: Record<string, string> = {
  gemini: "Cloud AI · Gemini",
  ocrspace: "Cloud AI · OCR.space",
  cloudflare: "Cloud AI · Cloudflare",
  modal: "Cloud AI · Modal GPU",
};
export const LOCAL: EngineInfo = { engine: "local", providerLabel: "Local mode" };
export const cloudInfo = (provider: string): EngineInfo => ({ engine: "cloud", providerLabel: PROVIDER_LABELS[provider] ?? "Cloud AI" });
export const localInfo = (fallbackReason?: string): EngineInfo => (fallbackReason ? { ...LOCAL, fallbackReason } : LOCAL);

// ---------------------------------------------------------------- status (cached 60 s, never throws)

let cached: { at: number; value: AiStatus } | null = null;
let inflight: Promise<AiStatus> | null = null;

export function resetAiStatus() {
  cached = null;
  inflight = null;
}

export function getAiStatus(now = Date.now()): Promise<AiStatus> {
  if (typeof window === "undefined" || typeof fetch !== "function") return Promise.resolve(OFFLINE);
  if (cached && now - cached.at < AI_STATUS_TTL_MS) return Promise.resolve(cached.value);
  if (inflight) return inflight;
  inflight = (async () => {
    let value = OFFLINE;
    try {
      const res = await fetch("/api/image-ai", { method: "GET", cache: "no-store", credentials: "same-origin", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(5_000) });
      const body = (await res.json().catch(() => null)) as { configured?: Record<string, unknown> } | null;
      const c = res.ok ? body?.configured : null;
      if (c && typeof c === "object") value = { gemini: c.gemini === true, cloudflare: c.cloudflare === true, modal: c.modal === true, ocrSpace: c.ocrSpace === true };
    } catch {
      value = OFFLINE;
    }
    cached = { at: Date.now(), value };
    inflight = null;
    return value;
  })();
  return inflight;
}

// ---------------------------------------------------------------- POST

export type CloudReply<T> = { ok: true; data: T; provider: string } | { ok: false; reason: string };

/** One POST /api/image-ai. Never throws (except an AbortError when `signal` aborts). */
export async function postImageAi<T extends Record<string, unknown>>(body: Record<string, unknown>, signal?: AbortSignal): Promise<CloudReply<T>> {
  const token = aiToken();
  if (!token) return { ok: false, reason: "UNAUTHENTICATED" };
  let res: Response;
  try {
    const timeout = AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS);
    res = await fetch("/api/image-ai", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    return { ok: false, reason: (e as { name?: string })?.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "NETWORK" };
  }
  const json = (await res.json().catch(() => null)) as (Record<string, unknown> & { ok?: unknown; error?: unknown; provider?: unknown }) | null;
  if (!json || json.ok !== true) return { ok: false, reason: typeof json?.error === "string" ? json.error : `HTTP_${res.status}` };
  return { ok: true, data: json as T, provider: typeof json.provider === "string" ? json.provider : "cloud" };
}

// ---------------------------------------------------------------- engine reporting (the studio badge)

const engines = new Map<string, EngineInfo>();
const listeners = new Set<() => void>();

export function reportEngine(action: AiAction, info: EngineInfo) {
  engines.set(action, info);
  listeners.forEach((l) => l());
}
export const lastEngine = (action: AiAction): EngineInfo | null => engines.get(action) ?? null;
export function subscribeEngines(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Cloud Primary → Local Fallback. `cloud` returns null when its provider isn't configured (no request is made).
 * Returns the value with the engine that produced it; the engine is also reported for the studio badge.
 */
export async function withCloud<T>(action: AiAction, cloud: () => Promise<CloudReply<T> | null>, local: () => Promise<T>, signal?: AbortSignal): Promise<{ value: T } & EngineInfo> {
  let reason: string | undefined;
  try {
    const r = await cloud();
    if (r?.ok) {
      const info = cloudInfo(r.provider);
      reportEngine(action, info);
      return { value: r.data, ...info };
    }
    reason = r ? r.reason : undefined;
  } catch (e) {
    if (signal?.aborted) throw e;
    reason = "CLIENT_ERROR";
  }
  const value = await local();
  const info = localInfo(reason);
  reportEngine(action, info);
  return { value, ...info };
}

// ---------------------------------------------------------------- per-provider helpers

export interface CloudOcrBlock {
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

/** Gemini Vision (→ OCR.space) text blocks for an uploaded image, or null when neither is configured. */
export async function cloudGrabText(image: string, signal?: AbortSignal): Promise<CloudReply<{ blocks: CloudOcrBlock[]; width: number; height: number }> | null> {
  const s = await getAiStatus();
  if (!s.gemini && !s.ocrSpace) return null;
  const r = await postImageAi<{ blocks?: unknown; width?: unknown; height?: unknown }>({ action: "grab-text-ocr", image }, signal);
  if (!r.ok) return r;
  const blocks = Array.isArray(r.data.blocks) ? (r.data.blocks as CloudOcrBlock[]) : null;
  const width = Number(r.data.width);
  const height = Number(r.data.height);
  if (!blocks || !(width > 0) || !(height > 0)) return { ok: false, reason: "INVALID_OUTPUT" };
  return { ok: true, provider: r.provider, data: { blocks, width, height } };
}

/** Cloudflare Workers AI background, or an honest reason. */
export async function cloudGenerateBg(prompt: string, width: number, height: number, signal?: AbortSignal): Promise<CloudReply<{ image: string; width: number; height: number }>> {
  const s = await getAiStatus();
  if (!s.cloudflare) return { ok: false, reason: "PROVIDER_NOT_CONFIGURED" };
  const r = await postImageAi<{ image?: unknown; width?: unknown; height?: unknown }>({ action: "generate-bg", prompt, width: Math.round(width), height: Math.round(height) }, signal);
  if (!r.ok) return r;
  if (typeof r.data.image !== "string" || !/^data:image\/(png|jpeg|webp);base64,/.test(r.data.image)) return { ok: false, reason: "INVALID_OUTPUT" };
  return { ok: true, provider: r.provider, data: { image: r.data.image, width: Number(r.data.width), height: Number(r.data.height) } };
}

/** Optional Modal GPU action (PNG answers only), or null when Modal isn't configured (no request at all). */
export async function cloudModal(
  action: "remove-bg" | "inpaint" | "upscale" | "grab-cutout",
  payload: { image: string; mask?: string; scale?: 2 | 4 },
  signal?: AbortSignal,
): Promise<CloudReply<{ image?: string; cutout?: string; background?: string }> | null> {
  const s = await getAiStatus();
  if (!s.modal) return null;
  const r = await postImageAi<{ image?: unknown; cutout?: unknown; background?: unknown }>({ action, ...payload }, signal);
  if (!r.ok) return r;
  const png = (v: unknown) => (typeof v === "string" && v.startsWith("data:image/png;base64,") ? v : undefined);
  const data = { image: png(r.data.image), cutout: png(r.data.cutout), background: png(r.data.background) };
  if (action === "grab-cutout" ? !data.cutout : !data.image) return { ok: false, reason: "INVALID_OUTPUT" };
  return { ok: true, provider: r.provider, data };
}

/** Largest upload the client sends (the server refuses bodies over 6 MB). */
export const MAX_UPLOAD_CHARS = 5_500_000;
