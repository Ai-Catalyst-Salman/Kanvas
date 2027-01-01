# Batch 35: universal upload & PDF import, open-in-new-tab from Home, post-login Back guard

Ledger: `B35-UPLOAD-PDF-IMPORT-NEWTAB-HOME-AUTH-BACK-GUARD`. Tests: `app/tests/batch35-upload-newtab-authback.test.ts`.

## 1. Upload & Import modal (`components/editor/UploadImportModal.tsx`, lazy `next/dynamic`)
- Opened by `openUploadImport({ source, files?, teamPdf?, teamFolderId? })` (store/workspace `useWorkspaceNav`):
  File → Upload files, Projects → Designs `Upload` (`data-projects-upload`), Kahani Team `Upload`
  (`data-team-upload-button`), Uploads sticky `Upload files` (`data-uploads-upload`) + drag-drop, `/?importTeamPdf=`.
- `lib/uploadImport.ts` `classifyUpload(file, head)`: magic bytes vs extension vs MIME (PNG/JPEG/WebP/SVG, `%PDF-`,
  ZIP for .pptx, `{` for .kanvas.json). Codes UNSUPPORTED / MISMATCH / TOO_LARGE / EMPTY. Caps: images 20 MB,
  PDF / PPTX 50 MB, JSON 20 MB.
- PDF: `lib/pdfImport.ts` (pdfjs-dist 6.5, dynamic import, worker + wasm + fonts + CMaps + ICC self-hosted in
  `public/pdfjs/` by `scripts/copy-pdfjs-assets.mjs` on predev / prebuild; `/public/pdfjs/` gitignored; 0 CDN calls).
  Range input "Pages to import" (default `1–20`, batch buttons 1–20 / 21–40 …, `parsePageRange` ≤ 30 pages, strict
  syntax), thumbnails, each page → one slide (long edge 1920, 50..8000) holding a full-bleed JPEG image layer.
  Canvases released after each page; the document is destroyed with the modal.
- PowerPoint: `lib/pptxImport.ts` (JSZip + DOMParser): slide size, pictures (magic-checked raster only; EMF / external
  skipped), background picture, text boxes → editable text. Zip caps, `resolvePart` rejects traversal / URLs.
- Destinations (`name="upload-dest"`): Add to current design (`applyTemplatePages … "insert-after"`, one undo step),
  Import as new design (`createDesign`), Upload to Kahani Team (`teamDrive.upload` / `uploadPdf` / `saveDesign`).

## 2. Kahani Team at archive scale (`lib/server/teamDrive.ts`, `lib/teamDrive/client.ts`)
- Paging: driver `listPage(parent, { pageToken, pageSize ≤ 100, mimes })`: Google Drive v3 `pageToken` /
  `nextPageToken`, `orderBy folder,modifiedTime desc`; local driver `L<offset>`. `isPageToken` allowlist, else 400
  INVALID_PAGE_TOKEN. UI `Load more` (`data-load-more`) + Refresh on Uploads and Kahani Team; lists never cap at 100.
- Uploads subfolders: `?folderId=` ≤ 4 levels under Uploads (cycle-safe walk, folders only), breadcrumbs, subfolder
  buttons; team folders / `_kanvas_system` → 403.
- PDFs: `kind: "pdf"` (mime or `.pdf`) in folder listings, search (PDF badge `data-pdf-badge`), rows with Preview and
  Import (opens `/?importTeamPdf=<id>` in a new tab). `GET /api/team-drive/file/<id>` for a PDF: `verifyInsideRoot`,
  system → 403, `%PDF-` + `%%EOF` check, `private, no-store`, nosniff, `default-src 'none'; sandbox`, attachment.
  `POST /api/team-drive/uploads` with `application/pdf` (+ `x-kanvas-parent`) → `uploadPdf` (50 MB, magic bytes).
- `verifyInsideRoot` now refuses any item whose ancestor is `_kanvas_system` / the audit log (403 FORBIDDEN).
- Manual Drive files (no Kanvas uploader): `manual: true`, label "Kahani Drive", delete only for
  `KANVAS_TEAM_ADMIN_EMAILS` (others 403). Audit: `upload_file`, `import_pdf` (names / sizes only, never bytes).

## 3. Open in a new tab from Home (`lib/editorLaunch.ts`)
- Launch URLs: `/?file=`, `/?teamFile=`, `/?importTeamPdf=` (id `^[A-Za-z0-9_-]{8,128}$`), `/?new=<preset>`
  (allowlist), `/?new=custom&w=&h=` (clamped 50..8000), `/?template=<id>`, `/?panel=ai|uploads`. Exactly one launch
  key; anything else → `null`. One-shot launches are scrubbed with `replaceState(…, "/?view=editor")` before running.
- `openEditorInNewTab`: `window.open("about:blank")`, `opener = null`, `location.replace(absUrl)`; blocked pop-up →
  same tab `location.assign`; a non-launch URL is refused. Home: cards, ★ list items, squircles, Create, custom size,
  templates, Kanvas AI, Kahani Team grid, Shared with me (editor role). Rail tabs (Projects, Brand …) stay in-tab.

## 4. Post-login Back guard
- `redirectNav.assign` → `window.location.replace(url)`: the same-tab Google hop replaces the page that started it.
- `sanitizeNextPath` (= `safeNextPath`): one leading `/`, same origin; `//`, `\`, schemes, control chars, `/login` → `/`.
- `/login`: with a kept session (hint) it shows "Opening Kanvas…" (`data-login-checking`), runs
  `restorePersistedSession()` and `router.replace(next)`; skipped for `?signedOut=1`, `?switch=1` (Use another
  account) and a returning redirect callback. `pageshow` with `persisted` re-checks and `loginNav.replace(next)`.
- `next.config.ts`: `/login` → `Cache-Control: no-store, no-cache, must-revalidate`.

## Budgets / gates
- `/` startup JS ≤ +2.5 KB vs 580.1 KB; `/login` ≤ +1.5 KB; pdf.js only in its lazy chunk; CLS 0; 0 px overflow at
  375×812 and 1440×900; 0 console errors / CSP violations; 0 requests leaving 127.0.0.1 in probes.
