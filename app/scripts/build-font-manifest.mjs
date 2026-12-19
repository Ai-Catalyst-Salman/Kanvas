// Builds public/fonts/google-fonts-v1.json, the lazily loaded Google Fonts catalogue
// manifest for the Font drawer, from Google's public family metadata.
//
//   curl -o meta.json https://fonts.google.com/metadata/fonts
//   node scripts/build-font-manifest.mjs meta.json
//
// Kept: open-source (OFL / Apache / UFL), non-brand, non-colour families that
// support Latin and whose primary script is Latin, with a CSS-safe name. Each
// entry is [family, category, uprightWeights, italicWeights] where weights are
// digit strings ("1479" = 100, 400, 700, 900; "" = none). Sorted by popularity.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const src = process.argv[2];
if (!src) {
  console.error("usage: node scripts/build-font-manifest.mjs <metadata.json>");
  process.exit(1);
}
const meta = JSON.parse(readFileSync(src, "utf8"));
const CAT = { "Sans Serif": "s", Serif: "r", Display: "d", Handwriting: "h", Monospace: "m" };
const SAFE = /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/;

const fonts = [];
for (const f of meta.familyMetadataList) {
  if (!f.isOpenSource || f.isBrandFont || (f.colorCapabilities ?? []).length || f.primaryScript) continue;
  if (!(f.subsets ?? []).includes("latin") || !SAFE.test(f.family) || !CAT[f.category]) continue;
  const keys = Object.keys(f.fonts ?? {});
  const up = keys.filter((k) => /^\d00$/.test(k)).map((k) => k[0]);
  const it = keys.filter((k) => /^\d00i$/.test(k)).map((k) => k[0]);
  if (!up.length) continue;
  fonts.push({ e: [f.family, CAT[f.category], [...new Set(up)].sort().join(""), [...new Set(it)].sort().join("")], pop: f.popularity ?? 1e9 });
}
fonts.sort((a, b) => a.pop - b.pop || a.e[0].localeCompare(b.e[0]));

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "fonts", "google-fonts-v1.json");
mkdirSync(dirname(out), { recursive: true });
const body = { version: 1, source: "https://fonts.google.com/metadata/fonts", generated: new Date().toISOString().slice(0, 10), fonts: fonts.map((f) => f.e) };
writeFileSync(out, JSON.stringify(body) + "\n");
const counts = {};
for (const { e } of fonts) counts[e[1]] = (counts[e[1]] ?? 0) + 1;
console.log(`${fonts.length} families → ${out}`, counts);
