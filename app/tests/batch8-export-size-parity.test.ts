import { beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { DocumentSchema, type EditorDocument, type EditorElement, type Page } from "@/lib/schema";
import { createImage, createShape, createText } from "@/lib/factory";
import { useEditor } from "@/store/editor";
import { describeOutput, rasterOutputSize, safeScale, scaleForWidth } from "@/lib/imageQuality";
import { rasterPad, selectionBounds, selectionPage } from "@/lib/exportFormats";

/**
 * Batch 8: the "download shrinks" regression lock. Every format's output
 * geometry is derived from the document model (page width × height × the
 * chosen scale) and never from the editor zoom, the stage's CSS transform or
 * the screen's device pixel ratio.
 *
 * jsdom can't rasterize, so the pixel renderer is replaced by a recorder that
 * returns canvases of the requested size; everything downstream (PNG / JPEG
 * containers, the PDF writer, the PPTX writer, the SVG writer, the Drive
 * thumbnail) is the real code. Real pixels (content bounding boxes at 40 % and
 * 150 % zoom) are checked by the browser smoke (scripts/smoke.mjs, 8-*).
 */

// ---------------------------------------------------------------- recording renderer

interface Rendered {
  kind: "page" | "element" | "background";
  width: number;
  height: number;
  scale: number;
  page?: Page;
  el?: EditorElement;
  pad?: number;
}
const rendered: Rendered[] = [];

/** A real PNG signature + IHDR carrying the canvas size (enough for size checks and containers). */
function pngBytes(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}
/** A JPEG with a SOF0 header of the canvas size (pdf-lib reads it to embed the page image). */
function jpegBytes(w: number, h: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
}
const pngSize = (b: Uint8Array) => ({ width: new DataView(b.buffer, b.byteOffset).getUint32(16), height: new DataView(b.buffer, b.byteOffset).getUint32(20) });
const jpegSize = (b: Uint8Array) => ({ width: (b[9] << 8) | b[10], height: (b[7] << 8) | b[8] });

type FakeCanvas = { width: number; height: number; toDataURL: () => string; getContext: () => null };
const fakeCanvas = (w: number, h: number): FakeCanvas => ({ width: w, height: h, getContext: () => null, toDataURL: () => `data:image/png;base64,${Buffer.from(pngBytes(w, h)).toString("base64")}` });

vi.mock("@/lib/render", async (orig) => {
  const real = await orig<typeof import("@/lib/render")>();
  const page = async (p: Page, w: number, h: number, o: { scale?: number } = {}) => {
    const s = real.safeScale(w, h, o.scale ?? 1);
    rendered.push({ kind: "page", width: Math.round(w * s), height: Math.round(h * s), scale: s, page: p });
    return fakeCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))) as unknown as HTMLCanvasElement;
  };
  return {
    ...real,
    renderPageToCanvas: vi.fn(page),
    renderElementToCanvas: vi.fn(async (el: EditorElement, pad: number, scale = 2) => {
      const w = Math.ceil(el.width + pad * 2);
      const h = Math.ceil(el.height + pad * 2);
      rendered.push({ kind: "element", width: Math.round(w * scale), height: Math.round(h * scale), scale, el, pad });
      return fakeCanvas(Math.round(w * scale), Math.round(h * scale)) as unknown as HTMLCanvasElement;
    }),
    renderBackgroundToCanvas: vi.fn(async (p: Page, w: number, h: number, scale = 1) => {
      rendered.push({ kind: "background", width: Math.round(w * scale), height: Math.round(h * scale), scale });
      return fakeCanvas(Math.round(w * scale), Math.round(h * scale)) as unknown as HTMLCanvasElement;
    }),
    canvasToBytes: vi.fn(async (c: FakeCanvas, type: string) => (type === "image/png" ? pngBytes(c.width, c.height) : jpegBytes(c.width, c.height))),
    embeddedFontCss: vi.fn(async () => ""),
    toDataUrl: vi.fn(async (u: string) => (u.startsWith("data:") ? u : `data:image/png;base64,${Buffer.from(pngBytes(2, 2)).toString("base64")}`)),
    mountPage: vi.fn(async () => {
      const host = document.createElement("div");
      const node = document.createElement("div");
      host.appendChild(node);
      document.body.appendChild(host);
      return { host, node, dispose: () => host.remove() };
    }),
  };
});

const { exportDesign } = await import("@/lib/export");
const { pageToVectorSvg } = await import("@/lib/svgExport");
const { thumbnails, THUMB_LONG_SIDE } = await import("@/components/editor/drive/driveRuntime");

// ---------------------------------------------------------------- fixture: full-bleed bg + 80 % image + Google Font text + shape

const PX = `data:image/png;base64,${Buffer.from(pngBytes(4000, 3000)).toString("base64")}`;
function fixture(w: number, h: number): EditorDocument {
  const img = { ...createImage(PX, 4000, 3000, 0, 0, w, h), x: Math.round(w * 0.1), y: Math.round(h * 0.1), width: Math.round(w * 0.8), height: Math.round(h * 0.8) };
  const text = { ...createText("heading", w / 2, h / 2, "Zilla Slab heading", "Zilla Slab") };
  const shape = { ...createShape("rect", 100, 100), x: 40, y: 40, width: 200, height: 120 };
  return DocumentSchema.parse({
    schemaVersion: 1,
    id: "doc8",
    title: "Pitch",
    createdAt: "2026-12-23T00:00:00Z",
    updatedAt: "2026-12-23T00:00:00Z",
    size: { width: w, height: h },
    pages: [{ id: "p1", title: "", background: "#1e3a8a", elements: [img, text, shape] }],
  });
}

const blobBytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const ZOOMS = [0.4, 0.54, 1, 1.5];

beforeEach(() => {
  rendered.length = 0;
});

// ---------------------------------------------------------------- PNG / JPG

describe("PNG / JPG: exact pixel size = page × scale, whatever the editor zoom", () => {
  for (const [w, h] of [
    [1920, 1080],
    [1080, 1080],
    [1080, 1920],
  ]) {
    for (const scale of [1, 2, 3]) {
      it(`${w}×${h} @ ${scale}×: ${w * scale}×${h * scale} at zoom ${ZOOMS.join(" / ")}`, async () => {
        const doc = fixture(w, h);
        const sizes: string[] = [];
        for (const z of ZOOMS) {
          useEditor.getState().setZoom(z);
          const png = await exportDesign(doc, { format: "png", pages: [0], scale });
          const jpg = await exportDesign(doc, { format: "jpg", pages: [0], scale });
          const p = pngSize(await blobBytes(png.blob));
          const j = jpegSize(await blobBytes(jpg.blob));
          expect(p, `png zoom ${z}`).toEqual({ width: w * scale, height: h * scale });
          expect(j, `jpg zoom ${z}`).toEqual({ width: w * scale, height: h * scale });
          sizes.push(`${p.width}x${p.height}`);
        }
        expect(new Set(sizes).size).toBe(1);
        // The renderer is asked for the whole page at page units: never a zoomed / DPR-scaled box.
        for (const r of rendered.filter((x) => x.kind === "page")) expect([r.width, r.height]).toEqual([w * scale, h * scale]);
      });
    }
  }

  it("the default (1×) is the exact canvas size and the dialog says so; custom width keeps the aspect ratio", () => {
    expect(describeOutput("png", { width: 1920, height: 1080 }, 1)).toBe("Output: 1920 × 1080 px (1× exact canvas size)");
    expect(describeOutput("png", { width: 1920, height: 1080 }, 2)).toBe("Output: 3840 × 2160 px (2× canvas size)");
    const s = scaleForWidth(1920, 1280);
    expect(rasterOutputSize(1920, 1080, s)).toMatchObject({ width: 1280, height: 720 });
    // Huge canvases are reduced (and the dialog says so), never silently.
    expect(describeOutput("png", { width: 10000, height: 10000 }, 3)).toMatch(/reduced to fit/);
    expect(safeScale(1920, 1080, 1)).toBe(1);
  });

  it("devicePixelRatio and the stage transform play no part", async () => {
    const doc = fixture(1920, 1080);
    const dpr = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", { value: 2.5, configurable: true });
    try {
      useEditor.getState().setZoom(0.35);
      const png = await exportDesign(doc, { format: "png", pages: [0], scale: 1 });
      expect(pngSize(await blobBytes(png.blob))).toEqual({ width: 1920, height: 1080 });
    } finally {
      Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });
    }
  });
});

// ---------------------------------------------------------------- SVG

describe("SVG: exact width / height / viewBox and 1:1 image bounds", () => {
  // jsdom has no CSS.escape (the writer looks rendered elements up by id).
  const g = globalThis as unknown as { CSS?: { escape?: (s: string) => string } };
  g.CSS ??= {};
  g.CSS.escape ??= (v: string) => v.replace(/[^\w-]/g, (c) => `\\${c}`);
  for (const [w, h] of [
    [1920, 1080],
    [1080, 1920],
  ]) {
    it(`${w}×${h}`, async () => {
      const doc = fixture(w, h);
      const { svg } = await pageToVectorSvg(doc.pages[0], w, h, {});
      const root = /<svg[^>]*>/.exec(svg)![0];
      expect(root).toContain(`width="${w}"`);
      expect(root).toContain(`height="${h}"`);
      expect(root).toContain(`viewBox="0 0 ${w} ${h}"`);
      const img = doc.pages[0].elements[0];
      // The image's own <svg> box sits exactly at its editor box (document coordinates).
      expect(svg).toMatch(new RegExp(`<svg[^>]*x="${img.x}"[^>]*y="${img.y}"[^>]*width="${img.width}"[^>]*height="${img.height}"`));
      // Full-bleed background rect = whole page.
      expect(svg).toMatch(new RegExp(`<rect[^>]*width="${w}"[^>]*height="${h}"`));
    });
  }
});

// ---------------------------------------------------------------- PDF

describe("PDF: MediaBox = page × 0.75 pt, image drawn edge to edge, no paper size", () => {
  for (const [w, h, label] of [
    [1920, 1080, "16:9"],
    [1080, 1080, "1:1"],
    [1080, 1920, "9:16"],
    [794, 1123, "A4 portrait at 96 dpi"],
  ] as const) {
    it(`${label} (${w}×${h}) at every zoom`, async () => {
      const doc = fixture(w, h);
      for (const z of [0.4, 1.5]) {
        useEditor.getState().setZoom(z);
        const r = await exportDesign(doc, { format: "pdf", pages: [0], pdfPreset: "compressed" });
        const pdf = await PDFDocument.load(await blobBytes(r.blob));
        const page = pdf.getPage(0);
        const box = page.getMediaBox();
        expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, w * 0.75, h * 0.75]);
        expect(page.getCropBox()).toEqual(box);
        // The page image is the full page at the preset scale (1× compressed), never a downscaled preview.
        const pageRender = rendered.filter((x) => x.kind === "page").at(-1)!;
        expect([pageRender.width, pageRender.height]).toEqual([w, h]);
      }
    });
  }
});

// ---------------------------------------------------------------- PPTX

describe("PPTX: slide size, exact picture frames, crisp ppt/media", () => {
  it("1920×1080 at 40 % and 150 % zoom: identical 16:9 slide and frames; media at 2× the element size", async () => {
    const doc = fixture(1920, 1080);
    const xmls: string[] = [];
    for (const z of [0.4, 1.5]) {
      rendered.length = 0;
      useEditor.getState().setZoom(z);
      const r = await exportDesign(doc, { format: "pptx", pages: [0] });
      expect(r.blob.type).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
      expect(r.filename).toBe("pitch.pptx");
      const zip = await JSZip.loadAsync(await blobBytes(r.blob));
      const pres = await zip.file("ppt/presentation.xml")!.async("string");
      const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
      const [, cx, cy] = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(pres)!.map(Number);
      expect([cx, cy]).toEqual([18288000, 10287000]);
      expect(Math.abs(cx / cy - 16 / 9) / (16 / 9)).toBeLessThan(0.001);
      const img = doc.pages[0].elements[0];
      const E = 914400 / 96;
      // The image's frame = its editor box (no transparent padding).
      expect(slide).toMatch(new RegExp(`<a:off x="${Math.round(img.x * E)}" y="${Math.round(img.y * E)}"/>\\s*<a:ext cx="${Math.round(img.width * E)}" cy="${Math.round(img.height * E)}"/>`));
      expect(rasterPad(img)).toBe(0);
      // Every embedded picture is at least the element's on-slide size × 2 (never a 150 / 340 px preview).
      const media = Object.keys(zip.files).filter((n) => n.startsWith("ppt/media/") && n.endsWith(".png"));
      expect(media.length).toBeGreaterThan(0);
      const imgRender = rendered.find((x) => x.kind === "element" && x.el?.id === img.id)!;
      expect([imgRender.width, imgRender.height]).toEqual([img.width * 2, img.height * 2]);
      for (const m of media) {
        const s = pngSize(await zip.file(m)!.async("uint8array"));
        expect(Math.min(s.width, s.height), m).toBeGreaterThanOrEqual(240);
      }
      const imgMedia = (await Promise.all(media.map(async (m) => pngSize(await zip.file(m)!.async("uint8array"))))).find((s) => s.width === img.width * 2);
      expect(imgMedia).toEqual({ width: img.width * 2, height: img.height * 2 });
      xmls.push(slide.replace(/r:embed="[^"]+"|descr="[^"]*"|name="[^"]*"|id="\d+"/g, ""));
    }
    expect(xmls[0]).toBe(xmls[1]);
  });

  it("square and portrait slides keep their aspect ratio", async () => {
    for (const [w, h] of [
      [1080, 1080],
      [1080, 1920],
    ]) {
      const r = await exportDesign(fixture(w, h), { format: "pptx", pages: [0] });
      const pres = await (await JSZip.loadAsync(await blobBytes(r.blob))).file("ppt/presentation.xml")!.async("string");
      const [, cx, cy] = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(pres)!.map(Number);
      expect(Math.abs(cx / cy - w / h) / (w / h)).toBeLessThan(0.001);
    }
  });
});

// ---------------------------------------------------------------- Download selection

describe("Download selection: tight bounds, never a small picture on a full blank page", () => {
  it("one 400×300 element on a 1920×1080 page → a 400×300 page (× scale)", () => {
    const el = { ...createShape("rect", 0, 0), x: 700, y: 300, width: 400, height: 300, rotation: 30 };
    const sel = selectionPage([el])!;
    expect([sel.width, sel.height]).toEqual([400, 300]);
    expect(sel.page.elements[0]).toMatchObject({ x: 0, y: 0, rotation: 0 });
    for (const s of [1, 2, 3]) expect(rasterOutputSize(sel.width, sel.height, s)).toMatchObject({ width: 400 * s, height: 300 * s });
  });

  it("several elements → their joint bounds (rotation included), moved to the origin", () => {
    const a = { ...createShape("rect", 0, 0), x: 100, y: 200, width: 300, height: 100, rotation: 0 };
    const b = { ...createShape("rect", 0, 0), x: 600, y: 500, width: 100, height: 100, rotation: 45 };
    const bb = selectionBounds([a, b])!;
    const half = (100 * Math.SQRT2) / 2;
    expect(bb.x).toBeCloseTo(100);
    expect(bb.y).toBeCloseTo(200);
    expect(bb.x + bb.width).toBeCloseTo(650 + half);
    expect(bb.y + bb.height).toBeCloseTo(550 + half);
    const sel = selectionPage([a, b])!;
    expect(sel.page.elements[0]).toMatchObject({ x: 0, y: 0 });
    expect(sel.width).toBe(Math.ceil(bb.width));
    expect(sel.width).toBeLessThan(1920);
  });
});

// ---------------------------------------------------------------- Drive thumbnail

describe("Drive thumbnail: full-bleed 1600 px long side, exact aspect ratio, JPEG", () => {
  for (const [w, h] of [
    [1920, 1080],
    [1080, 1920],
    [1080, 1080],
  ]) {
    it(`${w}×${h}`, async () => {
      useEditor.getState().setZoom(0.4);
      const bytes = (await thumbnails.render(fixture(w, h)))!;
      expect(bytes[0]).toBe(0xff);
      const s = jpegSize(bytes);
      expect(Math.max(s.width, s.height)).toBe(THUMB_LONG_SIDE);
      expect(Math.abs(s.width / s.height - w / h)).toBeLessThan(0.002);
      // The whole page (background included) is rendered, not one element.
      const r = rendered.filter((x) => x.kind === "page").at(-1)!;
      expect(r.page!.elements.length).toBe(3);
      expect(r.page!.background).toBe("#1e3a8a");
    });
  }
});
