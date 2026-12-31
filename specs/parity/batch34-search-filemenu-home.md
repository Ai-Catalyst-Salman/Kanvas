# Batch 34: account popovers + Kanvas rebrand, name-only team search, Canva File menu, Canva Home

Ledger: `B34-ACCOUNT-REBRAND-NAME-SEARCH-FILE-MENU-CANVA-HOME`. Tests: `app/tests/batch34-search-filemenu-home.test.ts`.

## 1. One account popover (editor top-right + Home rail)
- `components/editor/drive/AccountPopover.tsx`: avatar, name (`data-account-name`), email, green pill (`data-drive-sync`,
  "Kanvas Drive ready" via `accountStatus()`), `Admin Dashboard` (admins only: `AdminLink variant="menu"`, shared
  `useIsAdmin()`), Use another account, Sign out, helper caption. Removed: Copy email, Copy view-only link, Open Projects,
  Back to the editor (the view-only link lives in Share). Viewport-clamped; Home passes an inline `maxWidth`.
- Rebrand: `ROOT_FOLDER_LABEL = "Kanvas"` for display; the Drive folder keeps `ROOT_FOLDER_NAME = "Easel Designs"`
  (found by appProperties), so existing users' folders still resolve. Status, picker, Uploads / templates copy say Kanvas.

## 2. Projects panel + `GET /api/team-drive/search?q=`
- Tabs: `min-w-fit flex-auto whitespace-nowrap` (no truncation); Team actions `flex-wrap`, "Save to Kahani Team" nowrap.
- `TeamDriveService.search()`: `cleanSearchQuery` (control chars dropped, spaces collapsed, trim, ≤ 100); empty q →
  `{items:[],total:0}` with no driver call. Driver `searchName`: local scan / Google `name contains <driveQueryLiteral>
  and trashed = false`, `corpora=allDrives`. Drops root, `_kanvas_system`, `_kanvas_audit_log.json`, `_kanvas_*` names,
  non-design / non-image items. Anti-IDOR: parent walk must reach the root (depth ≤ `TEAM_MAX_DEPTH`, cycle set,
  `isTeamId`, folders only, never through a system item). Rank exact → prefix → word start → contains, then newest.
  Result `{ id, name, kind, parentId, path: ["Kanvas", …], pathIds, creatorName, modifiedTime }`.
- Gate (`handleTeamDrive(…, "search")`): GET only, same-origin (403 `CROSS_SITE`), verified @kahanievents.in (401 / 403
  `NOT_WORKSPACE`), IP burst limiter, then 60 searches / 10 min per user → 429 + `Retry-After`. Errors are bare codes
  (`STORAGE_ERROR`); `private, no-store`, `nosniff`. Route file has no `runtime` export.
- UI: `NameSearch` (name-only; no filter trays). Team tab → lazy `TeamSearchResults` (300 ms debounce, breadcrumbs with
  clickable crumbs, creator, one-click open / navigate / add). Designs / Shared / Trash filter locally by name.

## 3. Canva File menu (`components/editor/FileMenu.tsx`)
- Header: editable title + `Kahani Team | Your projects · <format> · By <name> · W px × H px`.
- Create new design ▸ Presentation 1920×1080, Instagram Post 1080×1350, Story 1080×1920, Poster 1414×2000, Business Card
  1050×600, Custom size…; Upload files (one-off picker, nothing kept in the DOM); Make a copy…; Page view ▸ Show
  thumbnails / Grid view / Hide thumbnails; Rulers and guides ▸ Show rulers, Show guides, Add guides…, Show margins,
  Show print bleed, Lock guides, Clear guides; Save (live status, Ctrl+S, also a version snapshot); Save to folder…;
  Save as Brand Template…; Star / Starred ★; Move ▸ Your projects / Kahani Team; Download (opens the export panel);
  Print (canvas-only `@media print` on `[data-print-page]`); Version history; Move to trash; Find and replace text;
  Settings ▸ Snap to guides, Auto-save, Import JSON…, Export JSON; Accessibility ▸ High-contrast focus, Reduce motion,
  Check alt text; Help ▸ Keyboard shortcuts (also `?`). No desktop-app / offline items. Fixed, viewport-clamped flyouts.
- `lib/versionHistory.ts`: IndexedDB `kanvas-versions`, ≤ 20 per design, identical newest skipped. `restoreVersion()`
  is one `set` (one undo step), keeps the doc id; a "Before restore" snapshot is saved first.
- `store/workspace.ts`: stars (`kanvas:starred:v1`, ≤ 500, `source:id` keys) and prefs (`kanvas:workspace:v1`), synced
  across tabs. `schemaVersion: 1` untouched (stars live outside the document).

## 4. Home (`components/home/HomeDashboard.tsx`)
- Rail: Kanvas AI (editor AI tab), Starred, Light / Dark toggle (default light, persisted). Only the middle buttons
  scroll, so the Create and Account flyouts are never clipped by the rail.
- Squircle quick launch: Presentation, Instagram Post, Story, Reel, Photo editor (canvas = photo size ≤ 4000 px + Edit
  panel), Poster, Business Card, Document A4, Logo, Whiteboard 2400×1600, YouTube Thumbnail, Custom size, Upload.
- Tabs My designs / Shared with me / Kahani Team / Starred; 10 cards + Show more / Show less; bordered cards with a
  neutral thumb frame; one-line metadata; creator initials badge on Team / Shared; hover ★ and ⋯ (Open, Rename…, Make a
  copy, Move to folder…, Move to trash). Hero search also lists Kahani Team name matches with breadcrumbs.

## Verification
- vitest 17 new; 5 mutations caught (system-item exclusion, workspace guard, Drive quote escaping, restore atomicity,
  star persistence). Startup JS unchanged (fetch-sum 580.1 / 573.3 / 571.2 KB). See the ledger for gate results.
