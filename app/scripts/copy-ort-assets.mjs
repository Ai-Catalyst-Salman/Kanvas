// Batch 14: self-host the ONNX Runtime files for the BG Remover (onnxruntime-web, MIT).
// The main-thread runtime import()s its JS glue (ort-wasm-simd-threaded.mjs) and fetches the .wasm.
// Served from public/ort/ (same origin), the glue loads under script-src 'self' as a plain URL:
// ORT only wraps it in a blob: URL when it is cross-origin, and the glue has no eval.
// Copied from node_modules so they always match the bundled JS. Runs before `next build` / `next dev`.
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];
let copied = 0;
for (const name of files) {
  const src = join(root, "node_modules", "onnxruntime-web", "dist", name);
  const dst = join(root, "public", "ort", name);
  if (!existsSync(src)) {
    console.error(`copy-ort-assets: missing onnxruntime-web/dist/${name} (run npm install)`);
    process.exit(1);
  }
  mkdirSync(dirname(dst), { recursive: true });
  if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue;
  copyFileSync(src, dst);
  copied++;
}
console.log(`copy-ort-assets: ${copied} copied, ${files.length - copied} up to date -> public/ort`);
