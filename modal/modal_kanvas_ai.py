"""Kanvas optional GPU backend (Batch 30) - deploy with `modal deploy modal/modal_kanvas_ai.py`.

Endpoints (POST, JSON in; PNG out). Every request needs the header X-Kanvas-AI-Key (constant-time checked):
  /remove-bg    {image}              -> PNG cut-out with alpha        (BiRefNet; withoutBG-compatible output)
  /inpaint      {image, mask}        -> PNG with the white mask area filled (LaMa)
  /upscale      {image, scale: 2|4}  -> PNG upscaled                   (Real-ESRGAN x2plus / x4plus)
  /grab-cutout  {image}              -> JSON {cutout, background} (base64 PNGs): subject cut-out + the background
                                        with the subject (dilated 5 px) inpainted by LaMa
Images are data:image/(png|jpeg|webp);base64 URLs, at most 6 MB per request and 4096 px a side.
The Kanvas server (lib/server/imageAi.ts) is the only caller: it verifies the @kahanievents.in user, checks every
returned PNG's magic bytes, and the browser falls back to its on-device engines on any failure or timeout.
One T4 container serves all four routes and scales to zero when idle; model weights live on a Modal Volume.
"""

import base64
import hmac
import io
import os
import re

import modal

MINUTES = 60
MAX_BODY = 6 * 1024 * 1024
MAX_EDGE = 4096
WEIGHTS = "/weights"
DATA_URL = re.compile(r"^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$")
ESRGAN_URLS = {
    2: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth",
    4: "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth",
}

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("libgl1", "libglib2.0-0")
    .pip_install(
        "torch==2.4.1",
        "torchvision==0.19.1",
        "transformers==4.44.2",
        "timm==1.0.9",
        "kornia==0.7.3",
        "einops==0.8.0",
        "pillow==10.4.0",
        "numpy<2",
        "simple-lama-inpainting==0.1.2",
        "spandrel==0.4.0",
        "fastapi[standard]==0.115.0",
    )
    .env({"HF_HOME": f"{WEIGHTS}/hf", "TORCH_HOME": f"{WEIGHTS}/torch"})
)

app = modal.App("kanvas-ai", image=image)
weights = modal.Volume.from_name("kanvas-ai-weights", create_if_missing=True)


def _decode(value, mode="RGB"):
    from PIL import Image

    if not isinstance(value, str):
        raise ValueError("image must be a data URL")
    m = DATA_URL.match(value)
    if not m:
        raise ValueError("only png / jpeg / webp data URLs are accepted")
    img = Image.open(io.BytesIO(base64.b64decode(m.group(2), validate=True)))
    if img.width < 1 or img.height < 1 or max(img.width, img.height) > MAX_EDGE:
        raise ValueError("image too large")
    return img.convert(mode)


def _png(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False)
    return buf.getvalue()


@app.cls(
    gpu="T4",
    volumes={WEIGHTS: weights},
    secrets=[modal.Secret.from_name("kanvas-ai")],  # holds KANVAS_MODAL_AI_KEY (>= 16 chars)
    scaledown_window=2 * MINUTES,  # scale to zero two minutes after the last request
    timeout=5 * MINUTES,
    max_containers=2,
)
class KanvasAI:
    @modal.enter()
    def load(self):
        import torch
        from simple_lama_inpainting import SimpleLama
        from transformers import AutoModelForImageSegmentation

        self.key = os.environ.get("KANVAS_MODAL_AI_KEY", "").encode()
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.seg = AutoModelForImageSegmentation.from_pretrained("ZhengPeng7/BiRefNet", trust_remote_code=True).to(self.device).eval().half()
        self.lama = SimpleLama()
        self.esrgan = {}
        weights.commit()

    def _upscaler(self, scale):
        import torch
        from spandrel import ModelLoader

        if scale not in self.esrgan:
            path = os.path.join(WEIGHTS, "torch", f"RealESRGAN_x{scale}plus.pth")
            if not os.path.exists(path):
                os.makedirs(os.path.dirname(path), exist_ok=True)
                torch.hub.download_url_to_file(ESRGAN_URLS[scale], path)
                weights.commit()
            self.esrgan[scale] = ModelLoader().load_from_file(path).to(self.device).eval()
        return self.esrgan[scale]

    def _alpha(self, rgb):
        import torch
        from PIL import Image
        from torchvision import transforms

        tf = transforms.Compose([transforms.Resize((1024, 1024)), transforms.ToTensor(), transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])])
        with torch.no_grad():
            pred = self.seg(tf(rgb).unsqueeze(0).to(self.device).half())[-1].sigmoid().float().cpu()[0, 0]
        return transforms.ToPILImage()(pred).resize(rgb.size, Image.BILINEAR)

    def _inpaint(self, rgb, mask_l):
        out = self.lama(rgb, mask_l)
        return out.crop((0, 0, rgb.width, rgb.height)) if out.size != rgb.size else out

    @modal.asgi_app()
    def web(self):
        from fastapi import FastAPI, HTTPException, Request
        from fastapi.responses import JSONResponse, Response
        from PIL import ImageFilter

        api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

        async def body_of(request: Request):
            given = request.headers.get("x-kanvas-ai-key", "").encode()
            if not self.key or len(self.key) < 16 or not hmac.compare_digest(given, self.key):
                raise HTTPException(status_code=401, detail="unauthorized")
            declared = int(request.headers.get("content-length") or 0)
            if declared > MAX_BODY:
                raise HTTPException(status_code=413, detail="too large")
            raw = b""
            async for chunk in request.stream():
                raw += chunk
                if len(raw) > MAX_BODY:
                    raise HTTPException(status_code=413, detail="too large")
            try:
                import json

                data = json.loads(raw)
                if not isinstance(data, dict):
                    raise ValueError
                return data
            except Exception:
                raise HTTPException(status_code=400, detail="invalid json")

        def png_response(img):
            return Response(content=_png(img), media_type="image/png")

        def bad(e):
            return HTTPException(status_code=400, detail="invalid input") if isinstance(e, ValueError) else HTTPException(status_code=500, detail="processing failed")

        @api.post("/remove-bg")
        async def remove_bg(request: Request):
            data = await body_of(request)
            try:
                rgb = _decode(data.get("image"))
                out = rgb.convert("RGBA")
                out.putalpha(self._alpha(rgb))
                return png_response(out)
            except Exception as e:
                raise bad(e)

        @api.post("/inpaint")
        async def inpaint(request: Request):
            data = await body_of(request)
            try:
                rgb = _decode(data.get("image"))
                mask = _decode(data.get("mask"), "L")
                if mask.size != rgb.size:
                    raise ValueError("mask size")
                return png_response(self._inpaint(rgb, mask.point(lambda v: 255 if v > 127 else 0)))
            except Exception as e:
                raise bad(e)

        @api.post("/upscale")
        async def upscale(request: Request):
            import numpy as np
            import torch
            from PIL import Image

            data = await body_of(request)
            try:
                scale = data.get("scale")
                if scale not in (2, 4):
                    raise ValueError("scale")
                rgb = _decode(data.get("image"))
                if max(rgb.size) * scale > 8192:
                    raise ValueError("too large")
                t = torch.from_numpy(np.asarray(rgb, dtype=np.float32) / 255.0).permute(2, 0, 1).unsqueeze(0).to(self.device)
                with torch.no_grad():
                    y = self._upscaler(scale)(t).clamp(0, 1)[0].permute(1, 2, 0).cpu().numpy()
                return png_response(Image.fromarray((y * 255.0 + 0.5).astype("uint8")))
            except Exception as e:
                raise bad(e)

        @api.post("/grab-cutout")
        async def grab_cutout(request: Request):
            data = await body_of(request)
            try:
                rgb = _decode(data.get("image"))
                alpha = self._alpha(rgb)
                cut = rgb.convert("RGBA")
                cut.putalpha(alpha)
                hole = alpha.point(lambda v: 255 if v > 10 else 0).filter(ImageFilter.MaxFilter(11))  # ~5 px dilation
                bg = self._inpaint(rgb, hole)
                b64 = lambda im: base64.b64encode(_png(im)).decode()
                return JSONResponse({"cutout": b64(cut), "background": b64(bg)})
            except Exception as e:
                raise bad(e)

        return api
