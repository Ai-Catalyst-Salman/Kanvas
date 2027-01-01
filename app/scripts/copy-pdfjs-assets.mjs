// Batch 35: self-host pdf.js (Apache-2.0) for the lazy PDF importer (lib/pdfImport.ts): the module worker, its
// wasm image decoders, the standard fonts, CMaps and ICC profiles are served from public/pdfjs/ (same origin,
// worker-src 'self'), so importing a PDF never contacts a CDN. Copied from node_modules so they always match the
// bundled pdf.js. Runs before `next build` / `next dev`.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "node_modules", "pdfjs-dist");
const out = join(root, "public", "pdfjs");
const jobs = [
  ["build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ...["wasm", "standard_fonts", "cmaps", "iccs"].flatMap((dir) =>
    existsSync(join(pkg, dir)) ? readdirSync(join(pkg, dir)).filter((n) => !n.startsWith("LICENSE")).map((n) => [`${dir}/${n}`, `${dir}/${n}`]) : [],
  ),
  ["LICENSE", "LICENSE"],
];
if (!existsSync(join(pkg, "build", "pdf.worker.min.mjs"))) {
  console.error("copy-pdfjs-assets: missing pdfjs-dist/build/pdf.worker.min.mjs (run npm install)");
  process.exit(1);
}
let copied = 0;
for (const [from, to] of jobs) {
  const src = join(pkg, from);
  const dst = join(out, to);
  if (!existsSync(src) || !statSync(src).isFile()) continue;
  mkdirSync(dirname(dst), { recursive: true });
  if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue;
  copyFileSync(src, dst);
  copied++;
}
console.log(`copy-pdfjs-assets: ${copied} copied, ${jobs.length - copied} up to date -> public/pdfjs`);
