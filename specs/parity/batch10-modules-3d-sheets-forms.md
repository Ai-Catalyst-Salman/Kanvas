# Batch 10 (B10-MODULES-3D-SHEETS-FORMS): 3D, Tables, Sheets, Forms modules + Grab Text confidence filter

Completed 2026-12-24. `schemaVersion` stays 1 (additive fields only). Startup JS is 565.1 KB raw / 174.7 KB gz; no module code or catalogue data is in it.

## Elements hierarchy
- Before: a 3 × 3 landing of 9 parents. 3D was nested in Graphics; Sheets and Forms were nested in Tables as "Coming in Batch 6E" placeholders.
- After: a 3 × 4 landing of 12 parents: Shapes, Graphics, Photos, Videos, Audio, **3D**, Tables, **Sheets**, **Forms**, Charts, Frames, Grids.
- Only Animations (in Graphics) and Mockups (in Frames) stay nested. Search jump chips open 3D, Sheets and Forms directly.
- There are no placeholder, "Coming soon" or nested stub cards for 3D, Sheets, Forms or Tables (`planned: []`).

## 3D
- Chips: Business 3D (the 20 local PNGs, lazy `/3d/3d-v1.json`) and 3D Glossy (Iconify fluent-emoji / noto shelf). Search also returns "3D Glossy graphics" results.
- See all grids keep reserved heights. Each tile has a `...` menu. Insert is one undo step.

## Tables (29 presets)
- Chips: Basic 7, Corporate & Pricing 6, Schedules & Itinerary 5, Menus & Catalogs 5, Invoices & Budgets 6.
- The invoices include a GST invoice in ₹ (CGST + SGST 9 %, ₹1,88,800.00 total row).
- Design panel: header / total / banded-row toggles, "Apply brand colours", CSV import and export, per-cell font / size / vertical alignment, number formats.
- Existing editing still works: merge, add/move rows and columns, resize, range selection, keyboard navigation.
- TSV/CSV paste into the selected cell: plain text only (tags and control characters stripped), capped at 50 × 20 cells and 256 KB.

## Sheets (10 presets)
- The formula engine is `lib/sheetFormula.ts`, a pure recursive-descent parser with no `eval`, no `new Function` and no dynamic import.
- Syntax: A1, `$A$1` and ranges; SUM, AVERAGE/AVG, MIN, MAX, COUNT, COUNTA, ROUND, ABS, IF, CONCAT; `+ - * / ^ & %`, unary minus, comparisons.
- Errors: `#DIV/0!`, `#CYCLE!` (lazy evaluation with a visiting set), `#REF!`, `#NAME?`, `#VALUE!`, `#ERR!`.
- Caps: 1,000 characters, 400 tokens, 500 nodes, depth 48, 5,000 range cells, 64 arguments.
- Formats: plain, number, integer, percent, currency_inr (`₹1,25,000.00`, Indian grouping), currency_usd, date, compact.
- Event Cost Sheet ₹: subtotal `=SUM(D2:D7)` ₹4,89,500.00, GST 18 % `=D8*18%` ₹88,110.00, grand total ₹5,77,610.00. Edits recalculate live.
- Sheet panel:
  - fx formula bar with a cell reference; Insert Sum / Average;
  - toggles for A/B/C and 1/2/3 headers, gridlines and frozen header;
  - sort (keeps the header and total rows);
  - themes: Clean Light, Slate, Indigo, Emerald, Warm Sand, plus Brand Kit.
- Formulas follow their cells when rows or columns are inserted, deleted, moved or sorted. Deleting a referenced row gives `#REF!`.
- Sheet limits are 100 × 26; plain tables stay at 50 × 20. Every edit is one undo step.

## Forms (9 presets, 11 field types)
- Field types: heading, short_text, long_text, email, phone, dropdown, radio, checkbox, date, rating_stars, scale_1_10.
- Presets: Event RSVP, Wedding Guest Confirmation, Client Feedback Survey, Lead Capture Card, Workshop Registration, Quick Poll / Quiz, Contact / Inquiry, Order Request, NPS Rating.
- Labelled "Visual / Printable Form (exports schema JSON)". Footer: "Visual / Printable Form · export schema JSON or PDF/PNG".
- The submit button is drawn only. There is no `<form>`, no fetch / XHR / beacon, and no "Submitted!" state.
- Form builder: add a field (cap 40), edit label / placeholder / helper text, Required, half or full width, options, star count, duplicate, move, delete.
- Copy Form Schema (JSON, with a toast) and Download schema (`sanitizeFilename`). The form's height follows its content.

## Security
- CSV export guards against formula injection: a leading `= + - @ TAB CR` gets a `'` prefix. Output is RFC 4180 with CRLF and a BOM.
- Sheets export computed values; the document keeps the raw formulas.
- CSV import is capped at 100 × 26 and 512 KB. Cells are plain text capped at 5,000 characters. Production CSP has no `'unsafe-eval'`.

## Grab Text
- A line is low-confidence if its confidence is < 60 or it has no letters or digits (for example `® |`).
- Such lines stay listed with a "Low confidence" badge, start unticked, and are never converted unless ticked. A "Hide low-confidence" / "Show all" chip toggles them.

## Export parity
- PNG 1× matches the page size. The SVG viewBox matches the page and carries computed text, never formulas. PDF MediaBox is the page size × 0.75 pt.
- PPTX: `sldSz` is exact. Tables and Sheets become native `<a:tbl>` with computed values. Forms become a picture at their exact box (rasterPad 0).

## Verification
- `tests/batch10-modules-3d-sheets-forms.test.ts`: 42 tests. Mutation check: removing `#CYCLE!` detection, the OCR filter or CSV escaping each fails the suite.
- Smoke checks B10-1 … B10-7 cover 3D, Tables, Sheets, Forms, export parity, Grab Text and CSP.
