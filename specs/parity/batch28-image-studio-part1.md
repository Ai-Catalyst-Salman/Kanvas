# Batch 28: Image Studio part 1 (BG Remover refine, real Upscaler, Pixel Eraser, Portion Blur)

Ledger: `B28-MASTER-IMAGE-STUDIO-PART1-BG-UPSCALE-ERASER-BLUR`. Tests: `app/tests/batch28-image-studio-part1.test.ts`.
Magic Eraser / Magic Grab / Grab Text (Batch 29) are untouched.

## 1. Forensic findings (before)
- **Upscale:** the bitmap really grew, but through the browser's canvas resampler (implementation-defined).
  The "sharpen" was an RGB unsharp mask with no overshoot clamp (colour fringes, halos). The "denoise"
  blended toward a Gaussian blur (texture smear). No preview.
- **BG Remover:** the cut-out kept background-coloured RGB in soft edge pixels (halo). There were no refine
  controls, and the output was flattened to 1600 px by `toCompactDataUrl`.
- **Pixel Eraser / Portion Blur:** did not exist (Magic Eraser = inpaint, reserved; Blur = whole-image CSS).

## 2. Pure engines (`app/lib/image/`, run in the image worker; no DOM, no eval)
- **`studioCore.ts`:** `screenToImagePx` / `imagePxToScreen` (container rect + centred fit + pan + uniform
  zoom; DPR only sizes the backing store), `zoomAround` (0.5×–4× of fit), `dabWeight` (hardness),
  `strokeDabs` (spacing ≤ 0.25·r), `StrokePainter` (per-stroke coverage, so one stroke never compounds past
  its strength), history capped at 15, working copy ≤ 2048 px.
- **`pixelEraser.ts`:** alpha only, `α = α_orig · (1 − m/255)`. RGB always comes from the untouched
  original, so Restore is exact.
- **`portionBlur.ts`:** separable 3-pass box Gaussian, premultiplied, with REFLECTED borders. Rect and
  ellipse shapes plus brush strokes (Blur / Unblur), combined into a Float32 mask with an inward feather. Invert.
  m = 0 pixels are copied byte for byte. The blur is cropped to the mask bounds + 3σ of real pixels.
- **`bgMatting.ts`:**
  - Guided-filter edge snap, applied only in the uncertain band.
  - Edge Shift ±3 px (fractional morphology) and Feather / Smooth 0–4 px (opaque core and clear background kept).
  - Restore / Erase overrides.
  - `decontaminateEdges` for 5 < α < 250: F and B are estimated by multi-scale normalised convolution
    from α ≥ 245 / α ≤ 5 pixels; F is solved from C = αF + (1−α)B where it is well conditioned, else taken
    from the neighbourhood; then mixed in by strength (default 75 %).
- **`upscaler.ts`:**
  - Lanczos-3 in ≤ 2× stages (4× = 2 × 2×) with an anti-ringing clamp.
  - Edge-directed pass: smooths along the isophote, never across it.
  - Flat-zone bilateral denoise (default 25).
  - Luminance-only unsharp (default 45) clamped to the local 3×3 min / max (no halos, no colour fringes).
  - Exact output via `planUpscale`, 4096 px cap.
- **`bgCutout.ts` (browser, opt-in `removeImageBackground(src, { matte })`):**
  - The model mask is reapplied to the ORIGINAL colours at ≤ 2560 px (was 1600 px).
  - The matte runs in the worker.
  - Mask-only callers (Magic Grab / Auto Focus cache) are unchanged; isnet_fp16 is kept (fp32 doubles RAM).
- **Worker ops** `upscale | portionBlur | blur | matte | pixelErase`: validated (sizes, masks, ≤ 2000 strokes,
  ≤ 64 shapes, finite numbers). The worker posts `{ progress }`; the runner forwards it to `onProgress`.

## 3. Studio UI (lazy with ToolViews; `/` startup JS unchanged)
- **`components/editor/tools/ImageEditWorkspace.tsx` (modal dialog):**
  - Zoom − / Fit / % / +, wheel zoom at the pointer, Space / Hand / middle-button pan.
  - Checkerboard, circular brush cursor (coalesced pointer events).
  - Split-curtain Before / After, 1:1 loupe, Undo / Redo, Reset / Cancel / Apply, progress bar + Stop.
  - A window capture-phase key handler owns Ctrl+Z / Ctrl+Y / Esc / Space while open.
  - Sized `max-w-[calc(100vw-24px)] max-h-[90dvh]`.
- **`components/editor/tools/studioViews.tsx`:** Pixel Eraser, Portion Blur, BG Remover › Refine edges, and
  Upscale compare.
  - Edits are recorded as vectors in native px, previewed on the working copy, and replayed at native
    resolution on Apply.
  - Apply commits through `commitImagePixels`: one undo step, same frame / rotation / position, schemaVersion 1.
- **Tiles:** Enhance now has Pixel Eraser (after Magic Eraser) and Portion Blur (after Blur).
- **Upscale panel:** "Original: W × H px → Upscaled: W' × H' px", Detail 45, Denoise 25, Compare. **BG Remover:** 1-click (panel and toolbar, B14 footprint kept) now mattes; Refine edges appears when
  `bgRemoved && originalSrc` and keeps `originalSrc`.

## 4. Verification
- **Unit:** 32 tests (mapper ±1 px; stroke centre ±2 px; no-gap drag; Restore; blur isolation / invert /
  borders; halo; shift / feather; 2× / 4× / cap / acutance / flat / luma-only).
- **Mutants:** 4 killed (upscale multiplier, decontamination, Restore buffer, blur outside).
- **Smoke B28-1..6 = live audit:**
  - Upscale 2× compare, Apply, undo.
  - Eraser centre α 0, Restore 255.
  - Blur Rect + Brush + Invert: text detail kept, outside blurred; studio undo never touches the document.
  - BG refine Erase centre α 0.
  - 4 viewports, 0 overflow; 0 errors / CSP.
- **Smoke updates:** IE1 / B9-1 expect the two new tiles; B9-7 reads the new Original / Upscaled readout.
