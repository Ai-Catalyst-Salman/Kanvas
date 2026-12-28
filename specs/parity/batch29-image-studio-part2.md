# Batch 29: Image Studio part 2 (Magic Eraser, two-layer Magic Grab, Grab Text)

Ledger: `B29-MASTER-IMAGE-STUDIO-PART2-MAGIC-REMOVER-GRAB-TEXT`. Tests: `app/tests/batch29-image-studio-part2.test.ts`.
Batch 28's BG Remover, Upscaler, Pixel Eraser and Portion Blur are untouched (32 tests and smoke B28-1..6 still pass).

## 1. Forensic findings (before)
- **Inpainting:** a Telea-style onion-peel weighted average (radius 5) on a ≤ 1024 px copy, upsampled with a bilinear
  filter. Large holes became a muddy smear and the fill was blurred at full resolution. There was no progress reporting.
- **Magic Eraser:** brush strokes were painted on the stage (no zoom / pan / preview / undo inside the tool). Opaque
  results were committed as JPEG 0.92, so pixels outside the mask changed too.
- **Magic Grab:** the subject layer was the whole image with alpha: no tight crop and no decontamination, so edges kept a
  halo. The hole (alpha > 0.35, small dilate) left a ghost outline. There was no refine step.
- **Grab Text:** the colour came from the "top 25 % most different" pixels (biased on thin text), font size = line
  height / 1.15, always left-aligned, and the removal mask was the whole padded box (a smeared rectangle).

## 2. Inpainting engine (`app/lib/image/inpaintEngine.ts`, worker op `inpaintPro`)
- Works on a region of interest: the hole's bounding box plus context (≥ 48 px). The long edge is ≤ 2048 px and hole
  pixels are capped (70 k High Quality / 40 k Fast; larger holes run scaled). Cost follows the hole, not the photo.
- Pyramid: hole-aware 2× averaging (hole pixels never leak colour) until the hole spans ≤ 16 px, at most 5 levels.
  The coarsest level starts from a boundary-weighted onion-peel diffusion.
- Coarse-to-fine PatchMatch with 5×5 (Fast) or 7×7 (High Quality) patches: propagation in alternating scan order,
  random search with a halving radius, and boundary priority (known pixels weigh 2×). EM voting uses similarity
  weights; the final level copies best-patch centres (sharp texture). The nearest-neighbour field is upsampled.
- Seam blending: the colour offset along the hole edge is diffused (membrane / Jacobi) in a 3 px collar inside the hole.
- Only hole pixels are written back. Every other pixel is copied byte for byte from the input.
- Progress is monotonic (per sweep, weighted by level size). Stop terminates the worker; the engine also polls a flag.
- `runInpaint` uses this engine (batch 9 exports kept). Commits use `encodeRgbaLossless` (PNG; JPEG only above the cap).

## 3. Magic Eraser studio (`MagicRemoverStudio` in `studioViews.tsx`)
- Runs in `ImageEditWorkspace`. The toolbar **Eraser** and the Enhance tile both open it.
- Brush: "Add to remove mask" (violet highlight) or "Erase mask"; size 8–160; Quality: Fast / High Quality.
- Workspace controls: zoom / pan, Before / After, 15-step studio Undo / Redo, Reset, Cancel, progress + "Stop processing".
- **Remove selection** runs a pass on the native pixels. Each pass is stored as a native patch (the hole's bounding
  box), so undo / redo replays exactly. Passes can be repeated.
- **Apply** commits all passes once (`commitImagePixels`, ONE undo step, same frame).
- Empty mask: "Brush over an area to remove first". The old stage brush layer is removed (Grab Text boxes stay).

## 4. Two-layer Magic Grab (`app/lib/image/magicGrab.ts`, `magicGrabRun.ts`)
- Stages: Finding subject… → Cleaning background… → Separating layers…
- Subject: the cached / on-device mask, then the Batch 28 matte in the worker (guided edge snap + 75 % decontamination).
- `subjectBounds`: alpha ≥ 4 %, padded 2 px, clipped to the source region the element actually shows (crop / fit).
  The subject PNG is cropped to that box.
- `computeMagicGrabLayout`: the box corners go through `sourceToLocal` (crop, fit, flips), then the centre is rotated
  about the element centre (`localToPage`). For a plain element this reduces to
  `(el.x + bx/W·el.w, el.y + by/H·el.h, bw/W·el.w, bh/H·el.h)`.
- Background: hole = alpha > 4 %, disc-dilated 4–6 px (`grabDilateFor`), filled by the engine (High Quality), lossless.
- `commitMagicGrabLayers`: ONE `editPage`. The background keeps the image's id and frame. "Grabbed subject" (fill,
  full crop, same rotation) goes directly above it and is selected. Stale sources are refused.
- **Refine grab** studio: a Restore / Erase brush over a dimmed preview, then Grab (same pipeline, keep / drop overrides).

## 5. Grab Text (`app/lib/image/grabText.ts`)
- `prepareOcrImage`: 1st / 99th luma-percentile contrast stretch, plus a 2× Lanczos upsample below 1000 px; boxes map
  back by 1 / scale. Recognition uses the self-hosted `/ocr/*` tesseract engine (unchanged).
- `mergeOcrBlocks`: drops confidence < 35 % and empty text. Fragments sharing a baseline (≥ 50 % vertical overlap,
  gap ≤ 1.5 × height) are joined. Alignment comes from paragraph neighbours' shared edges (Batch 10 flags kept).
- `sampleTextStyle`: an Otsu split of the box. The class farther from the surrounding ring is the ink; the colour is
  the mean of the most confident 60 % of ink pixels. Weight 700 when the mean stroke run is > 13 % of the box height.
- `fontSizeFor`: clamp(boxH · page-per-source-px · 0.82, 8, 240).
- `buildTextRemovalMask`: glyph-aware (ink pixels plus an anti-alias margin), dilated 3 px, clipped to the padded box.
- Panel: block picker (all ticked except low confidence), **Edit** each block before converting, and the empty state
  "No readable text found in this image".
- Commit: ONE step = the cleaned background (lossless) + N "Grabbed text" layers above the image, selected.

## 6. Verification
- Unit tests (19): the inpaint redness-drop / gradient / outside-bit-identical / NaN / abort / progress pins,
  determinism, layout ±1 px (unrotated, rotated, cover + flip), the hole collar, decontamination, atomic commits,
  merge / Otsu / bold / font-size / glyph mask / prep.
  Mutants killed (5): outside preservation, rotation mapping, ink-class sampler, atomic grouping, glyph dilation.
- Smoke: B9-8, B9-9 and B14-3 are rewritten for the studio and the tight crop (same assertions on pixels, frame and one
  undo). New checks: B29-1..5. Live audit: 4/4 (see the ledger entry).
