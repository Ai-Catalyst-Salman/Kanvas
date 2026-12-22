# Batch 6S — Elements › Shapes at Canva-Pro depth

Completed 2026-12-22 · milestone `B6S` · obligation `elements.shapes_deep` · not committed.

Scope: the Shapes parent and its sub-categories, shape and line drawing and editing on the canvas,
the contextual Shape and Line toolbars, Copy style and Download selection for shapes and lines,
and their exports. The 3 × 3 Elements landing, header, rail, Home, Account popover, Drive OAuth and
the other 8 parent catalogues are unchanged.

## 1. Live capture (Phase 1)

`specs/parity/elements-capture-6S-shapes.json`, read-only over CDP 9222. Structure and generic labels
only: no assets, no user recents, no screenshots. Only "See all" and "Go back" were clicked; the panel
was left as found.

- Canva's Shapes drill-down has 16 sections. Each has a header, a "See all" button and a carousel with
  "Next page of list". Tiles read "Add <name> graphic to the canvas".
- Canva's See all is a plain grid with no chips and no search. **The 6S brief asks for a sticky header,
  scoped search and Filled / Outline / Lines chips, so Easel follows the brief here.**
- The toolbars were not captured live: selecting or inserting a shape would have touched the user's
  design. Toolbar behaviour follows the brief.
- Canva's 15 named sections map into Easel's 9 sub-categories (`easelMapping` in the capture).

## 2. Catalogue: 9 sub-categories, 111 distinct shapes, 204 presets

All shapes are original procedural SVG paths (`lib/shapeLibrary.ts`, `lib/shapes.ts`), with no
downloaded or hot-linked assets. Every filled, non-gradient shape also has an `-outline` twin
(transparent fill, 8 px `#111827` border).

| # | Sub-category | Distinct | Outline twins | Total | Highlights |
|---|---|---|---|---|---|
| 1 | Lines & Connectors | 15 | 0 | 15 | Line, Dashed, Dotted, Arrow, Double Arrow, Open Arrow, Circle / Hollow-circle / Square / Bar / Diamond ends, Elbow and Curved Connector, Thick Divider, Divider |
| 2 | Basic Geometric | 18 | 16 | 34 | Square, Rounded Square, Circle, Oval, 3 triangles, Diamond, Parallelogram, Trapezoid, Semicircle, Quarter Circle, Arch, Pill, Ring, Plus, 2 gradients |
| 3 | Polygons | 9 | 9 | 18 | Pentagon → Dodecagon, Shield, Chevron, House |
| 4 | Stars & Bursts | 12 | 11 | 23 | 4/5/6/8/10/12/16-point stars, Starburst, 24-Point Sunburst, Scalloped Seal, Curved Sparkle, Gradient Star |
| 5 | Arrows & Pointers | 12 | 12 | 24 | Right/Left/Up/Down, Left-Right, Up-Down, Block Chevron, Notched, Bent, U-Turn, Pentagon Pointer, Ribbon Arrow |
| 6 | Flowchart | 14 | 14 | 28 | Process, Decision, Terminator, Data, Document, Multi-Document, Predefined Process, Database, Delay, Manual Input, Preparation, Merge, Connector Circle, Summing Junction |
| 7 | Speech Bubbles & Callouts | 9 | 9 | 18 | Rounded / Square / Round bubbles, Thought Cloud, Explosion Burst, Top / Bottom / Left / Right Pointer Callouts |
| 8 | Banners, Ribbons & Badges | 9 | 9 | 18 | Horizontal Ribbon, Swallowtail Flag, Curved Ribbon, Bookmark, Ticket Stub, Price Tag, Shield Crest, Wavy Badge, Corner-Fold Note |
| 9 | Organic, Clouds, Hearts & Symbols | 13 | 13 | 26 | Heart, Cloud, Teardrop, Organic Blobs 1–4, Arch Window, Crescent Moon, Lightning Bolt, Sun, Clover, Leaf |
| | **Total** | **111** | **93** | **204** | |

All earlier saved preset ids are kept and still resolve, as are their names (`square`, `line-dashed`,
`star-5`, `bubble-rounded`, `gradient-*`, and the rest). Existing documents open unchanged.

## 3. Drawer

- **Shapes drill-down** shows Recently used / Starred, then 9 carousels of 4 tiles. "Previous page of
  <section>" and "Next page of <section>" arrows sit over the grid, so paging moves nothing. Each
  carousel has "See all <section>".
- **See all** (`ShapesSeeAll`) has:
  - a sticky header with "Back to Shapes" and the section heading
  - scoped search: only the item's own title and tags count, so "burst" in Stars & Bursts finds
    Starburst and Sunburst rather than every star
  - All / Filled / Outline / Lines chips
  - `CatalogGrid`, which renders 24 at a time on top of placeholders that reserve the full height
    (zero layout shift)
  - the "…" menu with Star / Unstar and See more like this
- **Elements search** is unchanged. Category jumps now match at word starts, so "chart" goes to Charts
  rather than to "Flowchart".
- **No heavy filters** on tiles: thumbnails are the canvas renderer itself (`ShapeThumb` → `ShapeSvg`),
  with no `<filter>` and no blur.

## 4. Canvas and toolbars

**Data model** (additive, optional, `schemaVersion` 1; `specs/document.schema.json` regenerated):

- `ShapeElement` gains `preset`, `rounding` (0–100), `flipX`, `flipY`, `text` (`ShapeText`),
  `lineType` (straight / elbow / curved) and `endpoints` (0..1 fractions).
- Shape kind gains `custom`. Caps gain `open-arrow`, `bar`, `circle-hollow` and `square-hollow`.
- Dash styles gain `long-dash` and `short-dash`.

**Shape toolbar** (`components/editor/ShapeToolbar.tsx`):

- **Change shape:** sections of filled shapes. Only the geometry changes. Fill, gradient, border,
  rounding (as a share of the corner), text, size, position, rotation, opacity and flips are kept,
  in one undo step.
- **Fill colour:** Solid / Linear / Radial; No colour; Document colours; Brand Kit (active kit);
  24 defaults; custom colour input and hex.
- **Border:** None / Solid / Long dash / Short dash / Dotted; weight 0–24; colour; corner rounding
  0–100 % on rectangles, bubbles, triangles, diamonds, polygons and stars.
- **Text inside the shape:** double-click or Enter edits it.
  - The font button opens the font drawer, and `applyFont` / `applyFontStyle` handle shape text.
  - Size ± and typed size; colour; B / I / U.
  - Horizontal L / C / R and vertical Top / Middle / Bottom.
  - The text is sanitized on save.
- **Flip** horizontal / vertical.
- The existing Animate, Position, Transparency, Lock, Link, Alt text, Copy style and layer controls
  are kept.

**Line toolbar:**

- Colour; Line style Solid / Dashed / Dotted with weight 1–24.
- Line start / Line end: None, Open arrow, Filled arrow, Bar, Hollow circle, Filled circle,
  Hollow square, Filled square, Diamond.
- Straight / Elbow / Curved.
- Add / Edit label: a white badge centred on the path's midpoint, in % of the box.
- Lines have start and end handles; dragging refits the box, and Shift snaps to 45°.

**Undo:** every click is one step. Slider drags group into one step on pointer-up, typed values and
colour drags coalesce, and browsing, searching, chips and stars are 0 steps.

**Right-click:**

- Copy style copies between shapes (fill / gradient, border, rounding, text style; the target keeps its
  words), between lines (colour, weight, dash, caps, type), shape → line and line → shape. One step.
- A single shape or line gets a Shape / Line group with **Download selection**: a 2× PNG rendered by
  the editor's own renderer.

## 5. Exports

| Format | How shapes / lines export | Verified by |
|---|---|---|
| SVG (vector) | The shape's own `<svg>` is copied: path, rounded corners, fill, gradient, dash, flips, line path and cap marks. Text becomes `<text>`/`<tspan>`. Sanitized: no data-* hints, no foreignObject, no remote URLs | smoke S7: rounded hexagon (fill, 8 px 12-12 dash), "Hello"/"6S" tspans, 3-segment elbow path, `<circle>` + `<polygon>` caps |
| PNG 1× / 2× / 3×, transparent option | foreignObject render of PageView, with fonts inlined and nothing remote, so the canvas is never tainted and it works offline | smoke S7 pixel check (hexagon fill `#e11d48`, both line ends); unit test on the page SVG (2160 px at 2×, transparent, no remote URLs) |
| JPG · PDF · GIF | Same PageView raster path as PNG | Not pixel-checked separately in 6S (shared renderer) |
| PPTX | Native when PowerPoint matches exactly: rect / ellipse / triangle / diamond / polygons, flat straight lines with supported ends, all dashes (`lgDash`, `sysDash`), flips, and text inside native shapes. Everything else becomes a picture: library shapes, rounded triangle / diamond, slanted / elbow / curved lines, bar or hollow caps, labelled lines, custom-font text | unit tests on `pptxPlan` |

## 6. Verification (Phase 5)

1. Port 3101 was held by a `next start -p 3101` server started outside this session (PID 10564). With
   the user's permission it was stopped by PID, which freed the port.
2. `npm run typecheck` 0 · `npm run lint` 0.
3. `npm test`: 420/420 across 21 files, including 21 in `tests/batch6S-shapes.test.ts`.
4. `npm run build` succeeded. Production output (247 files): 0 `GOCSPX-`, 0 supabase. A stale
   `.next/dev` folder from an earlier dev run is not production output. The 2 CSS optimizer warnings
   about `::highlight()` predate 6S.
5. `node scripts/drawer-jitter.mjs http://localhost:3101`: 100/100 transitions stable, CLS 0. That is
   42 earlier ones plus 58 for 6S: Shapes paging, 9 See all views × 4 chips, and the backs.
6. `node scripts/smoke.mjs http://localhost:3101` twice in a row: 474/474 both times, with 0 console
   errors and 0 unhandled rejections. The new S1–S7 checks cover Shapes → See all → insert → type →
   fill + dash + rounding → switcher with undo / redo → line ends + elbow + endpoint drag →
   Download selection → SVG and PNG.
7. Elements open in production (7 runs): median 8.6 ms, with one 19 ms outlier (budget < 15 ms;
   6R measured 6.7 ms). Shapes drill-down median 12.1 ms.
8. Server PID 2976 was stopped and no orphans remain. Temp and scratch files were deleted
   (`node-compile-cache` kept).

## 7. Not done / notes

- Canva's live toolbars were not captured (see §1). Toolbar behaviour follows the brief.
- JPG, PDF and GIF share the PNG renderer and were not pixel-checked separately in this batch.
- The PPTX picture fallback is exact but not editable as a shape in PowerPoint.
- One earlier smoke attempt logged a transient `net::ERR_CONNECTION_CLOSED` from an external host.
  It did not recur in the two passing runs, and the smoke now records the failing URL for any
  console error.
