# Batch 13: B13-FAVICON-KANVAS-LOGO: Kanvas logo favicon and app icons

Scope: icon assets only. No app logic, layout, CSS, auth, Drive, schema or security-header change; `layout.tsx` untouched (no `metadata.icons` override exists, so App Router file conventions emit the links).

## Source
- `app/app/Kanvas-Logo.png` moved to `app/public/brand/kanvas-logo.png`, SHA-256 identical (21825b26…6cd68b); none left in `app/app/`.
- 147×132 px PNG, RGBA but fully opaque (alpha 255 everywhere); corners #281A2E / #281A2C / #281A2D / #291A2B (plum), gold monogram.

## Generated (Pillow 11.3, Lanczos, contain on a square #281A2D canvas, 9% padding each side; no package.json change)
- `app/app/favicon.ico`: 4,456 B, ICO header 00 00 01 00, 3 frames 16/32/48, PNG frames in RGBA (colour type 6).
  Replaces the stock Next.js "N" icon (15,086 B, dated 2026-12-11).
- `app/app/icon.png`: 512×512 PNG. `app/app/apple-icon.png`: 180×180 PNG.
- No web manifest exists, so no manifest icons were added.
- Note: the source is only 147 px wide, so the 512 px icon is an upscale (soft at full size; fine at tab/home-screen sizes).
  A larger source (≥ 512 px) would make icon.png crisper: re-run the same generator on it.

## Gotcha found
- Next.js (Turbopack) decodes favicon.ico at build time and rejects PNG frames that are RGB ("The PNG is not in RGBA format!").
  Frames are saved RGBA; the new test asserts colour type 6 for every PNG frame.

## Test
- `tests/batch13-favicon-kanvas-logo.test.ts` (5): files exist and are non-empty; no logo left in `app/app/` and no `public/favicon.ico`;
  real multi-size ICO (16/32/48, square, in-bounds RGBA frames); icon.png 512² and apple-icon.png 180² by IHDR; no `icons:` override or `C:\Users\` path in layout.

## Verification
- tsc 0, eslint 0/0, vitest 710/710 (705 + 5).
- next build: new static routes /icon.png and /apple-icon.png; startup 8 chunks 565.2 KB raw / 174.7 KB gz (= B12); 0 secret / Supabase hits.
- next start -p 3101 (build BtkUZ…): `/`, `/login`, `/view` emit `rel="icon"` favicon.ico (48x48, image/x-icon), `rel="icon"` icon.png (512x512),
  `rel="apple-touch-icon"` apple-icon.png (180x180); every URL 200 with matching SHA-256, CSP without 'unsafe-eval', nosniff, COOP same-origin-allow-popups.
- Headless Chrome (1 instance): / and /login 0 console errors, 0 CSP violations, icons rendered centered and unclipped at 16/32/180.
- A stray `next start -p 3101` (PID 17664, Batch 12 build) was stopped with approval; my server was stopped; 0 orphans; D:\rea-tmp empty.
