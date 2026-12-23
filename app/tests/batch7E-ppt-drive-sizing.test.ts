import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { createFakeDrive, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { DocumentSchema, SCHEMA_VERSION, type EditorDocument, type EditorElement } from "@/lib/schema";
import { buildPdf, buildPptx, rasterPad } from "@/lib/exportFormats";
import { createImage, createShape } from "@/lib/factory";
import { makeShadow } from "@/lib/shadow";
import { DriveClient } from "@/lib/drive/client";
import { DriveRepo, thumbnailMime } from "@/lib/drive/repo";
import { EXPORT_MIME, driveFileUrl } from "@/lib/drive/config";
import { THUMB_LONG_SIDE } from "@/components/editor/drive/driveRuntime";

/**
 * Batch 7E: PPTX / PDF exports keep the exact canvas geometry, plain images get a
 * picture frame equal to their editor box, and exports saved to Drive are real
 * .pptx / .pdf / .png files with their official MIME types.
 */
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEIGBmhNAMDAwA7aQQBkTtF3QAAAABJRU5ErkJggg==";
const PNG = Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0));
const EMU_PER_PX = 914400 / 96;
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

function docOf(width: number, height: number, elements: EditorElement[], background = "#123456"): EditorDocument {
  return DocumentSchema.parse({
    schemaVersion: 1,
    id: "doc7e",
    title: "Done",
    createdAt: "2026-12-23T00:00:00Z",
    updatedAt: "2026-12-23T00:00:00Z",
    size: { width, height },
    pages: [{ id: "p1", title: "", background, elements }],
  });
}
const image = (x: number, y: number, w: number, h: number) => ({ ...createImage(`data:image/png;base64,${PNG_B64}`, 2, 2, 0, 0, 100, 100), x, y, width: w, height: h });
const raster = { element: async () => PNG_B64, background: async () => PNG_B64 };

async function pptxXml(doc: EditorDocument) {
  const zip = await JSZip.loadAsync(await buildPptx(doc, [0], raster));
  const pres = await zip.file("ppt/presentation.xml")!.async("string");
  const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
  const [, cx, cy] = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(pres)!.map(Number);
  const pics = [...slide.matchAll(/<p:pic>[\s\S]*?<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => m.slice(1).map(Number));
  return { cx, cy, pics, slide };
}

describe("PPTX slide size follows the canvas exactly", () => {
  for (const [w, h] of [
    [1920, 1080],
    [1080, 1080],
    [1080, 1920],
    [794, 1123], // A4 portrait at 96 dpi: not forced to 4:3 / 16:9
  ]) {
    it(`${w}×${h}: <p:sldSz> keeps the aspect ratio (< 0.1 %) at 96 px per inch`, async () => {
      const { cx, cy } = await pptxXml(docOf(w, h, []));
      expect(Math.abs(cx / cy - w / h) / (w / h)).toBeLessThan(0.001);
      expect(cx).toBe(Math.round(w * EMU_PER_PX));
      expect(cy).toBe(Math.round(h * EMU_PER_PX));
      // PowerPoint's valid slide range is 1–56 in.
      expect(cx / 914400).toBeGreaterThanOrEqual(1);
      expect(cx / 914400).toBeLessThanOrEqual(56);
    });
  }
  it("1920×1080 is a true 16:9 slide (20 × 11.25 in, same shape as PowerPoint's 13.333 × 7.5 in)", async () => {
    const { cx, cy } = await pptxXml(docOf(1920, 1080, []));
    expect([cx, cy]).toEqual([18288000, 10287000]);
    expect(cx / cy).toBeCloseTo(12192000 / 6858000, 6);
  });
});

describe("images keep their 1:1 editor box in PPTX (never shrink)", () => {
  for (const [w, h] of [
    [1920, 1080],
    [1080, 1080],
    [1080, 1920],
  ]) {
    it(`${w}×${h}: an 80 % image and a full-bleed image map to 80 % / 100 % of the slide`, async () => {
      const { cx, cy, pics, slide } = await pptxXml(docOf(w, h, [image(w * 0.1, h * 0.1, w * 0.8, h * 0.8), image(0, 0, w, h)]));
      expect(pics).toHaveLength(2);
      const [p80, full] = pics;
      const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(2 * EMU_PER_PX); // within 2 px
      near(p80[0], cx * 0.1);
      near(p80[1], cy * 0.1);
      near(p80[2], cx * 0.8);
      near(p80[3], cy * 0.8);
      expect(full).toEqual([0, 0, cx, cy]);
      expect(slide).toContain('<a:srgbClr val="123456"/>'); // the page colour is the slide background, not white
    });
  }

  it("only shadows widen an image's frame; shapes keep their effect padding", () => {
    const img = image(0, 0, 400, 300);
    expect(rasterPad(img)).toBe(0);
    expect(rasterPad({ ...img, shadow: makeShadow("drop") })).toBeGreaterThan(0);
    expect(rasterPad(createShape("rect", 100, 50))).toBeGreaterThanOrEqual(8);
  });
});

describe("PDF pages match the canvas (no paper size, no margins)", () => {
  it("each page is width × height × 0.75 pt and the page image fills it", async () => {
    for (const [w, h] of [
      [1920, 1080],
      [1080, 1080],
      [1080, 1920],
    ]) {
      const pdf = await PDFDocument.load(await buildPdf([{ bytes: PNG, kind: "png", width: w, height: h }], { title: "Done" }));
      const page = pdf.getPage(0);
      const { width, height } = page.getSize();
      expect([width, height]).toEqual([w * 0.75, h * 0.75]);
      expect(page.getMediaBox()).toMatchObject({ x: 0, y: 0, width: w * 0.75, height: h * 0.75 });
    }
  });
});

describe("Save to Google Drive as a real file", () => {
  let fake: ReturnType<typeof createFakeDrive>;
  let repo: DriveRepo;
  beforeEach(() => {
    fake = createFakeDrive();
    repo = new DriveRepo(new DriveClient({ token: () => FAKE_TOKEN, fetch: fake.fetch as typeof fetch, sleep: async () => {} }));
  });

  it("PPTX uploads as <title>.pptx with the OOXML presentation MIME type, next to the designs", async () => {
    const bytes = await buildPptx(docOf(1920, 1080, [image(192, 108, 1536, 864)]), [0], raster);
    const f = await repo.saveExport({ filename: "Done.pptx", kind: "pptx", content: new Blob([bytes as BlobPart], { type: "application/octet-stream" }), docId: "doc7e" });
    expect(EXPORT_MIME.pptx).toBe(PPTX_MIME);
    expect(f.name).toBe("Done.pptx");
    expect(f.mimeType).toBe(PPTX_MIME);
    const stored = fake.files.get(f.id) as { mimeType: string; parents: string[]; appProperties: Record<string, string>; content: Uint8Array };
    expect(stored.mimeType).toBe(PPTX_MIME);
    expect(stored.parents).toEqual([await repo.ensureRoot()]);
    expect(stored.appProperties).toMatchObject({ easel: "export", kind: "pptx", docId: "doc7e" });
    // The uploaded bytes are the real archive (opens as a presentation).
    const zip = await JSZip.loadAsync(stored.content);
    expect(Object.keys(zip.files)).toContain("ppt/presentation.xml");
    // Exports never show up as editable designs.
    expect((await repo.listRecentDesigns()).map((d) => d.id)).not.toContain(f.id);
    expect(driveFileUrl(f.id)).toBe(`https://drive.google.com/file/d/${f.id}/view`);
  });

  it("PDF and PNG keep their extension and MIME type; a wrong extension is replaced", async () => {
    const pdf = await repo.saveExport({ filename: "Done.pdf", kind: "pdf", content: new Blob([new Uint8Array([37, 80, 68, 70])]) });
    const png = await repo.saveExport({ filename: "Done.json", kind: "png", content: new Blob([PNG]) });
    expect([pdf.name, pdf.mimeType]).toEqual(["Done.pdf", "application/pdf"]);
    expect([png.name, png.mimeType]).toEqual(["Done.png", "image/png"]);
  });

  it("the native Easel project save is unchanged (editable JSON design, reopens in Easel)", async () => {
    const doc = docOf(1920, 1080, [image(0, 0, 100, 100)]);
    const f = await repo.saveDesign(doc, { thumbnail: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) });
    expect(f.mimeType).toBe("application/vnd.easel.design+json");
    expect((await repo.openDesign(f.id)).doc.id).toBe(doc.id);
    expect(f.thumbnailLink).toMatch(/^data:image\/jpeg;base64,/);
  });
});

describe("Drive thumbnail", () => {
  it("is large (1600 px long side) and typed from its bytes", () => {
    expect(THUMB_LONG_SIDE).toBe(1600);
    expect(thumbnailMime(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(thumbnailMime(PNG)).toBe("image/png");
  });
});

describe("invariants", () => {
  it("schemaVersion stays 1; no hosted-DB client import in app code", () => {
    const banned = new RegExp(["@supa", "base/"].join("")); // built at runtime so this file passes the repo-wide 6A scan
    expect(SCHEMA_VERSION).toBe(1);
    const root = join(__dirname, "..");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
      });
    for (const f of ["lib", "components", "store", "app"].flatMap((d) => walk(join(root, d)))) expect(readFileSync(f, "utf8"), f).not.toMatch(banned);
  });
});
