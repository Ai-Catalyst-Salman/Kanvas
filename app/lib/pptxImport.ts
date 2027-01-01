/**
 * Batch 35 (lazy): PowerPoint (.pptx) → editable Kanvas slides with the already-installed JSZip. Reads the OOXML
 * package directly (no server, no conversion service):
 * - slide size from ppt/presentation.xml (`p:sldSz`, EMU), slide order from `p:sldIdLst` + its relationships;
 * - per slide: pictures (`p:pic` → `a:blip r:embed` → ppt/media/*, PNG / JPEG / GIF / WebP only, magic-checked) and
 *   a full-slide background picture (`p:bg`) become image layers; text boxes (`p:sp` with `p:txBody`) become
 *   editable text layers at their position (font size from `a:rPr sz`), one line per paragraph.
 * Zip-bomb safe: at most 4,000 entries, 60 slides, 50 MB uncompressed per part and 200 MB in all.
 */
import type { EditorElement, Page } from "./schema";
import { createImage, createPage, createText } from "./factory";
import { sniffRaster } from "./uploadImport";

export const PPTX_MAX_SLIDES = 60;
export const PPTX_MAX_ENTRIES = 4000;
export const PPTX_MAX_PART_BYTES = 50 * 1024 * 1024;
export const PPTX_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const EMU_PER_PT = 12700;

export interface PptxResult {
  width: number;
  height: number;
  pages: Page[];
  skippedImages: number;
  totalSlides: number;
}

type Zip = import("jszip");
type ZipEntry = import("jszip").JSZipObject;

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const xml = (text: string) => {
  const d = new DOMParser().parseFromString(text, "application/xml");
  if (d.getElementsByTagName("parsererror").length) throw new Error("This PowerPoint file is damaged.");
  return d;
};
const num = (v: string | null | undefined, d = 0) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);

function entrySize(f: ZipEntry): number {
  const d = (f as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof d?.uncompressedSize === "number" ? d.uncompressedSize : 0;
}

/** Resolve a relationship target ("../media/image1.png") against the part's folder ("ppt/slides"). */
export function resolvePart(baseDir: string, target: string): string | null {
  if (/^[a-z]+:/i.test(target)) return null; // external link: never fetched
  const parts = (target.startsWith("/") ? target.slice(1) : `${baseDir}/${target}`).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(p);
  }
  return out.join("/");
}

async function rels(zip: Zip, partPath: string): Promise<Map<string, string>> {
  const dir = partPath.slice(0, partPath.lastIndexOf("/"));
  const name = partPath.slice(partPath.lastIndexOf("/") + 1);
  const f = zip.file(`${dir}/_rels/${name}.rels`);
  const map = new Map<string, string>();
  if (!f) return map;
  const d = xml(await f.async("text"));
  for (const r of Array.from(d.getElementsByTagName("Relationship"))) {
    const id = r.getAttribute("Id");
    const target = r.getAttribute("Target");
    const resolved = id && target && r.getAttribute("TargetMode") !== "External" ? resolvePart(dir, target) : null;
    if (id && resolved) map.set(id, resolved);
  }
  return map;
}

const B64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

function xfrmOf(el: Element): { x: number; y: number; w: number; h: number } | null {
  const x = el.getElementsByTagNameNS(A, "xfrm")[0];
  const off = x?.getElementsByTagNameNS(A, "off")[0];
  const ext = x?.getElementsByTagNameNS(A, "ext")[0];
  if (!off || !ext) return null;
  return { x: num(off.getAttribute("x")), y: num(off.getAttribute("y")), w: num(ext.getAttribute("cx")), h: num(ext.getAttribute("cy")) };
}

/** Import a .pptx (its bytes): one Kanvas page per slide, long edge 1920 px. */
export async function importPptx(bytes: Uint8Array | ArrayBuffer): Promise<PptxResult> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files);
  if (entries.length > PPTX_MAX_ENTRIES) throw new Error("This PowerPoint file has too many parts.");
  let total = 0;
  for (const e of entries) {
    const n = entrySize(e);
    if (n > PPTX_MAX_PART_BYTES) throw new Error("A part of this PowerPoint file is too large.");
    total += n;
  }
  if (total > PPTX_MAX_TOTAL_BYTES) throw new Error("This PowerPoint file is too large once unpacked.");
  const pres = zip.file("ppt/presentation.xml");
  if (!pres) throw new Error("This isn't a PowerPoint presentation (.pptx).");
  const pd = xml(await pres.async("text"));
  const sz = pd.getElementsByTagNameNS(P, "sldSz")[0];
  const cx = num(sz?.getAttribute("cx"), 12192000);
  const cy = num(sz?.getAttribute("cy"), 6858000);
  const scale = 1920 / Math.max(cx, cy);
  const width = Math.min(8000, Math.max(50, Math.round(cx * scale)));
  const height = Math.min(8000, Math.max(50, Math.round(cy * scale)));
  const px = (emu: number) => Math.round(emu * scale);
  const presRels = await rels(zip, "ppt/presentation.xml");
  const order = Array.from(pd.getElementsByTagNameNS(P, "sldId"))
    .map((s) => presRels.get(s.getAttributeNS(R, "id") ?? s.getAttribute("r:id") ?? ""))
    .filter((p): p is string => !!p && /^ppt\/slides\/slide\d+\.xml$/.test(p));
  const totalSlides = order.length;
  let skippedImages = 0;
  const pages: Page[] = [];
  for (const path of order.slice(0, PPTX_MAX_SLIDES)) {
    const f = zip.file(path);
    if (!f) continue;
    const sd = xml(await f.async("text"));
    const sr = await rels(zip, path);
    const els: EditorElement[] = [];
    const image = async (embed: string | null, box: { x: number; y: number; w: number; h: number }) => {
      const target = embed ? sr.get(embed) : undefined;
      const part = target ? zip.file(target) : null;
      if (!part) return void skippedImages++;
      const data = await part.async("uint8array");
      const mime = sniffRaster(data);
      if (!mime) return void skippedImages++; // EMF / WMF / TIFF / anything not a web raster
      const w = Math.max(1, px(box.w));
      const h = Math.max(1, px(box.h));
      els.push({ ...createImage(`data:${mime};base64,${B64(data)}`, w, h, 0, 0, w, h), x: px(box.x), y: px(box.y), width: w, height: h });
    };
    // A picture background fills the slide.
    const bgBlip = sd.getElementsByTagNameNS(P, "bg")[0]?.getElementsByTagNameNS(A, "blip")[0];
    if (bgBlip) await image(bgBlip.getAttributeNS(R, "embed"), { x: 0, y: 0, w: cx, h: cy });
    const tree = sd.getElementsByTagNameNS(P, "spTree")[0];
    if (tree) {
      for (const node of Array.from(tree.getElementsByTagName("*"))) {
        if (node.namespaceURI !== P) continue;
        if (node.localName === "pic") {
          const box = xfrmOf(node);
          const blip = node.getElementsByTagNameNS(A, "blip")[0];
          if (box && blip) await image(blip.getAttributeNS(R, "embed"), box);
        } else if (node.localName === "sp") {
          const body = node.getElementsByTagNameNS(P, "txBody")[0];
          const box = xfrmOf(node);
          if (!body || !box) continue;
          const lines = Array.from(body.getElementsByTagNameNS(A, "p")).map((p) =>
            Array.from(p.getElementsByTagNameNS(A, "t"))
              .map((t) => t.textContent ?? "")
              .join(""),
          );
          const text = lines.join("\n").replace(/\n+$/, "");
          if (!text.trim()) continue;
          const szAttr = body.getElementsByTagNameNS(A, "rPr")[0]?.getAttribute("sz") ?? body.getElementsByTagNameNS(A, "defRPr")[0]?.getAttribute("sz");
          const pt = num(szAttr, 1800) / 100;
          const fontSize = Math.min(1000, Math.max(8, Math.round(pt * EMU_PER_PT * scale)));
          const t = createText("textbox", 0, 0, text.slice(0, 5000));
          els.push({ ...t, x: px(box.x), y: px(box.y), width: Math.max(20, px(box.w)), height: Math.max(fontSize, px(box.h)), fontSize });
        }
      }
    }
    pages.push(createPage({ elements: els }));
  }
  if (!pages.length) throw new Error("This PowerPoint file has no slides Kanvas can read.");
  return { width, height, pages, skippedImages, totalSlides };
}
