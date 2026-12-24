import type { FormElement, FormField, FormFieldType } from "./schema";
import { FORM_FIELD_TYPES } from "./schema";

/**
 * Batch 10: Forms are visual / printable: there is no submission backend, no
 * hosted URL and no network call. A form exports its schema as JSON (and
 * renders to PNG / JPG / SVG / PDF / PPTX like any element).
 *
 * The layout is computed here (pure) at a fixed design width and scaled to
 * the element: chrome (card, inputs, radios, stars…) is one inline SVG, text
 * is absolutely positioned text nodes. That is exactly what the raster,
 * SVG and PDF exporters already reproduce.
 */

export const FORM_NOTE = "Visual / Printable Form · export schema JSON or PDF/PNG";
export const FORM_LABEL = "Visual / Printable Form (exports schema JSON)";
export const FORM_DESIGN_W = 560;
export const FORM_MAX_FIELDS = 40;

export const FIELD_TYPE_LABELS: Record<FormFieldType, string> = {
  heading: "Section heading",
  short_text: "Short answer",
  long_text: "Paragraph",
  email: "Email",
  phone: "Phone",
  dropdown: "Dropdown",
  radio: "Multiple choice",
  checkbox: "Checkboxes",
  date: "Date",
  rating_stars: "Star rating",
  scale_1_10: "Scale 1–10",
};
export const hasOptions = (t: FormFieldType) => t === "dropdown" || t === "radio" || t === "checkbox";

const PLACEHOLDER: Partial<Record<FormFieldType, string>> = {
  short_text: "Your answer",
  long_text: "Your answer",
  email: "name@example.com",
  phone: "+91 98765 43210",
  dropdown: "Select an option",
  date: "DD / MM / YYYY",
};

// ---------------------------------------------------------------- layout

export type Chrome =
  | { k: "rect"; x: number; y: number; w: number; h: number; rx?: number; fill?: string; stroke?: string; sw?: number }
  | { k: "circle"; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string; sw?: number; dash?: string }
  | { k: "path"; d: string; fill?: string; stroke?: string; sw?: number };

export interface FormText {
  x: number;
  y: number;
  w: number;
  text: string;
  size: number;
  weight?: number;
  color: string;
  align?: "left" | "center" | "right";
  /** Field index the text belongs to (selection in the inspector); -1 = form chrome. */
  field: number;
}

export interface FormLayout {
  width: number;
  height: number;
  chrome: Chrome[];
  texts: FormText[];
}

/** Conservative line count for wrapped text (average glyph ≈ 0.56 em). */
export function lineCount(text: string, size: number, width: number): number {
  if (!text) return 0;
  const perLine = Math.max(1, Math.floor(width / (size * 0.56)));
  return text.split("\n").reduce((n, para) => n + Math.max(1, Math.ceil(para.length / perLine)), 0);
}
const LH = 1.3;

const STAR = (cx: number, cy: number, r: number) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * 0.45;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
};

/** Lay a form out at the design width. Pure: the same form always produces the same layout. */
export function layoutForm(f: Pick<FormElement, "title" | "subtitle" | "layout" | "accentColor" | "surfaceColor" | "textColor" | "borderRadius" | "spacing" | "submitLabel" | "showNumbers" | "printLines" | "fields">): FormLayout {
  const W = FORM_DESIGN_W;
  const compact = f.layout === "compact";
  const P = compact ? 24 : 32;
  const gap = Math.max(4, Math.min(48, f.spacing)) * (compact ? 0.7 : 1);
  const inputH = compact ? 32 : 40;
  const muted = "#6b7280";
  const line = "#d1d5db";
  const fieldBg = "#f9fafb";
  const chrome: Chrome[] = [];
  const texts: FormText[] = [];
  const cw = W - P * 2;
  let y = P + 6;

  // Title + subtitle.
  if (f.title) {
    const size = compact ? 22 : 26;
    texts.push({ x: P, y, w: cw, text: f.title, size, weight: 700, color: f.textColor, field: -1 });
    y += lineCount(f.title, size, cw) * size * LH + 6;
  }
  if (f.subtitle) {
    const size = 14;
    texts.push({ x: P, y, w: cw, text: f.subtitle, size, color: muted, field: -1 });
    y += lineCount(f.subtitle, size, cw) * size * LH;
  }
  y += gap;

  // Fields: two-column layout pairs half-width fields side by side.
  const twoCol = f.layout === "two-col";
  const colGap = 16;
  const halfW = (cw - colGap) / 2;
  let n = 0;
  let i = 0;
  while (i < f.fields.length) {
    const a = f.fields[i];
    const pairable = (x: FormField | undefined) => !!x && x.type !== "heading" && x.type !== "long_text" && (twoCol || x.width === "half");
    const pair = pairable(a) && pairable(f.fields[i + 1]);
    const items = pair ? [a, f.fields[i + 1]] : [a];
    let rowH = 0;
    items.forEach((field, k) => {
      const x = P + (pair ? k * (halfW + colGap) : 0);
      const w = pair ? halfW : cw;
      if (field.type !== "heading") n++;
      rowH = Math.max(rowH, placeField(field, i + k, n, x, y, w));
    });
    y += rowH + gap;
    i += items.length;
  }

  // Submit (visual only) + the honest footer note.
  const bw = Math.min(cw, Math.max(140, f.submitLabel.length * 9 + 48));
  chrome.push({ k: "rect", x: P, y, w: bw, h: inputH + 4, rx: Math.min(f.borderRadius, 12), fill: f.accentColor });
  texts.push({ x: P, y: y + (inputH + 4 - 15 * LH) / 2, w: bw, text: f.submitLabel || "Submit", size: 15, weight: 600, color: contrastOn(f.accentColor), align: "center", field: -1 });
  y += inputH + 4 + 14;
  texts.push({ x: P, y, w: cw, text: FORM_NOTE, size: 11, color: "#9ca3af", field: -1 });
  y += 11 * LH + P - 6;

  const height = Math.ceil(y);
  // Card + accent bar go first (painted under everything).
  chrome.unshift(
    { k: "rect", x: 0.5, y: 0.5, w: W - 1, h: height - 1, rx: f.borderRadius, fill: f.surfaceColor, stroke: "#e5e7eb", sw: 1 },
    { k: "path", d: topBar(W, f.borderRadius), fill: f.accentColor },
  );
  return { width: W, height, chrome, texts };

  function placeField(field: FormField, index: number, num: number, x: number, top: number, w: number): number {
    let yy = top;
    if (field.type === "heading") {
      const size = 17;
      texts.push({ x, y: yy, w, text: field.label || "Section", size, weight: 700, color: f.accentColor, field: index });
      yy += lineCount(field.label || "Section", size, w) * size * LH + 6;
      chrome.push({ k: "line", x1: x, y1: yy, x2: x + w, y2: yy, stroke: tintLine(f.accentColor), sw: 1.5 });
      yy += 4;
      if (field.helper) {
        texts.push({ x, y: yy + 2, w, text: field.helper, size: 12, color: muted, field: index });
        yy += lineCount(field.helper, 12, w) * 12 * LH + 2;
      }
      return yy - top;
    }
    const label = `${f.showNumbers ? `${num}. ` : ""}${field.label || "Untitled question"}`;
    const ls = 14;
    texts.push({ x, y: yy, w: w - (field.required ? 12 : 0), text: label, size: ls, weight: 600, color: f.textColor, field: index });
    const labelLines = lineCount(label, ls, w - 12);
    if (field.required) {
      // The asterisk sits after the last label line (approximate measured end, clamped to the column).
      const lastLen = label.length % Math.max(1, Math.floor((w - 12) / (ls * 0.56)));
      const ax = Math.min(x + w - 10, x + (lastLen || label.length) * ls * 0.56 + 4);
      texts.push({ x: ax, y: yy + (labelLines - 1) * ls * LH, w: 12, text: "*", size: ls, weight: 700, color: f.accentColor, field: index });
    }
    yy += labelLines * ls * LH + 8;
    const ph = field.placeholder || PLACEHOLDER[field.type] || "";
    const box = (h: number) => {
      if (f.printLines) {
        const rows = Math.max(1, Math.round(h / inputH));
        for (let r = 1; r <= rows; r++) chrome.push({ k: "line", x1: x, y1: yy + (h / rows) * r - 4, x2: x + w, y2: yy + (h / rows) * r - 4, stroke: "#9ca3af", sw: 1 });
      } else chrome.push({ k: "rect", x, y: yy, w, h, rx: Math.min(8, f.borderRadius), fill: fieldBg, stroke: line, sw: 1 });
      if (ph && !f.printLines) texts.push({ x: x + 12, y: yy + Math.min(h, inputH) / 2 - (13 * LH) / 2, w: w - 40, text: ph, size: 13, color: "#9ca3af", field: index });
      yy += h;
    };
    switch (field.type) {
      case "short_text":
      case "email":
      case "phone":
        box(inputH);
        break;
      case "date":
        box(inputH);
        if (!f.printLines) {
          // Calendar glyph.
          const cx = x + w - 28;
          const cy = yy - inputH / 2 - 7;
          chrome.push({ k: "rect", x: cx, y: cy, w: 16, h: 14, rx: 2, stroke: muted, sw: 1.4 }, { k: "line", x1: cx, y1: cy + 5, x2: cx + 16, y2: cy + 5, stroke: muted, sw: 1.4 });
        }
        break;
      case "long_text":
        box(compact ? 64 : 88);
        break;
      case "dropdown": {
        box(inputH);
        const cx = x + w - 22;
        const cy = yy - inputH / 2;
        chrome.push({ k: "path", d: `M${cx - 5} ${cy - 2}L${cx} ${cy + 3}L${cx + 5} ${cy - 2}`, stroke: muted, sw: 1.6 });
        const opts = field.options.filter(Boolean);
        if (f.printLines && opts.length) {
          // Printed: list the choices so they can be ticked on paper.
          yy += 6;
          for (const o of opts) {
            chrome.push({ k: "rect", x, y: yy + 3, w: 14, h: 14, rx: 3, stroke: "#6b7280", sw: 1.3 });
            texts.push({ x: x + 22, y: yy + 1, w: w - 22, text: o, size: 13, color: f.textColor, field: index });
            yy += 22;
          }
        }
        break;
      }
      case "radio":
      case "checkbox": {
        const opts = field.options.length ? field.options : ["Option 1"];
        const rowH = compact ? 22 : 26;
        for (const o of opts) {
          if (field.type === "radio") chrome.push({ k: "circle", cx: x + 8, cy: yy + rowH / 2, r: 7.5, fill: "#ffffff", stroke: "#6b7280", sw: 1.4 });
          else chrome.push({ k: "rect", x: x + 0.5, y: yy + rowH / 2 - 7.5, w: 15, h: 15, rx: 3.5, fill: "#ffffff", stroke: "#6b7280", sw: 1.4 });
          texts.push({ x: x + 26, y: yy + rowH / 2 - (13 * LH) / 2, w: w - 26, text: o || "Option", size: 13, color: f.textColor, field: index });
          yy += rowH;
        }
        break;
      }
      case "rating_stars": {
        const max = Math.max(3, Math.min(10, field.maxRating || 5));
        const s = Math.min(30, (w - (max - 1) * 8) / max);
        for (let k = 0; k < max; k++) chrome.push({ k: "path", d: STAR(x + s / 2 + k * (s + 8), yy + s / 2, s / 2), fill: "#ffffff", stroke: f.accentColor, sw: 1.6 });
        yy += s;
        break;
      }
      case "scale_1_10": {
        const g = 6;
        const bwid = (w - g * 9) / 10;
        const h = compact ? 30 : 36;
        for (let k = 0; k < 10; k++) {
          const bx = x + k * (bwid + g);
          chrome.push({ k: "rect", x: bx, y: yy, w: bwid, h, rx: 6, fill: "#ffffff", stroke: line, sw: 1 });
          texts.push({ x: bx, y: yy + h / 2 - (13 * LH) / 2, w: bwid, text: String(k + 1), size: 13, weight: 600, color: f.textColor, align: "center", field: index });
        }
        yy += h + 4;
        texts.push({ x, y: yy, w: w / 2, text: "Not likely", size: 11, color: muted, field: index });
        texts.push({ x: x + w / 2, y: yy, w: w / 2, text: "Very likely", size: 11, color: muted, align: "right", field: index });
        yy += 11 * LH;
        break;
      }
    }
    if (field.helper) {
      yy += 6;
      texts.push({ x, y: yy, w, text: field.helper, size: 12, color: muted, field: index });
      yy += lineCount(field.helper, 12, w) * 12 * LH;
    }
    return yy - top;
  }
}

function topBar(w: number, r: number): string {
  // A 6 px accent band that follows the card's rounded top corners.
  const rr = Math.max(0, Math.min(r, 24));
  const h = 6;
  if (rr <= h) return `M0 0H${w}V${h}H0Z`;
  const k = rr - Math.sqrt(Math.max(0, rr * rr - (rr - h) * (rr - h)));
  return `M${k.toFixed(2)} ${h}A${rr} ${rr} 0 0 1 ${rr} 0H${w - rr}A${rr} ${rr} 0 0 1 ${(w - k).toFixed(2)} ${h}Z`;
}

function contrastOn(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#ffffff";
  const n = parseInt(m[1], 16);
  const l = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.62 ? "#111827" : "#ffffff";
}
function tintLine(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#e5e7eb";
  const n = parseInt(m[1], 16);
  const mix = (v: number) => Math.round(v + (255 - v) * 0.6);
  return `#${[mix((n >> 16) & 255), mix((n >> 8) & 255), mix(n & 255)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Element height that shows the whole form at a given element width. */
export const formHeightFor = (f: Parameters<typeof layoutForm>[0], width: number) => Math.round(layoutForm(f).height * (width / FORM_DESIGN_W));

// ---------------------------------------------------------------- field editing (pure)

let seq = 0;
export const fieldId = () => `f${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newField(type: FormFieldType): FormField {
  return {
    id: fieldId(),
    type,
    label: type === "heading" ? "New section" : FIELD_TYPE_LABELS[type],
    required: false,
    options: hasOptions(type) ? ["Option 1", "Option 2", "Option 3"] : [],
    maxRating: 5,
    width: "full",
  };
}

export function addField(fields: FormField[], type: FormFieldType, at = fields.length): FormField[] | null {
  if (fields.length >= FORM_MAX_FIELDS || !FORM_FIELD_TYPES.includes(type)) return null;
  const i = Math.max(0, Math.min(fields.length, at));
  return [...fields.slice(0, i), newField(type), ...fields.slice(i)];
}
export function updateField(fields: FormField[], id: string, patch: Partial<Omit<FormField, "id">>): FormField[] {
  return fields.map((f) => (f.id === id ? { ...f, ...patch } : f));
}
export function duplicateField(fields: FormField[], id: string): FormField[] | null {
  const i = fields.findIndex((f) => f.id === id);
  if (i < 0 || fields.length >= FORM_MAX_FIELDS) return null;
  return [...fields.slice(0, i + 1), { ...fields[i], id: fieldId(), options: [...fields[i].options] }, ...fields.slice(i + 1)];
}
export function moveField(fields: FormField[], id: string, delta: -1 | 1): FormField[] | null {
  const i = fields.findIndex((f) => f.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= fields.length) return null;
  const out = [...fields];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
export const deleteField = (fields: FormField[], id: string): FormField[] => fields.filter((f) => f.id !== id);

// ---------------------------------------------------------------- schema JSON

export interface FormSchemaJson {
  $schema: "https://easel.local/schemas/form.v1.json";
  kind: "easel-form";
  version: 1;
  note: string;
  title: string;
  subtitle: string;
  submitLabel: string;
  layout: FormElement["layout"];
  fields: { id: string; type: FormFieldType; label: string; required: boolean; placeholder?: string; helper?: string; options?: string[]; max?: number; min?: number; width: "full" | "half" }[];
}

/** The portable schema of a form (no styling, no submission target: it is a visual form). */
export function formSchema(f: Pick<FormElement, "title" | "subtitle" | "submitLabel" | "layout" | "fields">): FormSchemaJson {
  return {
    $schema: "https://easel.local/schemas/form.v1.json",
    kind: "easel-form",
    version: 1,
    note: FORM_LABEL,
    title: f.title,
    subtitle: f.subtitle,
    submitLabel: f.submitLabel,
    layout: f.layout,
    fields: f.fields.map((x) => ({
      id: x.id,
      type: x.type,
      label: x.label,
      required: x.required,
      ...(x.placeholder ? { placeholder: x.placeholder } : {}),
      ...(x.helper ? { helper: x.helper } : {}),
      ...(hasOptions(x.type) ? { options: [...x.options] } : {}),
      ...(x.type === "rating_stars" ? { max: x.maxRating } : {}),
      ...(x.type === "scale_1_10" ? { min: 1, max: 10 } : {}),
      width: x.width,
    })),
  };
}
export const formSchemaText = (f: Parameters<typeof formSchema>[0]) => JSON.stringify(formSchema(f), null, 2);
