# Batch 4E-2 — Text → Font section (parity notes)

Status: done (2026-12-18). Ledger: milestone `B4E2`; obligations `schema.batch4e2`, `text.font_drawer`,
`text.font_preview`, `text.font_recents`, `text.custom_fonts`, `text.typography_controls`, `export.font_fidelity`.

## 0. Evidence and method

- REA MCP attached read-only (loopback CDP 9222) to the Canva editor tab `/design/.../edit`
  (`inspect_web_page`, accessibility text only: no cookies, storage, tokens, scripts or bundles).
  - First capture: the Elements drawer was open, not the font picker (useful for 4E-1, see §7).
  - After the user opened the font picker, a second capture showed the Font drawer and the text toolbar
    (below). No screenshots were taken; the extracted accessibility summaries were kept in the session
    scratchpad (outside `specs/`) and deleted after use.
- Structure and accessible names follow the capture. Fonts, pairings, wording of help text and all
  artwork are Easel's own (44 OFL / Apache Google Fonts; Canva's catalogue and Pro fonts are not used).

### Captured (Canva, accessibility tree)

| Area | Observed |
| --- | --- |
| Drawer | `tabpanel "Font"`, heading "Font", Close; `tablist` with tabs **Font** (selected) and **Text styles** |
| Search | `searchbox "Try “Calligraphy” or “Open Sans”"`, `button "Show filters"` |
| Filters | chip buttons: Handwriting, Corporate, Display, Headings, Paragraph, Sans Serif, Serif, Rounded, Modern, Bold, Elegant, Vintage, … Monospaced, … script filters (Cyrillic, Japanese, Chinese, Devanagari, Hangul) |
| List | heading "English fonts"; rows are buttons named after the font (rendered in the font), `Show the font styles for X` (expand, only for families with styles), `More options for X font` |
| Upload | `button "Upload a font"` (Pro) |
| Toolbar | `Toggle font selector, current font: X`, group "Font size": `Decrease font size`, `combobox "Font size"`, `Increase font size`; `Current text colour`, Bold, Italics, Underline, Strikethrough, Uppercase, `Toggle text alignment, current alignment: Left`, List, List settings, Advanced settings, Transparency, Effects, Animate, Position, Copy style |

## 1. Font drawer (Easel)

Opened by the toolbar's font button (`Toggle font selector, current font: X`, unchanged name).

```
Font                                   ← (Close font panel)
[ Font | Text styles ]                 tablist "Font drawer"
[ Try “Script” or “Open Sans” ]        sticky: search + category tabs
(All)(Sans serif)(Serif)(Display)(Handwriting)(Monospace)   tablist "Font categories"
[ Current font · Font weight ▾ · I ]   region "Font style"
[ ⤒ Upload a font ]                    expands the guarded upload form
Recently used / Document fonts / Brand Kit / Uploaded fonts / All fonts
```

- Category tabs replace Canva's long filter list with the five catalogue categories the brief asked for
  (Canva-style chips, ARIA tablist, ←/→ keys). Search matches names, categories and synonyms
  ("mono", "script", "calligraphy", "geometric" …), and filtering shows a single "Results (n)" list.
- Rows: the name rendered in its own face, an expander for the weights (`Show the font styles for X`),
  a check on the current font, an "Uploaded" badge for custom fonts.
- **Text styles** tab: the 10 original heading/body pairings (kicker, title, body sample), applied with
  `Apply <heading> and <body> pairing`. Not captured: Canva's Text styles content was not visible; ours is
  pairings only.
- Not done: "More options for X font", script/language filters, mood filters (Corporate, Vintage …),
  Pro-only fonts.
- Batch 4E-3 extends the catalogue beyond these 44 families with a lazy Google Fonts manifest (~1,200
  families) and lightweight subset previews: see `batch4e3-font-catalogue.md`.

## 2. Live preview and undo granularity

- Hover or keyboard focus on a row sets `fontPreview` (editor UI state, excluded from zundo by
  `partialize`). Selected, non-editing text elements render with the previewed stack
  (`data-font-preview` on the text wrapper). Auto-height measuring is skipped while previewing, so the
  stored height never changes.
- Leaving the list, switching tabs, closing the drawer, loading a document or committing clears the preview.
- Click commits through `applyFont`: one `updateElements` call = **one undo step**, then the font is pushed
  to Recently used (UI state, not an undo step). Pairings, weight/italic, size steppers, text case, upload
  and removal are one step each.

## 3. Recently used fonts

- `localStorage["easel:recent-fonts:v1"]` = `{ version: 1, updatedAt, items: [{ family, weight? }] }`,
  newest first, max 8, de-duplicated by family (catalogue casing).
- Loading validates every item (catalogue family, or a CSS-safe uploaded-font name; weight 100–900);
  bad items are dropped. Items for fonts that are not available in this design are hidden.
- `mergeFontRecents(local, remote)` is the Batch 5 Drive merge (first list wins on order and duplicates).

## 4. Uploaded fonts (guardrails)

| Guardrail | Rule |
| --- | --- |
| Licence | the file picker is disabled until "I own this font or its licence lets me use and embed it" is ticked; stored as `licenseConfirmed: true` |
| Type | first bytes must be a WOFF2 / WOFF / TrueType / OpenType signature (`wOF2`, `wOFF`, `00 01 00 00`/`true`, `OTTO`); name and MIME are not trusted |
| Size / count | ≤ 2 MB each, ≤ 4 per design (`CUSTOM_FONT_MAX_BYTES`, `CUSTOM_FONTS_MAX`) |
| Decode | the browser must load it (`FontFace.load`) before it is added |
| Name | reduced to letters, digits, spaces, hyphens (≤ 40); suffixed " Custom" if it would shadow a catalogue font; made unique |
| Storage | embedded in the document as a strict base64 `data:font/*` URL (schema regex); re-sniffed before every use |

Uploaded fonts are registered with `document.fonts` for the loaded document (editor store subscription,
undo/redo included) and for `/view`. Removing one keeps text that uses it; it falls back to the stack's
system font.

## 5. Typography controls

| Control | Easel |
| --- | --- |
| Font size | group "Font size": `Decrease font size` / input / `Increase font size`; presets 6 … 240, then ±10%, clamped 1–1000 |
| Weight / italic | toolbar Bold / Italic disabled when the font lacks them (Batch 2); drawer "Font weight" select lists the font's real weights, "Italic style" only when the font has italics |
| Letter / line spacing | toolbar "Spacing" popover (Canva: Advanced settings) — unchanged sliders, one step per drag |
| Case | Uppercase toggle (style flag, reversible) + "Text case" menu: lowercase, Sentence case, Title Case (rewrites text nodes only, keeps markup, clears the Uppercase flag; one step) |
| Lists / alignment | unchanged (Batch 2) |
| Effects | unchanged; Shadow, Lift, Hollow, Splice and Curve keep working with any catalogue or uploaded font |

No element fields were added; the only schema change is the optional document-level `fonts` array
(`schemaVersion` stays 1; `specs/document.schema.json` regenerated).

## 6. Exports

| Format | Fonts |
| --- | --- |
| SVG | Google faces in use (subset by weight/style/unicode-range) and uploaded faces in use are embedded as `@font-face` data URLs |
| PNG / JPG / PDF / GIF | rendered from the same SVG serialization, so the same embedded faces are used |
| PPTX | catalogue fonts stay editable text with the font name (PowerPoint substitutes if not installed); text in an uploaded font is exported as a picture so it keeps its look |

Fixed on the way: the SVG export sanitizer dropped every **quoted** `url("data:font/…")` face (the optional
quote before a negative lookahead backtracked), so SVG exports were silently falling back to system fonts.
Unit tests cover quoted, unquoted and remote URLs.

## 7. Batch 4E-1 addendum (Elements, captured this session)

The first capture showed Canva's Elements drawer sections: Recently used, Recommended for you, Shapes,
Graphics, Photos, Videos, 3D, Forms, Animations, Audio, Sheets, Tables, Charts, Frames, Grids, Mockups
(each a button with "See all"). Easel's 4E-1 pills cover Graphics, Photos, Shapes, Lines, Frames, Grids,
Charts and Stickers (≈ Animations) plus Tables; Videos, 3D, Forms, Audio, Sheets and Mockups remain out of
scope (no media / 3D / forms backend).

## 8. Stability

- The drawer's search and category tabs sit in a sticky header; switching tabs only changes the list
  below (drawer body scroll reset). Smoke P9 samples stage, page, bars, drawer, search box and tab rows on
  every frame across six tab switches: nothing moves, CLS 0. Reopening the drawer from the toolbar does not
  move the stage or bars. `scripts/drawer-jitter.mjs` reports every drawer transition stable.

## 9. Not done

See ledger `milestones.B4E2.not_done`.
