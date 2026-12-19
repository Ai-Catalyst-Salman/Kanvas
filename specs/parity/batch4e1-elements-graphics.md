# Batch 4E-1 — Elements section & Graphics library (parity notes)

Status: done (2026-12-18). Ledger: milestone `B4E1`; obligations `schema.batch4e1`,
`elements.panel_parity`, `elements.graphics_library`, `svg.palette_tint`, `elements.recents_persist`.

## 0. Evidence and method

- REA MCP was attached to the Canva editor tab (loopback CDP, port 9222, `/design/.../edit`) only to look
  at UI states. No cookies, storage, tokens, scripts or bundles were requested.
  - `capture_web_screenshot` timed out (background tab: `Page.captureScreenshot` > 20 s).
  - `inspect_web_page` (accessibility text) worked, but the Elements drawer was closed: only the shell
    tree (rail tabs, top bar) was visible.
  - `capture_browser_scenario` (connect mode, click the Elements tab) failed with `execution_failure`;
    not retried, per the tool's guidance.
  - No REA screenshots were written, so none had to be removed. Local scratch screenshots of Easel
    were kept in the session scratchpad (outside `specs/`) and deleted after review.
- Later (Batch 4E-2 session) a passive capture did show Canva's Elements drawer sections; see
  `batch4e2-text-fonts.md` §7 for the list and how it maps to these pills.
- Therefore the layout below is a **clean-room design** based on the user's brief (search, pills, Recently
  used, Graphics with See all, categories) and common editor conventions. All artwork is original,
  hand-written SVG; no third-party graphics, names, or icons were copied.

## 1. Panel structure

```
Elements
[ Search elements                 x ]           sticky header (search + pills)
(All)(Graphics)(Photos)(Shapes)(Lines)(Frames)(Grids)(Charts)(Stickers)   → scrolls sideways
Recently used                                   (only when non-empty)
Graphics ............................ See all   8 samples → Graphics pill
Photos .............................. See all   4 → photo search view
Basic shapes ........................ See all   → Shapes pill
Lines / Frames / Stickers / Tables / Grids / Charts (See all → chart library)
```

- Pills are a single 36 px row (`role=tablist`, `aria-label="Element categories"`), `role=tab` with
  `aria-selected`, ←/→ keyboard navigation, mouse-wheel sideways scroll, selected pill kept in view by
  changing only the row's own `scrollLeft` (never `scrollIntoView`, which could scroll the drawer).
- Switching pills resets the drawer body to the top (`[data-rail-body]`), and the header is sticky, so
  the search box and pills never move.
- Sub-views (Photos, Icons, Charts library) keep a "Go back" button and their own search box, as before.

## 2. Pills

| Pill | Browse | Search |
| --- | --- | --- |
| All | Recents, every section (see §1) | Graphics (8), Stickers (4), Photos (4), Shapes (9), Lines, Icons (12), Frames (4), Grids, Tables, Charts (6) |
| Graphics | Recents, 6 graphic categories, Icons (18, See all → icon search) | matching graphics grouped by category (all shown) + icons |
| Photos | topic chips + photo grid | photo search |
| Shapes | all shape sections | matching shapes |
| Lines | lines and arrows | matching lines |
| Frames | all frame masks (3 columns) | matching frames |
| Grids | photo grids + tables | matching grids + tables |
| Charts | full chart library inline: Start with data + 24 chart types | chart library filter |
| Stickers | 8 animated stickers | matching stickers |

When the query is non-empty, the pill row is relabelled "Result type" and acts as a results filter
(the same idea as the earlier Batch 2 result tabs). Empty results show "No … match “query”".

## 3. Hover, spacing, and tile rules

- Section header: 14 px semibold title, "See all" text button on the right (aria-label "See all <section>").
- Tiles: square, `rounded-lg`, `bg-neutral-100`, hover `bg-neutral-200`, 8 px gap, 4 columns
  (3 for frames, 2 for photos). Thumbnails are fixed-size, so nothing reflows when artwork loads.
- Stickers show a small animation badge (POP, DRIFT …) and play a scale hint on hover only.
- Loading placeholders for photos match the requested count (4 in All, 6 elsewhere), so the section
  height does not jump when results arrive.

## 4. Graphics library

- `app/lib/graphics.ts`: 6 categories × 6 graphics (illustrations, badges, arrows, ribbons, dividers,
  decorative) and 8 stickers. Each has an id, name, tags, viewBox, and an aspect ratio. Wide pieces
  (ribbons, dividers, arrows) keep their ratio on insert (`createSvg(..., {aspect})`, long side ×1.6 for
  aspect > 2).
- All markup passes through DOMPurify (`sanitizeSvg`) for thumbnails, on insert, and again on every
  render (after palette tinting).
- Insert:
  - click → centred on the page; drag → at the drop point; both are one undo step;
  - graphics are `recolor: false` (multi-colour), so the toolbar shows palette swatches, not the single
    "Color" control that Lucide/Iconify icons use;
  - a static graphic **dropped** on a frame or a grid slot fills it as an SVG picture
    (`data:image/svg+xml`, one step); click-to-add always adds a graphic; stickers never fill.
- Stickers are SVGs plus an element animation (`pop`, `drift`, `tumble`, `breathe`, `wipe`), validated
  with `ElementAnimationSchema` before being applied. They play in Present, view-only links and GIF
  export; on the canvas they are static, like any animated element.

## 5. Palette tinting

- `svgPalette(markup)` lists distinct hex colours used in `fill`, `stroke`, `stop-color` and `color`
  (attributes and inline styles), in order of first use, max 16.
- `el.colors[i]` overrides slot *i*. Only strict hex values are applied; `#id` references
  (`url(#grad)`, `href="#a"`) are never matched. The result is sanitized again before render.
- The selection toolbar shows "Graphic colours", one swatch per slot (up to 8). Each swatch change is one
  coalesced undo step (`pal-<i>` key); a brand colour on a multi-colour graphic retints its first slot.
- Exports render through the same `ElementView`, so tints appear in PNG, PDF, SVG, GIF and PPTX.

## 6. Recently used (persisted)

- `localStorage["easel:recents:v1"]` holds `{ version: 1, updatedAt, items: RecentItem[] }`, newest
  first, max 12 (`RECENTS_MAX`).
- Loading validates each item with zod (shape, frame, svg, table, grid, chart, image payloads; enum-checked
  kinds); bad items are dropped, never the whole list. Payloads are re-checked again on insert.
- Photos are stored only as embedded `data:` images or `https:` URLs, ≤ 1 MB each and 2.5 MB total;
  `blob:` URLs stay in memory only.
- `mergeRecents(local, synced, max)` is the hook for the Batch 5 Drive sync. Recents are UI state, so they
  are excluded from zundo history (pushing one is never an undo step).

## 7. Stability

- The sticky header with the search box and the pill row has a fixed height, and the tiles are fixed-size,
  so switching pills only changes content below the header.
- Smoke N9 samples the stage, page, top/bottom bars, drawer, search box and pill row on every frame
  across 9 pill switches: nothing moves and CLS is 0. `scripts/drawer-jitter.mjs` (UX1) still reports
  every drawer transition stable.

## 8. Not done

See ledger `milestones.B4E1.not_done`: clean-room layout (no Canva capture), a bundled library instead of
a remote catalogue, static on-canvas stickers, up to 8 palette swatches, per-browser recents until Batch 5,
no Video/Audio pills.
