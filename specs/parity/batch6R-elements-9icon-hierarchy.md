# Batch 6R: Elements landing 3 × 3 + hierarchy remap of all 14 categories

Completed 2026-12-22. Scope: the Elements drawer's landing, navigation and the
place where Recently used / Starred live (`app/lib/elements.ts`,
`app/store/elements.ts`, `app/components/editor/panels/ElementsPanel.tsx`,
`app/components/editor/panels/elements/{CategoryGrid,DrillDown,SearchFilter,Strips}.tsx`).
Ledger: obligation `elements.hierarchy`, milestone `B6R`.

## 1. Live capture (REA, read-only)

Captured from the user's open Canva tab over CDP `127.0.0.1:9222` by clicking
sidebar navigation only (category tiles, "See all", "Go back") and reading the
accessibility tree. No cookies, storage, auth headers, bundles, asset names or
screenshots were kept; the Canva panel was returned to its landing view.
Result (structure only): `specs/parity/elements-9icon-live-capture.json`.

What the live panel does:

| Area | Live Canva |
| --- | --- |
| Landing | "Search elements" + filters, a "Recently used" strip with See all, then "Browse categories": **14 flat tiles**, 3 columns (Shapes, Graphics, Photos, Videos, 3D, Forms, Animations, Audio, Sheets, Tables, Charts, Frames, Grids, Mockups) |
| Drill-down head | "Go back", heading (level 5), search box (absent for Forms, Sheets, Tables, Grids), filters on Graphics / Photos / Videos / Audio / Frames, "Start with data" on Charts |
| Drill-down body | sections of [title, "See all", horizontal carousel]; a scoped "Recently used" row first on Shapes, Graphics, Photos, Videos, Mockups |
| See all | "Go back" + section heading, windowed grid (Shapes › Lines: 17 items), no tabs |
| Grids | flat list of "Grid, N cells" (1 cell: 1, 2 cells: 6, 3 cells: 17 in the first screen), no sections or search |

Canva has no 9-slot grouping, so the hierarchy below is Easel's own (the
Batch 6R contract), built on the live section pattern.

## 2. Easel hierarchy

```
Shapes    Graphics   Photos        Graphics › 3D, Animations
Videos    Audio      Tables        Tables   › Sheets, Forms
Charts    Frames     Grids         Frames   › Mockups
```

- **Landing** = the rounded "Search elements" bar (Filters: colour, orientation,
  style, motion) + "Browse categories" (9 tiles, fixed 104 px, 3 × 3). Nothing
  else: the Graphics / Photos / Basic shapes / Lines / Frames / Stickers /
  Tables / Grids / Charts previews and the Recently used / Starred strips are gone.
  Opening Elements therefore mounts ~218 DOM nodes instead of ~1254 and asks
  Openverse nothing.
- **Registry** (`lib/elements.ts`): all 14 `CategoryId`s, item keys and
  `ELEMENT_CATEGORIES` are unchanged. New: `PARENT_CATEGORIES` (order +
  children), `parentOf`, `isNested`, `categoryPath` ("Graphics › 3D"),
  `categoryOfKey` (catalogue entry, else `photo:` → Photos, `icon:` / `iconify:` → Graphics)
  and `inParent`.
- **Navigation** (`store/elements.ts`, outside zundo): `back()` goes one level
  up (nested → parent → landing); `home()` jumps to the landing (drawer close).
  The drill-down header reads "Back to Graphics" in a nested category,
  "Back to all elements" in a parent, and shows "Graphics ›" before the title.
- **Parent drill-downs** (browse view only: chip All, no query, no "more like", no filters):
  1. a scoped "Recently used" row and "Starred" row: the parent's own items plus
     its nested categories' (e.g. Graphics shows graphics, stickers and icons),
  2. one section per nested category: a fixed-height card (icon, name, batch
     badge, blurb, what exists today) plus "See all <name>", both opening it,
  3. the parent's existing 6A content (Shapes sections, Graphics categories /
     Stickers / Icons, Photos grid, the Charts library, the Tables / Frames / Grids grids).
- **Search focus dropdown** (empty query): Recently used and Starred (all
  items), then Recent searches and Try; scrolls inside its own overlay (max 70 vh).
- **Search**: unchanged cross-category results and Result type tabs; jump
  chips still cover all 14 categories, nested ones labelled "Parent › Name"
  (`data-jump`).
- **Charts**: the Charts drill-down's search now uses the library search (one
  tile per chart type), matching the former "← Charts" view. The unreachable
  legacy sub-views (`ChartLibrary`, `ChartsSection`, the Photos sub-view with
  `TopicChips`, `GRAPHIC_SAMPLER`) were removed; their content lives in the drill-downs.
- **Accessibility**: recent-strip tiles are now named "Add recently used <X> to
  the canvas" (they were "Add <X> graphic to the canvas", the same name as the
  catalogue tile beside them in a drill-down).

Kept intact: `easel:recents:v1`, `easel:element-stars:v1`,
`.easel/starred-elements.json` Drive merge + tombstones, recent searches,
filters, the … info popover, See more like this, every insert path (1 undo
step), schemaVersion 1.

## 3. Performance (production build, 7 runs, median)

| Elements open (Apps → Elements) | Before (6A landing) | After (6R) |
| --- | --- | --- |
| click → next frame | 42.2 ms | **6.7 ms** |
| largest main-thread task | 26.9 ms | **16.8 ms** |
| long tasks (> 50 ms) | 0 | 0 |
| panel DOM nodes | 1254 | **218** |
| total main-thread time in the 700 ms window | 65.3 ms | 66.8 ms (drawer slide animation; unchanged) |
| Openverse requests on open | 0 (curated) | 0 |

drawer-jitter: 42/42 transitions STABLE, CLS 0 (every parent, each nested See
all and back, filter open / close, plus the 12 earlier shell transitions).

## 4. Tests

- `tests/batch6R.test.ts` (12): order and nesting, 14 covered once, parentOf /
  path, key → parent mapping, search reaches all 14, nested back with 0 undo
  steps, landing renders only search + 9 tiles, dropdown recents / stars /
  recent searches, every parent opens and every nested See all goes and comes
  back, scoped strips, invariants (Drive file, storage key, schemaVersion, no
  Supabase / secret / mojibake in 6R sources).
- `tests/batch6a.test.ts`: the tile test now expects the 9 parents.
- Smoke: helpers `openElementCategory` (nested via parent See all),
  `elementsHome`, `addFromElements`; F1 / F6 / G1 / G7 / J1 / J4 / J6 moved
  to drill-downs; N1 and T1 assert the clean 3 × 3 landing; N8 scoped recents
  + dropdown; N9 includes nested transitions; T3 dropdown Recently used; T6 / T6b /
  T8 stars in Graphics and the dropdown; T10 all 14 categories via parent and
  via search jump chips.

## 5. Not done / notes

- Port 3101 was occupied by a `next start -p 3101` server this session did not
  start; it was left running. Jitter, smoke and the after-measurement ran on 3102.
- Nested categories still show the 6A "Coming in Batch 6x" states; Canva-style
  per-section carousels inside drill-downs are 6B–6F catalogue work.
