# Batch 6A — Elements panel shell, Browse categories, search/filters, Recently used/Starred, drill-downs

Status: built, not committed. Ledger milestone `B6A`, with obligations `elements.shell`, `elements.search_filters` and `elements.drilldown`.

## 0. Scope

This batch builds the Elements panel shell, its navigation and its shared state. It does not add deep content for any category.

Later batches add the deep catalogues:

| Batch | Categories |
|---|---|
| 6B | Graphics |
| 6C | Shapes, 3D, Animations |
| 6D | Photos, Frames, Grids, Mockups |
| 6E | Tables, Charts, Sheets, Forms |
| 6F | Videos, Audio |

Nothing outside the Elements panel changed. That covers the top bar, the left rail, the theme, Home, the account popover and the OAuth flow.

Other constraints held:

- No Supabase.
- `schemaVersion` stays 1, and the document schema is unchanged.
- `.env.local` is untouched and git-ignored.
- No client secret anywhere.
- `devIndicators: false` is kept.

## 1. Reference (read-only inspection)

The Canva Pro Elements tab was inspected over CDP on port 9222 in read-only mode. The inspection used only screenshots and the accessibility tree. It did not click, navigate, or read cookies, storage or bundles. Scratch screenshots were kept outside `specs/` and deleted afterwards.

Observed layout:

- **Search field:** rounded, about 46 px tall with a 12 px radius, magnifier icon, placeholder "Search elements".
- **Recent items:** a sideways strip, where each item has a details (`…`) button.
- **Heading:** "Browse categories".
- **Grid:** 3 columns of squircle icons about 64 px, with layered, tilted back plates in vivid colours and labels below.
- **Scrollbar:** thin.

Easel's version uses its own icons, colours and copy. No Canva assets are used.

## 2. Landing view (`ElementsPanel.tsx`)

The landing view stacks these parts, top to bottom.

**Sticky header.** It holds the `Search elements` field (`elements/SearchFilter.tsx`):

- It is a 40 px field with a 12 px radius, a clear (×) button and a sliders **Filters** trigger.
- The trigger shows a badge with the number of active filters.
- While searching or filtering, the header also shows the **Result type** tabs: All, Graphics, Photos, Shapes, Lines, Frames, Grids, Charts and Stickers.

**Recently used** and **Starred** strips (`elements/Strips.tsx`):

- Each is a single row of fixed 56 px tiles inside a 60 px band.
- Each strip is hidden while empty.
- Tiles insert on click or drag.
- Every tile has the `…` info button.

**Browse categories** (`elements/CategoryGrid.tsx`):

- 14 tiles, 3 per row, each a fixed 104 px tall:
  - Shapes | Graphics | Photos
  - Videos | 3D | Forms
  - Animations | Audio | Sheets
  - Tables | Charts | Frames
  - Grids | Mockups
- Icons (`elements/CategoryIcons.tsx`) are layered SVG squircles: a tilted light back plate, a soft shadow, a gradient front plate with a top highlight, and a white glyph.

**Quick sections.** The earlier sections follow unchanged: Graphics, Photos, Basic shapes, Lines, Frames, Stickers, Tables, Grids and Charts. Their "See all" links now open the matching drill-down. Photos and the Charts row still open their existing full views.

## 3. Search, filters and recent searches

All of this lives in `lib/elements.ts` and `store/elements.ts`.

**Catalogue registry.** `elementCatalog()` indexes every existing Easel element:

- shape presets and lines
- graphics and stickers
- frames
- tables and grids
- chart presets (in the classic theme)

Each entry's key matches the key the Recently used strip already uses (for example `graphic:rocket` or `chart:pie:classic`). Each entry also records its category, collection, chip, tags, colours, orientation, styles and motion.

**Search.** It matches titles, tags, collections and category names, and every search term must match.

- Results from the local catalogue are instant.
- The stock photo and icon searches are network-backed and debounced.
- Categories whose name or keywords match the query appear as jump chips.

**Filters.** One typed state, `ElementFilters`, is shared by the landing results and every drill-down. Batches 6B–6F only need to add catalogue entries for the filters to apply to them.

- **Colour:** 10 swatches plus a custom hex input, matched by hue family with a lightness band (greys and near-black/white are matched as neutrals).
- **Orientation:** All, Square, Vertical, Horizontal.
- **Style:** All, Flat, Outline, Duotone, Hand-drawn, Gradient, Minimal, Isometric.
- **Motion:** All, Static, Animated.
- An active-count badge and a **Clear all** button.

No catalogue item is Hand-drawn or Isometric yet, so those filters return an honest empty state with a **Clear filters** button. While filters are on, stock photos and Iconify icons are hidden and a note explains why.

**Recent searches.**

- A query is remembered after a 1.2 s pause or on Enter.
- Focusing the empty field shows the recent searches as chips. Each chip can be removed, and **Clear recent searches** removes them all.
- Keyword suggestions appear under them.
- They are stored per browser under `easel:element-searches:v1`, in a validated envelope.

## 4. Drill-down shell and the `…` info popover

### Drill-down (`elements/DrillDown.tsx`)

**Header.** It is sticky and holds:

- a back button labelled "← <Category>" (accessible name "Back to all elements")
- a scoped search (`Search <category>`) with the Filters trigger
- `All` plus the category's chips, in a sideways tab list

**Content by category:**

| Category | Content |
|---|---|
| Shapes | Grouped sections; chips: Basic shapes, Polygons, Stars, Speech bubbles, Gradients, Lines |
| Graphics | 6 graphic categories, Stickers and Icons. "See all icons" opens the existing Icons view. |
| Photos | Topic chips over the existing photo search (offline curated set) |
| Tables, Frames, Grids | Catalogue grid |
| Charts | "All" shows the existing chart library body (Start with data plus 8 categories); other chips show the catalogue grid |

**Results grid** (`elements/CatalogGrid.tsx`):

- 3 columns of fixed square cells.
- The first 24 items render; the rest are same-size placeholder cells.
- An IntersectionObserver fills the next 24 as the user scrolls. Because the height is reserved from the start, nothing shifts.

**Planned categories** (Videos, 3D, Forms, Animations, Audio, Sheets, Mockups) show a placeholder card with:

- the category icon and a "Coming in Batch 6x" badge
- a one-line description and the planned contents
- links to related categories that work today (for example, Videos → Browse photos)

Two of them also show what already exists. Animations shows the 8 animated stickers. Mockups shows the laptop and phone frames.

### `…` info popover (`elements/InfoTile.tsx`)

- Every catalogue tile is wrapped in `InfoTile`. Its `…` button is `invisible` until the tile is hovered or focused, so it stays out of the accessibility tree until then and causes no layout change.
- The popover is portalled to `<body>`. It is measured while hidden, then placed below the tile, or above it if there is no room, and clamped to the viewport.
- It shows the item's title, "Category · Collection", and up to 8 tags. Clicking a tag searches for that tag inside the item's category.
- **Star / Unstar** toggles the star (`aria-pressed`).
- **See more like this** opens the category ranked by similarity: same collection scores +3, each shared tag scores +2. A "More like …" chip clears it.
- The popover closes on Escape or an outside press.

### Stars

- Signed out, stars are kept in local storage under `easel:element-stars:v1`.
- Signed in, `pullStarred` and `pushStarred` merge them through `Easel Designs/.easel/starred-elements.json`. This is the existing `.easel/` merge-hook pattern, wired into `pullAll` and `watchUserData`.
- When the same item changes on two devices, the latest event wins, whether star or unstar. Unstars leave a tombstone, so another device cannot bring the star back.
- No file is written while there is nothing to store.

## 5. Undo

- Inserting from any tile, strip or drill-down is still exactly one zundo step.
- Browsing, drill-down navigation, chips, searching, filtering, recent searches, starring and the popover live in `useElements`, outside the document history, so they add zero undo steps.

## 6. Verification

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 373/373. 23 new in `tests/batch6a.test.ts`: registry order and metadata, search/filter matching and reset, recent-search persistence, star toggle/merge/parse, Drive `.easel/` sync and signed-out fallback, popover clamp and render, See more like this, 0 undo steps, Supabase / mojibake / secret scans. |
| `npm run build` | passes. TEMP/TMP on `D:\rea-tmp`; no client secret in `.next`. |
| `drawer-jitter.mjs` | all transitions STABLE, CLS 0 |
| `smoke.mjs` | 460/460 on two consecutive runs against port 3101 with the offline fake Drive |

Smoke changes:

- The old pill checks (N1–N9) are ported to the drill-downs. N9 now opens and closes all 14 categories and switches every Shapes chip, checking for CLS 0.
- New checks T1–T9 cover the grid order and icons, the filter popover, recent searches, the drill-down shell, insertion from 7 drill-downs, the `…` popover with Drive star sync, the Starred strip, See more like this, placeholders, unstar tombstones, and popover/chip stability.
