# Batch 15: B15-STUDIO-TEMPLATES-84: studio template library (87 templates, 167 pages, 8 categories)
## Catalogue
- 77 new parametric studio templates (144 pages) + the 10 Batch 3 built-ins (23 pages, mapped into the new categories)
  = 87 templates / 167 pages. Events & Wedding 15, Presentations 12, Social Media 14, Business 13, Posters & Flyers 12,
  Invitations & Cards 9, Menus & Forms 6, Infographics 6 (+ any imported Figma packs, under their shelf).
- Every page is built from real modules: charts (area / kpi / donut / funnel / timeline / waterfall / radar / gauge,
  ₹ number formats), rich tables, live Sheets (GST `=ROUND(D6*0.18,2)`, CGST/SGST), Forms (NPS `scale_1_10`, RSVP,
  lead card), frames (arch / ornate jharokha / ogee / lotus / multifoil, circle, rounded), photo grids, procedural 3D
  (celebration / business / tech / nature / social packs) and local `/3d/assets/` PNGs, ornament SVGs (currentColor).
- Artwork is deterministic generated SVG (silk, bokeh, arches, sunset, waves, petals, grid, marble, rays, confetti) as
  `data:image/svg+xml` frame fills: no external or expiring image URL, no "Lorem ipsum", fictional brands / venues / people.
- Sheets and tables fill their box width, top-anchored (type scales; fractional rows / columns stretch).
- 21 palettes x 16 font pairings (Google / bundled families only); decks get page transitions; A4 = 1240 × 1754.
## Architecture (lazy)
- `lib/templates/index.ts` (eager, tiny): categories, formats, search / filter, stars, `loadStudioIndex()`
  (dynamic `import("./manifest")`, metadata only) and `loadStudioPages(meta)` (dynamic per-category builder chunk +
  `lib/modulePresets` via `providePresets`, so the Batch 10 "presets are lazy" invariant holds). Pages are cached.
- `manifest.ts` (index: id, title, category, tags, size, pageCount, palette, fonts, print), `palettes.ts`,
  `primitives.ts` (element helpers, art, ornaments, 3D, charts, sheets, tables, forms), `brandStyle.ts`,
  `builders/{eventsWedding,presentations,socialMedia,businessCorporate,postersFlyers,invitationsCards,menusCatalogsForms,infographicsData}.ts`.
- `lib/templates.ts`, `lib/templateCatalog.ts`, `scripts/import-figma-templates.mjs`, saved templates: unchanged.
## Templates panel
- Search (title, category, tags, `1080`, `1080x1350`, `a4`, `6 pages`, format words); title matches rank first.
- Category chips: All, the 8 categories, Brand / Saved (= My Templates; label kept for 7T flows), Starred.
  Format chips: All sizes, 16:9 Deck, 1:1 Post, 9:16 Story, A4 / Print, Multi-page.
- Shelves per category (`Title · count`, Previous / Next, See all). Built-ins first, then studio, then Figma imports.
- `ChunkedCatalogGrid` for See all and filtered views: 24 cards, then `Load more (N remaining)`; fixed cell height,
  button below the grid (nothing above moves). Studio thumbnails: palette placeholder in the same box until the card
  is near the viewport (IntersectionObserver), then the real first page (category chunk loads on first sight).
- Detail (`← Templates`): title, category · W × H px · N pages, page badge, palette dots, star, "Apply Brand Kit style"
  (studio only, when the active kit has colours or fonts), "Apply all N pages" + "Add as new pages" (or "Use this
  template" + "Add as new page"), page grid: click = insert after / fill an empty page, Shift+click = replace.
- Single-page "Use template" applies at once; multi-page opens the detail. Every apply = 1 undo step
  (`applyTemplatePages`); a blank design adopts the template size, otherwise pages scale to fit.
- Stars: `easel:template-stars:v1` `{version:1, ids}` (validated ids, max 500), Star / Unstar with aria-pressed.
## Brand Kit style
- `applyBrandStyle(pages, meta, kit)`: palette accent → kit colour 1, accent 2 → kit colour 2 (mid-luminance first),
  also inside SVG markup; heading / body font stacks → kit heading / body. Geometry untouched; applied before commit,
  so still one undo step; the cached source pages are never mutated.
## Security
- No eval / new Function, `lib/zod` only, schemaVersion 1, every page passes PageSchema + DocumentSchema, every `src`
  passes `isImageSrcAllowed`, every svg `markup` passes `sanitizeSvg`, no http(s) URL in template sources (w3 xmlns
  only), no secrets / Supabase. CSP, `securityHeaders.ts`, login, Drive, BG Remover, branding: untouched.
## Tests
- `tests/batch15-studio-templates.test.ts` (19): counts / minimums / unique ids, index = built pages, fonts exist,
  palette and fonts really used, no duplicated first-page layouts, modules used, security scans, laziness (no static
  import of manifest / builders), search / formats / stars, 1-step undo for every apply mode + Brand Kit, legacy +
  Figma contract, mutation sanity (Lorem, external src, script SVG, page count, off-page element, bad schema).
- Smoke: C7 counts updated (Business 13; 10 built-ins + 77 studio + imports). New B15-1..7: chips / shelves /
  minimums, search, Multi-page Load more with CLS 0, deck detail + Brand Kit + 1-step applies, stars, A4 GST
  invoice PNG / JPG / SVG / PDF / PPTX exactly 1240 × 1754 with computed ₹ values, 0 CSP violations.
- Drawer jitter: + 15 B15 steps (4 new See all, chips, formats, Load more, deck drill-down).
## Result
- tsc 0, eslint 0/0, vitest 739/739, startup 565.2 KB raw / 174.3 KB gz (flat), jitter 261 STABLE CLS 0, smoke 569/569.
