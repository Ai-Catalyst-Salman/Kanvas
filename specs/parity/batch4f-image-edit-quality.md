# Batch 4F — Image Edit parity and image export quality

Status: done (2026-12-19). Ledger: milestone `B4F`; obligations `schema.batch4f`, `image.edit_tools`,
`image.filter_dropdown`, `image.duotone`, `image.edit_undo`, `export.image_quality`, `export.look_fidelity`,
`shell.image_edit_stability`. Builds on Batch 3 (`batch3-images-templates.md`, Edit image panel) and Batch 4
(`batch4-export-present.md`, Download panel).

## 0. Capture

REA attached read-only to `http://127.0.0.1:9222` (`list_browser_targets`, evidence
`ev_f674f2b1d1d4498320c5344546142c9ef822f3d35436bab8e01bff7438b89031`). The only page target was Canva's
**Home** page (`https://www.canva.com/`), with no design open. Read-only mode does not allow navigating, clicking
or opening a design, so the Image Edit panel (Filter dropdown, Duotone → Custom, Tools) **was not captured**.
No cookies, tokens, storage or script bundles were read, and no screenshots were taken. The layout below is a
clean-room design that follows the structure named in the task: Tools, a Filter dropdown with intensity and
reset, and Duotone with Custom highlight/shadow pickers. All wording, presets, colours and maths are original.

`schemaVersion` stays **1**. Every new field is optional, and older documents parse unchanged
(`specs/document.schema.json` regenerated: +99 lines, additive). There is no backend and no Supabase.

## 1. Schema (additive, optional)

| Where | Field | Type |
| --- | --- | --- |
| `ImageElement`, `ImageFill` (frames, grid slots) | `filterIntensity?` | 0–100. Strength of the `filter` preset; absent = 100 |
| same | `duotone?` | `{ highlight: #rrggbb, shadow: #rrggbb, intensity: 0–100 (default 100), preset: string ≤ 32 (default "custom") }` |

The stored `adjust` is always the preset **already scaled** by the intensity. Every renderer (canvas, thumbnails,
Present, `/view`, exporters) reads the same numbers and never needs to know about intensity.

## 2. Edit image panel (left side panel, 340 px)

| Section | Contents |
| --- | --- |
| **Tools → Enhance** | Adjust (Batch 3 sliders), **Auto enhance** (bounded ±25 brightness / contrast / saturation from 64 px image statistics; neutral if the pixels can't be read), **Blur** (sub-view with an intensity slider and "Remove blur") |
| **Tools → Edit** | Crop (images only), Flip H, Flip V, Shadows |
| **Filter** (dropdown) | A button showing the current filter (`Filter, current: Retro` / `None` / `Custom`) opens a 3-column grid of None + 8 presets (Gentle, Retro, B&W, Noir, Golden, Frost, Pop, Matte). With a preset active: a **Filter intensity** 0–100 slider and **Reset filter** |
| **Duotone** | 4-column grid: None, 8 original pairs (Citrus, Lagoon, Orchid, Forest, Ember, Slate, Sunset, Mint) and **Custom**. When a duotone is active: a **Duotone intensity** slider |
| **Duotone → Custom** | Sub-view: live preview, **Highlights** and **Shadows** colour pickers (hex shown), Duotone intensity, **Remove duotone**, Go back |

Hand adjustments made in Adjust turn the preset into "Custom" (`filter: "none"`, the intensity is cleared).
Duotone is independent of the filter and the adjustments, and the two can be combined.

## 3. Rendering (non-destructive)

The source image is never rewritten. The CSS filter is `adjust…` then `url(#easel-duo-<shadow>-<highlight>-<k>)`.
The duotone is an inline SVG `<filter>` (`components/editor/DuotoneFilter.tsx`, `color-interpolation-filters: sRGB`):

1. `feColorMatrix`: Rec. 709 luminance into R, G and B
2. `feComponentTransfer` tables: luminance 0 → shadow, 1 → highlight
3. `feComposite arithmetic`: `(1 − k)·original + k·duotone`

The id is derived from the look, so two React roots (stage + thumbnails) never disagree and duplicates are
harmless. For HTML `<img>`, the filter sits in a zero-size, layout-neutral `<svg>` (never `display:none`, which
would disable it). Frames and grid slots put it in their own `<defs>`. `lib/duotone.ts#duotonePixel` is the
reference implementation used by the unit tests.

## 4. Undo (zundo)

Each control is **one undo step**. Filter preset, Reset filter, Duotone preset, Custom start, Remove duotone and
Auto enhance are single patches. Slider drags (Filter intensity, Duotone intensity, Blur) and colour-picker drags
coalesce through `sliderGesture` / coalesce keys, so a drag is one step. All of this works the same on a frame's
image. Copy style carries `filterIntensity` and `duotone`.

## 5. Image export quality (Share → Download)

| Format | Control |
| --- | --- |
| PNG / JPG | **Size**: a 1× / 2× / 3× radio group (arrow-key navigable). The hint shows the exact output pixels, clamped by `safeScale` to the 60 MP / 16,000 px canvas limits, with "(reduced to fit the browser's limit)" when that applies |
| JPG | **Quality** 10–100 → encoder quality 0.1–1 (`jpgQuality`) |
| PNG | **PNG quality**: *Best* (lossless) or *Smaller file* (≤ 256 colours, alpha kept, via `gifenc` quantize → palette, then the normal lossless PNG encoder) |
| PNG | Transparent background (unchanged) |

**Preserved looks:** PNG/JPG/PDF/GIF serialize the same DOM as the editor, so filters, filter intensity and
duotone (inline SVG filter), palette-tinted graphics (4E-1) and embedded fonts (4E-2/4E-3, only the families used)
all export as they look. SVG export embeds any image with a look (adjust, filter, duotone) as a rendered PNG per
element, so the look is kept. PPTX already renders images as 2× pictures through the same renderer, so the look is
baked in (not editable in PowerPoint).

**Zero layout shift:** the radio groups and the Filter / Duotone sections have fixed heights. Hints are single-line
and truncated. Switching Size or PNG quality, opening or closing the Filter dropdown, and entering or leaving
Duotone → Custom move no box: stage, page, top/bottom bars, side panel and Download dialog (smoke Q6). Drawer
open/close/switch is still covered by `scripts/drawer-jitter.mjs` (all STABLE, CLS 0).

## 6. Verification

- `npm run typecheck`, `npm run lint`: clean
- `npm test`: 302/302 (286 earlier + 16 in `tests/batch4f.test.ts`: schema back-compat and validation, duotone
  maths/tables/ids, CSS filter order, SVG raster detection, preset scaling, auto-enhance bounds, one step per action
  incl. coalesced drags and frames, Copy style, scales/JPG quality/canvas clamp, ≤ 256-colour reduction keeping alpha)
- `npm run schema`: regenerated, schemaVersion 1
- `npm run build` (TEMP/TMP on `D:\rea-tmp`)
- `node scripts/drawer-jitter.mjs http://localhost:3101`: 12/12 STABLE, CLS 0
- `node scripts/smoke.mjs http://localhost:3101`: 368/368 (344 earlier, with C2 opening the Filter dropdown and
  D3/D4/D8/F7/G8/H10 using the Size radios; + IE1–IE4 Image Edit; + Q0–Q6 export quality and stability)

## 7. Not done

- Canva's Image Edit panel was not captured (see §0); preset names, colours and layout are clean-room
- No AI/"Magic" tools (background remover, Magic Eraser/Edit/Grab, upscaling); Auto enhance is a deterministic
  statistics heuristic, not ML
- Duotone presets are fixed (8); custom pairs are not saved to a library or to Brand Kit
- "Smaller file" PNG is palette-reduced pixels in a truecolour PNG (the browser encoder), not an indexed PNG-8
  file, so the savings are modest on photos
- No DPI/print-size or colour-profile (CMYK) options; PDF keeps its own presets (not 1×/2×/3×)
- PPTX images carry the look baked into the picture; filters and duotone are not editable in PowerPoint
