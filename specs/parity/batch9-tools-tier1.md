# Batch 9 (B9-TOOLS-T1): Canva-style Tools panel + Tier-1 on-device image tools

Completed 2026-12-24. All tool code is lazy: none of it is in startup JS (565.0 KB raw / 174.6 KB gz).

## Tools panel ("Edit image" region)
- Circular 56 px tiles that show the selected image as a thumbnail, in four groups:
  - **Enhance:** Adjust, Upscale, BG Remover, Magic Eraser, Blur, Auto Focus, Face Retouch.
  - **Reimagine:** Magic Edit, Image to Video, BG Generator, Magic Expand, each with an "AI API" pill.
  - **Select elements:** Magic Layers (AI API pill), Magic Grab, Grab Text.
  - **Edit & Effects:** Auto enhance, Crop, Flip H, Flip V, Shadows. The Filter and Duotone sections follow.
- Every sub-view has:
  - a sticky "← Tools" header (aria "Go back");
  - Cancel and Apply buttons, with progress and Cancel while working;
  - inline, actionable errors with Retry.
- Empty state: "Select an image to use editing tools", with Uploads and Photos buttons.
- Raster tools work on `type:"image"` only.
- Switching the selection or closing the panel aborts any job, terminates its worker, and drops strokes and OCR results.
- Tier-2 tiles open an honest sheet with a "Requires AI API / GPU" badge. They make 0 network calls, use no timers, and show no fake results.

## Image toolbar
- Order: Edit | Replace | BG Remover | **Eraser** | Border colour | Stroke | Corners | Crop | Flip | Fit | 1:1 | Transparency | Animate | Position | Style. Lock, Duplicate, Delete and Comment follow.
- A container query (`.easel-tb-host`, 1072 px or narrower) shows text buttons as icons only, so the toolbar is one row from 1280 to 1440 px. Accessible names and tooltips don't change.

## Shared infrastructure
- `lib/imageTools/core.ts` (pure TypeScript): Gaussian blur, masks, Auto Focus, Face Retouch, upscale planning, sharpen/denoise, and Telea-style onion-peel inpainting. `inpaintFull` works at a 1024 px working size and composites only masked pixels back.
- `lib/workers/inpaint.worker.ts`:
  - Runs as a module worker created with `new URL(…, import.meta.url)`.
  - `runner.ts` starts one worker per job and terminates it when the job settles or is aborted.
  - There is a synchronous fallback for when `Worker` is unavailable.
- `lib/imageMaskCache.ts`:
  - An LRU of 6 subject masks.
  - It calls only BG Remover's exported `removeImageBackground` (lazy).
  - The toolbar BG Remover seeds it.
- `lib/imageTools/raster.ts`:
  - Decodes the **real source**, capped at 4096 px. SVGs fall back to `<img>` decoding, and the object URL is always revoked.
  - Encodes PNG when the image has alpha, JPEG otherwise, with a 14 MB cap.
  - Gives actionable messages for tainted or remote images and for storage-quota errors.
- `components/editor/tools/toolActions.ts` commits each result as **one** store update, which is one undo step. A result is skipped if `src` changed while the tool was working. The frame (x, y, w, h, rotation, crop, fit) is never touched.

## Tier-1 tools
| Tool | Behaviour |
|---|---|
| Auto Focus | **Subject mode:** uses the cached mask; blur 0–30, feather 0–12, dim, desaturate, Swap Focus. **Manual mode:** radial or tilt-shift with a clickable focus point. It is also the fallback when there is no mask, or the mask covers under 1% or over 99% of the image. Before/After hold. |
| Face Retouch | "On-device skin & tone smoothing": YCbCr skin weight × range-kernel bilateral smoothing; Smoothness, Warmth, Brightness and Clarity. All sliders at 0 is an exact identity, so Apply is disabled. |
| Upscale | 2× or 4×, at most 2× per step, using `drawImage` with high-quality smoothing, then Sharpness 0–100 and Light denoise 0–50. Capped at a 4096 px long edge, with a warning. Readout: `Before: W × H px → After: W × H px`. The frame is unchanged. There is a comment hook for a WebGPU ONNX model. |
| Magic Eraser | A stage overlay aligned 1:1 with the image under zoom and rotation. Brush 5–120 px, Erase / Restore mask, Undo stroke, Clear mask. Apply Erase inpaints only the masked pixels. |
| Magic Grab | Cached mask → subject layer (new id, same geometry) plus an inpainted background (same id), as one atomic `editPage`. Masks covering under 1% or over 99% are rejected. |
| Grab Text | Self-hosted tesseract.js 7 (`/ocr/`: worker, LSTM cores, `eng` model; `workerBlobURL:false`; dynamic `import()`). Line boxes, font size = line height / 1.15, ink colour from the 25% of pixels least like the background. Overlay toggles and Select all. Convert = text layers plus inpainted holes in one `editPage`. Offline gives an error with Retry. |

## Security and limits
- No `eval` or `new Function` in new code. The CSP is unchanged: `'wasm-unsafe-eval'` only, `frame-ancestors 'none'`, COOP `same-origin-allow-popups`.
- OCR assets are served from our origin with the CSP header, so there are 0 third-party requests.
- `public/ocr/` is copied by `scripts/copy-ocr-assets.mjs` (prebuild and predev), is gitignored, and is excluded from lint.
- `schemaVersion` stays 1. No Supabase.

## Verification and follow-ups
- `tests/batch9-tools-tier1.test.ts` (38 tests); smoke B9-1 to B9-14 plus an updated IE1. Grab Text in the smoke uses real OCR, not the mock.
- Follow-ups: filter low-confidence or non-alphanumeric OCR lines (real OCR also read "® |" on an edge); the Tier-2 tools need an AI API or GPU backend.
