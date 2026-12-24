import { z } from "./zod";
import { PageSchema, type Page } from "./schema";
import { elementImageSrcs, isImageSrcAllowed, sanitizeElements } from "./io";
import { TEMPLATES, type Template, type TemplateCategory } from "./templates";

/**
 * Batch 7T: one Templates catalogue over three sources:
 *  - the 10 built-in templates (lib/templates.ts, built on demand),
 *  - imported Figma templates: /templates/templates-v1.json (compact index) and
 *    /templates/packs/<id>.json (one template's pages), both fetched only once
 *    the Templates panel opens / a template is previewed or used,
 *  - Brand / Saved templates (lib/savedTemplates.ts, shown in their own tab).
 */

export const TEMPLATE_CHIPS = ["All", "Events & Wedding", "Social Media", "Presentations", "Business", "Brand / Saved"] as const;
export type TemplateChip = (typeof TEMPLATE_CHIPS)[number];
/** Categories shown as carousels (in this order) on the Templates home. */
export const TEMPLATE_SHELVES = ["Events & Wedding", "Social Media", "Presentations", "Business"] as const;
export type TemplateShelf = (typeof TEMPLATE_SHELVES)[number];

/** Built-in categories folded into the Canva-style shelves. */
const SHELF_OF: Record<TemplateCategory, TemplateShelf> = {
  Events: "Events & Wedding",
  Invitations: "Events & Wedding",
  Social: "Social Media",
  Presentations: "Presentations",
  Posters: "Business",
  Flyers: "Business",
  Resumes: "Business",
};

export interface CatalogTemplate {
  id: string;
  title: string;
  shelf: TemplateShelf;
  tags: string[];
  width: number;
  height: number;
  pageCount: number;
  /** Imported: local preview JPEG. Built-ins render live instead. */
  thumbUrl?: string;
  /** Imported: pack JSON with the pages. */
  packFile?: string;
  builtin?: Template;
  source?: { fileKey: string; name: string; url: string };
}

export function builtinEntries(previewPageCount: (t: Template) => number): CatalogTemplate[] {
  return TEMPLATES.map((t) => ({
    id: t.id,
    title: t.name,
    shelf: SHELF_OF[t.categories[0]],
    tags: [...t.tags, ...t.categories.map((c) => c.toLowerCase())],
    width: t.width,
    height: t.height,
    pageCount: previewPageCount(t),
    builtin: t,
  }));
}

// ---------------------------------------------------------------- imported index

export const TEMPLATE_MANIFEST_URL = "/templates/templates-v1.json";
const PACK = /^\/templates\/packs\/[a-z0-9-]{1,120}\.json$/;
const THUMB = /^\/templates\/assets\/[A-Za-z0-9_-]+\/thumbs\/[A-Za-z0-9_-]+\.jpg$/;
const SHELF_SET = new Set<string>(TEMPLATE_SHELVES);

const ManifestEntry = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,120}$/),
  title: z.string().min(1).max(120),
  category: z.string().max(40),
  tags: z.array(z.string().max(40)).max(30).default([]),
  width: z.number().min(16).max(10000),
  height: z.number().min(16).max(10000),
  pageCount: z.number().int().min(1).max(100),
  thumbUrl: z.string().max(300).default(""),
  packFile: z.string().regex(PACK),
  source: z.object({ fileKey: z.string().max(64), name: z.string().max(200), url: z.string().max(300) }).optional(),
});

/** Validate the index; unknown categories fold into Business, malformed entries are dropped. */
export function parseTemplateManifest(data: unknown): CatalogTemplate[] {
  if (!data || typeof data !== "object" || (data as { version?: unknown }).version !== 1) return [];
  const rows = (data as { templates?: unknown }).templates;
  if (!Array.isArray(rows)) return [];
  const out: CatalogTemplate[] = [];
  for (const r of rows.slice(0, 2000)) {
    const p = ManifestEntry.safeParse(r);
    if (!p.success) continue;
    const e = p.data;
    out.push({
      id: e.id,
      title: e.title,
      shelf: (SHELF_SET.has(e.category) ? e.category : "Business") as TemplateShelf,
      tags: e.tags,
      width: e.width,
      height: e.height,
      pageCount: e.pageCount,
      thumbUrl: THUMB.test(e.thumbUrl) ? e.thumbUrl : undefined,
      packFile: e.packFile,
      source: e.source,
    });
  }
  return out;
}

let imported: CatalogTemplate[] | null = null;
let manifestLoad: Promise<CatalogTemplate[]> | null = null;
let version = 0;
const listeners = new Set<() => void>();

export const importedTemplates = () => imported;
export const templateCatalogVersion = () => version;
export function subscribeTemplateCatalog(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function setImportedTemplates(list: CatalogTemplate[] | null) {
  imported = list;
  version++;
  for (const l of listeners) l();
}

/** Fetch the imported index once (an empty list when absent or offline; retried next time). */
export function loadTemplateManifest(): Promise<CatalogTemplate[]> {
  if (imported) return Promise.resolve(imported);
  manifestLoad ??= fetch(TEMPLATE_MANIFEST_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const list = parseTemplateManifest(j);
      setImportedTemplates(list);
      return list;
    })
    .catch(() => {
      manifestLoad = null;
      return [] as CatalogTemplate[];
    });
  return manifestLoad;
}

// ---------------------------------------------------------------- packs

const PackSchema = z.object({ version: z.literal(1), id: z.string(), width: z.number().min(16).max(10000), height: z.number().min(16).max(10000), pages: z.array(PageSchema).min(1).max(100) });

/** Validate a pack: zod (schemaVersion 1 pages), allowed image sources only, DOMPurify on markup. */
export function parsePack(data: unknown): Page[] | null {
  const r = PackSchema.safeParse(data);
  if (!r.success) return null;
  return r.data.pages.map((p) => ({ ...p, elements: sanitizeElements(p.elements.filter((e) => elementImageSrcs(e).every(isImageSrcAllowed))) }));
}

const packs = new Map<string, Promise<Page[]>>();

/** One imported template's pages (fetched once per session). */
export function loadTemplatePack(t: CatalogTemplate): Promise<Page[]> {
  if (!t.packFile) return Promise.reject(new Error("Not an imported template."));
  let p = packs.get(t.id);
  if (!p) {
    p = fetch(t.packFile)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Template unavailable (${r.status}).`))))
      .then((j) => parsePack(j) ?? Promise.reject(new Error("This template file is invalid.")));
    packs.set(t.id, p);
    p.catch(() => packs.delete(t.id));
  }
  return p;
}

// ---------------------------------------------------------------- search

export function searchCatalogTemplates(list: CatalogTemplate[], query: string, shelf: TemplateShelf | "All" = "All"): CatalogTemplate[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((t) => {
    if (shelf !== "All" && t.shelf !== shelf) return false;
    const hay = `${t.title} ${t.shelf} ${t.tags.join(" ")} ${t.source?.name ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
