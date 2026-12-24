# Batch 11: Animations top-level, 3D packs, charts, frames, mockups, grids

Status: implemented 2026-12-24 (uncommitted). schemaVersion stays 1; every new field is optional (`app/lib/zod.ts`).

## 1. Elements hierarchy (13 parents)
- Order: Shapes, Graphics, Photos, Videos, Audio, 3D, **Animations**, Tables, Sheets, Forms, Charts, Frames, Grids.
  3 columns; Grids (13th) sits in the middle column of row 5; arrow keys move between tiles.
- Graphics has no nested card. Mockups stays nested in Frames (one card + "See all Mockups") and is Frames' 8th chip.
- Search jump chips open Animations directly (`categoryPath("animations") === "Animations"`).

## 2. Motion (one engine: `lib/animation.ts`; tiles: lazy `lib/animationPresets.ts`)
- 54 element animations in 6 chips (Basic 13, Dynamic 13, Text 8, Photo 5, Emphasis 9, Exit 6); 16 page combos (+ Chill);
  16 transitions + None (Push, Diagonal Wipe, Blinds, Split, Chop, Zoom, Rotate Reveal, Lift, Match & Move ...).
- Elements › Animations and the Animate panel call the same actions; combo = page animations + matching transition, 1 undo step.
- Controls: direction, speed, delay, intensity, easing, animate-by (text), loop in Present (emphasis), Replay,
  Apply to all elements / pages, Clear. Speed 0.25–2.5 s and transitions 0.2–1.5 s unchanged.
- Previews run only on hover / focus (WAAPI, cancelled on leave). With nothing selected the drawer opens on Page Combos.
- Match & Move pairs elements by id, then type + content; falls back to a cross-fade. Present honours reduced motion.
- Static exports render the rest pose (every entrance / emphasis ends exactly on `restFrame`).

## 3. 3D (220+)
- 20 imported PNGs + Iconify Glossy kept; 200 procedural items in 7 lazy sub-packs (`lib/threeD/pack-*.ts`) built from
  `lighting.ts` primitives (silhouettes, volume / box / cylinder / sphere / torus renderers).
- Markup passes `sanitizeSvg` before insert; palette slots 0..2 = light / base / dark, so the toolbar tint
  (`lib/threeD/tint.ts`, tiny) and "Brand colour" recolour in 1 undo step. Recoloured copies get scoped gradient ids.

## 4. Charts (36 types, 42 ready-made presets)
- 16 new types (100% bar, lollipop, step, combo, polar, nested donut, gauge, pictogram, waterfall, slope, heatmap,
  KPI, stat row, bullet, timeline, split share). Presets (₹ sample data) in 6 chips; the 24-type library stays on "All".
- Panel: 10 palettes (9 + Brand Kit), subtitle, centre label, legend top / bottom / right / none, data labels
  value / % / none, number formats plain / ₹ Indian (₹1,25,000.00) / $ / % / compact, line width, donut hole.
- CSV: 512 KB cap, control characters stripped, row / series caps; export prefixes `'` on `= + - @ \t \r`.

## 5. Frames (142) + Mockups (24) and Grids (78)
- 7 frame chips (Basic, Badges, Organic, Ornate, Film, Letters A–Z, Numbers 0–9) + Mockups. Paths are normalised
  0..100, closed, validated by `NormPathSchema`; the element stores `framePath` / `frameChrome`, so rendering and
  export never need the pack. Toolbar: border width / colour, shadow, flip, pan / zoom, replace.
- Grids: 66 pack layouts (2–9 slots, angled cells as validated polygons) + 12 originals in 6 chips. Toolbar: spacing,
  padding, radius, gap colour, swap with next, shuffle, reset crops, clear all: 1 undo step each.

## 6. Performance / safety
- Every catalogue loads with `import()` when its section opens (`lib/lazyPacks.ts`); large grids render 36 tiles +
  "Load more (N remaining)" with fixed tile boxes (CLS 0). Startup JS 565.2 KB raw / 174.7 KB gz.
- No new runtime packages; no eval; CSP keeps `'wasm-unsafe-eval'` only.

## 7. Verification
- `tests/batch11-anim-3d-charts-frames-grids.test.ts` (25) + obsolete hierarchy / catalogue assertions updated in
  batch4c, batch6a, batch6B-graphics, batch6R and batch10. Mutation check: removing top-level Animations, the 3D sanitizer or
  the chart CSV guard each fails the suite.
- smoke.mjs B11-1…7 (+ N1 / T1 / T7 / N9 / X7b / H1 / H5 / H7 / F1 / B1 / B10-1 updated); drawer-jitter covers the
  13-tile landing, Animations / Charts / Frames / Grids chips and 3D Load more.
- Gate fixes: a page combo never puts a transition on the last page; the "Emphasis" trigger shows only for emphasis kinds;
  pack frames never reuse a built-in frame's name. Result: vitest 701/701, smoke 557/557, jitter 243 STABLE (CLS 0).
