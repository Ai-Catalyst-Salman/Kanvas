# Batch 6B — Elements › Graphics at Canva-Pro depth

Capture: `specs/parity/elements-capture-6B-graphics.json` (live Canva, structure only; no assets, no design changes).
Canva pattern: drill-down head (Go back · Graphics · search · Show filters), titled sections of 5-tile carousels
with "See all" + "Next page", tiles "Add <title> graphic to the canvas" + "Show details", See all = back + grid.

## Library (static, lazy, original)
- `scripts/build-graphics-manifest.mjs` draws 330 clean-room procedural SVGs (11 packs × 30) → `public/graphics/graphics-v1.json`
  (66 KB metadata: name, section, tags, w/h, palette slots, styles) + `public/graphics/packs/<section>.json` (bodies).
- 12 sections: Featured & Recommended (28 curated + 6 built-in illustrations), Lines & Dividers, Arrows & Pointers,
  Badges & Ribbons, Abstract & Organic Blobs, Geometric & Patterns, Floral & Botanical, Event & Celebration
  (wedding dividers, mandalas, corner ornaments, confetti, balloons, crowns, sparkles, diya, rings, fireworks),
  Business & Infographic, Social & UI Elements, Hand-drawn & Doodles, Decorative Borders & Corners + Stickers & Reactions.
- Each artwork has 1–5 plain-hex slots (most 3–5); there is no script, `on*`, href, `<filter>`, `<image>` or remote URL. Bodies are re-sanitised at insert and render.
- Built-in 4E-1 artwork keeps its collection name ("Illustrations", …) and lives in the matching section.
- `lib/graphicsLibrary.ts`: the manifest is fetched once, when Graphics opens or a search needs it. A pack is fetched once, when its carousel nears the viewport
  or one of its tiles mounts. No JSON import exists anywhere in client code; the build has 0 artwork bytes in JS.

## Drawer
- Graphics shows Recently used / Starred (scoped, hidden when empty), the nested 3D / Animations sections (6R), 12 section carousels and Stickers
  (4 per page, overlaid Previous / Next, fixed 76 px rows), and Icons (built-in + live Iconify).
- See all: sticky "← Back to Graphics", scoped search, 12 section chips, style chips (All / Flat / Outline / Duotone /
  Hand-drawn / Gradient / Minimal) and a 24-at-a-time pre-sized grid.
- Filters popover (colour / orientation / style / motion / Clear all) narrows library + built-ins. A graphics search also lists
  live Iconify icons, which are tinted by the colour filter rather than hidden.
- Every tile has the "…" menu: title, Graphics · section, clickable tags, Star / Unstar (`.easel/starred-elements.json`) and
  See more like this. Recents and stars store the insert payload, so they work before the manifest loads.

## Recolouring (`lib/svgPalette.ts`, `components/editor/GraphicToolbar.tsx`)
- Slots are the ordered distinct solid colours in fill / stroke / stop-color / color, as attributes or styles. `#rgb`, `rgb()`/`rgba(…,1)`
  and CSS names normalise to `#rrggbb`. `none`, `transparent`, `currentColor`, `url(#…)` and translucent rgba are kept and never become slots.
- Overrides live in the existing optional `colors` array; the markup is never rewritten. `renderedSvgMarkup` caches
  recolour + flip + sanitise (bounded LRU), so moving or resizing never re-parses.
- Toolbar: up to 5 slot swatches, each opening the shared picker (Document colours, Brand Kit, Default colours, custom, hex),
  plus Reset colours (disabled without overrides) and Flip (horizontal / vertical). A pick or reset = 1 undo step; a custom drag coalesces.
- Schema: optional `flipX` / `flipY` on SVG elements (additive, schemaVersion 1); `specs/document.schema.json` regenerated.
- The flip is baked into the artwork (`<g transform>` about the viewBox centre), so canvas, raster and vector exports agree.
- Copy style (graphic → graphic) copies slot overrides, opacity, shadow, flip and animation. Right-click → Graphic › Download selection.

## Exports
- PNG / JPG / PDF / GIF render the same recoloured, flipped DOM. SVG copies the rendered `<svg>` (vector, offline). PPTX places
  the graphic as a picture, as drawn. No remote URLs, so no tainted canvas.

## Verification (2026-12-22)
- typecheck 0, lint 0; `npm test` 438/438 (22 files; + 18 in `tests/batch6B-graphics.test.ts`; batch6a "planned" rule now
  includes Graphics, same strictness).
- build: 0 `GOCSPX-`, 0 hosted-DB strings, 0 pack bodies in `.next/static`; initial chunks 564.7 KB (173.7 KB gz) carry no 6B code.
- 3101: drawer-jitter 156/156 STABLE, CLS 0; smoke 481/481 with 0 console errors and 0 unhandled rejections. N2/N3/N6/T5/T6 were moved to the
  new layout; the new 6B block (B1–B7) covers carousels, See all, the Hand-drawn filter, Mandala insert, 2 slot edits + undo / redo
  + reset + flip, Download selection, and recoloured hexes in the SVG text and PNG pixels.
- Speed (in-page): Elements open 10.4 ms median; Graphics drill-down 29.9 ms median, 72.6 ms cold (incl. manifest + pack).

## Not done / notes
- Canva's graphic toolbar was not captured live, because selecting a graphic would modify the user's design.
- Slots beyond 5 (some built-in 4E-1 art has 6) stay at their original colours.
- Smoke check ids B1–B7 for 6B reuse the letter of the older B-block (labels differ).
