# Batch 17: Strict @kahanievents.in sign-in, GIS popup fix, auth red team (B17-STRICT-AUTH-GIS-REDTEAM-HARDENING)

## Root cause: `[GSI_LOGGER] Failed to open popup window` (client:89)
1. `lib/drive/auth.ts` `requestToken` was `async` and ran `await loadGis()` before `requestAccessToken` (old line 154). The popup's `window.open` fired after a network await, so the click's transient user activation had expired.
2. `driveRuntime.silentRefresh` (old line 236) called GIS on a Drive 401 with no click, so it was always blocked after the token's hour.
3. `switchAccount` (old line 228) awaited `signOut()` (save up to 4 s plus revoke) before `signIn()`.

## Gate (`/`), `components/auth/AuthGate.tsx`
- The SSR and hydration render is a neutral `data-auth-gate` shell (`useSyncExternalStore` hydration flag). The editor chunk is not requested until the gate opens.
- The gate opens only for `status === "signedIn"` plus a live in-memory token (`lib/drive/session.ts`). Otherwise it calls `router.replace("/login?next=" + encodeURIComponent(safeNextPath(path+search)))`.
- There is no `?offline`, `?guest`, header, cookie or storage way in.
- An expired token keeps the editor behind "Reconnect" (`sessionLost`). Sign-out or a refused account closes the gate, wipes the in-memory design, and replaces the URL with `/login?signedOut=1`.
- A `pageshow` with `persisted` (bfcache) re-checks the session.
- The gate imports only `lib/nextPath.ts` and `lib/drive/session.ts`, keeping `/` startup at 568.4 KB raw / 176.4 KB gz (+3.2 KB).

## /login (`components/login/LoginScreen.tsx`)
- "Continue offline" is removed. The `E` badge is replaced by `/brand/kanvas-logo.png`.
- Offline banner, exact text: "You're offline. Connect to the internet and sign in with your @kahanievents.in account to open Kanvas." Sign in stays disabled until `online`.
- GIS is preloaded on mount. The button reads "Loading Google Sign-In…" (disabled), then shows "Retry" after 12 s or an error.
- `onSignIn` is synchronous: `signIn()` reaches `requestAccessToken` before its first await. It then calls `router.replace(next)`; a tab that is already signed in redirects at once.
- Uses `useSearchParams()`. `window.location` lags a client navigation, so `signedOut=1` was missed.

## OAuth / identity / session
- `requestToken` is not async. If GIS is not loaded it fails "unavailable" and never injects the script on the click path.
- Scopes: `drive.file openid email`.
- `connect()` checks the Drive `about` record, then `fetchUserInfo` (Bearer header, `credentials: omit`), then `verifyIdentity`. It requires:
  - `email_verified === true`;
  - one `@`, with no whitespace, control or zero-width characters;
  - the exact domain;
  - an `hd` claim (if present) for the same domain;
  - the userinfo email equal to the Drive email.
- Any failure goes to `refuseAccount`, which tears down and revokes; the email shown is stripped to `[\w.@+-]`.
- `cleanEnv` trims and unquotes the client id and domain. An unset or invalid domain becomes `kahanievents.in` (never "any account"). `inAllowedDomain` is an exact match and fails closed.
- `safeAvatarUrl` accepts only https on `*.googleusercontent.com`, with no credentials or port.
- A 401 means expire plus one "Reconnect" click, never an ungestured popup.
- `switchAccount` opens the chooser on tick 0 and revokes the old token after.
- `signOut` runs `teardown()`, revokes, and removes the Drive-saved local copy (`easel:document:v1` / `easel:preview:v1`). Unsaved work is kept (`unsaved=1`).
- The editor mounts after `connect()`, so `initDrive` binds or pushes the browser copy and re-runs `pullAll` (recents and brand merge).
- Drive upload tiles are now draggable (onto the page or a slot): the session asset is ready immediately, others are prefetched on hover or focus.
- `/api/stock/*`: `Sec-Fetch-Site` values `cross-site` and `same-site` get 403 `cross_site`.

## Red team (6 domains)
| Domain | Finding → status |
|---|---|
| SQLi / Drive `q=` / REST | No SQL engine. Every `q` literal goes through `qs` (`escapeDriveQuery`); 6 payloads stay one literal and return 0 files on the fake parser. The B16 id allowlist blocks `../ ? # %2e`. **Pass** |
| Session / token | Memory-only. Zero in storage, cookies, `window.name`, URL, console, store or request query. Expiry margin 60 s. Revoked on sign-out and switch. **Pass** |
| OAuth `hd` spoofing | `hd` was only a chooser hint and the Drive email was trusted. **Fixed**: verified userinfo is required (4 spoofs refused and revoked; failure is closed). |
| Gate bypass / SSR / hydration | `/` rendered the editor and the browser's design for anyone. **Fixed**: SSR shell, no backdoor; 8 header, query and cookie bypass probes all get the shell. |
| Clickjacking / cross-window / redirect | XFO DENY, `frame-ancestors 'none'`, COOP `same-origin-allow-popups`. No `postMessage` or `opener` trust. Share uses `about:blank` with `opener = null`. `next=` covers 8 hostile forms. **Pass** |
| XSS→session / CSRF | DOMPurify render (B16); the token is never in the DOM; the error email is stripped. No cookie auth, so no CSRF on state; the stock API refuses cross-site requests. **Hardened** |

## Verification
- `tsc` 0; `eslint` 0/0; vitest 817/817 (+37 in `tests/batch17-strict-auth-gis-security.test.ts`).
- Mutations M1 (`await` before `requestToken`), M2 (`email_verified`/domain guard), M3 (gate `live = true`) give 2, 2 and 4 failing tests.
- Build: 0 `.map` / secrets / Supabase; `/` 568.4 / 176.4 KB (was 565.2 / 174.7); `/login` 564.9 / 175.0 KB.
- Live 127.0.0.1:3101: jitter 261 STABLE, CLS 0; smoke 578/578 (B17-1..9), 0 console / CSP / unhandled. B17-5 proves `navigator.userActivation.isActive === true` inside `requestAccessToken` and that a real popup opens.
- Batch 5 / 5b / 8 tests now name the `example.com` test domain. The batch5 401 test now expects expire plus a Reconnect click; `inAllowedDomain(x, null)` is `false`.

## Harness (no app bypass)
- `scripts/harness-auth.mjs` signs in through `/login` with the fake GIS and Drive.
- `fake-drive.mjs` adds `/oauth2/v3/userinfo` and `setUserInfo`; the fake GIS records user activation and has an optional popup probe.
- `smoke.mjs`: signs in at start and after every reload; own Drive before Batch 5; R0, R1, R18, S1, S2, S5, S12, 8-1 rewritten for the gate;
  viewer contexts open Drive `/view/<id>`; B9-3 ignores Drive autosave; P10 resource-timing buffer 20000.

## Notes
- Three SQL-style search strings were proxied to the real Pixabay API during live probes (upstream 403). This was outside the local-only boundary; no further external traffic was sent.
- `/view` and `/view/<id>` stay public by design: the link-share viewer uses the API key and needs no session.
- A manual `next start -p 3101` (PID 2036, since 12-25) was left running; restart it to serve this build.
