# Batch 12: B12-REBRAND-KANVAS: display-name rename Easel → Kanvas

Scope: user-facing product name only. No behaviour, layout, CSS, Drive, storage, schema or security change.

## Changed (Group A: display text, 23 files incl. tests)
- Metadata: `app/layout.tsx`, `app/login/page.tsx` (title + description), `app/view/page.tsx`, `app/view/[fileId]/page.tsx`.
- Wordmarks: TopBar, LoginScreen (wordmark, heading, "Continue to Kanvas", privacy note), Editor sr-only `<h1>`.
- Tab titles: HomeDashboard `document.title` ("Home – Kanvas", "Kanvas").
- Copy / messages: DriveFolderPicker, driveRuntime (domain error, recreated-file notice), DrillDown, ElementsPanel,
  ProjectsPanel, ToolViews (3), SharePopover (JSON desc, Drive tooltip), `lib/drive/client.ts` (4 errors),
  `lib/drive/repo.ts` + `lib/viewSource.ts` (invalid design / sign-in messages), `lib/home.ts` (retry status),
  `lib/stock.ts` ("Kanvas curated" credit).
- Exported-file properties: PDF Creator/Producer, PPTX author/company (`lib/exportFormats.ts`).

## Test sync (Group C)
- `tests/batch5.test.ts` domain-error regex; `tests/batch4d.test.ts` curated credit line.
- New `tests/batch12-rebrand-kanvas.test.ts` (4 tests): metadata says Kanvas; source scan of app/, components/, lib/
  finds no stray Easel brand string outside comments and frozen names; helpers say Kanvas; invariants unchanged.

## Frozen (Group B, untouched)
- `application/vnd.easel.design+json`, `.easel`, `Easel Designs` (ROOT_FOLDER_NAME, lookup, creation), `appProperties.easel`,
  `EaselRole`, `easel:*` storage keys, `__EASEL_*__` globals, `.easel-*` CSS classes / `--easel-sw`, `::highlight(easel-find)`,
  `Easel Preview` font-face family, PPTX layout id `"EASEL"`, `.easel-template.json`, form kind `easel-form`.
- `package.json` / lockfile, `lib/schema.ts`, `specs/document.schema.json` (schemaVersion 1), `scripts/export-schema.mts`,
  `lib/drive/auth.ts`, `lib/security.ts`, `lib/securityHeaders.ts`, `app/api/**`, `.env.local`.
- Code comments that mention Easel; smoke input text "Hello Easel"; OCR fixture "EASEL TOOLS" and its assertions.

## Report only (Group D, left for a decision)
- `lib/drive/auth.ts:60` user-visible Drive-permission message still says "Easel" (file frozen by the brief).
- `app/favicon.ico` (stock Next.js icon, no Easel artwork); no manifest or OG/Twitter tags exist.
- `app/README.md` heading "Easel: Milestone 1 editor".
- "Easel Designs" folder name shown in UI text (comes from ROOT_FOLDER_NAME; rename would change Drive behaviour).
- Google Cloud Console → OAuth consent screen App name is still set outside the repo; update it to Kanvas by hand.

## Verification
- tsc 0, eslint 0/0, vitest 705/705 (701 baseline + 4).
- next build: startup 8 chunks 565.2 KB raw / 174.7 KB gz (= B11); 0 secret / Supabase hits.
- next start -p 3101: 200 on /, /login, /api/stock/pixabay, /ocr/*; CSP 'wasm-unsafe-eval' only, COOP
  same-origin-allow-popups, nosniff, DENY; `<title>` "Kanvas: presentation & poster editor", "Sign in · Kanvas".
- drawer-jitter 243 STABLE, CLS 0; smoke 557/557, 0 console errors, 0 CSP violations, 0 unhandled rejections
  (Drive project stays application/vnd.easel.design+json; Grab Text OCR passes; TopBar + /login show Kanvas).
