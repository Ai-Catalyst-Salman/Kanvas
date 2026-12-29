# Batch 31: Canva-layout Adjust panel + border-safe local inpainting

Ledger: `B31-CANVA-ADJUST-PANEL-AND-INPAINT-BORDER-FIX`. Tests: `app/tests/batch31-canva-adjust-and-inpaint-fix.test.ts`.

## 1. Adjust panel (Edit image › Adjust)
- Layout: `← Adjust` + `×`; Select area pills All (default) / Background / Foreground; full-width Auto-adjust;
  White balance (Temperature blue→yellow track, Tint green→magenta track); Light (Brightness, Contrast, Highlights,
  Shadows, Whites, Blacks); Colour (Invert switch in the header, Vibrance, Saturation, Colour edit); Texture
  (Sharpness 0..100, Clarity, Vignette 0..100); sticky Reset adjustments (disabled when nothing is set).
- Rows: label, track with a centre zero tick (±100 sliders), double-click resets to 0, number box with free typing,
  clamped on blur / Enter, Escape reverts.
- Colour edit: up to 5 dominant round swatches (4-bit histogram + greedy distinct picks + 2 k-means passes). A swatch
  opens Hue / Saturation / Brightness (aria "Selected colour …") with a 40° cosine hue window × chroma gate; Reset colour.
- Areas: the cached subject matte (`getSubjectMask`, Modal when configured, else on-device) resized and feathered
  (≈0.4 % of the long edge); spinner "Finding subject…" on first use. The untouched area is byte-identical.

## 2. Pixel engine and storage
- `lib/image/adjustEngine.ts` (lazy chunk, worker op `adjust`): `applyAdjustments(src, params, alpha?)`,
  `applyAdjustLayers` (all → foreground → background), `computeAutoAdjust` (p2 / p50 / p98 headroom-limited brightness
  and contrast, grey-world temperature / tint, highlight / shadow recovery, vibrance when flat),
  `extractDominantColors`. All-zero params return a byte copy.
- Layering keeps old behaviour: All-area Brightness / Contrast / Saturation stay the CSS `adjust` (same formulas as the
  engine; presets, Batch 3 tests and smoke C3 unchanged). Everything else is baked into `src` as a lossless PNG.
- `ImageElement.adjustments?` (optional; legacy designs parse and render unchanged): `{ base, baseWidth?,
  baseHeight?, sig, area?, all?, foreground?, background? }`. Every bake starts from `base` (no compounding). `sig` =
  `sourceKey(src)`: when another tool changes `src`, the settings are stale and the new `src` becomes the base.
  Neutral layers commit `src = base` and drop `adjustments`. Replace image clears them.
- Because the adjusted pixels are in `src`, export (PNG / JPG / PDF / PPTX), `/view`, thumbnails and F5 show them
  with no renderer change. `specs/document.schema.json` regenerated.
- Live preview: ≤720 px proxy rendered on the next animation frame into a transient store (`store/adjustPreview.ts`;
  never saved). Commit: full resolution in the image worker on release / Enter / 400 ms settle, serialized (newest
  wins), applied only if `src` is unchanged: ONE `updateElements` = ONE undo step. Reset = ONE step.
- Frames (image fills) keep the CSS sliders only; pixel controls are disabled there.

## 3. Border-safe local inpainting (`lib/image/inpaintEngine.ts`)
- Root cause: PatchMatch accepted any fully known patch anywhere in the ROI (radius = whole level plus a global
  random sample), and the patch distance had no locality or perimeter term. Ornate frames inside the context window
  were copied into smooth holes (probe: up to 82 % of hole pixels > 25 off, max error 206).
- `perimeterStats`: ring 1–6 px outside the hole: per-channel median, 90th percentile colour spread, luminance std;
  smooth when spread ≤ 30.
- `perimeterGate` per level: smooth → only patches whose mean is within max(14, 1.6·spread) of the median, whose luma
  std is ≤ max(10, 2.5·perimeter std), inside a locality band max(3r+2, 0.4·hole span) around the hole (falls back
  to all patches with a strong penalty if none qualify); textured → all patches, soft quadratic colour penalty.
- Smooth perimeters: harmonic (Laplace) start at the coarsest level. After the fill, a cascadic `harmonicGuide`
  replaces any pixel more than max(30, 2.5·spread) from the harmonic interpolation.
- Magic Grab: Modal cutout / LaMa first when configured (unchanged); otherwise the improved local engine with the
  existing 4–6 px dilation and feathered paste.

## 4. Smoke
- B27-5: only the precondition changed (trigger on screen instead of "within 144 px of the right edge"; the Batch 30
  toolbar wraps). Popover viewport clamp and zero-sideways-scroll assertions are unchanged.
- B31-1..5 added: layout + sliders + boxes + swatches + Reset / undo; Auto-adjust, Invert, Background area, undo /
  redo, F5; Magic Grab on a framed beige photo; 0 overflow at 1440 / 1024 / 768 / 375; 0 console / CSP errors.
- Live caveat: the smoke mock subject model keys on the top-left colour, so the live framed photo uses a tan checker
  frame. The dark checkerboard frame is covered by the unit tests (5 geometries, fast + high).

## 5. Verification
- typecheck 0; lint 0 / 0; vitest 1214 / 1214 (51 files; `--no-file-parallelism`). In parallel runs batch10's
  "3D catalogue items" can fail when its lazy 3D chunk resolves early (B31 does not touch it; 42 / 42 alone).
- Mutants 6 / 6 killed: hue cutoff, hue falloff shape, Fg/Bg mask isolation, Invert math, perimeter smoothness
  (gate + guard), source gating.
- Build: startup JS `/` 580.0 KB (+0.0); 0 `.map` under `.next/static`; 0 secret values in client chunks (only the
  two NEXT_PUBLIC_ Google values); package.json and .env.local untouched.
- Live (127.0.0.1:3101, fake-Google + fake-AI preloads) 5 / 5; drawer jitter 261 STABLE, CLS 0; smoke 641 / 641 (B27-5 + B31-1..5 pass;
  0 outbound: 80 provider / Google requests all answered by the local preloads, 0 refused).
