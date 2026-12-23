# Batch 7E: real .pptx to Google Drive, exact slide / image geometry, full-size Drive thumbnail

Status: 2026-12-23. Export + Drive pipeline only; `schemaVersion` stays 1; no schema change.

## Forensic findings
- **Drive "generic file" icon.** The editable design is saved as `application/vnd.easel.design+json` (`lib/drive/config.ts:31`, `lib/drive/repo.ts` `saveDesign`). That is the Easel project, and it must stay so to reopen in Easel. Drive cannot preview it, and there was no way to put a real `.pptx` in Drive: the Download dialog only downloaded locally.
- **"Tiny image in the middle of a white page".** Drive's viewer shows such a file's `contentHints.thumbnail`. That thumbnail was full-bleed but only **320 px** on the long side (`components/editor/drive/driveRuntime.ts` `thumbnails.render`), so Drive displayed it as a small picture on white.
- **PPTX geometry (measured from generated XML).**
  - Slide size already follows the canvas: `<p:sldSz>` = px × 9525 EMU (1920×1080 → 18288000×10287000, exactly 16:9; 1080² and 1080×1920 exact), and the background colour is kept.
  - Plain images were placed with the generic raster pad (`rasterPad`, `lib/exportFormats.ts:336`: up to 120 px on every side). The PNG has matching transparent margins, so the picture was visually in place. But its PowerPoint / Slides frame was up to ~24 % larger than the visible image and extended off the slide.
- **PDF.** `buildPdf` already sizes every page as width × height × 0.75 pt with the page image filling the MediaBox (no A4 / Letter, no margins). Local PPTX download already used `<title>.pptx` + the OOXML MIME type.

## Fixes
- **Save to Google Drive** (Download dialog, signed in; PPTX / PDF / PNG):
  - Runs the same export, then `DriveRepo.saveExport` uploads `<title>.pptx|.pdf|.png` to the design's folder (default `Easel Designs/`).
  - The PPTX MIME is `application/vnd.openxmlformats-officedocument.presentationml.presentation`; multi-page PNG goes up as `.zip`.
  - appProperties `easel: "export"`, so exports never list as designs.
  - Shows "Open in Google Drive" (`https://drive.google.com/file/d/<id>/view`). Scope stays `drive.file`.
- **Editable design save unchanged** (same MIME, same reopen path). Its thumbnail is now a **1600 px** (Drive's recommended width), full-bleed JPEG (q 0.85 → 0.5, kept < 1.5 MB), and the repo detects PNG / JPEG from the bytes.
- **PPTX images:** `rasterPad(image)` is `shadowExtent` only (0 without a shadow), so the `<a:xfrm>` equals `el.x / y / width / height × 9525` exactly. Shapes, text and charts keep their effect padding.
- **Self-healed during verification:** a console `ERR_INSUFFICIENT_RESOURCES` on a Google Fonts stylesheet traced to Batch 7F's retry-on-every-call in `ensureFontCss`. It now backs off 15 s per failed family and retries at once on `online` (regression test: 50 rapid calls after a failure send 0 requests).

## Tests
- `tests/batch7E-ppt-drive-sizing.test.ts` (15):
  - `<p:sldSz>` for 1920×1080 / 1080² / 1080×1920 / 794×1123 (aspect < 0.1 %, 1–56 in);
  - 80 % image and full-bleed image `<a:ext>` = 80 % / 100 % of `cx`/`cy`; background colour kept;
  - PDF MediaBox = w × h × 0.75 pt;
  - fake-Drive save: `Done.pptx` + OOXML MIME, real archive, not listed as a design; PDF / PNG names and MIME types;
  - design save unchanged, with a JPEG thumbnail; thumbnail 1600 px;
  - schemaVersion 1, no hosted-DB import.
  - The image tests fail with the old pad.
- Smoke:
  - 7E-1: PPTX download, slide = canvas, the rocket's frame = its editor box;
  - 7E-2: Save to Google Drive gives `home-post.pptx` + OOXML MIME, an Open link and the same XML geometry;
  - 7E-3: design still `vnd.easel.design+json`, thumbnail 1600 px JPEG.
  - R2 updated from "PNG thumbnail" to "JPEG thumbnail".

## Verification
- typecheck / lint 0 errors.
- `npm test` 500/500.
- build: startup 564.8 KB raw / 174.1 KB gz (unchanged); 0 secrets or Supabase in `.next/static`.
- :3101 is held by a foreign `next start` (stale chunks → HTTP 500), so verification ran on :3102:
  - drawer-jitter 199/199 STABLE (CLS 0);
  - smoke 514/514, 0 console errors, 0 unhandled rejections.
