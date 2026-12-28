# Batch 25: Shared with me, guaranteed share email, design types & native Drive copies (B25-SHARED-WITH-ME-SMART-NOTIFY-NATIVE-DRIVE-TYPES)

## 1. A share always emails the person (exactly once)
- `GET /api/share/notify` → `200 {"smtpConfigured": true|false}`. The body never carries an env value. Headers: `private, no-store`, nosniff. A cross-site request gets 403 and every other method stays POST-only (405). Route: `export const GET = status`.
- `addPerson()`, after the Batch 20 domain lock and the Batch 21 owner check, asks `shareEmailCapability()`. That is a same-origin, no-store, no-referrer GET with a 5 s timeout. A `true` answer is cached for 60 s; failures are not cached and count as `false`.
  - **SMTP set:** `createPermission(…, sendNotificationEmail=false)`, then the Batch 23 branded POST. Status: "Added as Can view · Email sent."
  - **SMTP unset (or the probe fails):** `sendNotificationEmail=true` plus `emailMessage` = "Shared a Kanvas design with you.\n\nOpen directly in Kanvas:\nhttps://kanvas-kahani.vercel.app/view/<id>". Control characters are stripped and the text is capped at 1000. There is no branded POST. Status: "Added as Can view · Notification email sent via Google Drive."
  - **SMTP set but the POST fails:** "Added as Can view (Kanvas email failed — copy the link above)." No status repeats the address.

## 2. Shared with me (Home + Projects)
- `/login` asks for `drive.file drive.readonly openid email`. Full `drive` is still requested only on the click that opens a Can edit design, with no `await` before `requestAccessToken`. If the user declines readonly, the tab shows "Allow access".
- `listSharedWithMeDesigns()` uses q `sharedWithMe = true and trashed = false and mimeType = 'application/vnd.easel.design+json'` (escaped with `qs`), ordered `modifiedTime desc`, with the Batch 21 `ACCESS_FIELDS`. It drops companions and `ownedByMe`. The role comes from `resolveFileAccessRole`.
- "My designs" (`listRecentDesigns`) is now `and 'me' in owners`, because readonly would otherwise list teammates' files.
- **Home:** tabs "My designs | Shared ⓝ". Below `sm` the visible label is "Shared"; the accessible name stays "Shared with me" via `max-sm:sr-only`. There is a Refresh button, and the empty state reads "No designs shared with you yet. Designs teammates share with your @kahanievents.in account appear here."
- **Projects:** tabs Designs | Shared | Trash (`grid-cols-3`, sr-only " with me") showing compact rows.
- **Cards:** thumbnail, title, type pill, role badge ("Can edit" violet / "Can view" neutral), "Shared by <owner>" and edit time. There are no Delete / Trash / Rename / Move / Share controls.
- **Clicks:** Can view → `router.push("/view/<id>")`. Can edit → `grantScopes([drive])` on the click, then `openDesign` in the editor (the in-place equivalent of `/?file=<id>`) with `activeFileRole = "editor"`. That gives edit and save, and a read-only Share.
- An editor never adopts the owner's parent folder: `openDesign` and `bind` keep the account's own folder, so there are no 404 probes. Saves still target the shared file by id.

## 3. Design type, Drive metadata, native companion
- `lib/designType.ts` `classifyDesignType(size)`. Exact presets are matched first, then ratios with ±1.2 % tolerance:
  - 16:9 → `presentation` "Presentation (PPT)" `.pptx` `application/vnd.openxmlformats-officedocument.presentationml.presentation`;
  - A-series / Letter → Document `.pdf`;
  - square → Social Post;
  - 9:16 → Story / Reel;
  - 1414×2000 → Poster, 1275×1650 → Flyer;
  - anything else → Custom.
- `designTypeOfFile` prefers a known `appProperties.kanvasType` and falls back to `w` / `h` (old schemaVersion 1 files). Pills appear on My designs, Projects and Shared cards.
- `saveDesign` adds `appProperties {kanvasApp, kanvasType, kanvasLabel}` and `description` "Kanvas <label> · Open in Kanvas: https://kanvas-kahani.vercel.app/view/<id>".
  - Create path: the description is a best-effort follow-up PATCH, because the id is only known after creation.
  - Thumbnail: the Batch 7E `contentHints.thumbnail` (Page 1 JPEG, long side 1600, ≤ 1.5 MB, base64url) is kept as is. A 150 KB cap would blur Drive's preview and need a second encoder pass.
  - Content and `schemaVersion: 1` are unchanged.
- `syncNativeDriveCopy(doc, sourceFileId, folderId)` → `saveCompanion`:
  - one `<Title>.pptx` (presentations) or `<Title>.pdf` (otherwise, compressed) in the design's folder;
  - `appProperties {easel:"companion", kanvasCompanion:"true", kanvasSourceId, kanvasType}`;
  - updated in place, renamed with the title; a type change replaces the old-MIME copy, so there is still one.
- **When it runs:** owner only (checked before and after the export), on explicit Save / Ctrl+S, on Share (`ensureSavedForSharing`), and `COMPANION_IDLE_MS` = 20 s after the last autosave, only when the saved doc changed. It never runs on the keystroke autosave path and is serialized with a rerun flag.
- **Failures** (export or Drive) return `false`. They never touch `sync` / `syncError` or the design save.
- Companions use role `companion`, not `export`, so the Batch 7E export lists and counts are unchanged. They are filtered from Home, Projects (`listFolder`) and Shared with me (`isCompanion`).

## Verification
- `tests/batch25-shared-with-me-notify-native-types.test.ts` (24 tests). 4 mutants were caught:
  1. the Drive-email fallback is off;
  2. a Trash button is added to shared cards;
  3. the companion filter is off;
  4. the pptx MIME becomes pdf.
- Smoke: B23-2 now probes PUT for 405; B25-1 checks the GET status (`{"smtpConfigured":true}`, 403 cross-site); B25-2 checks Home › Shared with me at 375 (roles, 0 delete, Can view → /view).
- Live (local fake Google, `D:\rea-tmp`): 12/12 at 375 / 768 / 1024 / 1440, 0 console / CSP errors.
