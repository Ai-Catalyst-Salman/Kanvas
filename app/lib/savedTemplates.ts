import { z } from "./zod";
import { DocumentSchema, type EditorDocument, type Page } from "./schema";
import { sanitizeElements } from "./io";

/**
 * Batch 7T: "Save as template" and Brand / Saved templates.
 *
 * A saved template is a frozen copy of a whole design (schemaVersion 1) plus
 * a small preview. It is never edited in place: "Use template" always applies
 * fresh copies of its pages (new ids), so the saved template can't be
 * overwritten by accident.
 *
 * Signed out they live in localStorage (quota-guarded); signed in they are
 * one JSON file each in Drive `Easel Designs/.easel/templates/` (the folder
 * is created on the first save only).
 */

export const SAVED_TEMPLATE_CATEGORIES = ["Events & Wedding", "Social Media", "Presentations", "Business", "Other"] as const;
export const SAVED_TEMPLATES_KEY = "easel:templates:v1";
export const SAVED_TEMPLATES_MAX = 60;
/** Largest saved template (serialized), so one huge design can't fill the browser's storage. */
export const SAVED_TEMPLATE_MAX_BYTES = 3 * 1024 * 1024;
export const TEMPLATE_FILE_MIME = "application/vnd.easel.template+json";

export const SavedTemplateSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^tpl_[A-Za-z0-9_-]{6,40}$/),
  title: z.string().min(1).max(120),
  category: z.string().max(40).default("Other"),
  brand: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Small JPEG / PNG data URL of page 1, or null when it couldn't be rendered. */
  thumb: z
    .string()
    .max(400_000)
    .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/)
    .nullable()
    .default(null),
  doc: DocumentSchema,
});
export type SavedTemplate = z.infer<typeof SavedTemplateSchema>;

/** Drive file id (signed in) travels next to the template, never inside it. */
export interface SavedTemplateEntry extends SavedTemplate {
  driveId?: string;
}

const rid = () => {
  const a = new Uint8Array(12);
  (globalThis.crypto ?? { getRandomValues: (x: Uint8Array) => x.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(a);
  return "tpl_" + Array.from(a, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
};

export const cleanTitle = (s: string) => s.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

/** Freeze the current design as a template (deep copy: later edits to the design don't touch it). */
export function makeSavedTemplate(doc: EditorDocument, o: { title: string; category: string; brand: boolean; thumb?: string | null }, now = new Date()): SavedTemplate {
  const copy = JSON.parse(JSON.stringify(doc)) as EditorDocument;
  const ts = now.toISOString();
  const title = cleanTitle(o.title) || cleanTitle(doc.title) || "Untitled template";
  return SavedTemplateSchema.parse({
    version: 1,
    id: rid(),
    title,
    category: (SAVED_TEMPLATE_CATEGORIES as readonly string[]).includes(o.category) ? o.category : "Other",
    brand: !!o.brand,
    createdAt: ts,
    updatedAt: ts,
    thumb: o.thumb ?? null,
    doc: { ...copy, title },
  });
}

/** Validate + sanitize (DOMPurify) one stored template; null when invalid. */
export function parseSavedTemplate(raw: unknown): SavedTemplate | null {
  const r = SavedTemplateSchema.safeParse(raw);
  if (!r.success) return null;
  const t = r.data;
  return { ...t, doc: { ...t.doc, pages: t.doc.pages.map((p) => ({ ...p, elements: sanitizeElements(p.elements) })) } };
}

/** The pages "Use template" applies: deep copies, so applying can never mutate the saved template. */
export function templatePages(t: SavedTemplate): Page[] {
  return JSON.parse(JSON.stringify(t.doc.pages)) as Page[];
}

export function serializeSavedTemplate(t: SavedTemplate): string {
  const { version, id, title, category, brand, createdAt, updatedAt, thumb, doc } = t;
  return JSON.stringify({ version, id, title, category, brand, createdAt, updatedAt, thumb, doc });
}

export function searchSavedTemplates<T extends SavedTemplate>(items: T[], q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((t) => {
    const hay = `${t.title} ${t.category} ${t.brand ? "brand" : ""} ${t.doc.title}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Brand templates first, then newest first. */
export const sortSavedTemplates = <T extends SavedTemplate>(items: T[]): T[] => [...items].sort((a, b) => Number(b.brand) - Number(a.brand) || b.updatedAt.localeCompare(a.updatedAt));

// ---------------------------------------------------------------- browser storage

export class TemplateStorageError extends Error {}

export function readLocalTemplates(storage: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage): SavedTemplate[] {
  try {
    const raw = storage?.getItem(SAVED_TEMPLATES_KEY);
    if (!raw) return [];
    const j = JSON.parse(raw) as { version?: number; items?: unknown[] };
    if (j.version !== 1 || !Array.isArray(j.items)) return [];
    return j.items.map(parseSavedTemplate).filter((t): t is SavedTemplate => !!t);
  } catch {
    return [];
  }
}

/**
 * Persist the local list. Throws TemplateStorageError (nothing written) when a
 * template is too large or the browser's storage quota is exhausted.
 */
export function writeLocalTemplates(items: SavedTemplate[], storage: Pick<Storage, "setItem" | "removeItem"> | null = typeof localStorage === "undefined" ? null : localStorage): void {
  if (!storage) return;
  if (items.length > SAVED_TEMPLATES_MAX) throw new TemplateStorageError(`You can keep up to ${SAVED_TEMPLATES_MAX} templates in this browser. Delete one, or sign in to keep them in Google Drive.`);
  const parts = items.map(serializeSavedTemplate);
  if (parts.some((p) => p.length > SAVED_TEMPLATE_MAX_BYTES)) throw new TemplateStorageError("This design is too large to keep as a template in this browser. Sign in to keep it in Google Drive.");
  if (!items.length) {
    storage.removeItem(SAVED_TEMPLATES_KEY);
    return;
  }
  try {
    storage.setItem(SAVED_TEMPLATES_KEY, `{"version":1,"items":[${parts.join(",")}]}`);
  } catch {
    throw new TemplateStorageError("Browser storage is full. Delete a saved template, or sign in to keep templates in Google Drive.");
  }
}
