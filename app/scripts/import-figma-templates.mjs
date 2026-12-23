#!/usr/bin/env node
/**
 * Batch 7T: Figma Community / Draft -> Easel template & 3D asset importer (CLI, build time only).
 *
 *   node scripts/import-figma-templates.mjs                 import every source in scripts/figma-sources.json
 *   node scripts/import-figma-templates.mjs --dry-run       list discovered / selected frames, write nothing
 *   node scripts/import-figma-templates.mjs --source <key>  (re)import one file key (others are kept)
 *   node scripts/import-figma-templates.mjs --offline       use only the local cache (no API calls)
 *
 * Add a Figma file: append { fileKey, target, category, title, maxItems | maxDecks+maxSlidesPerDeck }
 * to scripts/figma-sources.json, then run with --source <fileKey>.
 *
 * Output (served statically, fetched only when Templates / Elements › 3D open):
 *   public/templates/templates-v1.json        compact index (+ per-source status)
 *   public/templates/packs/<id>.json          one template's pages (schemaVersion 1 elements)
 *   public/templates/assets/<fileKey>/...     thumbnails, image fills, vector renders (local, never S3)
 *   public/3d/3d-v1.json + public/3d/assets/  3D icon packs (512 px transparent PNG)
 *
 * The token (FIGMA_ACCESS_TOKEN, environment or .env.local) never leaves this process except as the
 * X-Figma-Token header; nothing it writes contains it.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { FigmaApi, RateLimitError, download, readToken } from "./figma/api.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (rel) => import(pathToFileURL(path.join(APP, rel)).href);
const { convertFrame, editableLayers, resolveFigmaFont, visiblePaints } = await imp("lib/figma/convert.ts");
const { PageSchema } = await imp("lib/schema.ts");
const fonts = await imp("lib/fonts.ts");
fonts.registerFontManifest(fonts.parseFontManifest(JSON.parse(fs.readFileSync(path.join(APP, "public/fonts/google-fonts-v1.json"), "utf8"))));

// ---------------------------------------------------------------- args

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const DRY = flag("--dry-run");
const ONLY = opt("--source");
const OFFLINE = flag("--offline");
const CACHE = path.resolve(opt("--cache") ?? path.join(APP, ".figma-cache"));

const SOURCES = JSON.parse(fs.readFileSync(path.join(APP, "scripts/figma-sources.json"), "utf8")).sources;
const TPL_DIR = path.join(APP, "public/templates");
const D3_DIR = path.join(APP, "public/3d");
const TPL_MANIFEST = path.join(TPL_DIR, "templates-v1.json");
const D3_MANIFEST = path.join(D3_DIR, "3d-v1.json");

const log = (...a) => console.log(...a);
const api = new FigmaApi({ token: OFFLINE ? null : readToken(APP), cacheDir: CACHE, offline: OFFLINE, log });

// ---------------------------------------------------------------- discovery rules

const SKIP_PAGE = /cover|thumb|read ?me|instruction|customi[sz]e|export|example|guide|how to|playground/i;
const SKIP_NAME = /cover|thumbnail|read ?me|instruction|style ?guide|how to|licen[cs]e|thank|button|^icons?$|assets?$|components?$|^logo/i;
/** Team / founder slides carry real people's photos and names: never imported. */
const PEOPLE_TEXT = /\b(CEO|CTO|COO|CFO|co-?founder|founders?|core team|our team|advisors?|investors?)\b/i;
const FRAMEISH = new Set(["FRAME", "COMPONENT", "INSTANCE"]);
const bb = (n) => n.absoluteBoundingBox ?? { x: 0, y: 0, width: 0, height: 0 };
const imageFilled = (n) => visiblePaints(n.fills).some((p) => p.type === "IMAGE");
const walk = (n, f, depth = 0) => {
  if (f(n, depth) === false) return;
  for (const c of n.children ?? []) walk(c, f, depth + 1);
};
const titleCase = (s) => s.replace(/\s+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase());
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const safeId = (id) => id.replace(/[^A-Za-z0-9]+/g, "-");
/** Same width and roughly the same aspect = one family of frames (mobile variants vary in height). */
const sizeKey = (n) => `${Math.round(bb(n).width / 10)}:${Math.round((bb(n).width / Math.max(1, bb(n).height)) * 10)}`;

function keptPages(file) {
  return file.document.children.filter((p) => !SKIP_PAGE.test(p.name));
}

/** Top-level children of kept pages, with containers (sections, component sets, big boards) expanded one request deep. */
async function topLevel(src, file, expandIf) {
  const tops = keptPages(file).flatMap((p) => (p.children ?? []).filter((n) => n.visible !== false));
  const expand = tops.filter((n) => !SKIP_NAME.test(n.name) && expandIf(n));
  const deep = expand.length ? await api.nodes(src.fileKey, expand.map((n) => n.id), 2) : {};
  return { tops, deep };
}

async function discoverSingles(src, file) {
  const { tops, deep } = await topLevel(src, file, (n) => n.type === "SECTION" || n.type === "COMPONENT_SET");
  const found = [];
  const setNames = new Set();
  const add = (n, title) => {
    const b = bb(n);
    if (!FRAMEISH.has(n.type) || SKIP_NAME.test(n.name)) return;
    if (Math.min(b.width, b.height) < 120 || Math.max(b.width, b.height) > 5000) return;
    found.push({ id: n.id, title, node: n });
  };
  for (const n of tops) {
    const d = deep[n.id];
    if (!d) {
      if (n.type !== "GROUP") add(n, titleCase(n.name.replace(/[-_]+/g, " ")));
      continue;
    }
    for (const c of d.children ?? []) {
      if (c.type === "COMPONENT_SET") {
        setNames.add(c.name.toLowerCase());
        for (const v of c.children ?? []) add(v, titleCase(`${c.name} ${v.name.replace(/^[^=]*=/, "")}`));
      } else add(c, titleCase(c.name.replace(/[-_]+/g, " ")));
    }
  }
  // Main components win over their instances placed elsewhere.
  const unique = found.filter((f) => !(f.node.type === "INSTANCE" && setNames.has(f.node.name.toLowerCase())));
  // Size groups with fewer than 3 members are helper / mockup frames.
  const groups = new Map();
  for (const f of unique) groups.set(sizeKey(f.node), (groups.get(sizeKey(f.node)) ?? 0) + 1);
  const big = unique.filter((f) => groups.get(sizeKey(f.node)) >= 3 || unique.length < 3);
  const skipped = unique.length - big.length;
  return { discovered: unique.length, selected: big.slice(0, src.maxItems ?? 24), notes: skipped ? [`${skipped} odd-size helper frame(s) skipped`] : [] };
}

async function discoverDecks(src, file) {
  const { tops, deep } = await topLevel(src, file, (n) => FRAMEISH.has(n.type) && Math.max(bb(n).width, bb(n).height) > 5000);
  const slideLike = (n) => {
    const b = bb(n);
    const ar = b.width / Math.max(1, b.height);
    return ar > 1.2 && ar < 2.2 && b.width >= 600 && b.width <= 4000;
  };
  let flat = 0;
  const decks = new Map(); // parent id -> slides
  for (const n of tops) {
    const root = deep[n.id] ?? n;
    walk(root, (x, depth) => {
      if (depth > 3) return false;
      if (depth > 0 && FRAMEISH.has(x.type) && slideLike(x)) return false; // a slide: its inner frames are layers
      for (const c of x.children ?? []) {
        if (!slideLike(c) || c.visible === false) continue;
        if (c.type === "RECTANGLE" && imageFilled(c)) flat++;
        else if (FRAMEISH.has(c.type)) {
          if (!decks.has(x.id)) decks.set(x.id, { parent: x, slides: [] });
          decks.get(x.id).slides.push(c);
        }
      }
    });
  }
  const discovered = flat + [...decks.values()].reduce((a, d) => a + d.slides.length, 0);
  return { discovered, flat, decks: [...decks.values()] };
}

async function discover3d(src, file) {
  const { tops, deep } = await topLevel(src, file, (n) => FRAMEISH.has(n.type) || n.type === "SECTION");
  const items = [];
  for (const n of tops) {
    walk(deep[n.id] ?? n, (x, depth) => {
      if (depth > 2) return false;
      if (x === (deep[n.id] ?? n)) return;
      const b = bb(x);
      const ar = b.width / Math.max(1, b.height);
      if (b.width >= 120 && ar > 0.6 && ar < 1.6 && (x.type === "RECTANGLE" || FRAMEISH.has(x.type)) && imageFilled(x) && !SKIP_NAME.test(x.name)) {
        items.push(x);
        return false;
      }
    });
  }
  return { discovered: items.length, selected: items.slice(0, src.maxItems ?? 48) };
}

// ---------------------------------------------------------------- assets

const hash = (buf) => crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16);
const writeOnce = (file, buf) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
};
const publicUrl = (abs) => "/" + path.relative(path.join(APP, "public"), abs).split(path.sep).join("/");

/** Image fill -> local JPEG (opaque) or PNG (alpha), longest side <= 1600. */
async function localizeImage(buf, dir, maxSide = 1600) {
  const img = sharp(buf, { failOn: "none" }).rotate();
  const meta = await img.metadata();
  const stats = await sharp(buf, { failOn: "none" }).stats();
  const resized = img.resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true });
  const opaque = stats.isOpaque !== false;
  const out = opaque ? await resized.jpeg({ quality: 82, mozjpeg: true }).toBuffer() : await resized.png({ compressionLevel: 9, palette: true, quality: 92, effort: 8 }).toBuffer();
  const m2 = await sharp(out).metadata();
  const file = path.join(dir, `${hash(out)}.${opaque ? "jpg" : "png"}`);
  writeOnce(file, out);
  void meta;
  return { src: publicUrl(file), width: m2.width, height: m2.height };
}

async function localizeRender(buf, dir) {
  const out = await sharp(buf).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9, palette: true, quality: 92, effort: 8 }).toBuffer();
  const m = await sharp(out).metadata();
  const file = path.join(dir, `r-${hash(out)}.png`);
  writeOnce(file, out);
  return { src: publicUrl(file), width: m.width, height: m.height };
}

async function thumbnail(buf, file) {
  const out = await sharp(buf).flatten({ background: "#ffffff" }).resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out);
  return publicUrl(file);
}

async function fetchAll(urls, fn, limit = 6) {
  const out = {};
  const entries = Object.entries(urls).filter(([, u]) => u);
  let i = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (i < entries.length) {
        const [k, u] = entries[i++];
        try {
          out[k] = await fn(await download(u), k);
        } catch (e) {
          log(`  ! asset ${k}: ${e.message}`);
        }
      }
    }),
  );
  return out;
}

// ---------------------------------------------------------------- conversion

const fontCat = { findFont: fonts.findFont, fontStack: fonts.fontStack, nearestWeight: fonts.nearestWeight };

function makeCtx(prefix, images, renders) {
  let n = 0;
  return {
    image: (ref) => images?.[ref] ?? null,
    render: (id) => renders?.[id] ?? null,
    font: (family, weight, italic) => resolveFigmaFont(family, weight, italic, fontCat),
    id: () => `${prefix}_${(n++).toString(36)}`,
  };
}

/**
 * Convert frames (one template = one or more frames) with a planning pass,
 * localized assets, and a final pass. Returns per-frame results.
 */
async function convertFrames(src, frames, prefix) {
  const plan = frames.map((f) => convertFrame(f, makeCtx(prefix, null, null)));
  const refs = [...new Set(plan.flatMap((p) => p.needs.images))];
  const renderIds = [...new Set(plan.flatMap((p) => p.needs.renders))];
  const assetDir = path.join(TPL_DIR, "assets", src.fileKey);
  let images = {};
  if (refs.length) {
    const fills = await api.imageFills(src.fileKey);
    images = await fetchAll(Object.fromEntries(refs.map((r) => [r, fills[r]])), (buf) => localizeImage(buf, assetDir));
  }
  // One Tier-1 render call for every vector render + every thumbnail.
  const urls = await api.render(src.fileKey, [...renderIds, ...frames.map((f) => f.id)], { format: "png", scale: 2 });
  const renders = await fetchAll(Object.fromEntries(renderIds.map((id) => [id, urls[id]])), (buf) => localizeRender(buf, assetDir));
  const thumbs = await fetchAll(Object.fromEntries(frames.map((f) => [f.id, urls[f.id]])), (buf, id) => thumbnail(buf, path.join(assetDir, "thumbs", `${safeId(id)}.jpg`)));
  const ctx = makeCtx(prefix, images, renders);
  return frames.map((f) => ({ frame: f, result: convertFrame(f, ctx), thumb: thumbs[f.id] ?? null }));
}

function validPage(page) {
  const r = PageSchema.safeParse(page);
  if (!r.success) throw new Error(`schema: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
  return r.data;
}

const flatFrame = (res) => res.stats.text === 0 && res.page.elements.length <= 1;

async function importSingles(src, file, out) {
  const d = await discoverSingles(src, file);
  out.discovered = d.discovered;
  out.notes.push(...d.notes);
  log(`  discovered ${d.discovered} template frame(s); selected ${d.selected.length}`);
  for (const s of d.selected) log(`    - ${s.id} ${s.title} (${Math.round(bb(s.node).width)}x${Math.round(bb(s.node).height)})`);
  if (DRY) return [];
  const full = await api.nodes(src.fileKey, d.selected.map((s) => s.id), null);
  const frames = d.selected.map((s) => full[s.id]).filter(Boolean);
  const titles = new Map(d.selected.map((s) => [s.id, s.title]));
  const results = await convertFrames(src, frames, `f${src.fileKey.slice(0, 4)}`);
  const templates = [];
  for (const { frame, result, thumb } of results) {
    if (flatFrame(result)) {
      out.notes.push(`${frame.name}: flat screenshot, skipped`);
      continue;
    }
    const id = `fig-${src.fileKey.slice(0, 6).toLowerCase()}-${safeId(frame.id)}`;
    templates.push(packTemplate(src, id, titles.get(frame.id) ?? frame.name, [result], thumb, frame.id));
  }
  return templates;
}

async function importDecks(src, file, out) {
  const d = await discoverDecks(src, file);
  out.discovered = d.discovered;
  if (d.flat) out.notes.push(`${d.flat} flat screenshot slide(s) skipped (no editable layers)`);
  log(`  discovered ${d.discovered} slide(s): ${d.flat} flat screenshots, ${d.decks.length} editable deck(s)`);
  if (DRY) {
    for (const dk of d.decks) log(`    - deck ${dk.parent.name}: ${dk.slides.map((s) => s.name).join(", ")}`);
    return [];
  }
  const ids = d.decks.flatMap((dk) => dk.slides.map((s) => s.id));
  const full = await api.nodes(src.fileKey, ids, null);
  const templates = [];
  let deckNo = 0;
  for (const dk of d.decks) {
    if (deckNo >= (src.maxDecks ?? 6)) break;
    const slides = [];
    for (const s of dk.slides) {
      const node = full[s.id];
      if (!node) continue;
      const texts = [];
      walk(node, (x) => void (x.type === "TEXT" && texts.push(x.characters ?? "")));
      let photos = 0;
      walk(node, (x) => void (imageFilled(x) && photos++));
      if (photos && PEOPLE_TEXT.test(texts.join(" "))) {
        out.notes.push(`${s.name}: team slide with real people's photos, skipped`);
        continue;
      }
      if (!texts.length) {
        out.notes.push(`${s.name}: no editable text, skipped`);
        continue;
      }
      slides.push(node);
    }
    if (!slides.length) continue;
    const use = slides.slice(0, src.maxSlidesPerDeck ?? 10);
    const results = await convertFrames(src, use, `d${src.fileKey.slice(0, 4)}${deckNo}`);
    const ok = results.filter((r) => !flatFrame(r.result));
    if (!ok.length) continue;
    deckNo++;
    const id = `fig-${src.fileKey.slice(0, 6).toLowerCase()}-deck-${safeId(dk.parent.id)}`;
    const title = `${src.title.replace(/s$/, "")} ${deckNo}`;
    templates.push(packTemplate(src, id, title, ok.map((r) => r.result), ok[0].thumb, dk.parent.id));
  }
  return templates;
}

function packTemplate(src, id, title, results, thumbUrl, nodeId) {
  // Pages share the first page's size (slides of one deck do).
  const width = results[0].width;
  const height = results[0].height;
  const pages = results.map((r) => validPage(r.page));
  const pack = { version: 1, id, width, height, pages };
  const packFile = path.join(TPL_DIR, "packs", `${id}.json`);
  fs.mkdirSync(path.dirname(packFile), { recursive: true });
  fs.writeFileSync(packFile, JSON.stringify(pack));
  const layers = results.reduce((a, r) => a + editableLayers(r.stats), 0);
  const fallbacks = [...new Set(results.flatMap((r) => r.stats.fontFallbacks))];
  const tags = [...new Set([...slug(title).split("-"), ...slug(src.category).split("-"), "figma"])].filter((t) => t.length > 1 && !/^\d+$/.test(t));
  log(`    + ${title}: ${pages.length} page(s), ${layers} editable layer(s), ${results.reduce((a, r) => a + r.stats.raster, 0)} render(s)${fallbacks.length ? `, font fallback for ${fallbacks.join(", ")}` : ""}`);
  return {
    id,
    title,
    category: src.category,
    tags,
    width,
    height,
    pageCount: pages.length,
    thumbUrl: thumbUrl ?? "",
    packFile: publicUrl(packFile),
    layers,
    source: { fileKey: src.fileKey, nodeId, name: src.title, url: `https://www.figma.com/design/${src.fileKey}` },
  };
}

async function import3d(src, file, out) {
  const d = await discover3d(src, file);
  out.discovered = d.discovered;
  log(`  discovered ${d.discovered} 3D icon(s); selected ${d.selected.length}`);
  if (DRY) {
    for (const n of d.selected) log(`    - ${n.id} ${n.name}`);
    return [];
  }
  const fills = await api.imageFills(src.fileKey);
  const dir = path.join(D3_DIR, "assets", slug(src.title));
  const items = [];
  const seen = new Set();
  const results = await fetchAll(
    Object.fromEntries(d.selected.map((n) => [n.id, fills[visiblePaints(n.fills).find((p) => p.type === "IMAGE")?.imageRef]])),
    async (buf, id) => {
      const node = d.selected.find((n) => n.id === id);
      const name = titleCase(node.name.replace(/[-_ ]*small$/i, "").replace(/[-_]+/g, " "));
      const out512 = await sharp(buf).trim({ threshold: 1 }).resize({ width: 512, height: 512, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9, palette: true, quality: 92, effort: 8 }).toBuffer();
      const file = path.join(dir, `${slug(name)}.png`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, out512);
      return { id: `3d-${slug(src.title)}-${slug(name)}`, n: name, t: [...new Set([...slug(name).split("-"), "3d", "business", "icon"])].join(" "), src: publicUrl(file), w: 512, h: 512, pack: slug(src.title) };
    },
  );
  for (const n of d.selected) {
    const r = results[n.id];
    if (r && !seen.has(r.id)) {
      seen.add(r.id);
      items.push(r);
    }
  }
  log(`    + ${items.length} icon(s) → ${path.relative(APP, dir)}`);
  return items;
}

// ---------------------------------------------------------------- main

const readJson = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : fallback);
const tplManifest = readJson(TPL_MANIFEST, { version: 1, generated: "", sources: [], templates: [] });
const d3Manifest = readJson(D3_MANIFEST, { version: 1, generated: "", packs: [], items: [] });

let failures = 0;
for (const src of SOURCES) {
  if (ONLY && src.fileKey !== ONLY) continue;
  log(`\n${src.title} (${src.fileKey}) → ${src.target}`);
  const out = { fileKey: src.fileKey, title: src.title, category: src.category, target: src.target, status: "ok", discovered: 0, imported: 0, notes: [] };
  try {
    const file = await api.file(src.fileKey, 2);
    if (src.target === "elements_3d") {
      const items = await import3d(src, file, out);
      out.imported = items.length;
      if (!DRY) {
        const pack = slug(src.title);
        d3Manifest.items = [...d3Manifest.items.filter((i) => i.pack !== pack), ...items];
        d3Manifest.packs = [...d3Manifest.packs.filter((p) => p.id !== pack), { id: pack, title: src.title, category: src.category, count: items.length, source: { fileKey: src.fileKey, name: file.name, url: `https://www.figma.com/design/${src.fileKey}` } }];
      }
    } else {
      const templates = src.target === "templates_deck" ? await importDecks(src, file, out) : await importSingles(src, file, out);
      out.imported = templates.length;
      if (!DRY) tplManifest.templates = [...tplManifest.templates.filter((t) => t.source.fileKey !== src.fileKey), ...templates];
    }
  } catch (e) {
    if (e instanceof RateLimitError) {
      out.status = "pending";
      out.notes.push(`Figma rate limit (plan tier ${e.tier ?? "?"}); retry after ${e.retryAfterS ? new Date(Date.now() + e.retryAfterS * 1000).toISOString().slice(0, 10) : "the limit resets"} with --source ${src.fileKey}`);
      log(`  ⏸ ${out.notes.at(-1)}`);
    } else {
      failures++;
      out.status = "error";
      out.notes.push(e.message);
      log(`  ✗ ${e.message}`);
    }
    // Keep what an earlier run imported for this source.
    out.imported = src.target === "elements_3d" ? d3Manifest.items.filter((i) => i.pack === slug(src.title)).length : tplManifest.templates.filter((t) => t.source.fileKey === src.fileKey).length;
  }
  tplManifest.sources = [...tplManifest.sources.filter((s) => s.fileKey !== src.fileKey), out].sort((a, b) => SOURCES.findIndex((s) => s.fileKey === a.fileKey) - SOURCES.findIndex((s) => s.fileKey === b.fileKey));
}

if (!DRY) {
  const now = new Date().toISOString().slice(0, 10);
  tplManifest.generated = now;
  d3Manifest.generated = now;
  fs.mkdirSync(TPL_DIR, { recursive: true });
  fs.mkdirSync(D3_DIR, { recursive: true });
  fs.writeFileSync(TPL_MANIFEST, JSON.stringify(tplManifest, null, 1) + "\n");
  fs.writeFileSync(D3_MANIFEST, JSON.stringify(d3Manifest, null, 1) + "\n");
  // Drop pack / asset files no longer referenced (re-imports change hashes).
  const packs = new Set(tplManifest.templates.map((t) => path.basename(t.packFile)));
  const packDir = path.join(TPL_DIR, "packs");
  if (fs.existsSync(packDir)) for (const f of fs.readdirSync(packDir)) if (!packs.has(f)) fs.rmSync(path.join(packDir, f));
}

const du = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).reduce((a, f) => a + (fs.statSync(path.join(dir, f)).isFile() ? fs.statSync(path.join(dir, f)).size : 0), 0) : 0);
log(`\nAPI calls: ${api.calls} (cache hits ${api.cacheHits})`);
log(`Disk: templates ${(du(TPL_DIR) / 1048576).toFixed(2)} MB, 3d ${(du(D3_DIR) / 1048576).toFixed(2)} MB`);
for (const s of tplManifest.sources) log(`  ${s.status.padEnd(7)} ${s.fileKey} ${s.title}: ${s.imported}/${s.discovered}${s.notes.length ? ` — ${s.notes.join("; ")}` : ""}`);
process.exitCode = failures ? 1 : 0;
