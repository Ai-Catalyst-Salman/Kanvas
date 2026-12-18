import { beforeEach, describe, expect, it } from "vitest";
import { SvgElementSchema, type SvgElement } from "@/lib/schema";
import { parseDocument, serializeDocument } from "@/lib/io";
import { createFrame, createSvg } from "@/lib/factory";
import { redo, undo, useEditor, RECENTS_MAX, type RecentItem } from "@/store/editor";
import { GRAPHICS, GRAPHIC_CATEGORIES, STICKERS, graphicMarkup, searchGraphics, searchStickers } from "@/lib/graphics";
import { applySvgPalette, effectivePalette, normalizeHex, svgPalette } from "@/lib/svgPalette";
import { mergeRecents, parseRecents, serializeRecents } from "@/lib/recents";
import { sanitizeSvg } from "@/lib/sanitize";
import { insertPayloadAt, type InsertPayload } from "@/components/editor/Stage";
import { graphicPayload, stickerPayload } from "@/components/editor/panels/GraphicsLibrary";
import { applyColor } from "@/components/editor/actions";

const steps = () => useEditor.temporal.getState().pastStates.length;
const els = () => useEditor.getState().doc.pages[0].elements;

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.setState({ recents: [] });
  useEditor.temporal.getState().clear();
});

describe("schema (batch 4E-1, backwards compatible)", () => {
  it("svg elements without colors parse unchanged; schemaVersion stays 1", () => {
    const el = SvgElementSchema.parse({ type: "svg", id: "s", x: 0, y: 0, width: 10, height: 10, markup: "<svg/>" });
    expect(el.colors).toBeUndefined();
    useEditor.getState().addElement(createSvg('<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>', 100, 100));
    const r = parseDocument(serializeDocument(useEditor.getState().doc));
    expect(r.ok && r.doc.schemaVersion).toBe(1);
    expect(r.ok && "colors" in r.doc.pages[0].elements[0]).toBe(false);
  });

  it("colors is capped at 16 entries", () => {
    const base = { type: "svg", id: "s", x: 0, y: 0, width: 10, height: 10, markup: "<svg/>" };
    expect(SvgElementSchema.safeParse({ ...base, colors: Array(17).fill("#000000") }).success).toBe(false);
    expect(SvgElementSchema.parse({ ...base, colors: ["#112233"] }).colors).toEqual(["#112233"]);
  });
});

describe("graphics library", () => {
  it("has six categories, unique ids and original multi-colour artwork that survives DOMPurify", () => {
    expect(GRAPHIC_CATEGORIES.map((c) => c.label)).toEqual(["Illustrations", "Badges", "Arrows", "Ribbons", "Dividers", "Decorative"]);
    const ids = [...GRAPHICS, ...STICKERS].map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of GRAPHIC_CATEGORIES) expect(GRAPHICS.filter((g) => g.category === c.id).length).toBeGreaterThanOrEqual(6);
    for (const g of [...GRAPHICS, ...STICKERS]) {
      const clean = sanitizeSvg(graphicMarkup(g));
      expect(clean, g.id).toBeTruthy();
      expect(svgPalette(clean!).length, g.id).toBeGreaterThanOrEqual(1);
      expect(clean).not.toMatch(/<script|on\w+=|href="http/i);
    }
  });

  it("search matches names, tags and categories", () => {
    expect(searchGraphics("ribbon").some((g) => g.id === "banner-ribbon")).toBe(true);
    expect(searchGraphics("arrows").every((g) => g.category === "arrows" || /arrow/.test(g.tags))).toBe(true);
    expect(searchGraphics("zzz-nothing")).toEqual([]);
    expect(searchStickers("party").map((s) => s.id)).toContain("party-popper");
    expect(searchStickers("animated").length).toBe(STICKERS.length);
  });
});

describe("palette tinting", () => {
  const svg = '<svg viewBox="0 0 10 10"><defs><linearGradient id="abc123"><stop stop-color="#0F0"/></linearGradient></defs><rect fill="#ff0000"/><circle style="fill: #00f; stroke:#ff0000"/><use href="#abc123"/><rect fill="url(#abc123)"/></svg>';

  it("lists distinct colours in order, normalised", () => {
    expect(svgPalette(svg)).toEqual(["#00ff00", "#ff0000", "#0000ff"]);
    expect(normalizeHex("#AbC")).toBe("#aabbcc");
  });

  it("replaces palette slots everywhere but never touches #id references", () => {
    const out = applySvgPalette(svg, ["", "#123456"]);
    expect(out).not.toMatch(/#ff0000/i);
    expect(out.match(/#123456/g)?.length).toBe(2);
    expect(out).toContain('href="#abc123"');
    expect(out).toContain("url(#abc123)");
    expect(out).toContain("#0F0"); // empty override keeps the original
  });

  it("ignores anything that is not a strict hex colour (no markup injection)", () => {
    const out = applySvgPalette(svg, ['red"><script>alert(1)</script>', "#12345g", "url(javascript:x)"]);
    expect(out).toBe(svg);
  });

  it("effective palette shows overrides on top of the source", () => {
    expect(effectivePalette(svg, [undefined as unknown as string, "#222222"])).toEqual(["#00ff00", "#222222", "#0000ff"]);
  });

  it("toolbar recolour of one slot is one undo step and renders in exports via the stored colors", () => {
    void insertPayloadAt(graphicPayload(GRAPHICS.find((g) => g.id === "star-badge")!), 500, 400);
    const el = els()[0] as SvgElement;
    useEditor.temporal.getState().clear();
    const pal = effectivePalette(el.markup, el.colors);
    useEditor.getState().updateElements([el.id], { colors: ["#000000", ...pal.slice(1)] }, { coalesce: "pal-0" });
    useEditor.getState().updateElements([el.id], { colors: ["#111111", ...pal.slice(1)] }, { coalesce: "pal-0" });
    expect(steps()).toBe(1);
    expect(applySvgPalette(el.markup, (els()[0] as SvgElement).colors)).toContain("#111111");
    undo();
    expect((els()[0] as SvgElement).colors).toBeUndefined();
  });

  it("brand colour on a multi-colour graphic retints its main slot only", () => {
    void insertPayloadAt(graphicPayload(GRAPHICS.find((g) => g.id === "rosette")!), 500, 400);
    useEditor.getState().select([els()[0].id]);
    applyColor("#13a5c8");
    expect((els()[0] as SvgElement).colors).toEqual(["#13a5c8"]);
  });
});

describe("insertion (one undo step each)", () => {
  it("graphics insert as non-recolourable SVG with their aspect ratio", async () => {
    await insertPayloadAt(graphicPayload(GRAPHICS.find((g) => g.id === "banner-ribbon")!), 960, 540);
    const el = els()[0] as SvgElement;
    expect(el.type).toBe("svg");
    expect(el.recolor).toBe(false);
    expect(el.width / el.height).toBeCloseTo(200 / 70, 1);
    expect(el.name).toBe("Banner ribbon");
    expect(steps()).toBe(1);
    undo();
    expect(els().length).toBe(0);
    redo();
    expect(els().length).toBe(1);
  });

  it("stickers insert with their animation (validated)", async () => {
    await insertPayloadAt(stickerPayload(STICKERS.find((s) => s.id === "pop-heart")!), 960, 540);
    expect(els()[0].animation?.kind).toBe("pop");
    expect(steps()).toBe(1);
    const bad = { ...(stickerPayload(STICKERS[0]) as Extract<InsertPayload, { kind: "svg" }>), animation: "explode" as never };
    await insertPayloadAt(bad, 960, 540);
    expect(els()[1].animation).toBeUndefined();
  });

  it("a graphic dropped on a frame fills it with a sanitized SVG picture (one step)", async () => {
    const f = createFrame("circle", 500, 400);
    useEditor.getState().addElement(f);
    useEditor.temporal.getState().clear();
    await insertPayloadAt(graphicPayload(GRAPHICS.find((g) => g.id === "flower")!), 500, 400, { drop: true });
    const frame = els().find((e) => e.id === f.id);
    expect(els().length).toBe(1);
    expect(frame?.type === "frame" && frame.image?.src.startsWith("data:image/svg+xml")).toBe(true);
    expect(steps()).toBe(1);
  });

  it("click-to-add over a frame adds the graphic; stickers never fill frames", async () => {
    useEditor.getState().addElement(createFrame("circle", 500, 400));
    await insertPayloadAt(graphicPayload(GRAPHICS[0]), 500, 400);
    await insertPayloadAt(stickerPayload(STICKERS[0]), 500, 400, { drop: true });
    expect(els().map((e) => e.type)).toEqual(["frame", "svg", "svg"]);
    const frame = els()[0];
    expect(frame.type === "frame" && frame.image).toBeFalsy();
  });

  it("unsafe markup is sanitized on insert", async () => {
    await insertPayloadAt({ kind: "svg", markup: '<svg viewBox="0 0 1 1" onload="alert(1)"><script>x</script><rect fill="#f00" width="1" height="1"/></svg>', recolor: false }, 10, 10);
    expect((els()[0] as SvgElement).markup).not.toMatch(/onload|script/);
  });
});

describe("recently used (persisted)", () => {
  const item = (k: string): RecentItem => ({ key: k, label: k, payload: { kind: "shape", shape: "rect" } });

  it("round-trips, keeps order, de-duplicates and caps", () => {
    const list = Array.from({ length: 15 }, (_, i) => item(`k${i}`));
    const back = parseRecents(serializeRecents([...list, item("k0")]), RECENTS_MAX);
    expect(back.length).toBe(RECENTS_MAX);
    expect(back[0].key).toBe("k0");
  });

  it("drops invalid entries and rejects junk instead of crashing", () => {
    const raw = JSON.stringify({
      version: 1,
      items: [
        item("ok"),
        { key: "bad-kind", label: "x", payload: { kind: "script", code: "alert(1)" } },
        { key: "bad-shape", label: "x", payload: { kind: "shape", shape: "nope" } },
        { key: "bad-chart", label: "x", payload: { kind: "chart", chartType: "pie-of-doom" } },
        { key: "sticker", label: "s", payload: { kind: "svg", markup: "<svg/>", animation: "pop", aspect: 2 } },
      ],
    });
    expect(parseRecents(raw, 12).map((r) => r.key)).toEqual(["ok", "sticker"]);
    expect(parseRecents("not json", 12)).toEqual([]);
    expect(parseRecents(JSON.stringify({ version: 2, items: [] }), 12)).toEqual([]);
    expect(parseRecents(null, 12)).toEqual([]);
  });

  it("photos persist when embedded or https; blob:, javascript: and oversize photos are kept in memory only", () => {
    const photo = (k: string, src: string): RecentItem => ({ key: k, label: k, payload: { kind: "image", src, width: 800, height: 600, name: k } });
    const list = [
      photo("jpeg", "data:image/jpeg;base64,/9j/AAAA"),
      photo("svg", "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E"),
      photo("https", "https://example.org/a.jpg"),
      photo("blob", "blob:http://localhost/123"),
      photo("big", `data:image/jpeg;base64,${"A".repeat(1_000_001)}`),
    ];
    expect(parseRecents(serializeRecents(list), 12).map((r) => r.key)).toEqual(["jpeg", "svg", "https"]);
    const raw = JSON.stringify({ version: 1, items: [photo("js", "javascript:alert(1)"), photo("http", "http://example.org/a.jpg")] });
    expect(parseRecents(raw, 12)).toEqual([]);
  });

  it("merge keeps the first list's order (ready for a synced copy)", () => {
    expect(mergeRecents([item("a"), item("b")], [item("b"), item("c")], 12).map((r) => r.key)).toEqual(["a", "b", "c"]);
  });

  it("pushRecent moves an item to the front, caps at RECENTS_MAX and is not an undo step", () => {
    for (let i = 0; i < 14; i++) useEditor.getState().pushRecent(item(`k${i}`));
    useEditor.getState().pushRecent(item("k5"));
    const r = useEditor.getState().recents;
    expect(r.length).toBe(RECENTS_MAX);
    expect(r[0].key).toBe("k5");
    expect(steps()).toBe(0);
  });
});
