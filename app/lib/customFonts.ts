/**
 * Batch 4E-2: user-uploaded fonts, with guardrails.
 *
 * - Only real font files: the first bytes must be a WOFF2 / WOFF / TrueType /
 *   OpenType signature (the file name and MIME type are not trusted).
 * - At most CUSTOM_FONT_MAX_BYTES each and CUSTOM_FONTS_MAX per document.
 * - Family names are reduced to letters, digits, spaces and hyphens (no CSS
 *   syntax can reach a stylesheet) and never shadow a catalogue font.
 * - The user must confirm they may use and embed the font (licence).
 * - The browser must actually load the face (FontFace.load) before it is added.
 *
 * Fonts are embedded in the document as data URLs, so exports and viewers
 * render them without any network access. A module-level registry lets the
 * render/export code find them without threading the document through.
 */
import { CUSTOM_FONT_MAX_BYTES, CUSTOM_FONT_NAME, CUSTOM_FONTS_MAX, CustomFontSchema } from "./schema";
import type { z } from "zod";
import { findFont, setShadowedFamilies } from "./fonts";

export type CustomFont = z.infer<typeof CustomFontSchema>;
export type FontFormat = CustomFont["format"];

const MIME: Record<FontFormat, string> = { woff2: "font/woff2", woff: "font/woff", truetype: "font/ttf", opentype: "font/otf" };

/** Identify a font file from its first four bytes; null if it is not one. */
export function sniffFontFormat(bytes: Uint8Array): FontFormat | null {
  if (bytes.length < 4) return null;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === "wOF2") return "woff2";
  if (tag === "wOFF") return "woff";
  if (tag === "OTTO") return "opentype";
  if (tag === "true" || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return "truetype";
  return null;
}

/** A safe, unique family name derived from user input or a file name. */
export function sanitizeFamilyName(raw: string, taken: string[] = []): string | null {
  let name = raw
    .replace(/\.(woff2?|ttf|otf)$/i, "")
    .replace(/[_.]+/g, " ")
    .replace(/[^A-Za-z0-9 -]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32)
    .trim();
  if (!name || !/^[A-Za-z0-9]/.test(name)) return null;
  // Never shadow a catalogue font (that would change other text in the document).
  if (findFont(name)) name = `${name} Custom`.slice(0, 40);
  const lower = taken.map((t) => t.toLowerCase());
  let candidate = name;
  for (let i = 2; lower.includes(candidate.toLowerCase()); i++) candidate = `${name} ${i}`.slice(0, 40);
  return CUSTOM_FONT_NAME.test(candidate) ? candidate : null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromDataUrl(src: string): Uint8Array {
  const b64 = src.slice(src.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export type FontCheck = { ok: true; format: FontFormat } | { ok: false; error: string };

/** Guardrails that need only the bytes (type, size, document limit). */
export function checkFontFile(bytes: Uint8Array, existing: number): FontCheck {
  if (existing >= CUSTOM_FONTS_MAX) return { ok: false, error: `A design can hold up to ${CUSTOM_FONTS_MAX} uploaded fonts. Remove one first.` };
  if (bytes.length > CUSTOM_FONT_MAX_BYTES) return { ok: false, error: `That font is too large (max ${CUSTOM_FONT_MAX_BYTES / 1024 / 1024} MB).` };
  const format = sniffFontFormat(bytes);
  if (!format) return { ok: false, error: "That file is not a font. Upload a WOFF2, WOFF, TTF or OTF file." };
  return { ok: true, format };
}

/** Build the (schema-valid) record for an upload that passed the checks. */
export function makeCustomFont(opts: {
  id: string;
  bytes: Uint8Array;
  format: FontFormat;
  family: string;
  fileName?: string;
  weight?: number;
  style?: "normal" | "italic";
}): CustomFont {
  const ext = { woff2: "woff2", woff: "woff", truetype: "ttf", opentype: "otf" }[opts.format];
  return CustomFontSchema.parse({
    id: opts.id,
    family: opts.family,
    format: opts.format,
    src: `data:font/${ext};base64,${toBase64(opts.bytes)}`,
    weight: opts.weight ?? 400,
    style: opts.style ?? "normal",
    licenseConfirmed: true,
    fileName: opts.fileName?.slice(0, 200),
  });
}

/** True when the stored bytes still look like the declared format. */
export function isIntactFont(font: CustomFont): boolean {
  try {
    return sniffFontFormat(fromDataUrl(font.src).subarray(0, 4)) === font.format;
  } catch {
    return false;
  }
}

/** @font-face block for an export stylesheet (name and src are schema-checked). */
export function customFontCss(font: CustomFont): string {
  if (!CUSTOM_FONT_NAME.test(font.family) || !isIntactFont(font)) return "";
  return `@font-face{font-family:"${font.family}";src:url("${font.src}") format("${font.format}");font-weight:${font.weight};font-style:${font.style};font-display:block;}`;
}

export function customFontMime(format: FontFormat): string {
  return MIME[format];
}

// ---------------------------------------------------------------- registry

let registry: CustomFont[] = [];
const registered = new Map<string, FontFace>();

export function customFonts(): CustomFont[] {
  return registry;
}

/** The uploaded font a CSS stack starts with, if any. */
export function findCustomFont(stack: string): CustomFont | undefined {
  const first = (stack.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "").toLowerCase();
  return registry.find((f) => f.family.toLowerCase() === first);
}

export function isCustomFontStack(stack: string): boolean {
  return !findFont(stack) && !!findCustomFont(stack);
}

/**
 * Make the document's uploaded fonts current: update the registry and add
 * their faces to `document.fonts` (removed fonts are deleted from it).
 */
export function syncCustomFonts(fonts: CustomFont[] | undefined): void {
  registry = (fonts ?? []).filter(isIntactFont);
  // Batch 4E-3: an upload named like an extended-catalogue font keeps precedence over it.
  setShadowedFamilies(registry.map((f) => f.family));
  if (typeof document === "undefined" || !("fonts" in document) || typeof FontFace === "undefined") return;
  const keep = new Set(registry.map((f) => f.id));
  for (const [id, face] of registered)
    if (!keep.has(id)) {
      document.fonts.delete(face);
      registered.delete(id);
    }
  for (const f of registry) {
    if (registered.has(f.id)) continue;
    const face = new FontFace(f.family, fromDataUrl(f.src).buffer as ArrayBuffer, { weight: String(f.weight), style: f.style });
    registered.set(f.id, face);
    document.fonts.add(face);
    face.load().catch(() => {
      /* broken file: the stack's fallback renders */
    });
  }
}

/** Ask the browser to decode the face; rejects files it cannot use. */
export async function browserCanLoad(bytes: Uint8Array, family: string): Promise<boolean> {
  if (typeof FontFace === "undefined") return true; // non-browser (tests): signature check only
  try {
    const face = new FontFace(family, bytes.slice().buffer as ArrayBuffer);
    await face.load();
    return true;
  } catch {
    return false;
  }
}
