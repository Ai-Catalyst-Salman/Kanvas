# Batch 33: OAuth refresh-token Universal Drive + admin activity / audit logs

Ledger: `B33-OAUTH-TEAM-DRIVE-AND-ADMIN-AUDIT-LOGS`. Tests: `app/tests/batch33-oauth-drive-and-admin-logs.test.ts`.

## 1. Universal `Kanvas` Shared Drive without a Service Account key (`lib/server/teamDrive.ts`)
- Driver order: local dir (`KANVAS_TEAM_DRIVE_LOCAL_DIR`, refused when `VERCEL=1`) → OAuth refresh token → Service Account → none.
- OAuth env (server-only, never `NEXT_PUBLIC_`): `KANVAS_DRIVE_ROOT_FOLDER_ID`, `KANVAS_DRIVE_REFRESH_TOKEN`,
  `KANVAS_DRIVE_OAUTH_CLIENT_ID` (else `GOOGLE_CLIENT_ID`, else `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: an id is public),
  `KANVAS_DRIVE_OAUTH_CLIENT_SECRET` (else `GOOGLE_CLIENT_SECRET`; a `NEXT_PUBLIC_*` secret is never read).
- `OAuthRefreshTokens`: `grant_type=refresh_token` at `oauth2.googleapis.com/token` (`redirect: "error"`, 10 s timeout),
  cached in memory, refreshed 5 min early, one in-flight exchange shared by concurrent callers. 400/401/403 →
  bare `OAUTH_REFRESH_FAILED` (503), no retry for 30 s; Google's body, the token and the secret never leave the class.
- Same Drive v3 client for both Google modes (`GoogleTeamDriver.auth = "oauth" | "service-account"`): supportsAllDrives,
  includeItemsFromAllDrives, escaped `q`, oldest-`Uploads` convergence, `verifyInsideRoot`. `teamDriveMode()` names the
  mode only (`oauth | service-account | local | none`). `getOAuthRefreshAccessToken()` exposes the cached token source.
- `scripts/mint-team-drive-token.mjs` (zero deps): one-shot `127.0.0.1:3889/oauth2callback`, consent URL with
  `scope=…/auth/drive`, `access_type=offline`, `prompt=consent`, random `state` + PKCE S256; prints the Vercel variables,
  exits after one callback or 120 s; writes nothing to disk. `--token-url` accepts only a loopback URL (tests).

## 2. Audit log (`lib/server/auditLog.ts`)
- Event: `{ id, ts, actorEmail, actorName, category (auth|upload|folder|design|ai|share|security), action, summary
  (plain English), targetName?, targetId?, status (ok|blocked|error), meta? }`; meta keys whitelisted scalars only.
- Text is trimmed, control-free and scrubbed (Bearer values, `ya29.`, `1//`, `key=` / `token=` pairs, PEM keys,
  `AIza…`, `data:…;base64,…`, long random runs). No body, prompt, image, cookie or address of a recipient is stored.
- Storage: the active team driver, `Kanvas/_kanvas_system/_kanvas_audit_log.json` (both `kind: system`), compact v2 rows
  + actor table (2,000 events ≈ 430 KB; v1 still read); FIFO cap 2,000. No library configured → capped in-memory ring
  and the dashboard banner "Connect Kanvas Drive to persist logs permanently".
- `recordAuditEvent()` is synchronous and never throws; events are queued on `globalThis` (shared by route bundles)
  and flushed after the response (`after()`), one flush at a time, 8 s timeout; a failed flush re-queues.
- Hooks: team uploads / folders / designs (save, update, open) / deletes, refused team-drive attempts
  (`blocked_access`), `/api/image-ai` (`ai_*` + engine / provider), `/api/share/notify` (title + recipient count),
  `/api/auth/session` POST (`login`, once per 30 min per user; never the token).
- `_kanvas_system` is filtered from every listing; read / stream / update / delete / list-into / create-into → 403
  FORBIDDEN even for admins; folder names starting `_kanvas_` are refused.

## 3. Admin API + dashboard
- `GET /api/admin/status` → `{ isAdmin }` only. `GET /api/admin/logs` → admins only (`403 ADMIN_ONLY`), filters
  `search, actor, category (all|uploads|designs|ai|access|deletes|security), status, range (today|7d|30d|all), limit ≤ 500`,
  `?format=csv` attachment. Gates: GET only, same-origin, 60 / 10 min per client (429 + Retry-After), Bearer
  (userinfo: verified, `hd`, exact company address) or sealed HttpOnly session cookie, `KANVAS_TEAM_ADMIN_EMAILS`
  exact match, fail closed when empty. `private, no-store`, `nosniff`; health = mode name + booleans.
- CSV: every cell quoted, `"` doubled, a leading `= + - @ TAB CR` prefixed with `'`.
- `/admin` (AuthGate + lazy chunk): header (Back, Auto-refresh 60 s, Refresh, Download CSV), health pills, 4 summary
  cards, person chips (count + last seen), search, category pills, date range, plain-English feed (avatar, coloured
  icon, Done / Blocked / Error pill, "2 min ago" + `Today, 2:45 PM` IST), click a row for details.
  Non-admins: "Admin Access Only" + Back to Kanvas (no data). `AdminLink` (Home rail, editor top bar) renders only
  for `{ isAdmin: true }`; one status call per address per page load.

## 4. Verification
- typecheck 0; lint 0 / 0; vitest 1251 / 1251 (53 files, `--no-file-parallelism`; B33 16 tests). 15 "unhandled
  errors" from batch8 / batch22 / batch24 mocks are identical on the stashed B32 tree (pre-existing).
- Mutants killed 6 / 6: admin gate, fail-closed list, `_kanvas_system` guard, CSV neutralization, OAuth cache,
  OAuth error sanitization. Mint script e2e against a loopback token endpoint: wrong state 400, valid → token printed.
- build: 0 `.map`, 0 secret / env names in client chunks; startup JS by fetch-sum 580.1 / 573.3 / 571.2 KB, identical
  to the stashed B32 build by the same method (+0.0 KB); `/admin` is its own route.
- drawer jitter 261 STABLE, CLS 0. smoke 661 / 661 (B33-0..3 new): regular teammate gets no link and the 403 gate,
  admin timeline / chips / pills / search / details / CSV, hidden store, 0 px overflow at 375 / 768 / 1024 / 1440,
  0 console / CSP / unhandled; 89 upstream calls all answered by the local fakes, 0 refused, 0 leaked.
