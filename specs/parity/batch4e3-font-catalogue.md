# Batch 4E-3 — Extended Google Fonts catalogue (Text → Font)

Status: done (2026-12-19). Ledger: milestone `B4E3`; obligations `text.font_catalogue_extended`,
`text.font_preview_lazy`, `export.font_fidelity_extended`. Builds on 4E-2 (`batch4e2-text-fonts.md`).

No new REA capture: the drawer structure is unchanged from 4E-2 (same tabs, search, category tablist,
sections and row names). Only the catalogue behind it grows. `schemaVersion` stays 1, there are no schema
changes (`specs/document.schema.json` regenerated → identical), and there is no backend or Supabase.

## 1. Catalogue

| | |
| --- | --- |
| Bundled | the 44 families of 4E-2 stay in `lib/fonts.ts`: synchronous, used by templates, pairings and Brand Kit |
| Extended | `app/public/fonts/google-fonts-v1.json`: **1,217 families** (371 sans serif, 209 serif, 375 display, 216 handwriting, 46 monospace); 36 KB raw, ~10 KB gzipped |
| Source | Google's public family metadata (`https://fonts.google.com/metadata/fonts`), filtered by `scripts/build-font-manifest.mjs` |
| Filter | open source (OFL / Apache / UFL), not a brand font, no colour fonts, Latin subset and Latin primary script, CSS-safe name (`^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$`) |
| Entry | `[family, category, uprightWeights, italicWeights]`, with weights as digit strings (`"1479"` = 100/400/700/900); sorted by popularity |

Regenerate: `curl -o meta.json https://fonts.google.com/metadata/fonts && node scripts/build-font-manifest.mjs meta.json`
(bump the file name to `-v2` if the entry format changes).

- **Lazy:** the manifest is fetched once (`loadFontManifest`), only when the Font drawer opens, when a document
  uses a family that is neither bundled nor uploaded (editor, `/view`, present, export), or before an upload is
  named. Offline, the drawer shows the bundled fonts plus a status line, and the fetch is retried on the next
  open.
- **Validation:** `parseFontManifest` drops malformed rows, unsafe names, rows with no weights, unknown
  categories, duplicates and bundled families. Registered fonts resolve through the same `findFont` /
  `fontStack` / `hasBold` / `hasItalic` / `nearestWeight`, with category fallbacks (`system-ui`, `Georgia`,
  `Impact`, `cursive`, `ui-monospace`).
- **Uploads keep precedence:** uploaded fonts register their names (`setShadowedFamilies`). A manifest font
  with the same name is ignored for that document, so older designs that uploaded e.g. "Abel" keep their
  embedded file and PPTX picture fallback. New uploads are named after the manifest has loaded, so they get the
  " Custom" suffix.
- **Search and filters:** the same `searchFonts(query, category)` over bundled + extended (bundled first),
  matching names, categories and synonyms. A tab/search change resets the drawer's scroll as before.

## 2. Drawer performance

| Concern | Approach |
| --- | --- |
| DOM size | the list renders 60 rows, and a sentinel 600 px below the fold appends 120 more at a time. Rows are only ever added **below** the viewport |
| Font bytes | no stylesheets are loaded up front (4E-2 loaded all 44). Each row asks for a css2 **`&text=<family name>`** subset (typically 1–5 KB) of its regular weight, only when it comes within 240 px of the drawer viewport (one `IntersectionObserver` per drawer) |
| No collisions | preview faces are registered with `FontFace` under `"Easel Preview <family>"`, so a glyph subset never stands in for the real face on the canvas or in exports. The row's stack is `"Easel Preview X", "X", <fallback>` |
| Concurrency | at most 6 preview loads in flight. A queued preview whose row has scrolled away is skipped (and re-queued if the row comes back). Failed loads are retried when the row is seen again |
| Layout | rows are fixed at 40 px, and the label has a fixed 24 px line box, so an arriving preview face never shifts anything (CLS 0) |
| Canvas preview | hover previews only on real pointer movement, after 90 ms of hover intent. Hovers that browsers synthesize while the list scrolls under a still pointer are ignored, and scrolling cancels a pending preview, so scrolling never restyles the canvas or fetches full fonts. Keyboard focus previews immediately |
| Full faces | loaded only when a font is previewed on the canvas, applied, used by the document, or its weight list is expanded (`ensureFontCss`). Text styles loads its pairings' stylesheets when that tab opens |

Smoke-measured (production build, 1600×1000): 1,218 fonts with 60 rows in the DOM; 57–63 previews and **0**
full font files after browsing the categories; a 16,000 px scroll appends 318 rows with **49** previews, the
stage, bars, drawer and search do not move, CLS 0, no canvas preview.

## 3. Undo

`applyFont` first resolves the family (`ensureFontKnown`, which loads the manifest if needed), then loads the
face, then commits with one `updateElements`: **one zundo step**, the same as 4E-2. The preview stays UI state
outside `partialize`. Recents accept extended families (CSS-safe names pass the existing validator).

## 4. Exports

| Format | Fonts |
| --- | --- |
| SVG / PNG / JPG / PDF / GIF | `embeddedFontCss` first resolves extended families (`ensureFontsKnown`), then embeds only faces in use: one css2 request per used family, filtered by weight/style and the page's `unicode-range`, inlined as `data:` URLs. Preview faces and unused uploads are never included |
| PPTX | extended Google fonts stay editable text with the family name (PowerPoint substitutes a local font if it is missing). Text in an uploaded font, including one shadowing a manifest name, is a picture |

## 5. Not done

- Script/language filters (Cyrillic, Devanagari …) and mood filters. The manifest is Latin-only.
- Variable-axis controls beyond weight (width, optical size, slant).
- Pairings, Brand Kit pickers and templates still use the 44 bundled fonts. Brand Kit lists bundled fonts only.
- PPTX cannot embed Google fonts. A missing font is substituted by PowerPoint.
- The manifest is a build-time snapshot. Families added to Google Fonts later appear only after regeneration.
