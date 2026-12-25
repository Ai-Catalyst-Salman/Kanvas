# Batch 14: B14-FIX-BG-REMOVER-WASM-CSP: real BG Remover under the production CSP
## Root cause (reproduced on next start -p 3101, real library, no mock)
1. `Loading the script 'blob:http://127.0.0.1:3101/…' violates … "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' …"`
   (violatedDirective `script-src-elem`, blockedURI `blob`), surfaced as `Failed to create session: "Error: no available
   backend found. ERR: [wasm] TypeError: Failed to fetch dynamically imported module: blob:…"`. @imgly/background-removal
   1.7.0 always wraps ORT's glue in `URL.createObjectURL` (index.mjs:948) and sets `wasmPaths.mjs` to it (:1022).
2. With blob: allowed (tested only), the next block was `Evaluating a string as JavaScript violates … 'unsafe-eval'`
   from the lazy chunk: imgly inlines scijs ndarray 1.0.19, which compiles views with the Function constructor
   (index.mjs:88/92/219). No config turns it off; 1.7.0 is the latest release. Allowing eval in the test browser only
   produced a correct cut-out, so these were the only blockers.
- Why smoke never caught it: every BG Remover check ran the deterministic mock.
## Fix (decided with the user: call ONNX Runtime directly; CSP unchanged)
- `lib/bgRemover.ts`: only `libraryImpl` rewritten (independent code, nothing copied from imgly). It lazily imports
  `onnxruntime-web/wasm` (MIT), with `numThreads = 1` and `proxy = false` (no SharedArrayBuffer/workers; fine with
  COOP same-origin-allow-popups). `wasmPaths` = same-origin `/ort/ort-wasm-simd-threaded.{mjs,wasm}`: ORT only makes
  a blob: copy of a cross-origin glue, so it imports the URL under `script-src 'self'`; the glue and bundle have no eval.
- Model: the same isnet_fp16 from the same data CDN (staticimgly.com, already in connect-src). All 22 chunks are checked
  for name = 64-hex, exact size and SHA-256 before ORT sees a byte. Pipeline (same as before): stretch to 1024²,
  (v-128)/256 NCHW, output mask resized to the source size and written into alpha (PNG, exact source pixel size).
- Errors: `bgRemoverErrorMessage` gives a full offline message ("Couldn't download the background-removal model.
  Check your connection and try again.") or a runtime message; unknown messages pass through.
- `scripts/copy-ort-assets.mjs` (prebuild/predev, like copy-ocr-assets) copies the two ORT files to `public/ort/`
  (gitignored, eslint-ignored). `lib/shims/onnxruntime-web-wasm.d.ts` types the `./wasm` export.
- `BgRemoverButton.tsx`: idle / busy / error share one fixed-footprint button (only the icon changes); progress + Cancel
  and the full error + Retry + Dismiss sit in an absolutely positioned popover, so the toolbar never wraps.
- `lib/securityHeaders.ts`: unchanged (identical to HEAD); no 'unsafe-eval', no blob: script source.
## Tests
- New `tests/batch14-bg-remover-fix.test.ts` (12): CSP exactly Batch 8 (no script-src-elem, blob:, data:, wildcard,
  'unsafe-eval'; frame-ancestors/object-src/base-uri/COOP/nosniff/DENY); lazy eval-free ORT, single thread, same-origin
  paths; chunk integrity (tamper, size, path traversal, missing listing); ISNet pre/post maths; messages; error popover.
- `batch6P`: lazy-import test now targets onnxruntime-web (imgly must never be imported); real-path order test mocks
  ORT instead of imgly, with the same assertions (load model -> paint processing -> infer; cancel before inference).
- Smoke B14-1..5 (own context, real model, no mock): real cut-out, Auto Focus + Magic Grab on the real mask, toolbar box
  identical idle/busy/error at 1280/1440, 0 CSP / console errors.
## Verification
- tsc 0; eslint 0/0; vitest 720/720 (710 + 10); next build startup 8 chunks 565.2 KB / 174.7 KB gz (unchanged),
  ORT only in lazy chunks, 0 eval in them, 0 secret / Supabase hits.
- next start -p 3101: live CSP identical to buildCsp(); nosniff, DENY, COOP on /, /login, /api/stock/pixabay, /ocr/*, /ort/*.
- drawer-jitter 243 STABLE, CLS 0; smoke 562/562 (557 + 5), real cut-out 41 s (88 MB model, cold cache).
## Follow-ups
- `@imgly/background-removal` is now unused, and `onnxruntime-web` (1.21.0) is used without being declared in
  package.json (it is installed as imgly's dependency). Swapping them needs a lockfile change, so it was left for you.
- The model weights still come from imgly's data CDN under their licence, as before.
