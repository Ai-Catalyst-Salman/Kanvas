import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rgba, type Rgba } from "@/lib/imageTools/core";
import {
  ADJUST_SLIDERS,
  applyAdjustLayers,
  applyAdjustments,
  computeAutoAdjust,
  extractDominantColors,
  hexToRgb,
  hueDistance,
  rgbToHsl,
  layersNeutral,
  sanitizeLayers,
  type AdjustKey,
  type AdjustParams,
} from "@/lib/image/adjustEngine";
import { harmonicGuide, inpaintImage, perimeterStats } from "@/lib/image/inpaintEngine";
import { assertImageOp, runImageOpSync } from "@/lib/imageTools/ops";
import { ImageElementSchema } from "@/lib/schema";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

/** Solid-colour test image. */
function solid(w: number, h: number, c: [number, number, number]): Rgba {
  const img = rgba(w, h);
  for (let p = 0; p < w * h; p++) img.data.set([c[0], c[1], c[2], 255], p * 4);
  return img;
}

/** Horizontal grey ramp 0..255 with a mild colour cast (every tone present). */
function ramp(w = 64, h = 16): Rgba {
  const img = rgba(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = Math.round((x / (w - 1)) * 255);
      img.data.set([v, Math.round(v * 0.9 + 10), Math.round(v * 0.8 + 20), 255], (y * w + x) * 4);
    }
  return img;
}

const meanRgb = (img: Rgba, sel: (p: number) => boolean = () => true) => {
  const s = [0, 0, 0];
  let n = 0;
  for (let p = 0; p < img.width * img.height; p++)
    if (sel(p)) {
      for (let c = 0; c < 3; c++) s[c] += img.data[p * 4 + c];
      n++;
    }
  return s.map((v) => v / Math.max(1, n));
};
const lumaOf = (m: number[]) => 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2];
const spreadOf = (img: Rgba) => {
  const ls: number[] = [];
  for (let p = 0; p < img.width * img.height; p++) ls.push(0.299 * img.data[p * 4] + 0.587 * img.data[p * 4 + 1] + 0.114 * img.data[p * 4 + 2]);
  ls.sort((a, b) => a - b);
  return { lo: ls[Math.floor(ls.length * 0.02)], hi: ls[Math.floor(ls.length * 0.98)], std: Math.sqrt(ls.reduce((a, v) => a + (v - ls.reduce((x, y) => x + y, 0) / ls.length) ** 2, 0) / ls.length) };
};
const bytesEqual = (a: Rgba, b: Rgba, sel: (p: number) => boolean = () => true) => {
  for (let p = 0; p < a.width * a.height; p++) if (sel(p)) for (let c = 0; c < 4; c++) if (a.data[p * 4 + c] !== b.data[p * 4 + c]) return false;
  return true;
};

// ---------------------------------------------------------------- 1. every slider moves pixels the right way

describe("Adjust engine: 13 sliders + invert", () => {
  it("exposes the Canva groups and slider ranges", () => {
    expect(ADJUST_SLIDERS.map((s) => s.key)).toEqual(["temperature", "tint", "brightness", "contrast", "highlights", "shadows", "whites", "blacks", "vibrance", "saturation", "sharpness", "clarity", "vignette"]);
    expect([...new Set(ADJUST_SLIDERS.map((s) => s.group))]).toEqual(["White balance", "Light", "Colour", "Texture"]);
    for (const s of ADJUST_SLIDERS) expect([s.min, s.max]).toEqual(["sharpness", "vignette"].includes(s.key) ? [0, 100] : [-100, 100]);
  });

  it("all-zero settings are byte-identical", () => {
    const img = ramp();
    const zero: AdjustParams = Object.fromEntries(ADJUST_SLIDERS.map((s) => [s.key, 0]));
    expect(bytesEqual(applyAdjustments(img, { ...zero, invert: false, colorEdits: [] }), img)).toBe(true);
    expect(bytesEqual(applyAdjustLayers(img, {}), img)).toBe(true);
  });

  const dirCases: [AdjustKey, number, (before: Rgba, after: Rgba) => boolean][] = [
    ["temperature", 60, (a, b) => meanRgb(b)[0] - meanRgb(b)[2] > meanRgb(a)[0] - meanRgb(a)[2] + 5],
    ["temperature", -60, (a, b) => meanRgb(b)[2] - meanRgb(b)[0] > meanRgb(a)[2] - meanRgb(a)[0] + 5],
    ["tint", 60, (a, b) => meanRgb(b)[1] < meanRgb(a)[1] - 3],
    ["tint", -60, (a, b) => meanRgb(b)[1] > meanRgb(a)[1] + 3],
    ["brightness", 40, (a, b) => lumaOf(meanRgb(b)) > lumaOf(meanRgb(a)) + 10],
    ["brightness", -40, (a, b) => lumaOf(meanRgb(b)) < lumaOf(meanRgb(a)) - 10],
    ["contrast", 50, (a, b) => spreadOf(b).std > spreadOf(a).std + 5],
    ["contrast", -50, (a, b) => spreadOf(b).std < spreadOf(a).std - 5],
    ["whites", 60, (a, b) => lumaOf(meanRgb(b, (p) => p % 64 > 50)) > lumaOf(meanRgb(a, (p) => p % 64 > 50)) + 3],
    ["blacks", 60, (a, b) => lumaOf(meanRgb(b, (p) => p % 64 < 12)) > lumaOf(meanRgb(a, (p) => p % 64 < 12)) + 3],
    ["highlights", -60, (a, b) => lumaOf(meanRgb(b, (p) => p % 64 > 44)) < lumaOf(meanRgb(a, (p) => p % 64 > 44)) - 3],
    ["shadows", 60, (a, b) => lumaOf(meanRgb(b, (p) => p % 64 < 20)) > lumaOf(meanRgb(a, (p) => p % 64 < 20)) + 3],
  ];
  it.each(dirCases)("%s %d moves pixels in the right direction", (k, v, ok) => {
    const img = ramp();
    expect(ok(img, applyAdjustments(img, { [k]: v }))).toBe(true);
  });

  it("vibrance / saturation raise chroma, desaturation lowers it; vibrance favours muted colours", () => {
    const muted = solid(8, 8, [150, 130, 120]);
    const vivid = solid(8, 8, [230, 40, 40]);
    const chroma = (img: Rgba) => Math.max(...meanRgb(img)) - Math.min(...meanRgb(img));
    expect(chroma(applyAdjustments(muted, { saturation: 60 }))).toBeGreaterThan(chroma(muted) + 5);
    expect(chroma(applyAdjustments(muted, { saturation: -100 }))).toBeLessThan(2);
    const dMuted = chroma(applyAdjustments(muted, { vibrance: 80 })) / chroma(muted);
    const dVivid = chroma(applyAdjustments(vivid, { vibrance: 80 })) / chroma(vivid);
    expect(dMuted).toBeGreaterThan(1.1);
    expect(dMuted).toBeGreaterThan(dVivid);
  });

  it("sharpness / clarity raise local contrast at an edge; vignette darkens corners only", () => {
    const edge = rgba(32, 32);
    for (let p = 0; p < 32 * 32; p++) edge.data.set((p % 32) < 16 ? [90, 90, 90, 255] : [160, 160, 160, 255], p * 4);
    const at = (img: Rgba, x: number) => img.data[(16 * 32 + x) * 4];
    for (const k of ["sharpness", "clarity"] as const) {
      const out = applyAdjustments(edge, { [k]: 80 });
      expect(at(out, 16) - at(out, 15)).toBeGreaterThan(at(edge, 16) - at(edge, 15));
    }
    const flat = solid(40, 40, [200, 200, 200]);
    const v = applyAdjustments(flat, { vignette: 80 });
    expect(v.data[0]).toBeLessThan(170);
    expect(Math.abs(v.data[(20 * 40 + 20) * 4] - 200)).toBeLessThanOrEqual(1);
  });

  it("Invert maps rgb(20,100,240) to rgb(235,155,15) and keeps alpha", () => {
    const img = solid(2, 2, [20, 100, 240]);
    img.data[3] = 77;
    const out = applyAdjustments(img, { invert: true });
    expect([...out.data.slice(0, 4)]).toEqual([235, 155, 15, 77]);
  });
});

// ---------------------------------------------------------------- 2. colour edit

/** Three-colour scene: red | green | beige stripes. */
function tri(): { img: Rgba; zone: (p: number) => "red" | "green" | "beige" } {
  const W = 60;
  const img = rgba(W, 20);
  const zone = (p: number) => ((p % W) < 20 ? "red" : (p % W) < 40 ? "green" : "beige") as "red" | "green" | "beige";
  const col = { red: hexToRgb("#d92626"), green: hexToRgb("#26a626"), beige: hexToRgb("#e6d5b8") };
  for (let p = 0; p < W * 20; p++) img.data.set([...col[zone(p)], 255], p * 4);
  return { img, zone };
}

describe("Colour edit", () => {
  it("extracts the three swatches and a red hue shift recolours red only", () => {
    const { img, zone } = tri();
    const sw = extractDominantColors(img, 5);
    expect(sw.length).toBe(3);
    const near = (hex: string, target: string) => {
      const a = hexToRgb(hex);
      const b = hexToRgb(target);
      return Math.max(...a.map((v, i) => Math.abs(v - b[i]))) <= 8;
    };
    for (const t of ["#d92626", "#26a626", "#e6d5b8"]) expect(sw.some((s) => near(s.hex, t))).toBe(true);
    const red = sw.find((s) => near(s.hex, "#d92626"))!;
    const out = applyAdjustments(img, { colorEdits: [{ targetHex: red.hex, targetHue: red.hue, hue: 60, saturation: 0, lightness: 0 }] });
    const d = (p: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(out.data[p * 4 + c] - img.data[p * 4 + c])));
    let redMoved = 0;
    for (let p = 0; p < img.width * img.height; p++) {
      if (zone(p) === "red") redMoved = Math.max(redMoved, d(p));
      else expect(d(p)).toBeLessThan(4);
    }
    expect(redMoved).toBeGreaterThan(40);
  });

  it("the hue window is selective at every distance (yellow 60°, blue 240°, orange 30° partially)", () => {
    const cols = ["#d92626", "#d9d926", "#2626d9", "#d97f26"].map(hexToRgb);
    const img = rgba(40, 10);
    for (let p = 0; p < 400; p++) img.data.set([...cols[Math.floor((p % 40) / 10)], 255], p * 4);
    const out = applyAdjustments(img, { colorEdits: [{ targetHex: "#d92626", targetHue: 0, hue: 80, saturation: 0, lightness: 0 }] });
    const d = (zone: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(out.data[(zone * 10 + 5) * 4 + c] - img.data[(zone * 10 + 5) * 4 + c])));
    expect(d(0)).toBeGreaterThan(40);
    expect(d(1)).toBeLessThan(4);
    expect(d(2)).toBeLessThan(4);
    // Orange (30°) sits inside the 40° window: the cosine falloff shifts its hue far less than the target red.
    const hueAt = (img2: Rgba, zone: number) => rgbToHsl(...([0, 1, 2].map((c) => img2.data[(zone * 10 + 5) * 4 + c] / 255) as [number, number, number]))[0];
    const shift = (zone: number) => hueDistance(hueAt(out, zone), hueAt(img, zone));
    expect(shift(0)).toBeGreaterThan(60);
    expect(shift(3)).toBeGreaterThan(2);
    expect(shift(3)).toBeLessThan(0.4 * shift(0));
  });

  it("saturation / lightness of a colour edit move that colour", () => {
    const { img } = tri();
    const red = extractDominantColors(img, 5).find((s) => s.hue < 15 || s.hue > 345)!;
    const darker = applyAdjustments(img, { colorEdits: [{ targetHex: red.hex, targetHue: red.hue, hue: 0, saturation: 0, lightness: -60 }] });
    expect(lumaOf(meanRgb(darker, (p) => p % 60 < 20))).toBeLessThan(lumaOf(meanRgb(img, (p) => p % 60 < 20)) - 15);
    const grey = applyAdjustments(img, { colorEdits: [{ targetHex: red.hex, targetHue: red.hue, hue: 0, saturation: -100, lightness: 0 }] });
    const m = meanRgb(grey, (p) => p % 60 < 20);
    expect(Math.max(...m) - Math.min(...m)).toBeLessThan(40);
  });
});

// ---------------------------------------------------------------- 3. auto-adjust

describe("Auto-adjust", () => {
  it("brightens / adds contrast to a dim low-contrast image without blowing out", () => {
    const img = rgba(64, 32);
    for (let p = 0; p < 64 * 32; p++) {
      const v = 50 + Math.round(((p % 64) / 63) * 50);
      img.data.set([v, v, v + 4, 255], p * 4);
    }
    const auto = computeAutoAdjust(img);
    expect(auto.brightness ?? 0).toBeGreaterThan(0);
    expect(auto.contrast ?? 0).toBeGreaterThan(0);
    const before = spreadOf(img);
    const after = spreadOf(applyAdjustments(img, auto));
    expect(after.hi - after.lo).toBeGreaterThan(before.hi - before.lo + 10);
    let clipped = 0;
    const out = applyAdjustments(img, auto);
    for (let p = 0; p < 64 * 32; p++) if (out.data[p * 4] >= 255 || out.data[p * 4] <= 0) clipped++;
    expect(clipped / (64 * 32)).toBeLessThan(0.02);
  });

  it("leaves a well-exposed neutral image nearly alone", () => {
    const auto = computeAutoAdjust(ramp());
    expect(Math.abs(auto.brightness ?? 0)).toBeLessThanOrEqual(10);
  });
});

// ---------------------------------------------------------------- 4. scope

describe("Select area (subject matte)", () => {
  const W = 40;
  const H = 30;
  const alpha = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) alpha[p] = (p % W) >= 10 && (p % W) < 30 && Math.floor(p / W) >= 5 && Math.floor(p / W) < 25 ? 1 : 0;
  const scene = () => {
    const img = rgba(W, H);
    for (let p = 0; p < W * H; p++) img.data.set(alpha[p] ? [120, 80, 60, 255] : [70, 110, 150, 255], p * 4);
    return img;
  };

  it("foreground brightness changes the subject only (background byte-identical)", () => {
    const img = scene();
    const out = applyAdjustLayers(img, { foreground: { brightness: 60 } }, alpha);
    expect(bytesEqual(out, img, (p) => alpha[p] === 0)).toBe(true);
    expect(lumaOf(meanRgb(out, (p) => alpha[p] === 1))).toBeGreaterThan(lumaOf(meanRgb(img, (p) => alpha[p] === 1)) + 20);
  });

  it("background brightness changes the background only (subject byte-identical)", () => {
    const img = scene();
    const out = applyAdjustLayers(img, { background: { brightness: 60 } }, alpha);
    expect(bytesEqual(out, img, (p) => alpha[p] === 1)).toBe(true);
    expect(lumaOf(meanRgb(out, (p) => alpha[p] === 0))).toBeGreaterThan(lumaOf(meanRgb(img, (p) => alpha[p] === 0)) + 20);
  });

  it("a scoped layer without a matte changes nothing; layers sanitize and report neutrality", () => {
    const img = scene();
    expect(bytesEqual(applyAdjustLayers(img, { foreground: { brightness: 60 } }, null), img)).toBe(true);
    expect(layersNeutral(sanitizeLayers({ all: { brightness: 0 }, foreground: {} }))).toBe(true);
    expect(sanitizeLayers({ all: { brightness: 999, bogus: 1 } } as never).all).toEqual({ brightness: 100 });
  });

  it("the worker op validates and runs the adjust job", () => {
    const img = scene();
    expect(() => assertImageOp({ op: "adjust", img, layers: {}, alpha: new Float32Array(3) })).toThrow();
    const out = runImageOpSync({ op: "adjust", img: scene(), layers: { all: { invert: true } }, alpha: null });
    expect(out.data[0]).toBe(255 - 70);
  });
});

// ---------------------------------------------------------------- 5. schema / persistence / bundle

describe("Persistence and wiring", () => {
  const base = { id: "i", type: "image", x: 0, y: 0, width: 100, height: 80, src: "data:image/png;base64,AAAA" };
  it("adjustments are optional (legacy designs parse unchanged) and bounded", () => {
    const legacy = ImageElementSchema.parse(base);
    expect(legacy.adjustments).toBeUndefined();
    const withAdj = ImageElementSchema.parse({ ...base, adjustments: { base: "data:image/png;base64,BBBB", sig: "k", area: "foreground", foreground: { brightness: 30, colorEdits: [] } } });
    expect(withAdj.adjustments?.foreground?.brightness).toBe(30);
    expect(ImageElementSchema.safeParse({ ...base, adjustments: { base: "x", sig: "k", all: { brightness: 400 } } }).success).toBe(false);
    expect(read("../specs/document.schema.json")).toContain('"adjustments"');
  });

  it("the panel and engine load lazily; the stage shows the live preview; replace clears adjustments", () => {
    const panels = read("components/editor/panels/ImagePanels.tsx");
    expect(panels).toMatch(/dynamic\(\(\) => import\("\.\.\/tools\/AdjustPanelView"\)/);
    expect(panels).not.toMatch(/from "@\/lib\/image\/adjustEngine"/);
    expect(read("components/editor/ElementView.tsx")).toContain("preview ?? el.src");
    expect(read("components/editor/imageActions.ts")).toContain("adjustments: undefined");
    const view = read("components/editor/tools/AdjustPanelView.tsx");
    for (const s of ["Select area", "Auto-adjust", "Colour edit", "Reset colour", "Reset adjustments", '"Go back"', "Close adjust", "PREVIEW_EDGE = 720"]) expect(view).toContain(s);
  });
});

// ---------------------------------------------------------------- 6. border-safe inpainting

const BEIGE: [number, number, number] = [0xe6, 0xd5, 0xb8];
/** Dark checkerboard frame around a beige interior; a red blob in the centre is the hole. */
function framed(W: number, H: number, band: number, r: number) {
  const img = rgba(W, H);
  const mask = new Uint8Array(W * H);
  const border = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      border[p] = x < band || y < band || x >= W - band || y >= H - band ? 1 : 0;
      img.data.set(border[p] ? ((((x >> 3) + (y >> 3)) & 1) ? [24, 20, 60, 255] : [200, 160, 40, 255]) : [...BEIGE, 255], p * 4);
      if ((x - W / 2) ** 2 + (y - H / 2) ** 2 <= r * r) {
        mask[p] = 1;
        img.data.set([200, 30, 60, 255], p * 4);
      }
    }
  return { img, mask, border };
}

describe("Border-safe local inpainting", () => {
  it.each([
    [200, 200, 24, 40, "high"],
    [300, 300, 40, 90, "fast"],
    [300, 300, 40, 90, "high"],
    [160, 160, 20, 45, "fast"],
    [400, 300, 36, 100, "fast"],
  ] as const)("%ix%i frame %i, hole r%i (%s): clean beige interior, 0 border leak, outside untouched", (W, H, band, r, quality) => {
    const { img, mask } = framed(W, H, band, r);
    const out = inpaintImage(img, mask, { quality });
    let n = 0;
    let good = 0;
    let leak = 0;
    for (let p = 0; p < W * H; p++) {
      if (!mask[p]) {
        for (let c = 0; c < 4; c++) if (out.data[p * 4 + c] !== img.data[p * 4 + c]) throw new Error(`outside pixel ${p} changed`);
        continue;
      }
      n++;
      const e = Math.max(...[0, 1, 2].map((c) => Math.abs(out.data[p * 4 + c] - BEIGE[c])));
      if (e < 25) good++;
      // A border-coloured pixel inside the hole = a leak (either checker tile is > 100 away from beige).
      if (e > 100) leak++;
    }
    expect(good / n).toBeGreaterThan(0.98);
    expect(leak).toBe(0);
  });

  it("perimeter analysis: smooth for a beige ring, textured for a striped one", () => {
    const { img, mask } = framed(120, 120, 16, 20);
    const lvl = { w: 120, h: 120, px: Float32Array.from(img.data), hole: mask };
    const st = perimeterStats(lvl, 6)!;
    expect(st.smooth).toBe(true);
    expect(Math.max(...st.median.map((v, i) => Math.abs(v - BEIGE[i])))).toBeLessThanOrEqual(1);
    const stripes = rgba(120, 120);
    for (let p = 0; p < 120 * 120; p++) stripes.data.set((p % 120) % 8 < 4 ? [20, 20, 20, 255] : [230, 230, 230, 255], p * 4);
    expect(perimeterStats({ w: 120, h: 120, px: Float32Array.from(stripes.data), hole: mask }, 6)!.smooth).toBe(false);
  });

  it("the harmonic guide interpolates a horizontal gradient across the hole", () => {
    const W = 64;
    const px = new Float32Array(W * W * 4);
    const hole = new Uint8Array(W * W);
    for (let p = 0; p < W * W; p++) {
      const x = p % W;
      px.set([x * 4, 100, 100, 255], p * 4);
      if (Math.abs(x - 32) < 10 && Math.abs(Math.floor(p / W) - 32) < 10) {
        hole[p] = 1;
        px.set([0, 0, 0, 255], p * 4);
      }
    }
    const g = harmonicGuide([{ w: W, h: W, px, hole }]);
    expect(Math.abs(g[(32 * W + 32) * 3] - 128)).toBeLessThan(10);
  });

  it("Magic Grab still prefers the Modal cutout / LaMa and keeps dilation + feathering locally", () => {
    const run = read("lib/image/magicGrabRun.ts");
    expect(run).toContain("grabCutoutAlpha");
    expect(run).toContain("runInpaint(full, hole");
    expect(read("lib/imageInpaint.ts")).toContain("inpaintHybrid");
  });
});
