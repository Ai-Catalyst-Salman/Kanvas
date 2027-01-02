# Batch 37 — durable Team Activity log, full team coverage, admin hardening

## Root causes (at HEAD 86eb4a2)
1. **A failed read wiped history.** `auditLog.ts` `readStored()` / `parseLog()` returned `[]` for any read or parse error; `persist()` merged the new event into that and overwrote the Drive file. Reproduced: 15 stored events + one failed read = 1 left.
2. **Lost updates between instances.** `persist()` was a plain read-modify-write of one file (Drive has no compare-and-swap), and two first writes each created a file, with only the oldest read later. Reproduced: a teammate's event written between another instance's read and write was gone.
3. **Cold starts paged the whole library.** `locate()` listed every child of the `Kanvas` root (200 per page, up to 10 sequential requests) inside an 8 s budget. A large root times out every flush and read. Reproduced with slow pages: `/admin` showed only that instance's own login.
4. **Silent failure.** `loadAuditEvents()` turned a read error into `[]` + this process's RAM; the pills showed configuration, not whether the log was being stored.
5. **Coverage.** Work in a personal Drive goes browser → Google, so the server never saw it. Sign-out, refused shares and over-size sessions weren't logged.

Ruled out: fire-and-forget (flushes already used `after()`; they had one attempt and no retry), the Batch 35 `_kanvas_system` 403 guard (the log uses the driver directly), a cached admin response (already `no-store`).

## Storage (`Kanvas/_kanvas_system/`)
| File | Role |
|---|---|
| `_kanvas_audit_log.json` | newest 5,000 events + `merged` (parts / duplicates it holds) |
| `_kanvas_audit_log_part_<ts>_<id>.json` | journal: one immutable file per flush |
| `_kanvas_audit_log_archive_YYYY-MM.json` | older events; immutable, a month may have several |

- Flush: create own part → list → read the main log → merge every listed part it doesn't name → write. 3 attempts, exponential backoff + jitter (403 / 404 / 408 / 409 / 429 / 5xx / network), inside `after()`.
- A part is trashed only when the stored log already names it and it is > 10 min old, so an instance writing from a stale read had it in its own listing.
- Read or parse failure of the main log aborts the write. It is created only after a successful listing shows none.
- The system folder is found by one name query, whatever its appProperties (private per OAuth client). Duplicates merge into the oldest file and are left in place.
- Past 5,000 events the oldest go to archives before leaving the main log (trimmed to 4,500).
- Drive 401 → token dropped, one fresh exchange, one retry.

## API
- `GET /api/admin/logs` and its alias `GET /api/admin/audit-logs` (`max-age=0`): admins only, fresh from storage, plus `storageHealth { mode, totalStored, lastPersistedAt, duplicateFilesMerged, lastErrorCode }`. CSV answers carry `x-kanvas-audit-storage`.
- `POST /api/activity` `{ action, target, format? }`: same-origin, HttpOnly session cookie only (401 / 403), 120 / 10 min per person (429), 4 actions (400), title ≤ 120. Actor, status and time come from the server.
- `_kanvas_audit_log*.json` joins the 403 list of every `/api/team-drive/**` route by name.

## UI
- `/admin`: `Audit Log` pill (`Drive Synced (N saved)` green / `Degraded (<code>)` amber + a plain-English line).
- Beacons: design created / saved (one "saved" line per design per 10 min), Share › Download and save-to-Drive exports, Download selection, PDF import.
- 7 / 30 day ranges start at midnight IST.

## Limits
- History overwritten before this batch can't be recovered by the app; Drive's version history of the log file may still hold it (30 days / 100 versions).
- `/view` PDF downloads aren't beaconed (out of scope). If Drive is down for all 3 attempts AND the instance is then recycled, that batch is lost (the failure is in the server log).
- Instances still on Batch 36 during the rollout keep the old overwrite behaviour until they are replaced.
