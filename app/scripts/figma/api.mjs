/**
 * Batch 7T: Figma REST client for the CLI importer (build time only).
 *
 * The token is read from the environment or parsed from app/.env.local by
 * this process; it is only ever sent as the X-Figma-Token header to
 * api.figma.com and is never logged, written to disk or bundled.
 *
 * Figma meters "Tier 1" endpoints (files, nodes, image renders) per seat and
 * plan; Starter-plan seats get very few calls. So the client is frugal:
 * - a durable per-node cache (app/.figma-cache/, git-ignored): a node fetched
 *   once is reused by any later request, whatever ids it was batched with;
 * - only uncached ids are requested, in one batched call;
 * - polite pacing (FIGMA_PACE_MS, default 6.5 s) and exponential backoff
 *   that honours Retry-After; a multi-hour Retry-After stops with
 *   RateLimitError instead of waiting (the import resumes from the cache).
 */
import fs from "node:fs";
import path from "node:path";

const API = "https://api.figma.com";
const DAY = 86_400_000;

export class RateLimitError extends Error {
  constructor(retryAfterS, tier) {
    super(`Figma rate limit reached (plan tier ${tier ?? "?"}); Figma asks to retry in ${retryAfterS ?? "?"} s.`);
    this.retryAfterS = retryAfterS;
    this.tier = tier;
  }
}

export function readToken(appRoot) {
  if (process.env.FIGMA_ACCESS_TOKEN) return process.env.FIGMA_ACCESS_TOKEN.trim();
  const envFile = path.join(appRoot, ".env.local");
  if (!fs.existsSync(envFile)) return null;
  const m = fs.readFileSync(envFile, "utf8").match(/^\s*FIGMA_ACCESS_TOKEN\s*=\s*(.*)$/m);
  if (!m) return null;
  return m[1].trim().replace(/^["']|["']$/g, "") || null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safe = (id) => id.replace(/[^A-Za-z0-9_-]/g, "_");
const redact = (s) => String(s).replace(/figd_[\w-]+/g, "[redacted]");

export class FigmaApi {
  #token;
  constructor({ token, cacheDir, paceMs = Number(process.env.FIGMA_PACE_MS) || 6500, log = console.log, offline = false }) {
    this.#token = token || null;
    this.cacheDir = cacheDir;
    this.paceMs = paceMs;
    this.log = log;
    this.offline = offline;
    this.calls = 0;
    this.cacheHits = 0;
    this.last = 0;
  }

  // ---------------------------------------------------------------- cache

  #p(key, name) {
    return path.join(this.cacheDir, key, name);
  }
  #read(file, maxAgeMs = Infinity) {
    if (!fs.existsSync(file)) return null;
    if (Date.now() - fs.statSync(file).mtimeMs > maxAgeMs) return null;
    this.cacheHits++;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  #write(file, json) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(json));
  }
  /** Store one node subtree fetched at `depth` (null = full). */
  storeNode(key, id, doc, depth) {
    this.#write(this.#p(key, `nodes/${safe(id)}.${depth == null ? "full" : `d${depth}`}.json`), doc);
  }
  /** A cached node at least `depth` deep (full trees satisfy any depth). */
  cachedNode(key, id, depth) {
    const full = this.#read(this.#p(key, `nodes/${safe(id)}.full.json`));
    if (full || depth == null) return full;
    if (depth != null) {
      for (let d = depth; d <= 6; d++) {
        const hit = this.#read(this.#p(key, `nodes/${safe(id)}.d${d}.json`));
        if (hit) return hit;
      }
    }
    return this.#inFullTrees(key, id);
  }
  /** A node inside any cached full (unlimited-depth) ancestor tree of the same file. */
  #inFullTrees(key, id) {
    const dir = this.#p(key, "nodes");
    if (!fs.existsSync(dir)) return null;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".full.json"))) {
      const stack = [JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))];
      while (stack.length) {
        const n = stack.pop();
        if (n.id === id) {
          this.cacheHits++;
          return n;
        }
        if (n.children) stack.push(...n.children);
      }
    }
    return null;
  }
  storeFile(key, depth, json) {
    this.#write(this.#p(key, `file-d${depth}.json`), json);
  }

  // ---------------------------------------------------------------- http

  async #get(p) {
    if (this.offline) throw new RateLimitError(null, "offline");
    if (!this.#token) throw new Error("FIGMA_ACCESS_TOKEN is not set (environment or app/.env.local).");
    for (let attempt = 0; attempt < 6; attempt++) {
      const wait = this.last + this.paceMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      this.calls++;
      let res;
      try {
        res = await fetch(API + p, { headers: { "X-Figma-Token": this.#token } });
      } catch (e) {
        const backoff = Math.min(60_000, 2000 * 2 ** attempt);
        this.log(`  network error (${e.code ?? e.name}); retrying in ${Math.round(backoff / 1000)} s`);
        await sleep(backoff);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get("retry-after"));
        const tier = res.headers.get("x-figma-plan-tier");
        if (res.status === 429 && Number.isFinite(ra) && ra > 600) throw new RateLimitError(ra, tier);
        const backoff = Math.min(600_000, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 5000 * 2 ** attempt);
        this.log(`  HTTP ${res.status} on ${p.split("?")[0]}; backing off ${Math.round(backoff / 1000)} s`);
        await sleep(backoff);
        continue;
      }
      if (!res.ok) throw new Error(`Figma ${res.status} on ${p.split("?")[0]}: ${redact((await res.text()).slice(0, 200))}`);
      return res.json();
    }
    throw new Error(`Figma request failed after retries: ${p.split("?")[0]}`);
  }

  // ---------------------------------------------------------------- endpoints

  /** GET /v1/files/:key?depth= (Tier 1; cached forever: discovery only). */
  async file(key, depth = 2) {
    const hit = this.#read(this.#p(key, `file-d${depth}.json`));
    if (hit) return hit;
    const json = await this.#get(`/v1/files/${key}?depth=${depth}`);
    this.storeFile(key, depth, json);
    return json;
  }

  /** Node subtrees by id (Tier 1 only for ids not already cached). Returns { id: document }. */
  async nodes(key, ids, depth = null) {
    const out = {};
    const missing = [];
    for (const id of ids) {
      const hit = this.cachedNode(key, id, depth);
      if (hit) out[id] = hit;
      else missing.push(id);
    }
    if (missing.length) {
      const q = `/v1/files/${key}/nodes?ids=${encodeURIComponent(missing.join(","))}${depth == null ? "" : `&depth=${depth}`}`;
      const json = await this.#get(q);
      for (const id of missing) {
        const doc = json.nodes?.[id]?.document;
        if (!doc) continue;
        this.storeNode(key, id, doc, depth);
        out[id] = doc;
      }
    }
    return out;
  }

  /** imageRef -> URL for every image fill in the file (Tier 2; URLs expire, cache 5 days). */
  async imageFills(key) {
    const f = this.#p(key, "fills.json");
    const hit = this.#read(f, 5 * DAY);
    if (hit) return hit;
    const json = (await this.#get(`/v1/files/${key}/images`)).meta?.images ?? {};
    this.#write(f, json);
    return json;
  }

  /** Rendered image URLs for node ids (Tier 1 for uncached ids; URLs expire, cache 10 days). */
  async render(key, ids, { format = "png", scale = 2 } = {}) {
    const f = this.#p(key, `render-${format}-${scale}.json`);
    const known = this.#read(f, 10 * DAY) ?? {};
    const missing = ids.filter((id) => !(id in known));
    for (let i = 0; i < missing.length; i += 150) {
      const batch = missing.slice(i, i + 150);
      const json = await this.#get(`/v1/images/${key}?ids=${encodeURIComponent(batch.join(","))}&format=${format}&scale=${scale}`);
      for (const id of batch) known[id] = json.images?.[id] ?? null;
      this.#write(f, known);
    }
    return Object.fromEntries(ids.map((id) => [id, known[id] ?? null]));
  }
}

/** Download a fill / render URL (S3, not the API: no token, no pacing). */
export async function download(url, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      last = new Error(`download HTTP ${r.status}`);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) {
      last = e;
    }
    await sleep(1500 * 2 ** i);
  }
  throw last ?? new Error("download failed");
}
