import { z } from "./zod";
import type { MediaCredit } from "./schema";

/**
 * Free stock media (batch 4D §2).
 *
 * - Photos: Openverse (openly licensed images, no API key, CORS-enabled);
 *   every result carries title / creator / licence for attribution.
 * - Icons: Iconify open-source icon sets (SVG, DOMPurify-sanitized on insert).
 * - Curated: an original, procedurally drawn set of backgrounds and scenes
 *   that is always available, so the panel shows instant results and still
 *   works offline or when a provider rate-limits us.
 *
 * Responses are validated with zod; failures degrade to the curated set
 * with a status the panel explains. Results are cached per query.
 */

export const OPENVERSE_API = "https://api.openverse.org/v1/images/";
export const ICONIFY_API = "https://api.iconify.design";

export type StockStatus = "ok" | "offline" | "rate-limited" | "error";

export interface StockPhoto {
  id: string;
  provider: "openverse" | "curated";
  title: string;
  /** Small preview (tile). */
  thumb: string;
  /** Best available source to insert. */
  full: string;
  width: number;
  height: number;
  credit: MediaCredit;
}

export interface StockIcon {
  /** Iconify id "prefix:name". */
  id: string;
  label: string;
  set: string;
  url: string;
  credit: MediaCredit;
  /**
   * Batch 0: the icon's SVG markup (unsanitized: callers sanitize), fetched with
   * the search in one batched request per icon set. Tiles render it and inserts
   * use it directly, so a result page costs a few requests instead of one per icon.
   */
  svg?: string;
}

export interface StockResult<T> {
  items: T[];
  status: StockStatus;
  hasMore: boolean;
}

// ---------------------------------------------------------------- curated (original, offline)

interface CuratedDef {
  id: string;
  title: string;
  tags: string;
  svg: (w: number, h: number) => string;
}

const W = 1200;
const H = 800;
const enc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const wrap = (body: string, defs = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${body}</svg>`;
const lin = (id: string, a: string, b: string, vertical = true) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

/** Deterministic pseudo-random sequence (same art every time). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const CURATED: CuratedDef[] = [
  {
    id: "sunset-hills",
    title: "Sunset over hills",
    tags: "sunset sun hills landscape nature evening orange warm sky",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="url(#g)"/><circle cx="820" cy="430" r="120" fill="#fde68a"/>` +
          `<path d="M0 560 Q300 420 620 560 T1200 520 V800 H0Z" fill="#9a3412" opacity=".85"/><path d="M0 650 Q360 540 760 660 T1200 640 V800 H0Z" fill="#7c2d12"/>`,
        lin("g", "#f97316", "#fdba74"),
      ),
  },
  {
    id: "mountains-dawn",
    title: "Mountains at dawn",
    tags: "mountains peaks landscape nature travel dawn blue snow outdoor",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="url(#g)"/><path d="M0 620 L260 300 L420 470 L640 220 L900 520 L1060 380 L1200 500 V800 H0Z" fill="#334155"/>` +
          `<path d="M640 220 L700 300 L660 290 L620 320 L590 280Z" fill="#f8fafc"/><path d="M0 700 L320 520 L560 690 L820 560 L1200 720 V800 H0Z" fill="#1e293b"/>`,
        lin("g", "#bfdbfe", "#fce7f3"),
      ),
  },
  {
    id: "ocean-waves",
    title: "Ocean waves",
    tags: "ocean sea waves water beach summer blue travel nature",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="url(#g)"/>` +
          [0, 1, 2, 3, 4]
            .map((i) => `<path d="M0 ${380 + i * 90} Q150 ${340 + i * 90} 300 ${380 + i * 90} T600 ${380 + i * 90} T900 ${380 + i * 90} T1200 ${380 + i * 90} V800 H0Z" fill="#0e7490" opacity="${0.25 + i * 0.15}"/>`)
            .join(""),
        lin("g", "#e0f2fe", "#22d3ee"),
      ),
  },
  {
    id: "forest",
    title: "Pine forest",
    tags: "forest trees pine nature green woods outdoor camping",
    svg: () => {
      const r = rng(7);
      let trees = "";
      for (let i = 0; i < 26; i++) {
        const x = r() * W;
        const h = 180 + r() * 260;
        const base = 640 + r() * 120;
        trees += `<path d="M${x} ${base - h} L${x + h * 0.28} ${base} L${x - h * 0.28} ${base}Z" fill="${i % 2 ? "#166534" : "#14532d"}"/>`;
      }
      return wrap(`<rect width="${W}" height="${H}" fill="url(#g)"/>${trees}<rect y="740" width="${W}" height="60" fill="#052e16"/>`, lin("g", "#dcfce7", "#86efac"));
    },
  },
  {
    id: "city-skyline",
    title: "City skyline at night",
    tags: "city skyline buildings urban night business architecture",
    svg: () => {
      const r = rng(11);
      let b = "";
      let x = 0;
      while (x < W) {
        const w = 60 + r() * 90;
        const h = 180 + r() * 380;
        b += `<rect x="${x}" y="${H - h}" width="${w - 6}" height="${h}" fill="#1e1b4b"/>`;
        for (let wy = H - h + 20; wy < H - 20; wy += 34) for (let wx = x + 12; wx < x + w - 20; wx += 22) if (r() > 0.55) b += `<rect x="${wx}" y="${wy}" width="10" height="14" fill="#fde047" opacity=".85"/>`;
        x += w;
      }
      return wrap(`<rect width="${W}" height="${H}" fill="url(#g)"/><circle cx="980" cy="150" r="56" fill="#f8fafc" opacity=".9"/>${b}`, lin("g", "#312e81", "#7c3aed"));
    },
  },
  {
    id: "abstract-blobs",
    title: "Soft abstract shapes",
    tags: "abstract background shapes blobs pastel modern minimal",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="#fdf4ff"/><circle cx="260" cy="220" r="260" fill="#f0abfc" opacity=".7"/><circle cx="900" cy="620" r="320" fill="#a5b4fc" opacity=".7"/>` +
          `<circle cx="760" cy="180" r="140" fill="#fcd34d" opacity=".75"/><circle cx="420" cy="660" r="120" fill="#5eead4" opacity=".7"/>`,
      ),
  },
  {
    id: "geometric",
    title: "Geometric pattern",
    tags: "geometric pattern triangles abstract background modern business",
    svg: () => {
      const r = rng(3);
      const cols = ["#0f766e", "#14b8a6", "#99f6e4", "#134e4a", "#f59e0b"];
      let t = "";
      for (let y = 0; y < H; y += 100)
        for (let x = 0; x < W; x += 100) t += `<path d="M${x} ${y} L${x + 100} ${y} L${x + (r() > 0.5 ? 100 : 0)} ${y + 100}Z" fill="${cols[Math.floor(r() * cols.length)]}"/><path d="M${x} ${y + 100} L${x + 100} ${y + 100} L${x} ${y}Z" fill="${cols[Math.floor(r() * cols.length)]}" opacity=".8"/>`;
      return wrap(t);
    },
  },
  {
    id: "confetti",
    title: "Party confetti",
    tags: "party confetti celebration birthday event festive colorful",
    svg: () => {
      const r = rng(21);
      const cols = ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#a855f7", "#ec4899"];
      let c = "";
      for (let i = 0; i < 140; i++)
        c += `<rect x="${r() * W}" y="${r() * H}" width="${8 + r() * 14}" height="${4 + r() * 8}" rx="2" fill="${cols[i % cols.length]}" transform="rotate(${Math.round(r() * 180)} ${Math.round(r() * W)} ${Math.round(r() * H)})"/>`;
      return wrap(`<rect width="${W}" height="${H}" fill="#fffbeb"/>${c}`);
    },
  },
  {
    id: "desert-dunes",
    title: "Desert dunes",
    tags: "desert dunes sand travel landscape nature warm sun",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="url(#g)"/><circle cx="300" cy="200" r="80" fill="#fff7ed"/>` +
          `<path d="M0 520 Q380 380 760 520 T1200 470 V800 H0Z" fill="#f59e0b"/><path d="M0 640 Q420 520 820 660 T1200 610 V800 H0Z" fill="#d97706"/>`,
        lin("g", "#fed7aa", "#fef3c7"),
      ),
  },
  {
    id: "night-sky",
    title: "Starry night sky",
    tags: "night sky stars space moon dark galaxy",
    svg: () => {
      const r = rng(5);
      let s = "";
      for (let i = 0; i < 160; i++) s += `<circle cx="${r() * W}" cy="${r() * H * 0.8}" r="${0.8 + r() * 2.2}" fill="#fff" opacity="${0.4 + r() * 0.6}"/>`;
      return wrap(`<rect width="${W}" height="${H}" fill="url(#g)"/>${s}<path d="M0 700 Q600 600 1200 700 V800 H0Z" fill="#020617"/>`, lin("g", "#0f172a", "#1e3a8a"));
    },
  },
  {
    id: "workspace-desk",
    title: "Flat-lay workspace",
    tags: "workspace desk office business laptop work technology coffee",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="#e7e5e4"/><rect x="330" y="200" width="540" height="340" rx="18" fill="#27272a"/><rect x="350" y="220" width="500" height="290" rx="6" fill="#60a5fa"/>` +
          `<rect x="290" y="540" width="620" height="34" rx="12" fill="#3f3f46"/><circle cx="1000" cy="300" r="70" fill="#fafaf9"/><circle cx="1000" cy="300" r="50" fill="#78350f"/>` +
          `<rect x="120" y="420" width="140" height="190" rx="6" fill="#fef3c7" transform="rotate(-8 190 515)"/><rect x="150" y="180" width="18" height="200" rx="9" fill="#f97316" transform="rotate(30 159 280)"/>`,
      ),
  },
  {
    id: "fresh-food",
    title: "Fresh fruit",
    tags: "food fruit healthy fresh kitchen orange lemon cooking",
    svg: () =>
      wrap(
        `<rect width="${W}" height="${H}" fill="#ecfccb"/><circle cx="420" cy="420" r="150" fill="#fb923c"/><circle cx="420" cy="420" r="120" fill="#fdba74"/>` +
          `<ellipse cx="760" cy="360" rx="150" ry="110" fill="#facc15"/><circle cx="620" cy="600" r="90" fill="#dc2626"/><path d="M620 515 q20 -40 50 -40" stroke="#166534" stroke-width="10" fill="none"/>` +
          `<path d="M420 270 q40 -60 100 -50 q-40 50 -100 50z" fill="#16a34a"/>`,
      ),
  },
  {
    id: "gradient-violet",
    title: "Violet gradient",
    tags: "gradient background violet purple colorful smooth minimal",
    svg: () => wrap(`<rect width="${W}" height="${H}" fill="url(#g)"/><rect width="${W}" height="${H}" fill="url(#h)" opacity=".6"/>`, lin("g", "#7c3aed", "#ec4899", false) + lin("h", "#00000000", "#1e1b4b")),
  },
  {
    id: "gradient-mint",
    title: "Mint gradient",
    tags: "gradient background mint green teal fresh minimal",
    svg: () => wrap(`<rect width="${W}" height="${H}" fill="url(#g)"/>`, lin("g", "#a7f3d0", "#0ea5e9", false)),
  },
  {
    id: "paper-dots",
    title: "Dotted paper",
    tags: "texture paper dots pattern background minimal notebook",
    svg: () => {
      let d = "";
      for (let y = 20; y < H; y += 40) for (let x = 20; x < W; x += 40) d += `<circle cx="${x}" cy="${y}" r="2.5" fill="#cbd5e1"/>`;
      return wrap(`<rect width="${W}" height="${H}" fill="#f8fafc"/>${d}`);
    },
  },
  {
    id: "autumn-leaves",
    title: "Autumn leaves",
    tags: "autumn fall leaves nature seasonal orange red pattern",
    svg: () => {
      const r = rng(9);
      const cols = ["#b45309", "#dc2626", "#f59e0b", "#92400e"];
      let l = "";
      for (let i = 0; i < 40; i++) {
        const x = r() * W;
        const y = r() * H;
        const s = 30 + r() * 40;
        l += `<path d="M${x} ${y - s} Q${x + s} ${y} ${x} ${y + s} Q${x - s} ${y} ${x} ${y - s}Z" fill="${cols[i % 4]}" transform="rotate(${Math.round(r() * 360)} ${x} ${y})" opacity=".9"/>`;
      }
      return wrap(`<rect width="${W}" height="${H}" fill="#fff7ed"/>${l}`);
    },
  },
];

const CURATED_CREDIT: MediaCredit = { provider: "curated", title: "", creator: "Kanvas curated", license: "Free to use" };

let curatedCache: StockPhoto[] | null = null;

/** The curated set (original art, generated locally, always available). */
export function curatedPhotos(): StockPhoto[] {
  curatedCache ??= CURATED.map((c) => {
    const src = enc(c.svg(W, H));
    return { id: `curated:${c.id}`, provider: "curated", title: c.title, thumb: src, full: src, width: W, height: H, credit: { ...CURATED_CREDIT, title: c.title } };
  });
  return curatedCache;
}

/** Curated items matching every query term (title or tags); all of them for an empty query. */
export function searchCurated(query: string): StockPhoto[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = curatedPhotos();
  if (!terms.length) return all;
  const defs = new Map(CURATED.map((c) => [`curated:${c.id}`, `${c.title} ${c.tags}`.toLowerCase()]));
  return all.filter((p) => terms.some((t) => defs.get(p.id)!.includes(t)));
}

// ---------------------------------------------------------------- network helpers

const OpenverseResult = z.object({
  id: z.string(),
  title: z.string().nullish(),
  url: z.string().url(),
  thumbnail: z.string().url().nullish(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  creator: z.string().nullish(),
  license: z.string().nullish(),
  license_version: z.string().nullish(),
  license_url: z.string().nullish(),
  foreign_landing_url: z.string().nullish(),
});
const OpenverseResponse = z.object({ page_count: z.number().optional(), results: z.array(z.unknown()) });

const IconifySearch = z.object({ icons: z.array(z.string()), total: z.number().optional(), collections: z.record(z.string(), z.object({ name: z.string().optional(), license: z.object({ title: z.string().optional(), url: z.string().optional() }).optional() })).optional() });

export const PHOTO_PAGE_SIZE = 20;
const TIMEOUT_MS = 10_000;
const COOLDOWN_MS = 60_000;

let rateLimitedUntil = 0;
const cache = new Map<string, StockResult<unknown>>();

class StockError extends Error {
  constructor(public status: StockStatus) {
    super(status);
  }
}

/** Batch 0: the reason the panel passes when a newer query (or unmount) supersedes a request. */
export function supersededReason(): DOMException {
  return new DOMException("Superseded by a newer stock request", "AbortError");
}

/** True for a cancellation (caller abort): never shown to the user, never logged. */
export function isAbortError(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * GET JSON with a timeout, the caller's cancellation and a shared 429 cooldown.
 * A caller abort rejects with the caller's reason (an AbortError the hooks
 * swallow); every other failure becomes a StockError status.
 */
async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  if (Date.now() < rateLimitedUntil) throw new StockError("rate-limited");
  if (isOffline()) throw new StockError("offline");
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const res = await fetch(url, { signal: combined, credentials: "omit", referrerPolicy: "no-referrer" });
    if (res.status === 429) {
      rateLimitedUntil = Date.now() + COOLDOWN_MS;
      throw new StockError("rate-limited");
    }
    if (!res.ok) throw new StockError("error");
    return await res.json();
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    if (e instanceof StockError) throw e;
    // A timeout, or a network / CORS failure while online (a provider's 429 page carries no CORS
    // headers, so the browser reports it as a TypeError): the service is unavailable, not the user offline.
    throw new StockError(isOffline() ? "offline" : "error");
  }
}

const statusOf = (e: unknown): StockStatus => (e instanceof StockError ? e.status : "error");
const httpsOnly = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : undefined);

/** "CC BY 2.0", "CC0 1.0", "Public Domain Mark 1.0". */
export function licenseLabel(code: string | null | undefined, version: string | null | undefined): string {
  if (!code) return "";
  const c = code.toLowerCase();
  const name = c === "cc0" ? "CC0" : c === "pdm" ? "Public Domain Mark" : `CC ${c.toUpperCase()}`;
  return version ? `${name} ${version}` : name;
}

/** Plain-text attribution line ("“Title” by Creator, CC BY 2.0"). */
export function creditLine(c: MediaCredit): string {
  if (c.provider === "curated") return c.title ? `${c.title} (Kanvas curated)` : "Kanvas curated";
  const title = c.title ? `“${c.title}”` : "Untitled";
  return [`${title}${c.creator ? ` by ${c.creator}` : ""}`, c.license].filter(Boolean).join(", ");
}

export function parseOpenverse(json: unknown): { items: StockPhoto[]; pageCount: number } {
  const r = OpenverseResponse.safeParse(json);
  if (!r.success) return { items: [], pageCount: 0 };
  const items: StockPhoto[] = [];
  for (const raw of r.data.results) {
    const p = OpenverseResult.safeParse(raw);
    if (!p.success) continue;
    const v = p.data;
    const full = httpsOnly(v.url);
    if (!full) continue;
    const thumb = `${OPENVERSE_API}${encodeURIComponent(v.id)}/thumb/`;
    items.push({
      id: `openverse:${v.id}`,
      provider: "openverse",
      title: (v.title ?? "").slice(0, 300),
      thumb,
      full,
      width: v.width && v.width > 0 ? v.width : 1200,
      height: v.height && v.height > 0 ? v.height : 800,
      credit: {
        provider: "openverse",
        title: (v.title ?? "").slice(0, 300),
        creator: (v.creator ?? "").slice(0, 200),
        license: licenseLabel(v.license, v.license_version).slice(0, 80),
        licenseUrl: httpsOnly(v.license_url)?.slice(0, 500),
        sourceUrl: httpsOnly(v.foreign_landing_url)?.slice(0, 1000),
      },
    });
  }
  return { items, pageCount: r.data.page_count ?? 1 };
}

export function parseIconify(json: unknown): StockIcon[] {
  const r = IconifySearch.safeParse(json);
  if (!r.success) return [];
  return r.data.icons
    .filter((id) => /^[a-z0-9-]+:[a-z0-9-]+$/.test(id))
    .map((id) => {
      const [prefix, name] = id.split(":");
      const col = r.data.collections?.[prefix];
      return {
        id,
        label: name.replace(/-/g, " "),
        set: col?.name ?? prefix,
        url: `${ICONIFY_API}/${prefix}/${name}.svg`,
        credit: { provider: "iconify", title: name.replace(/-/g, " "), creator: col?.name ?? prefix, license: (col?.license?.title ?? "").slice(0, 80), licenseUrl: httpsOnly(col?.license?.url) },
      };
    });
}

/** Photo search: Openverse first, curated matches on top; curated only when the provider is unavailable. */
export async function searchPhotos(query: string, page = 1, signal?: AbortSignal): Promise<StockResult<StockPhoto>> {
  const q = query.trim();
  const curated = page === 1 ? searchCurated(q) : [];
  if (!q) return { items: curatedPhotos(), status: "ok", hasMore: false };
  const key = `p:${q.toLowerCase()}:${page}`;
  const hit = cache.get(key) as StockResult<StockPhoto> | undefined;
  if (hit) return hit;
  try {
    const url = `${OPENVERSE_API}?${new URLSearchParams({ q, page: String(page), page_size: String(PHOTO_PAGE_SIZE), mature: "false" })}`;
    const { items, pageCount } = parseOpenverse(await getJson(url, signal));
    const out: StockResult<StockPhoto> = { items: [...curated, ...items], status: "ok", hasMore: page < pageCount && items.length > 0 };
    cache.set(key, out);
    return out;
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    return { items: curated.length ? curated : curatedPhotos(), status: statusOf(e), hasMore: false };
  }
}

// Iconify icon-set JSON (GET /{prefix}.json?icons=a,b): bodies + view boxes for many icons in one response.
const IconifyIconData = z.object({ body: z.string(), width: z.number().optional(), height: z.number().optional(), left: z.number().optional(), top: z.number().optional() });
const IconifyIconSet = z.object({
  prefix: z.string(),
  icons: z.record(z.string(), IconifyIconData),
  aliases: z.record(z.string(), z.object({ parent: z.string() }).passthrough()).optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  left: z.number().optional(),
  top: z.number().optional(),
});

/** Batch 0: how many icon names go into one icon-set request (keeps URLs short). */
export const ICON_BATCH = 48;

/** Full `<svg>` markup per icon name from an Iconify icon-set response (aliases resolved to their parent). */
export function parseIconSet(json: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const r = IconifyIconSet.safeParse(json);
  if (!r.success) return out;
  const set = r.data;
  const render = (name: string, depth = 0): string | null => {
    const icon = set.icons[name];
    if (icon) {
      const w = icon.width ?? set.width ?? 16;
      const h = icon.height ?? set.height ?? 16;
      const l = icon.left ?? set.left ?? 0;
      const t = icon.top ?? set.top ?? 0;
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${l} ${t} ${w} ${h}">${icon.body}</svg>`;
    }
    const alias = set.aliases?.[name];
    return alias && depth < 4 ? render(alias.parent, depth + 1) : null;
  };
  for (const name of [...Object.keys(set.icons), ...Object.keys(set.aliases ?? {})]) {
    const svg = render(name);
    if (svg && svg.length <= 200_000) out.set(name, svg);
  }
  return out;
}

/** The batched icon-set URLs for a result list: one per prefix (per ICON_BATCH names). */
export function iconSetUrls(ids: string[]): string[] {
  const byPrefix = new Map<string, string[]>();
  for (const id of ids) {
    const [prefix, name] = id.split(":");
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), name]);
  }
  const urls: string[] = [];
  for (const [prefix, names] of byPrefix)
    for (let i = 0; i < names.length; i += ICON_BATCH) urls.push(`${ICONIFY_API}/${prefix}.json?${new URLSearchParams({ icons: names.slice(i, i + ICON_BATCH).join(",") })}`);
  return urls;
}

/**
 * Icon search through Iconify (the panel falls back to the bundled icon set).
 * Batch 0: the markup comes with the results (one request per icon set), instead
 * of one SVG request per tile, which tripped Iconify's per-IP rate limit; its
 * text/plain 429 pages were then blocked by the browser (ORB) and the tiles stayed empty.
 */
export async function searchIcons(query: string, signal?: AbortSignal, opts: { prefixes?: readonly string[]; limit?: number } = {}): Promise<StockResult<StockIcon>> {
  const q = query.trim();
  if (!q) return { items: [], status: "ok", hasMore: false };
  const prefixes = opts.prefixes?.filter((p) => /^[a-z0-9-]+$/.test(p)).join(",") ?? "";
  const key = `i:${q.toLowerCase()}${prefixes ? `:${prefixes}` : ""}`;
  const hit = cache.get(key) as StockResult<StockIcon> | undefined;
  if (hit) return hit;
  try {
    const found = parseIconify(await getJson(`${ICONIFY_API}/search?${new URLSearchParams({ query: q, limit: String(opts.limit ?? 64), ...(prefixes ? { prefixes } : {}) })}`, signal));
    const urls = iconSetUrls(found.map((i) => i.id));
    const sets = await Promise.all(urls.map((u) => getJson(u, signal).then(parseIconSet)));
    const markup = new Map<string, string>();
    sets.forEach((m, i) => {
      const prefix = new URL(urls[i]).pathname.slice(1).replace(/\.json$/, "");
      for (const [name, svg] of m) markup.set(`${prefix}:${name}`, svg);
    });
    const items = found.filter((i) => markup.has(i.id)).map((i) => ({ ...i, svg: markup.get(i.id) }));
    const out = { items, status: "ok" as const, hasMore: false };
    cache.set(key, out);
    return out;
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    return { items: [], status: statusOf(e), hasMore: false };
  }
}

/** A user-initiated retry: lift the shared 429 cooldown (one request, never a loop). */
export function clearStockCooldown() {
  rateLimitedUntil = 0;
}

/** Test hook: forget cached results and any rate-limit cooldown. */
export function resetStockCache() {
  cache.clear();
  rateLimitedUntil = 0;
}

// ---------------------------------------------------------------- insert helpers (browser)

export const MAX_STOCK_EDGE = 1600;
const MAX_STOCK_BYTES = 20 * 1024 * 1024;

/**
 * Decode, downscale to ≤ MAX_STOCK_EDGE and re-encode as JPEG, so documents (and autosave) stay small.
 * Batch 6P: `alpha` keeps transparency (PNG) for cutouts, illustrations and vectors.
 */
export async function toCompactDataUrl(blob: Blob, opts: { alpha?: boolean } = {}): Promise<{ src: string; width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  try {
    const k = Math.min(1, MAX_STOCK_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    if (!opts.alpha) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bmp, 0, 0, w, h);
    return { src: opts.alpha ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.86), width: w, height: h };
  } finally {
    bmp.close();
  }
}

async function fetchImage(url: string, signal?: AbortSignal): Promise<Blob | null> {
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/") || type.includes("svg")) return null;
    const blob = await res.blob();
    return blob.size > 0 && blob.size <= MAX_STOCK_BYTES ? blob : null;
  } catch {
    return null;
  }
}

/**
 * Turn a stock photo into an embeddable source (data URL), so exports and
 * offline use never depend on the provider. Tries the full image, then the
 * provider thumbnail. Curated art is already a data URL.
 */
export async function resolveStockPhoto(p: StockPhoto, signal?: AbortSignal): Promise<{ src: string; width: number; height: number }> {
  if (p.full.startsWith("data:")) return { src: p.full, width: p.width, height: p.height };
  for (const url of [p.full, p.thumb]) {
    const blob = await fetchImage(url, signal);
    if (!blob) continue;
    try {
      return await toCompactDataUrl(blob);
    } catch {
      /* undecodable: try the next source */
    }
  }
  throw new Error("This image could not be downloaded. Try another one.");
}

/**
 * Batch 0: what a photo tile tries, in order: the thumbnail with CORS (so drag
 * can snapshot it), the thumbnail without CORS, then the full image. When all
 * fail the tile says so instead of showing a broken image.
 */
export function tileSources(photo: Pick<StockPhoto, "thumb" | "full">): { src: string; cors: boolean }[] {
  if (photo.thumb.startsWith("data:")) return [{ src: photo.thumb, cors: false }];
  const out = [
    { src: photo.thumb, cors: true },
    { src: photo.thumb, cors: false },
  ];
  if (photo.full !== photo.thumb && /^https:\/\//i.test(photo.full)) out.push({ src: photo.full, cors: false });
  return out;
}

/** Synchronous snapshot of a loaded (CORS-clean) tile image, for drag & drop. Null if tainted. */
export function snapshotImage(img: HTMLImageElement): { src: string; width: number; height: number } | null {
  if (!img.complete || !img.naturalWidth) return null;
  try {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return { src: c.toDataURL("image/jpeg", 0.88), width: c.width, height: c.height };
  } catch {
    return null;
  }
}

/** An Iconify SVG as text (sanitized by the caller with DOMPurify): the markup that came with the search, else one fetch. */
export async function fetchIconSvg(icon: StockIcon, signal?: AbortSignal): Promise<string> {
  if (icon.svg) return icon.svg;
  if (!icon.url.startsWith(`${ICONIFY_API}/`)) throw new Error("Unexpected icon source.");
  const res = await fetch(icon.url, { credentials: "omit", referrerPolicy: "no-referrer", signal });
  if (!res.ok) throw new Error("Icon could not be downloaded.");
  const text = await res.text();
  if (text.length > 200_000) throw new Error("Icon is too large.");
  return text;
}

/**
 * Batch 6P: markup for a fixed list of Iconify ids (curated 3D / full-colour
 * shelves): one batched icon-set request per prefix (<= ICON_BATCH names each),
 * the shared 429 cooldown and the caller's cancellation. Cached per id list.
 */
export async function fetchIconMarkup(ids: readonly string[], signal?: AbortSignal): Promise<StockResult<StockIcon>> {
  const valid = ids.filter((id) => /^[a-z0-9-]+:[a-z0-9-]+$/.test(id));
  const key = `set:${valid.join(",")}`;
  const hit = cache.get(key) as StockResult<StockIcon> | undefined;
  if (hit) return hit;
  try {
    const urls = iconSetUrls(valid);
    const sets = await Promise.all(urls.map((u) => getJson(u, signal).then(parseIconSet)));
    const markup = new Map<string, string>();
    sets.forEach((m, i) => {
      const prefix = new URL(urls[i]).pathname.slice(1).replace(/\.json$/, "");
      for (const [name, svg] of m) markup.set(`${prefix}:${name}`, svg);
    });
    const items: StockIcon[] = valid
      .filter((id) => markup.has(id))
      .map((id) => {
        const [prefix, name] = id.split(":");
        const label = name.replace(/-/g, " ");
        return { id, label, set: prefix, url: `${ICONIFY_API}/${prefix}/${name}.svg`, svg: markup.get(id), credit: { provider: "iconify", title: label, creator: prefix, license: "" } };
      });
    const out = { items, status: "ok" as const, hasMore: false };
    cache.set(key, out);
    return out;
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    return { items: [], status: statusOf(e), hasMore: false };
  }
}
