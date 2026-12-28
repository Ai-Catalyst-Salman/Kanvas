# Batch 27: custom size per page, unified Elements search, Layers manager

Ledger: `B27-CUSTOM-SIZE-PER-PAGE-UNIFIED-SEARCH-LAYERS`. Tests: `app/tests/batch27-custom-size-search-layers.test.ts`.

## 1. The px=16 bug and one dimension field everywhere
- **Root cause:** `ResizePopover` ran `clampPage()` (min 16) inside the inputs' `onChange`, so the first
  keystroke "1" became 16 and "1920" could never be typed.
- **`components/ui/DimensionInput.tsx`:** a text field holding a free draft while focused.
  - `sanitizeDraft` keeps digits plus one "."; "," becomes ".".
  - Commits only on blur / Enter / Apply (`commitDraft`: round, clamp, empty → previous value).
  - Escape reverts. Out of range: `aria-invalid` plus the hint "Use 16 px – 10000 px".
  - `SizeFields` = W / H + Units (px / in / mm / cm, 96 DPI) + aspect lock (ratio taken when locked).
- **Used by:** Home › Custom size (textbox "Custom width" / "Custom height"); TopBar Resize (spinbutton
  "Width" / "Height", one undo step); New page › Custom; Inspector W / H (Position popover, "Element width" /
  "Element height", 1–10000, disabled when locked, honours the element's lockAspect).
- **`Popover` (`editor/ui.tsx`):** each time it opens it shifts its panel into the viewport (8 px margin). The
  Position panel used to run 71 px past the right edge at 1440. Focusing its height field then scrolled the
  overflow-hidden app root 58 px sideways, and the next click went to the wrong place.

## 2. True per-page sizes (schemaVersion 1, optional fields only)
- `PageSchema.width? / height?` (16–10000). `getPageSize(doc, page)` falls back to `doc.size`. Legacy JSON parses
  unchanged; a page stores its own size only when it differs from the document's.
- **Store:**
  - `addPage` copies the source page's size; `addPageWithSize(w, h)` adds a sized page.
  - `resizePage` scales one page's content.
  - `resizeDesign` scales every page from its own size and clears per-page sizes.
  - Every action is one undo step.
- **Honoured by:**
  - Stage (fit, insert centre, snapping, guides, crop, align to page), PageStrip thumbnails, Grid View.
  - Present / Presenter / SlidePlayer, and /view (Viewer artboard, filmstrip, grid, CinemaPresent).
  - Drive thumbnail.
  - Export: PNG / JPG / SVG / PDF per page; PPTX / GIF fit each page into the deck size (`fitPageToDocument`).
- **Page strip:** `+` ("Add page") adds a same-size page; `▾` ("Custom size for a new page") opens "New page size".
  - The menu opens upward, fixed and viewport-clamped.
  - Choices: Same as current page, the 6 presets (16:9 1920×1080, Instagram Post 1080×1080, Story / Reel
    1080×1920, A4 Portrait 794×1123, Poster 1414×2000, Flyer 1080×1350), and Custom (W / H / unit / lock →
    "Add custom page").
- **Resize popover:** with more than one page, the radio "Current page only" / "All pages".

## 3. Unified Elements search (`lib/elementsSearch.ts`)
- **The top box searches every catalogue at once:** graphics, shapes, lines, frames, grids, charts, stickers, icons,
  3D, animations, tables, sheets, forms. Synonyms are used only when the exact words hit nothing.
- **All view:** ≤ 6 per section (`SECTION_PREVIEW`); "See all <section>" opens that pill. Pills for 3D, animations,
  tables, sheets and forms appear only when they have hits.
- **Insert:** results use the existing insert handlers.
- **Stock:** photo / video search is debounced 280 ms (`STOCK_DEBOUNCE_MS`) and every new query aborts the
  previous one (`AbortController`).
- **No hits:** shows suggested tags (`data-empty-suggestions`). Videos and audio have no catalogue yet.

## 4. Layers (`components/editor/panels/LayersPanel.tsx`, `lib/layers.ts`)
- **Opening:** "Layers" sits on every selection-toolbar variant (before Lock) and opens side panel `layers` (340 px).
- **Tabs:** All (N) / Overlapping (M); overlapping = boxes intersecting the selection's.
- **Arrange bar:** Forward / Backward / To front / To back, disabled at the ends.
- **Stack (top first):**
  - Each row has a thumbnail and a name; double-click renames it (≤ 200 chars, empty → default).
  - Click selects, Shift+click adds to the selection.
  - Drag (`application/x-kanvas-layer`) shows a purple insertion line; Move up / down buttons do the same.
  - Per row: Lock / Hide / Duplicate / Delete (Delete is disabled while the row is locked).
  - Background row with its colour.
- **`visible === false`:** off the canvas and every export (`withoutHiddenLayers`; JSON keeps it). Hidden layers
  cannot be selected: marquee, Ctrl+A and snapping skip them.
- **`locked`:** blocks move, resize, edit and delete.
- **Undo:** everything is one undo step.

## 5. Verification
- Unit: 17 tests, 4 mutants killed (clamp in onChange, page size ignored, single-section search, locked delete).
- Smoke B27-1..7 and live audit: typing on all four surfaces, 1080×1920 beside 1920×1080 (stage, thumbnails,
  /view), circle / frame / wedding, Layers hide / lock / undo, 375 / 768 / 1024 / 1440 with 0 px overflow.
- Smoke N6 now expects the 6-tile All preview plus "See all graphics" (Batch 27 cap); the Graphics pill check
  still expects at least 24 library arrows.
