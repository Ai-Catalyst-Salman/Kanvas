import type { MediaCredit } from "./schema";
import { toCompactDataUrl, type StockStatus } from "./stock";

/**
 * Batch 6P: browser half of the Pixabay integration. Talks only to our own
 * routes (/api/stock/pixabay, /api/stock/proxy): the API key never reaches the
 * client. Searches run on panel interaction only (shelves load when they come
 * near the viewport), are cancellable and cached per session; inserts go
 * through the proxy and are embedded as data URLs (no hotlinks, no CORS taint).
 */

export const PIXABAY_SEARCH = "/api/stock/pixabay";
export const PIXABAY_PROXY = "/api/stock/proxy";
export const PIXABAY_HOME = "https://pixabay.com/";

export type PixabayImageType = "all" | "photo" | "illustration" | "vector";
export type PixabayOrientation = "all" | "horizontal" | "vertical";

export interface PixabayParams {
  q?: string;
  image_type?: PixabayImageType;
  orientation?: PixabayOrientation;
  category?: string;
  colors?: string;
  editors_choice?: boolean;
  order?: "popular" | "latest";
  page?: number;
  per_page?: number;
}

export interface PixabayHit {
  id: number;
  pageURL: string;
  type: string;
  tags: string;
  previewURL: string;
  webformatURL: string;
  largeImageURL: string;
  width: number;
  height: number;
  user: string;
  userProfileURL: string;
}

export interface PixabayResult {
  configured: boolean;
  status: StockStatus;
  hits: PixabayHit[];
  totalHits: number;
  hasMore: boolean;
}

export interface PixabayShelf {
  id: string;
  label: string;
  params: PixabayParams;
}

const T = { image_type: "illustration" as const, colors: "transparent" };
const V = { image_type: "vector" as const, colors: "transparent" };

/** Elements › Graphics: transparent illustrations, then clean vectors. */
export const GRAPHIC_SHELVES: PixabayShelf[] = [
  { id: "px-trending", label: "Trending Illustrations", params: { ...T, q: "", editors_choice: true } },
  { id: "px-watercolor", label: "Watercolor & Floral", params: { ...T, q: "watercolor flowers" } },
  { id: "px-wedding", label: "Wedding & Luxury Events", params: { ...T, q: "wedding gold" } },
  { id: "px-abstract", label: "Abstract & Brushstrokes", params: { ...T, q: "abstract brush" } },
  { id: "px-stickers", label: "Stickers & Badges", params: { ...T, q: "sticker badge" } },
  { id: "px-business", label: "Business & Marketing", params: { ...T, q: "business marketing" } },
  { id: "px-ornaments", label: "Ornaments & Frames", params: { ...V, q: "ornament frame" } },
  { id: "px-doodles", label: "Doodles & Hand-drawn", params: { ...V, q: "doodle hand drawn" } },
  { id: "px-icons", label: "Icons & Badges", params: { ...V, q: "icon badge" } },
];

const P = { image_type: "photo" as const };
/** Elements › Photos themed carousels. */
export const PHOTO_SHELVES: PixabayShelf[] = [
  { id: "pp-trending", label: "Trending", params: { ...P, q: "", editors_choice: true } },
  { id: "pp-backgrounds", label: "Backgrounds", params: { ...P, category: "backgrounds" } },
  { id: "pp-events", label: "Events & Celebrations", params: { ...P, q: "celebration party" } },
  { id: "pp-nature", label: "Nature", params: { ...P, category: "nature" } },
  { id: "pp-business", label: "Business", params: { ...P, category: "business" } },
  { id: "pp-textures", label: "Textures", params: { ...P, q: "texture" } },
  { id: "pp-minimal", label: "Minimal", params: { ...P, q: "minimal" } },
];

/** Pixabay's colour filter names for the Elements colour swatches (nearest hue). */
export function pixabayColorFor(hex: string | null | undefined): string | undefined {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return undefined;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 0.08) return l > 0.85 ? "white" : l < 0.18 ? "black" : "gray";
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) return l < 0.35 ? "brown" : "red";
  if (h < 40) return l < 0.4 ? "brown" : "orange";
  if (h < 65) return "yellow";
  if (h < 160) return "green";
  if (h < 195) return "turquoise";
  if (h < 255) return "blue";
  if (h < 290) return "lilac";
  return "pink";
}

export function pixabayQueryString(p: PixabayParams): string {
  const sp = new URLSearchParams();
  sp.set("q", (p.q ?? "").trim().slice(0, 100));
  sp.set("image_type", p.image_type ?? "all");
  if (p.orientation && p.orientation !== "all") sp.set("orientation", p.orientation);
  if (p.category) sp.set("category", p.category);
  if (p.colors) sp.set("colors", p.colors);
  if (p.editors_choice) sp.set("editors_choice", "true");
  if (p.order && p.order !== "popular") sp.set("order", p.order);
  sp.set("page", String(p.page ?? 1));
  sp.set("per_page", String(p.per_page ?? 24));
  return sp.toString();
}

const resultCache = new Map<string, PixabayResult>();
const RESULT_CACHE_MAX = 120;
let rateLimitedUntil = 0;
/** Null until the first answer: whether the server has a Pixabay key. */
let configuredKnown: boolean | null = null;

export const pixabayConfigured = () => configuredKnown;

/** Test hook. */
export function resetPixabayClient() {
  resultCache.clear();
  rateLimitedUntil = 0;
  configuredKnown = null;
  probing = null;
}

/** A user-initiated retry lifts the cooldown (one request, never a loop). */
export function clearPixabayCooldown() {
  rateLimitedUntil = 0;
}

const empty = (status: StockStatus, configured = configuredKnown ?? true): PixabayResult => ({ configured, status, hits: [], totalHits: 0, hasMore: false });

/** Search through our server route. Caller aborts reject with the caller's reason. */
export async function searchPixabay(params: PixabayParams, signal?: AbortSignal): Promise<PixabayResult> {
  signal?.throwIfAborted();
  if (configuredKnown === false) return empty("ok", false);
  const qs = pixabayQueryString(params);
  const hit = resultCache.get(qs);
  if (hit) return hit;
  if (Date.now() < rateLimitedUntil) return empty("rate-limited");
  if (typeof navigator !== "undefined" && navigator.onLine === false) return empty("offline");
  try {
    const timeout = AbortSignal.timeout(12_000);
    const res = await fetch(`${PIXABAY_SEARCH}?${qs}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, credentials: "same-origin" });
    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { retryAfter?: number };
      rateLimitedUntil = Date.now() + Math.min(3600, Math.max(10, Number(body.retryAfter) || 60)) * 1000;
      return empty("rate-limited");
    }
    if (!res.ok) return empty("error");
    const body = (await res.json()) as { configured?: boolean; hits?: PixabayHit[]; totalHits?: number };
    configuredKnown = body.configured !== false;
    if (!configuredKnown) return empty("ok", false);
    const hits = Array.isArray(body.hits) ? body.hits.filter((h) => h && typeof h.id === "number" && typeof h.webformatURL === "string") : [];
    const page = params.page ?? 1;
    const per = params.per_page ?? 24;
    const out: PixabayResult = { configured: true, status: "ok", hits, totalHits: Number(body.totalHits) || 0, hasMore: hits.length >= per && page * per < Math.min(500, Number(body.totalHits) || 0) && page < 25 };
    if (resultCache.size >= RESULT_CACHE_MAX) resultCache.delete(resultCache.keys().next().value!);
    resultCache.set(qs, out);
    return out;
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    return empty(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "error");
  }
}

/** Same-origin proxy URL for an allowlisted Pixabay image. */
export const proxied = (url: string) => `${PIXABAY_PROXY}?${new URLSearchParams({ url })}`;

/** True for a URL the proxy accepts (mirrors the server allowlist). */
export function isPixabayUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "pixabay.com" || u.hostname === "cdn.pixabay.com");
  } catch {
    return false;
  }
}

export const hitTitle = (h: PixabayHit) => {
  const t = h.tags.split(",")[0]?.trim() ?? "";
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : `Pixabay ${h.type || "image"}`;
};

export function hitCredit(h: PixabayHit): MediaCredit {
  return { provider: "pixabay", title: hitTitle(h).slice(0, 300), creator: h.user.slice(0, 200), license: "Pixabay Content License", licenseUrl: "https://pixabay.com/service/license-summary/", sourceUrl: h.pageURL || undefined };
}

/**
 * Materialize a hit for the canvas: bytes via the proxy, downscaled and embedded
 * (PNG keeps transparency for illustrations / vectors, JPEG for photos).
 */
export async function resolvePixabayHit(h: PixabayHit, opts: { alpha: boolean; signal?: AbortSignal }): Promise<{ src: string; width: number; height: number }> {
  return resolvePixabayUrls([h.largeImageURL, h.webformatURL], opts);
}

/**
 * Batch 8: the full-resolution rendition (largeImageURL first, then webformatURL) through the
 * proxy. Used by click-to-add and by drag & drop, so a dropped image is never the 340 px tile.
 */
export async function resolvePixabayUrls(urls: readonly (string | undefined)[], opts: { alpha: boolean; signal?: AbortSignal }): Promise<{ src: string; width: number; height: number }> {
  for (const url of urls) {
    if (!url || !isPixabayUrl(url)) continue;
    try {
      const res = await fetch(proxied(url), { signal: opts.signal, credentials: "same-origin" });
      if (!res.ok) continue;
      const type = res.headers.get("content-type") ?? "";
      if (!type.startsWith("image/")) continue;
      return await toCompactDataUrl(await res.blob(), { alpha: opts.alpha });
    } catch (e) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? e;
    }
  }
  throw new Error("This image could not be downloaded. Try another one.");
}

// ---------------------------------------------------------------- Iconify 3D / full-colour designer shelves

export interface IconShelf {
  id: string;
  label: string;
  prefixes: string[];
  /** Whether the set is single-colour (currentColor → one tint swatch) rather than multi-colour. */
  mono?: boolean;
  ids: string[];
}

const ids = (prefix: string, names: string) => names.split(",").map((n) => `${prefix}:${n.trim()}`);

export const ICON_SHELVES: IconShelf[] = [
  {
    id: "ic-3d",
    label: "3D Glossy Graphics",
    prefixes: ["fluent-emoji", "noto"],
    ids: [
      ...ids("fluent-emoji", "sparkles,red-heart,glowing-star,fire,rocket,party-popper,confetti-ball,birthday-cake,wrapped-gift,trophy,crown,rainbow,sun,balloon,camera,light-bulb,money-bag,gem-stone,ring,bouquet,rose,cherry-blossom,sunflower,four-leaf-clover,butterfly,hundred-points,thumbs-up,star-struck"),
      ...ids("noto", "sparkling-heart,hibiscus,tulip,unicorn,globe-showing-americas,artist-palette,musical-notes,high-voltage,megaphone,bell,calendar,books"),
    ],
  },
  {
    id: "ic-colour",
    label: "Full-Colour Stickers & Illustrations",
    prefixes: ["fluent-emoji-flat", "streamline-color", "flat-color-icons", "twemoji", "openmoji"],
    ids: [
      ...ids("streamline-color", "party-popper,trophy,heart,star-1,crown,gift,lightbulb,camera-1,megaphone-2,target,diamond-2,coffee-mug,shopping-cart-1,earth-1,flower,music-note-1,graph,pie-chart-flat"),
      ...ids("fluent-emoji-flat", "sparkles,red-heart,party-popper,rocket,trophy,crown,wrapped-gift,sun,rainbow,balloon,light-bulb,gem-stone"),
      ...ids("flat-color-icons", "idea,camera,calendar,like,home,globe,briefcase,music,landscape,approval,shop,gallery,rating,conference-call,bullish,money-transfer"),
      ...ids("twemoji", "sparkles,party-popper,red-heart,rocket,star,crown"),
      ...ids("openmoji", "sparkles,party-popper,red-heart,rocket,star,crown"),
    ],
  },
  {
    id: "ic-duotone",
    label: "Modern Duotone & Brand Icons",
    prefixes: ["solar", "ph", "logos"],
    ids: [
      ...ids("solar", "star-bold-duotone,heart-bold-duotone,gift-bold-duotone,cup-star-bold-duotone,bell-bing-bold-duotone,camera-bold-duotone,lightbulb-bolt-bold-duotone,rocket-2-bold-duotone,crown-bold-duotone,calendar-bold-duotone,palette-bold-duotone,chat-round-like-bold-duotone"),
      ...ids("ph", "star-duotone,heart-duotone,rocket-launch-duotone,lightbulb-duotone,confetti-duotone,camera-duotone,crown-duotone,gift-duotone,sparkle-duotone,trophy-duotone"),
      ...ids("logos", "google-icon,apple,instagram-icon,facebook,youtube-icon,whatsapp-icon,linkedin-icon,spotify-icon,figma,slack-icon,github-icon,tiktok-icon"),
    ],
  },
];

/** All prefixes the designer shelves draw from (used for the "3D & colour" search). */
export const DESIGNER_PREFIXES = [...new Set(ICON_SHELVES.flatMap((s) => s.prefixes))];

let probing: Promise<boolean> | null = null;

/** Ask our server (no upstream call) whether Pixabay is configured; once per session. */
export function probePixabay(): Promise<boolean> {
  if (configuredKnown !== null) return Promise.resolve(configuredKnown);
  probing ??= fetch(`${PIXABAY_SEARCH}?probe=1`, { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : { configured: false }))
    .then((b: { configured?: boolean }) => (configuredKnown = b.configured === true))
    .catch(() => false)
    .finally(() => {
      probing = null;
    });
  return probing;
}
