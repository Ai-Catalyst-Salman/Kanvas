# Batch 23: branded share notification email (B23-BRANDED-SHARE-EMAIL-NOTIFICATIONS)

## Flow
- The owner adds a @kahanievents.in teammate in the Share popover (Can view / Can edit):
  1. `addPerson` (owner only, Batch 21 `requireOwner`) creates the Drive permission with `sendNotificationEmail=false`. Drive's raw `.easel` email is no longer sent.
  2. The popover shows `Added as Can view · Sending email…` and, without blocking the share, calls `notifyShareEmail` → `POST /api/share/notify`. The in-memory token goes in `Authorization: Bearer` (never a URL), with `{ fileId, recipientEmail, role, designTitle }`.
  3. The final status is one of:
     - `Added as Can view · Email sent.`
     - `… (email not configured yet — copy the link above).`
     - `… (email couldn't be sent — copy the link above).`
     The recipient's address is never repeated (it is in the people list). A late result never overwrites a newer action's status.
- Packages: `nodemailer` ^11.4.1 (ships its own types). v8 had 8 high advisories, and `@types/nodemailer` is redundant with v11. It is server-only: 0 client chunks reference it.

## `POST /api/share/notify` (`app/api/share/notify/route.ts` → `lib/server/shareEmail.ts`)
- Runs on the Node.js runtime. With `cacheComponents` the build refuses a `runtime` / `dynamic` export, so none is declared.
- Gate order (first failure answers):

| # | Gate | Answer |
|---|---|---|
| 1 | Method | non-POST 405 `Allow: POST` |
| 2 | Sec-Fetch-Site | cross-site / same-site 403 |
| 3 | Client burst limit (30/min) | 429 + Retry-After |
| 4 | `application/json` | 415 |
| 5 | Body ≤ 8 KB (streamed cap, lying Content-Length too) | 413 |
| 6 | JSON | 400 |
| 7 | Input | 400 |
| 8 | Bearer present | 401 |
| 9 | In-flight cap 8 | 503 + Retry-After |
| 10 | Google userinfo (timeout 8 s, `redirect: error`) | email_verified, @kahanievents.in, `hd` = kahanievents.in (`isAllowedWorkspaceIdentity`); otherwise 401 / 403 |
| 11 | Per-sender limit 15 / 10 min | 429 + Retry-After |
| 12 | Drive `files.get` with the caller's token (`id,name,ownedByMe,owners(emailAddress),permissions(...)`) | owned (`ownedByMe` or caller in `owners`), else 403; recipient must hold a Drive permission (403 NOT_SHARED); sender ≠ recipient |
| 13 | SMTP env | missing: 503 `SMTP_NOT_CONFIGURED` |
| 14 | Send | 200 `{ sent: true }`, or 502 `SEND_FAILED` |

- Input rules:
  - `fileId` `/^[A-Za-z0-9_-]{1,128}$/`;
  - `role` ∈ viewer | editor;
  - recipient: one bare `@kahanievents.in` address. Any control character (CR / LF / NUL / U+2028), list separators, brackets, quotes, comments and subdomains are rejected.
- Responses: `private, no-store`, `nosniff`, `{ sent, code }` only. No stack, Google or SMTP text, or token.
- The pill role comes from the recipient's Drive permission. The title comes from the Drive name (`.easel` dropped), falling back to the request title, clamped to 140 characters, then "Untitled design".

## Email (`renderShareEmail`)
- Table layout with inline styles (Gmail, Apple Mail, Outlook): obsidian `#0d0e17` / `#131522` card, violet `#7c3aed` → gold `#d4af37` bar.
- Content:
  - the `Kanvas · Kahani Events` header;
  - "{name} shared ‘{title}’ with you";
  - a `Can view` / `Can edit` pill and the sharer's email;
  - an **Open in Kanvas** button and a plain fallback link;
  - the footer `Sent via Kanvas · Kahani Events Workspace`; a plain-text part carries the same content.
- Escaping: every dynamic value is HTML-escaped (`& < > " '` and backtick). Subject / From name are single-line with controls removed.
- Headers: From `"Kanvas · Kahani Events" <SMTP_USER>`, To the recipient only, Reply-To the verified sharer.
- Link: built only server-side, `resolveTrustedShareOrigin(NEXT_PUBLIC_APP_URL)` + `/view/<id>`. Allowed origins: `https://kanvas-kahani.vercel.app`, https `kahanievents.in` / `*.kahanievents.in` (no port / path / credentials), `http://localhost:3101`, `http://127.0.0.1:3101`. Anything else → the production default. Body `linkUrl` / `origin` are ignored.
- SMTP: `SMTP_HOST` (smtp.gmail.com), `SMTP_PORT` (465 = implicit TLS; other ports require STARTTLS except a loopback relay), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`; timeouts 8 / 8 / 10 s, no file / URL access, never logged.

## Harness (tests only, never imported by the app)
- `scripts/fake-share-upstream.mjs` also answers `www.googleapis.com` userinfo / `files.get` from fixtures (`__userinfo__`, `__files__`).
- With `KANVAS_FAKE_SMTP_PORT` / `_LOG` it runs a 127.0.0.1 SMTP sink that logs each message and relays nothing.

## Verification
- `tests/batch23-share-email-notify.test.ts` (27): owner delivery, 11 attack vectors, the origin allow-list, the template, the SMTP config, the popover end to end (Drive flag, Bearer header, three statuses), and server-only imports.
- Mutations 4/4 caught: ownedByMe check, recipient lock, title escaping, `sendNotificationEmail=false`.
- Smoke:
  - R13 and B19-8 now expect `notified === false` plus "Email sent" and one captured email;
  - B23-1: email content;
  - B23-2: 10 grey-box probes, 0 emails.
