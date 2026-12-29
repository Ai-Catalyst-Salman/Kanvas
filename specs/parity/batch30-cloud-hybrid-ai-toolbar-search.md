# Batch 30: viewport-safe toolbar, unified search repair, hybrid cloud AI

Ledger: `B30-CLOUD-HYBRID-AI-TOOLBAR-SEARCH-FIX`. Tests: `app/tests/batch30-cloud-hybrid-ai-toolbar-search.test.ts`.
Batch 28/29 on-device engines are unchanged and stay the fallback for every cloud action.

## 1. Root causes (reproduced live on the Batch 29 build)
- **Toolbar:** at 768–1023 px the rail panel (`#rail-panel`, e.g. Edit image) is `position:absolute` over the stage.
  The selection toolbar centred under it, so Restore original / Layers / Lock / Duplicate / Delete were covered
  (`elementFromPoint` hit the panel). A press that closed a floating panel also re-centred the toolbar between
  pointerdown and click, so the click missed.
- **Search:** strict word match only. "circles" found 2 (vs 17), "flowers" / "squares" 0, and multi-word queries such
  as "wedding card" / "gold frame" 0. Synonyms applied only when every word had one.

## 2. Fixes
- `lib/toolbarSafeArea.ts` + `ContextToolbar` Shell: floating `[data-kv-panel]` rects become left / right insets (8 px
  gap, ignored below 240 px of room). The toolbar is `max-w-[calc(100%-24px)]`, wraps, and its controls are
  `shrink-0` (labels never truncate to "Lay…"). Insets freeze while a press inside the toolbar is in progress and are
  re-measured after the click. `ResizeObserver` is optional (window resize fallback).
- `lib/elementsSearch.ts`: tiers exact (Batch 27 results, unchanged order) → stem (`singular`, `normalizeTerms`:
  plurals, case, punctuation, "3-D") appended after exact hits → synonyms (singular-aware) → "some" (multi-word, ranked
  by matched words, with a "closest matches" note). The local sections use the folded query. Stock search stays isolated
  (280 ms debounce, AbortController).

## 3. Hybrid cloud AI router (`app/lib/server/imageAi.ts`, `app/app/api/image-ai/route.ts`)
- **GET** (same-origin, private no-store, nosniff): `{ configured: { gemini, cloudflare, modal, ocrSpace } }` booleans only.
- **POST** gates, in order: 405 method → 403 cross-site (`Sec-Fetch-Site`, or an Origin that is not the addressed host)
  → 429 IP burst → 415 non-JSON → 401 no Bearer → 413 streamed byte cap 6 MB (Content-Length not trusted) → 400 JSON →
  400 action enum / image (`data:image/(png|jpeg|webp)` with sniffed bytes = declared type, ≤ 4096 px) → 503 in-flight
  cap → Google userinfo (401 rejected token; 403 unless verified exact `@kahanievents.in` with `hd`) → 429 30 / 10 min
  per user (10 / 10 min for generate-bg) with Retry-After.
- Provider failures answer 200 `{ ok:false, error, fallback:true }` with a bare code (`PROVIDER_NOT_CONFIGURED`,
  `_AUTH_FAILED`, `_RATE_LIMITED`, `_TIMEOUT`, `_ERROR`, `INVALID_OUTPUT`). Upstream bodies, keys and tokens are never echoed.
  Every upstream call uses `redirect: "error"`, `cache: "no-store"` and a timeout.
- **Grab Text:** Gemini Vision (`x-goog-api-key` header, 15 s, models from `GEMINI_VISION_MODELS` / `GEMINI_VISION_MODEL`,
  default `gemini-3.8-flash,gemini-3.5-flash-lite`; 401 stops, other failures try the next model). The prompt reads
  only text and skips artwork; `box_2d` /1000 → px; boxes are sanitized (letters required, clamped, ≥ 45 % image boxes
  with little text dropped, `#rrggbb` only). Then OCR.space (12 s), then on-device OCR.
- **BG Generate:** Cloudflare Workers AI (`CLOUDFLARE_IMAGE_MODEL`, default `@cf/black-forest-labs/flux-2-klein-4b`,
  multipart for FLUX.2), 25 s, ≤ 1024 px multiples of 16, raw bytes or JSON base64, PNG / JPEG / WebP only.
- **Modal GPU (optional):** `KANVAS_MODAL_AI_URL` must be `https://*.modal.run` (no port, userinfo, query or private
  host; `http://127.0.0.1:<port>` only with `KANVAS_AI_ALLOW_LOCALHOST=1`), `X-Kanvas-AI-Key`, 30 s, PNG magic required.
  `modal/modal_kanvas_ai.py`: T4, scale to zero, weights on a Volume, constant-time key check, 6 MB guard, BiRefNet /
  LaMa / Real-ESRGAN / grab-cutout. `modal/README.md` lists the deploy and Vercel steps.

## 4. Client
- `lib/image/cloudClient.ts` (lazy, only from the dynamically loaded tool views): status cached 60 s, Bearer from the
  Drive session, `withCloud(cloud, local)` → `{ engine, providerLabel, fallbackReason }`. Startup JS stays 580.0 KB.
- Honest badges: `Cloud AI · Gemini` / `Cloudflare` / `Modal GPU` / `Local mode` (+ "cloud unavailable" on fallback).
- Grab Text: numbered preview boxes (toggle = list checkbox, `aria-pressed`). `planCheckedGrabText` plans, converts
  and erases ONLY ticked boxes, in one undo step. The on-device path also drops artwork read as text
  (`dropGraphicFalsePositives`) but keeps small low-confidence fragments listed and unticked (Batch 10).
- BG Generator: Tier-2 sheet keeps its "Requires AI API / GPU" badge and makes 0 requests until Generate.
  Cut-out (BG Remover) + generated background + contact shadow → before / after preview → Apply (one undo).
- BG Remover / Magic Eraser / Magic Grab / Upscale try Modal first only when it is configured.

## 5. Verification
- Vitest 28 new tests (security matrix of 11 vectors + providers / fallback + UI / search); 7 / 7 mutants killed
  (domain guard, Modal allowlist, checked-box filter, overlay insets, width clamp, plural folding, graphic filter).
- Live Chromium audit with the fake-Google + mock-AI preloads (0 requests off 127.0.0.1): 10 / 10. Smoke adds B30-1..6.
- Env: server-only keys in gitignored `app/.env.local`; never `NEXT_PUBLIC_`; no runtime export; package.json untouched.
