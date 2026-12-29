# Kanvas optional GPU backend (Modal)

Optional: without it, BG Remover, Magic Eraser, Magic Grab and Upscale run on the device (Batches 28/29).

1. `pip install modal && modal setup` (one-time sign-in).
2. Create a random key of at least 16 characters, then store it: `modal secret create kanvas-ai KANVAS_MODAL_AI_KEY=<key>`.
3. Deploy: `modal deploy modal/modal_kanvas_ai.py`. Modal prints the URL, e.g. `https://<workspace>--kanvas-ai-kanvasai-web.modal.run`.
4. Vercel → Project → Settings → Environment Variables (Production, server-side only, never `NEXT_PUBLIC_`):
   - `KANVAS_MODAL_AI_URL` = the printed `https://…modal.run` URL (any other host is refused).
   - `KANVAS_MODAL_AI_KEY` = the same key as in step 2.
5. Redeploy Kanvas. The Image Studio badge then shows "Cloud AI · Modal GPU".

Routes: `/remove-bg` (BiRefNet), `/inpaint` (LaMa), `/upscale` (Real-ESRGAN 2×/4×), `/grab-cutout` (cut-out + inpainted background).
One T4 container, scale to zero after 2 idle minutes; weights cached on the `kanvas-ai-weights` Volume.
Requests over 6 MB or 4096 px are refused; the key is compared in constant time.
