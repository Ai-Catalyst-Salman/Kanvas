import { beforeEach, describe, expect, it } from "vitest";
import { CUSTOM_FONT_MAX_BYTES, CUSTOM_FONTS_MAX, DocumentSchema, SCHEMA_VERSION, type TextElement } from "@/lib/schema";
import { parseDocument, serializeDocument } from "@/lib/io";
import { createText } from "@/lib/factory";
import { redo, undo, useEditor } from "@/store/editor";
import { FONT_SIZE_PRESETS, FONT_TABS, fontStack, searchFonts, stepFontSize } from "@/lib/fonts";
import {
  checkFontFile,
  customFontCss,
  customFonts,
  findCustomFont,
  isCustomFontStack,
  makeCustomFont,
  sanitizeFamilyName,
  sniffFontFormat,
  syncCustomFonts,
} from "@/lib/customFonts";
import { FONT_RECENTS_MAX, mergeFontRecents, parseFontRecents, pushFontRecent, serializeFontRecents } from "@/lib/fontRecents";
import { applyTextCase } from "@/lib/textCase";
import { pptxPlan } from "@/lib/exportFormats";
import { embeddedFontCss } from "@/lib/render";
import { sanitizeExportSvg } from "@/lib/sanitize";
import { applyFont, applyFontStyle, applyPairing, applySelectedTextCase, stepSelectedFontSize } from "@/components/editor/actions";

const steps = () => useEditor.temporal.getState().pastStates.length;
const texts = () => useEditor.getState().doc.pages[0].elements as TextElement[];

/** A few bytes with a real font signature (the browser decode check is skipped under jsdom). */
const fakeFont = (tag: "wOF2" | "wOFF" | "OTTO" | "true", size = 64) => {
  const b = new Uint8Array(size);
  b.set([...tag].map((c) => c.charCodeAt(0)));
  return b;
};

function addText(preset: "heading" | "body" = "body", text = "Hello world") {
  const el = createText(preset, 500, 400, text);
  useEditor.getState().addElement(el);
  return el;
}

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.setState({ recentFonts: [], fontPreview: null });
  useEditor.temporal.getState().clear();
  syncCustomFonts(undefined);
});

describe("schema (batch 4E-2, backwards compatible)", () => {
  it("documents without fonts parse unchanged; schemaVersion stays 1", () => {
    const doc = useEditor.getState().doc;
    expect(SCHEMA_VERSION).toBe(1);
    expect(doc.fonts).toBeUndefined();
    const r = parseDocument(serializeDocument(doc));
    expect(r.ok && r.doc.fonts).toBeFalsy();
  });

  it("uploaded fonts round-trip; unsafe names, foreign data URLs and too many fonts are rejected", () => {
    const font = makeCustomFont({ id: "font_a", bytes: fakeFont("wOF2"), format: "woff2", family: "Brand Sans" });
    const doc = { ...useEditor.getState().doc, fonts: [font] };
    const r = parseDocument(serializeDocument(doc));
    expect(r.ok && r.doc.fonts?.[0].family).toBe("Brand Sans");
    const bad = (patch: object) => DocumentSchema.safeParse({ ...doc, fonts: [{ ...font, ...patch }] }).success;
    expect(bad({ family: 'X"; } body { color: red' })).toBe(false);
    expect(bad({ src: "data:text/html;base64,PHNjcmlwdD4=" })).toBe(false);
    expect(bad({ src: "https://example.org/font.woff2" })).toBe(false);
    expect(bad({ licenseConfirmed: false })).toBe(false);
    expect(DocumentSchema.safeParse({ ...doc, fonts: Array.from({ length: CUSTOM_FONTS_MAX + 1 }, (_, i) => ({ ...font, id: `f${i}` })) }).success).toBe(false);
  });
});

describe("custom font guardrails", () => {
  it("sniffs real font signatures only", () => {
    expect(sniffFontFormat(fakeFont("wOF2"))).toBe("woff2");
    expect(sniffFontFormat(fakeFont("wOFF"))).toBe("woff");
    expect(sniffFontFormat(fakeFont("OTTO"))).toBe("opentype");
    expect(sniffFontFormat(new Uint8Array([0, 1, 0, 0, 9]))).toBe("truetype");
    expect(sniffFontFormat(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffFontFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // PNG
  });

  it("checks size and the per-design limit", () => {
    expect(checkFontFile(fakeFont("wOF2"), 0)).toEqual({ ok: true, format: "woff2" });
    expect(checkFontFile(fakeFont("wOF2", CUSTOM_FONT_MAX_BYTES + 1), 0).ok).toBe(false);
    expect(checkFontFile(fakeFont("wOF2"), CUSTOM_FONTS_MAX).ok).toBe(false);
    expect(checkFontFile(new TextEncoder().encode("not a font"), 0).ok).toBe(false);
  });

  it("family names are made CSS-safe, unique, and never shadow a catalogue font", () => {
    expect(sanitizeFamilyName("Brand_Sans-Bold.woff2")).toBe("Brand Sans-Bold");
    expect(sanitizeFamilyName('Evil"};@import url(x);.ttf')).toBe("Evilimport urlx");
    expect(sanitizeFamilyName("Inter.ttf")).toBe("Inter Custom");
    expect(sanitizeFamilyName("Brand.otf", ["Brand"])).toBe("Brand 2");
    expect(sanitizeFamilyName("!!!.ttf")).toBeNull();
  });

  it("upload and removal are one undo step each; the registry follows undo/redo", () => {
    const font = makeCustomFont({ id: "font_b", bytes: fakeFont("wOFF"), format: "woff", family: "Brand Serif" });
    useEditor.getState().addCustomFont(font);
    expect(steps()).toBe(1);
    expect(customFonts().map((f) => f.family)).toEqual(["Brand Serif"]);
    useEditor.getState().addCustomFont({ ...font, id: "font_dup" }); // same family: ignored
    expect(useEditor.getState().doc.fonts).toHaveLength(1);
    undo();
    expect(useEditor.getState().doc.fonts).toBeUndefined();
    expect(customFonts()).toEqual([]);
    redo();
    useEditor.getState().removeCustomFont("font_b");
    expect(steps()).toBe(2);
    expect(useEditor.getState().doc.fonts).toBeUndefined();
  });
});

describe("font picker data", () => {
  it("has the six category tabs and searches by name, category and synonyms", () => {
    expect(FONT_TABS.map((t) => t.label)).toEqual(["All", "Sans serif", "Serif", "Display", "Handwriting", "Monospace"]);
    expect(searchFonts("open").map((f) => f.family)).toContain("Open Sans");
    expect(searchFonts("", "Monospaced").every((f) => f.category === "Monospaced")).toBe(true);
    expect(searchFonts("mono").length).toBe(3);
    expect(searchFonts("script").every((f) => f.category === "Handwriting")).toBe(true);
    expect(searchFonts("zzz")).toEqual([]);
  });

  it("font size steps follow the preset ladder and clamp", () => {
    expect(stepFontSize(48, 1)).toBe(56);
    expect(stepFontSize(48, -1)).toBe(42);
    expect(stepFontSize(50, 1)).toBe(56);
    expect(stepFontSize(FONT_SIZE_PRESETS.at(-1)!, 1)).toBe(264);
    expect(stepFontSize(6, -1)).toBe(5);
    expect(stepFontSize(1, -1)).toBe(1);
    expect(stepFontSize(999, 1)).toBe(1000);
  });
});

describe("font recents (versioned, Drive-ready)", () => {
  it("push de-duplicates by family (catalogue casing), newest first, capped", () => {
    let list = pushFontRecent([], { family: "inter" });
    list = pushFontRecent(list, { family: "Lora" });
    list = pushFontRecent(list, { family: "Inter", weight: 700 });
    expect(list).toEqual([{ family: "Inter", weight: 700 }, { family: "Lora" }]);
    for (let i = 0; i < 20; i++) list = pushFontRecent(list, { family: ["Roboto", "Lato", "Anton", "Caveat", "Oswald", "Rubik", "Arvo", "Lobster", "Satisfy"][i % 9] });
    expect(list.length).toBe(FONT_RECENTS_MAX);
  });

  it("round-trips an envelope, drops invalid items, merges", () => {
    const raw = serializeFontRecents([{ family: "Lora" }, { family: "Brand Sans" }]);
    expect(JSON.parse(raw).version).toBe(1);
    expect(parseFontRecents(raw).map((f) => f.family)).toEqual(["Lora", "Brand Sans"]);
    const junk = JSON.stringify({ version: 1, items: [{ family: 'x"}' }, { family: "Lora", weight: 5000 }, { family: "Inter" }, "nope"] });
    expect(parseFontRecents(junk)).toEqual([{ family: "Inter" }]);
    expect(parseFontRecents(JSON.stringify({ version: 2, items: [] }))).toEqual([]);
    expect(parseFontRecents("{")).toEqual([]);
    expect(mergeFontRecents([{ family: "Lora" }], [{ family: "lora" }, { family: "Inter" }]).map((f) => f.family)).toEqual(["Lora", "Inter"]);
  });
});

describe("applying fonts (one undo step per commit; preview is free)", () => {
  it("hover preview never touches the document or history", () => {
    const t = addText();
    useEditor.getState().select([t.id]);
    useEditor.temporal.getState().clear();
    const before = useEditor.getState().doc;
    useEditor.getState().setFontPreview("Lobster");
    useEditor.getState().setFontPreview("Anton");
    useEditor.getState().setFontPreview(null);
    expect(useEditor.getState().doc).toBe(before);
    expect(steps()).toBe(0);
  });

  it("a click commits one step, clears the preview and records the font as recently used", async () => {
    const t = addText();
    useEditor.getState().select([t.id]);
    useEditor.temporal.getState().clear();
    useEditor.getState().setFontPreview("Lobster");
    await applyFont("Lora");
    expect(texts()[0].fontFamily).toBe(fontStack("Lora"));
    expect(useEditor.getState().fontPreview).toBeNull();
    expect(useEditor.getState().recentFonts[0]).toEqual({ family: "Lora" });
    expect(steps()).toBe(1);
    undo();
    expect(texts()[0].fontFamily).toBe(t.fontFamily);
  });

  it("weight and italic follow what the font offers", async () => {
    const t = addText();
    useEditor.getState().select([t.id]);
    await applyFont("Lobster"); // 400 only, no italic
    await applyFontStyle(900, true);
    expect(texts()[0].fontWeight).toBe(400);
    expect(texts()[0].italic).toBe(false);
    await applyFont("Lora"); // 400..700, italic
    await applyFontStyle(700, true);
    expect(texts()[0]).toMatchObject({ fontWeight: 700, italic: true });
  });

  it("a pairing sets heading and body fonts across the selection in one step", async () => {
    const h = addText("heading", "Title");
    const b = addText("body", "Body copy");
    useEditor.getState().select([h.id, b.id]);
    useEditor.temporal.getState().clear();
    await applyPairing("Playfair Display", "Inter", 700);
    const [th, tb] = texts();
    expect(th.fontFamily).toBe(fontStack("Playfair Display"));
    expect(th.fontWeight).toBe(700);
    expect(tb.fontFamily).toBe(fontStack("Inter"));
    expect(steps()).toBe(1);
    expect(useEditor.getState().recentFonts.map((r) => r.family)).toEqual(["Playfair Display", "Inter"]);
  });

  it("font size stepper is one step per click", () => {
    const t = addText();
    useEditor.getState().select([t.id]);
    useEditor.temporal.getState().clear();
    stepSelectedFontSize(1);
    stepSelectedFontSize(1);
    expect(texts()[0].fontSize).toBe(42);
    expect(steps()).toBe(2);
  });
});

describe("text case", () => {
  it("transforms text nodes only, keeping markup", () => {
    const html = "hello <b>WORLD</b>. this is <i>easel</i>";
    expect(applyTextCase(html, "lower")).toBe("hello <b>world</b>. this is <i>easel</i>");
    expect(applyTextCase(html, "sentence")).toBe("Hello <b>world</b>. This is <i>easel</i>");
    expect(applyTextCase(html, "title")).toBe("Hello <b>World</b>. This Is <i>Easel</i>");
    expect(applyTextCase("<div>one</div><div>two</div>", "sentence")).toBe("<div>One</div><div>Two</div>");
    expect(applyTextCase('<span style="color:red">x-ray</span>', "title")).toBe('<span style="color:red">X-Ray</span>');
  });

  it("is one undo step and clears the UPPERCASE style flag", () => {
    const t = { ...createText("body", 500, 400, "MIXED case"), uppercase: true };
    useEditor.getState().addElement(t);
    useEditor.getState().select([t.id]);
    useEditor.temporal.getState().clear();
    applySelectedTextCase("title");
    expect(texts()[0]).toMatchObject({ html: "Mixed Case", uppercase: false });
    expect(steps()).toBe(1);
  });
});

describe("exports keep fonts", () => {
  it("PPTX keeps catalogue fonts as editable text and pictures text in an uploaded font", () => {
    const font = makeCustomFont({ id: "font_c", bytes: fakeFont("wOF2"), format: "woff2", family: "Brand Sans" });
    syncCustomFonts([font]);
    const google = { ...createText("body", 500, 400, "x"), fontFamily: fontStack("Lora") };
    const custom = { ...google, fontFamily: fontStack("Brand Sans") };
    expect(isCustomFontStack(custom.fontFamily)).toBe(true);
    expect(findCustomFont(custom.fontFamily)?.id).toBe("font_c");
    expect(pptxPlan(google)).toEqual({ kind: "text" });
    expect(pptxPlan(custom)).toEqual({ kind: "image" });
  });

  it("SVG / PNG / PDF / GIF font CSS embeds the uploaded faces in use, and the SVG sanitizer keeps them", async () => {
    const font = makeCustomFont({ id: "font_d", bytes: fakeFont("wOF2"), format: "woff2", family: "Brand Sans" });
    const unused = makeCustomFont({ id: "font_e", bytes: fakeFont("wOFF"), format: "woff", family: "Other Face" });
    syncCustomFonts([font, unused]);
    const page = { ...useEditor.getState().doc.pages[0], elements: [{ ...createText("body", 500, 400, "x"), fontFamily: fontStack("Brand Sans") }] };
    const css = await embeddedFontCss([page]);
    expect(css).toContain('font-family:"Brand Sans"');
    expect(css).toContain("data:font/woff2;base64,");
    expect(css).not.toContain("Other Face");
    expect(customFontCss({ ...font, family: 'Bad"Name' })).toBe("");
    const svg = sanitizeExportSvg('<svg xmlns="http://www.w3.org/2000/svg"><text>x</text></svg>', css);
    expect(svg).toContain("data:font/woff2;base64,");
  });

  it("the SVG export keeps quoted and unquoted data: faces and drops remote ones", () => {
    const shell = '<svg xmlns="http://www.w3.org/2000/svg"><text>x</text></svg>';
    const face = (src: string) => `@font-face{font-family:"A";src:${src};}`;
    expect(sanitizeExportSvg(shell, face('url("data:font/woff2;base64,AAAA")'))).toContain("data:font/woff2");
    expect(sanitizeExportSvg(shell, face("url(data:font/woff2;base64,AAAA)"))).toContain("data:font/woff2");
    expect(sanitizeExportSvg(shell, face('url("https://evil.example/f.woff2")'))).not.toContain("evil.example");
    expect(sanitizeExportSvg(shell, face("url(https://evil.example/f.woff2)"))).not.toContain("evil.example");
    expect(sanitizeExportSvg(shell, face('url("data:font/woff2;base64,AA"), url(https://evil.example/f)'))).not.toContain("evil.example");
  });
});
