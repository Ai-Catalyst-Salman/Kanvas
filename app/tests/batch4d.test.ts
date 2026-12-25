import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageElementSchema, ImageFillSchema, MediaCreditSchema, type EditorElement, type GridElement, type TableElement, type TextElement } from "@/lib/schema";
import { parseDocument, serializeDocument } from "@/lib/io";
import { createGrid, createShape, createTable, createText } from "@/lib/factory";
import { TABLE_PRESETS } from "@/lib/table";
import { GRID_LAYOUTS } from "@/lib/grid";
import { getActivePage, redo, undo, useEditor } from "@/store/editor";
import { DEFAULT_FIND, findMatches, findPattern, replaceAll, replaceInHtml, replaceMatch, richTextOf, type FindOptions } from "@/lib/findReplace";
import { replaceAllInDocument, replaceOneMatch } from "@/components/editor/findActions";
import { creditLine, curatedPhotos, licenseLabel, parseIconify, parseOpenverse, resetStockCache, searchCurated, searchIcons, searchPhotos } from "@/lib/stock";
import { GIF_MAX_FRAMES, gifSize, planGif } from "@/lib/gifExport";
import { makeAnimation } from "@/lib/animation";
import { sanitizeExportSvg } from "@/lib/sanitize";
import { placeMedia } from "@/components/editor/panels/insert";

const steps = () => useEditor.temporal.getState().pastStates.length;
const page0 = () => useEditor.getState().doc.pages[0];
const opts = (o: Partial<FindOptions> = {}): FindOptions => ({ ...DEFAULT_FIND, ...o });

function textEl(html: string, x = 400): TextElement {
  return { ...createText("body", x, 300, "x"), html };
}

function table(texts: string[][]): TableElement {
  const t = createTable(TABLE_PRESETS[0], 800, 600);
  return { ...t, cells: t.cells.map((row, r) => row.map((c, k) => ({ ...c, text: texts[r]?.[k] ?? "" }))) };
}

function seed(els: EditorElement[], notes = "") {
  const s = useEditor.getState();
  s.addElements(els);
  s.updatePage(s.doc.pages[0].id, { notes });
  useEditor.temporal.getState().clear();
}

beforeEach(() => {
  useEditor.getState().newDocument();
  resetStockCache();
});

describe("schema (batch 4D, backwards compatible)", () => {
  it("documents without credits parse unchanged and schemaVersion stays 1", () => {
    seed([createShape("rect", 100, 100)]);
    const r = parseDocument(serializeDocument(useEditor.getState().doc));
    expect(r.ok && r.doc.schemaVersion).toBe(1);
  });

  it("credits are optional on images and image fills, with defaults", () => {
    const credit = MediaCreditSchema.parse({ provider: "openverse" });
    expect(credit).toEqual({ provider: "openverse", title: "", creator: "", license: "" });
    const img = ImageElementSchema.parse({ type: "image", id: "i", x: 0, y: 0, width: 10, height: 10, src: "data:image/png;base64,AA==", credit: { provider: "openverse", creator: "Ana", license: "CC BY 4.0" } });
    expect(img.credit?.creator).toBe("Ana");
    expect(ImageFillSchema.parse({ src: "data:image/png;base64,AA==", naturalWidth: 1, naturalHeight: 1 }).credit).toBeUndefined();
    expect(MediaCreditSchema.safeParse({ provider: "x", title: "t".repeat(301) }).success).toBe(false);
  });
});

describe("find (batch 4D §1)", () => {
  it("finds across text elements, table cells and notes, in document order", () => {
    seed([textEl("Hello <b>world</b>"), table([["world cup", "a"], ["b", "World"]])], "say world");
    const m = findMatches(useEditor.getState().doc, "world", opts(), page0().id);
    expect(m.map((x) => x.target.kind)).toEqual(["text", "cell", "cell", "notes"]);
    expect(m[1].target).toMatchObject({ kind: "cell", r: 0, c: 0 });
    expect(m[0]).toMatchObject({ before: "Hello ", text: "world" });
  });

  it("match case, whole words and the notes toggle", () => {
    seed([textEl("Cat cat category")], "cat");
    const doc = useEditor.getState().doc;
    const id = page0().id;
    expect(findMatches(doc, "cat", opts(), id)).toHaveLength(4);
    expect(findMatches(doc, "cat", opts({ matchCase: true }), id)).toHaveLength(3);
    expect(findMatches(doc, "cat", opts({ wholeWord: true }), id)).toHaveLength(3);
    expect(findMatches(doc, "cat", opts({ wholeWord: true, notes: false }), id)).toHaveLength(2);
  });

  it("scope: this page vs all pages", () => {
    seed([textEl("alpha")]);
    const s = useEditor.getState();
    s.addPage();
    s.addElement(textEl("alpha beta"));
    const doc = useEditor.getState().doc;
    const p2 = doc.pages[1].id;
    expect(findMatches(doc, "alpha", opts({ scope: "all" }), p2)).toHaveLength(2);
    const here = findMatches(doc, "alpha", opts({ scope: "page" }), p2);
    expect(here).toHaveLength(1);
    expect(here[0].pageIndex).toBe(1);
  });

  it("matches across formatting but never across line breaks; regex characters are literal", () => {
    expect(richTextOf("<b>Hel</b>lo<br>there")).toBe("Hello\nthere");
    const re = findPattern("lo there", { matchCase: false, wholeWord: false })!;
    expect(replaceInHtml("Hel<b>lo</b><br>there", re, "X").count).toBe(0);
    expect(findPattern("a.b", { matchCase: false, wholeWord: false })!.test("axb")).toBe(false);
    expect(findPattern("", { matchCase: false, wholeWord: false })).toBeNull();
  });
});

describe("replace (batch 4D §1)", () => {
  it("keeps formatting where a match starts and treats $ patterns literally", () => {
    const re = findPattern("hello", { matchCase: false, wholeWord: false })!;
    const r = replaceInHtml("<b>Hel</b>lo <i>hello</i>", re, "$& £1");
    expect(r.count).toBe(2);
    expect(r.html).toBe("<b>$&amp; £1</b> <i>$&amp; £1</i>");
  });

  it("Replace all is ONE undo step across pages, tables and notes", () => {
    seed([textEl("old <b>old</b>"), table([["old", "keep"]])], "old notes");
    useEditor.getState().addPage();
    useEditor.getState().addElement(textEl("old"));
    useEditor.temporal.getState().clear();
    const r = replaceAllInDocument("old", "new", opts());
    expect(r.count).toBe(5);
    expect(steps()).toBe(1);
    const d = useEditor.getState().doc;
    expect((d.pages[0].elements[0] as TextElement).html).toBe("new <b>new</b>");
    expect((d.pages[0].elements[1] as TableElement).cells[0][0].text).toBe("new");
    expect(d.pages[0].notes).toBe("new notes");
    expect((d.pages[1].elements[0] as TextElement).html).toBe("new");
    undo();
    expect((useEditor.getState().doc.pages[0].elements[0] as TextElement).html).toBe("old <b>old</b>");
    expect(useEditor.getState().doc.pages[0].notes).toBe("old notes");
    redo();
    expect(useEditor.getState().doc.pages[0].notes).toBe("new notes");
  });

  it("Replace replaces only the current occurrence, as one step", () => {
    seed([textEl("one one one")]);
    const m = findMatches(useEditor.getState().doc, "one", opts(), page0().id);
    replaceOneMatch(m[1], "one", "two", opts());
    expect((getActivePage().elements[0] as TextElement).html).toBe("one two one");
    expect(steps()).toBe(1);
  });

  it("locked elements are found but never replaced; notes toggle limits Replace all", () => {
    const locked = { ...textEl("old"), locked: true };
    seed([locked, textEl("old", 900)], "old");
    const doc = useEditor.getState().doc;
    const m = findMatches(doc, "old", opts(), page0().id);
    expect(m[0].locked).toBe(true);
    expect(replaceMatch(doc, m[0], "old", "x", opts()).pages).toBeNull();
    const r = replaceAll(doc, "old", "x", opts({ notes: false }), page0().id);
    expect(r.count).toBe(1);
    expect(r.skipped).toBe(1);
    expect(r.pages![0].notes).toBe("old");
  });

  it("nothing to replace records no history", () => {
    seed([textEl("abc")]);
    expect(replaceAllInDocument("zzz", "y", opts()).count).toBe(0);
    expect(steps()).toBe(0);
  });
});

describe("stock media (batch 4D §2)", () => {
  const ov = (over: Record<string, unknown> = {}) => ({
    id: "abc",
    title: "Red fox",
    url: "https://live.example.org/fox.jpg",
    thumbnail: "https://api.openverse.org/v1/images/abc/thumb/",
    width: 1600,
    height: 900,
    creator: "Ana",
    license: "by",
    license_version: "2.0",
    license_url: "https://creativecommons.org/licenses/by/2.0/",
    foreign_landing_url: "https://www.flickr.com/photos/x/1",
    ...over,
  });

  it("parses Openverse results with attribution and drops unsafe or malformed entries", () => {
    const r = parseOpenverse({ page_count: 3, results: [ov(), ov({ id: "b", url: "http://insecure.example/x.jpg" }), { id: 5 }, ov({ id: "c", title: null, creator: null, width: null })] });
    expect(r.pageCount).toBe(3);
    expect(r.items.map((i) => i.id)).toEqual(["openverse:abc", "openverse:c"]);
    expect(r.items[0].credit).toMatchObject({ provider: "openverse", creator: "Ana", license: "CC BY 2.0", sourceUrl: "https://www.flickr.com/photos/x/1" });
    expect(r.items[0].thumb).toBe("https://api.openverse.org/v1/images/abc/thumb/");
    expect(r.items[1].width).toBe(1200);
    expect(parseOpenverse({ nope: true }).items).toEqual([]);
  });

  it("licence labels and credit lines", () => {
    expect(licenseLabel("cc0", "1.0")).toBe("CC0 1.0");
    expect(licenseLabel("by-sa", "4.0")).toBe("CC BY-SA 4.0");
    expect(licenseLabel("pdm", null)).toBe("Public Domain Mark");
    expect(creditLine({ provider: "openverse", title: "Fox", creator: "Ana", license: "CC BY 2.0" })).toBe("“Fox” by Ana, CC BY 2.0");
    expect(creditLine({ provider: "curated", title: "Ocean waves", creator: "", license: "" })).toBe("Ocean waves (Kanvas curated)");
  });

  it("parses Iconify search results and rejects odd ids", () => {
    const icons = parseIconify({ icons: ["mdi:home", "bad id", "tabler:home-2"], collections: { mdi: { name: "Material Design Icons", license: { title: "Apache 2.0" } } } });
    expect(icons.map((i) => i.id)).toEqual(["mdi:home", "tabler:home-2"]);
    expect(icons[0]).toMatchObject({ url: "https://api.iconify.design/mdi/home.svg", set: "Material Design Icons", credit: { license: "Apache 2.0" } });
  });

  it("curated set is original, offline (data URLs) and searchable", () => {
    const all = curatedPhotos();
    expect(all.length).toBeGreaterThanOrEqual(12);
    expect(all.every((p) => p.full.startsWith("data:image/svg+xml") && p.provider === "curated")).toBe(true);
    expect(searchCurated("ocean").map((p) => p.id)).toContain("curated:ocean-waves");
    expect(searchCurated("").length).toBe(all.length);
  });

  describe("network fallbacks", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("empty query is instant (curated, no network)", async () => {
      const f = vi.fn();
      vi.stubGlobal("fetch", f);
      const r = await searchPhotos("");
      expect(r.status).toBe("ok");
      expect(r.items.length).toBe(curatedPhotos().length);
      expect(f).not.toHaveBeenCalled();
    });

    it("offline -> curated results with an offline status", async () => {
      // Batch 0: "offline" means the browser says so; a failed request while online is "error" (see batch0.test.ts).
      vi.stubGlobal("navigator", { onLine: false });
      const f = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      vi.stubGlobal("fetch", f);
      const r = await searchPhotos("ocean");
      expect(r.status).toBe("offline");
      expect(r.items.map((p) => p.id)).toContain("curated:ocean-waves");
      expect(f).not.toHaveBeenCalled();
    });

    it("429 -> rate-limited, then a cooldown without further requests", async () => {
      const f = vi.fn().mockResolvedValue(new Response("{}", { status: 429 }));
      vi.stubGlobal("fetch", f);
      expect((await searchPhotos("fox")).status).toBe("rate-limited");
      expect((await searchIcons("home")).status).toBe("rate-limited");
      expect(f).toHaveBeenCalledTimes(1);
    });

    it("online results put curated matches first and are cached", async () => {
      const f = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ page_count: 2, results: [ov()] }), { status: 200 }));
      vi.stubGlobal("fetch", f);
      const r = await searchPhotos("forest");
      expect(r.items[0].id).toBe("curated:forest");
      expect(r.items.at(-1)!.id).toBe("openverse:abc");
      expect(r.hasMore).toBe(true);
      await searchPhotos("forest");
      expect(f).toHaveBeenCalledTimes(1);
      expect(String(f.mock.calls[0][0])).toContain("q=forest");
    });
  });

  it("placing stock media into a selected grid fills the selected slot with its credit, in one step", () => {
    const g = createGrid(GRID_LAYOUTS[1], { x: 0, y: 0, width: 1920, height: 1080 });
    seed([g]);
    useEditor.getState().select([g.id]);
    useEditor.getState().setSlotSel({ id: g.id, index: 1 });
    const credit = { provider: "openverse", title: "Fox", creator: "Ana", license: "CC BY 2.0" };
    placeMedia({ src: "data:image/jpeg;base64,AA==", width: 100, height: 80, credit });
    const after = getActivePage().elements[0] as GridElement;
    expect(after.slots[1]?.credit).toEqual(credit);
    expect(after.slots[0]).toBeFalsy();
    expect(steps()).toBe(1);
  });
});

describe("GIF plan (batch 4D §4)", () => {
  const size = { width: 1920, height: 1080 };
  const still = () => ({ ...page0(), elements: [createShape("rect", 100, 100)] });
  const animated = (speed = 0.8) => ({ ...page0(), elements: [{ ...createShape("rect", 100, 100), animation: makeAnimation("fade", { speed }) }] });

  it("static pages are one held frame each", () => {
    const p = planGif([still(), still()], size, { width: 640, fps: 12, hold: 2, loop: true });
    expect(p.frames).toBe(2);
    expect(p.pages[0].delays).toEqual([2000]);
    expect([p.width, p.height]).toEqual([640, 360]);
  });

  it("animated pages are sampled at the frame rate and end at rest with the hold", () => {
    const p = planGif([animated()], size, { width: 480, fps: 10, hold: 1.5, loop: true });
    const pp = p.pages[0];
    expect(pp.times[0]).toBe(0);
    expect(pp.times.length).toBeGreaterThan(5);
    expect(pp.delays.at(-1)).toBe(1500);
    expect(pp.times.at(-1)).toBeGreaterThan(0);
  });

  it("stays under the frame cap by lowering fps, then sharing the budget", () => {
    const many = Array.from({ length: 12 }, () => animated(2.5));
    const p = planGif(many, size, { width: 640, fps: 15, hold: 2, loop: true });
    expect(p.frames).toBeLessThanOrEqual(GIF_MAX_FRAMES);
    expect(p.reduced).toBe(true);
    expect(p.fps).toBeLessThan(15);
  });

  it("never upscales past the page and keeps the aspect ratio", () => {
    expect(gifSize(400, 300, 800)).toEqual({ width: 400, height: 300 });
    expect(gifSize(1080, 1920, 320)).toEqual({ width: 320, height: 569 });
  });
});

describe("SVG export sanitizer (batch 4D §4)", () => {
  it("removes scripts, handlers, foreignObject and remote URLs; keeps vectors, text and data images", () => {
    const dirty =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script>` +
      `<foreignObject><div>x</div></foreignObject><rect width="10" height="10" fill="red"/>` +
      `<image href="https://evil.example/x.png" width="5" height="5"/><image href="data:image/png;base64,iVBORw0KGgo=" width="5" height="5"/>` +
      `<text x="1" y="5" xml:space="preserve"><tspan x="1">Hi &amp; bye</tspan></text></svg>`;
    const out = sanitizeExportSvg(dirty, `@font-face{font-family:"A";src:url(data:font/woff2;base64,AAAA)}@font-face{font-family:"B";src:url(https://fonts.example/b.woff2)}`)!;
    expect(out).toMatch(/^<svg[^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(out).not.toMatch(/script|onload|foreignObject|evil\.example|fonts\.example/);
    expect(out).toContain('fill="red"');
    expect(out).toContain("data:image/png;base64");
    expect(out).toContain("Hi &amp; bye");
    expect(out).toContain('font-family:"A"');
    expect(new DOMParser().parseFromString(out, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
});

describe("presenter view state (batch 4D §3)", () => {
  it("exiting Present clears presenter view; it is never in the document", () => {
    const s = useEditor.getState();
    s.setPresenterView(true);
    s.setPresenting(true);
    expect(useEditor.getState().presenterView).toBe(true);
    s.setPresenting(false);
    expect(useEditor.getState().presenterView).toBe(false);
    expect(JSON.stringify(useEditor.getState().doc)).not.toContain("presenter");
  });

  it("find UI: Ctrl+F opens find, Ctrl+H switches to replace, close keeps the mode", () => {
    const s = useEditor.getState();
    s.openFind("find");
    expect(useEditor.getState().find).toMatchObject({ open: true, mode: "find" });
    s.openFind("replace");
    expect(useEditor.getState().find.mode).toBe("replace");
    s.openFind("find");
    expect(useEditor.getState().find.mode).toBe("replace");
    s.closeFind();
    expect(useEditor.getState().find.open).toBe(false);
  });
});
