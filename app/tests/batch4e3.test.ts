import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION, type TextElement } from "@/lib/schema";
import { createText } from "@/lib/factory";
import { undo, useEditor } from "@/store/editor";
import {
  FONT_CATALOGUE,
  FONT_MANIFEST_URL,
  allFonts,
  ensureFontsKnown,
  findFont,
  fontCatalogueVersion,
  fontStack,
  hasBold,
  hasItalic,
  isBundledFont,
  parseFontManifest,
  previewCssUrl,
  previewFamily,
  previewStack,
  registerFontManifest,
  searchFonts,
} from "@/lib/fonts";
import { isCustomFontStack, makeCustomFont, sanitizeFamilyName, syncCustomFonts } from "@/lib/customFonts";
import { parseFontRecents, serializeFontRecents } from "@/lib/fontRecents";
import { pptxPlan } from "@/lib/exportFormats";
import { embeddedFontCss } from "@/lib/render";
import { applyFont } from "@/components/editor/actions";

const manifestJson = JSON.parse(readFileSync(join(__dirname, "..", "public", FONT_MANIFEST_URL), "utf8"));
const steps = () => useEditor.temporal.getState().pastStates.length;
const texts = () => useEditor.getState().doc.pages[0].elements as TextElement[];
const fakeFont = () => {
  const b = new Uint8Array(64);
  b.set([..."wOF2"].map((c) => c.charCodeAt(0)));
  return b;
};

beforeAll(() => registerFontManifest(parseFontManifest(manifestJson)));

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.setState({ recentFonts: [], fontPreview: null });
  useEditor.temporal.getState().clear();
  syncCustomFonts(undefined);
});

afterEach(() => vi.unstubAllGlobals());

describe("extended Google Fonts manifest (batch 4E-3)", () => {
  it("ships a compact, versioned manifest with every drawer category", () => {
    expect(manifestJson.version).toBe(1);
    const defs = parseFontManifest(manifestJson);
    expect(defs.length).toBeGreaterThan(1000);
    for (const c of ["Sans Serif", "Serif", "Display", "Handwriting", "Monospaced"] as const) expect(defs.filter((d) => d.category === c).length).toBeGreaterThan(20);
    // Bundled families are not duplicated; every name is CSS-safe and has at least one weight.
    expect(defs.some((d) => isBundledFont(d.family))).toBe(false);
    expect(defs.every((d) => /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/.test(d.family) && d.weights.length > 0)).toBe(true);
    expect(allFonts().length).toBe(FONT_CATALOGUE.length + defs.length);
    expect(fontCatalogueVersion()).toBeGreaterThan(0);
  });

  it("rejects malformed manifests and entries", () => {
    expect(parseFontManifest(null)).toEqual([]);
    expect(parseFontManifest({ version: 2, fonts: [["Abel", "s", "4", ""]] })).toEqual([]);
    const defs = parseFontManifest({
      version: 1,
      fonts: [
        ["Good Face", "h", "47", "4"],
        ['Bad"}; body{', "s", "4", ""],
        ["No Weights", "s", "", ""],
        ["Bad Category", "x", "4", ""],
        ["Inter", "s", "4", ""], // bundled
        ["good face", "s", "4", ""], // duplicate
        "junk",
      ],
    });
    expect(defs.map((d) => [d.family, d.category, d.weights, d.italic])).toEqual([["Good Face", "Handwriting", [400, 700], true]]);
    expect(defs[0].axes).toBe("ital,wght@0,400;0,700;1,400");
  });

  it("finds, searches and filters extended families alongside the bundled ones", () => {
    const abel = findFont('"Abel", sans-serif');
    expect(abel).toMatchObject({ family: "Abel", category: "Sans Serif" });
    expect(searchFonts("abel").map((f) => f.family)).toContain("Abel");
    const mono = searchFonts("", "Monospaced");
    expect(mono.length).toBeGreaterThan(20);
    expect(mono.every((f) => f.category === "Monospaced")).toBe(true);
    expect(mono.slice(0, 3).map((f) => f.family)).toEqual(["JetBrains Mono", "Space Mono", "IBM Plex Mono"]); // bundled first
    // "script" matches every handwriting font (synonym) plus any family named "… Script".
    const script = searchFonts("script");
    expect(script.filter((f) => f.category === "Handwriting").length).toBe(searchFonts("", "Handwriting").length);
    expect(script.filter((f) => f.category !== "Handwriting").every((f) => /script/i.test(f.family))).toBe(true);
    expect(searchFonts("zzzz")).toEqual([]);
    // Extended families get the right fallback stack and weight info.
    const hw = searchFonts("", "Handwriting").find((f) => !isBundledFont(f.family))!;
    expect(fontStack(hw.family)).toBe(`"${hw.family}", cursive`);
    expect(hasBold(fontStack("Abel"))).toBe(false);
    expect(hasItalic(fontStack("Abel"))).toBe(false);
  });

  it("previews use a text-only subset under an alias that never collides with the real face", () => {
    const abel = findFont("Abel")!;
    const url = previewCssUrl(abel);
    expect(url).toBe("https://fonts.googleapis.com/css2?family=Abel&text=Abel&display=swap");
    const thin = parseFontManifest({ version: 1, fonts: [["Thin Only", "d", "1", ""]] })[0];
    expect(previewCssUrl(thin)).toContain("family=Thin+Only:wght@100&text=Thin%20Only");
    expect(previewStack("Abel")).toBe(`"${previewFamily("Abel")}", "Abel", system-ui, sans-serif`);
    expect(previewFamily("Abel")).not.toBe("Abel");
  });
});

describe("uploads, recents and PPTX with the extended catalogue", () => {
  it("an uploaded font keeps precedence over a same-named manifest font", () => {
    const font = makeCustomFont({ id: "font_abel", bytes: fakeFont(), format: "woff2", family: "Abel" });
    syncCustomFonts([font]);
    expect(findFont("Abel")).toBeUndefined();
    expect(isCustomFontStack(fontStack("Abel"))).toBe(true);
    expect(pptxPlan({ ...createText("body", 500, 400, "x"), fontFamily: fontStack("Abel") })).toEqual({ kind: "image" });
    syncCustomFonts(undefined);
    expect(findFont("Abel")?.family).toBe("Abel");
  });

  it("new uploads are never named like a catalogue font", () => {
    expect(sanitizeFamilyName("Abel.ttf")).toBe("Abel Custom");
  });

  it("PPTX keeps extended Google fonts as editable text with the family name", () => {
    const el = { ...createText("body", 500, 400, "x"), fontFamily: fontStack("Abel") };
    expect(pptxPlan(el)).toEqual({ kind: "text" });
  });

  it("recently used keeps extended families", () => {
    const raw = serializeFontRecents([{ family: "Abel" }, { family: "Inter", weight: 700 }]);
    expect(parseFontRecents(raw).map((r) => r.family)).toEqual(["Abel", "Inter"]);
  });
});

describe("applying an extended font", () => {
  it("is one undo step and stores the canonical stack; schemaVersion stays 1", async () => {
    const el = createText("body", 500, 400, "Hello");
    useEditor.getState().addElement(el);
    useEditor.getState().select([el.id]);
    useEditor.temporal.getState().clear();
    const before = texts()[0].fontFamily;
    await applyFont("Abel");
    expect(texts()[0].fontFamily).toBe(fontStack("Abel"));
    expect(texts()[0].fontWeight).toBe(400);
    expect(steps()).toBe(1);
    expect(useEditor.getState().recentFonts[0].family).toBe("Abel");
    undo();
    expect(texts()[0].fontFamily).toBe(before);
    expect(SCHEMA_VERSION).toBe(1);
  });
});

describe("export fidelity", () => {
  it("embeds only the extended faces used on the page (weight/style/unicode-range subset)", async () => {
    const requested: string[] = [];
    const css = [
      '@font-face{font-family:"Abel";font-style:normal;font-weight:400;src:url(https://fonts.gstatic.com/s/abel/latin-ext.woff2) format("woff2");unicode-range:U+0100-02AF;}',
      '@font-face{font-family:"Abel";font-style:normal;font-weight:400;src:url(https://fonts.gstatic.com/s/abel/latin.woff2) format("woff2");unicode-range:U+0000-00FF;}',
    ].join("\n");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        requested.push(String(input));
        // Minimal Response stand-ins (jsdom's FileReader only reads jsdom Blobs).
        if (String(input).startsWith("https://fonts.googleapis.com/css2?family=Abel")) return { ok: true, text: async () => css };
        if (String(input).startsWith("https://fonts.gstatic.com/")) return { ok: true, blob: async () => new Blob([fakeFont()], { type: "font/woff2" }) };
        return { ok: false };
      }),
    );
    const page = {
      ...useEditor.getState().doc.pages[0],
      elements: [{ ...createText("body", 500, 400, "Hello"), fontFamily: fontStack("Abel") }],
    };
    await ensureFontsKnown([page]);
    const out = await embeddedFontCss([page]);
    expect(out).toContain('font-family:"Abel"');
    expect(out).toContain("data:font/woff2;base64,");
    expect(out).not.toContain("latin-ext.woff2"); // the Latin Extended subset is not needed for "Hello"
    expect(out).not.toMatch(/url\(https?:/); // nothing remote is left in the export
    // Only the family in use was requested, never the manifest's other ~1,200 families.
    expect(requested.filter((u) => u.includes("fonts.googleapis.com")).length).toBe(1);
    expect(requested.some((u) => u.includes("latin-ext"))).toBe(false);
  });
});
