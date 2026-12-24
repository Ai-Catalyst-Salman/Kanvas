/**
 * Batch 4E-1: "Recently used" elements, persisted per browser.
 *
 * Stored as a small versioned envelope so a later batch (Drive sync) can
 * upload / merge it as-is: `{ version: 1, updatedAt, items: RecentItem[] }`.
 * Everything read back is validated; payloads are re-sanitized on insert
 * (insertPayloadAt) and SVG thumbnails are sanitized before rendering.
 */
import { z } from "./zod";
import { AnimationKind, ChartType, FrameMask, MediaCreditSchema, ShapeElementSchema, ShapeKind } from "./schema";
import type { RecentItem } from "@/store/editor";

export const RECENTS_STORAGE_KEY = "easel:recents:v1";
/** Embedded photos larger than this stay in memory only (keeps the entry well inside storage quotas). */
export const RECENT_IMAGE_MAX = 1_000_000;
/** Total characters of embedded photos written to storage; newest photos win. */
export const RECENT_IMAGE_BUDGET = 2_500_000;

const str = (max: number) => z.string().min(1).max(max);

const PayloadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("shape"), shape: ShapeKind, props: ShapeElementSchema.partial().omit({ id: true, type: true }).optional() }),
  z.object({ kind: z.literal("frame"), mask: FrameMask }),
  z.object({
    kind: z.literal("svg"),
    markup: str(500_000),
    name: z.string().max(200).optional(),
    strokeWidth: z.number().min(0).max(16).optional(),
    recolor: z.boolean().optional(),
    aspect: z.number().min(1 / 12).max(12).optional(),
    animation: AnimationKind.optional(),
  }),
  z.object({ kind: z.literal("table"), preset: str(64) }),
  z.object({ kind: z.literal("grid"), layout: str(64) }),
  z.object({ kind: z.literal("chart"), chartType: ChartType, preset: str(64).optional(), theme: str(64).optional() }),
  // Photos (stock / curated): embedded rasters or https only, never blob: (session-scoped) or other schemes.
  z.object({
    kind: z.literal("image"),
    // Rendered as <img>/<image> (no script execution); re-checked by insertPayloadAt on use.
    src: z.string().max(RECENT_IMAGE_MAX).regex(/^(data:image\/(png|jpe?g|gif|webp);base64,|data:image\/svg\+xml;charset=utf-8,|https:\/\/)/i),
    width: z.number().positive().max(20_000),
    height: z.number().positive().max(20_000),
    name: z.string().max(200).optional(),
    credit: MediaCreditSchema.optional(),
  }),
]);

const ItemSchema = z.object({ key: str(200), label: str(200), payload: PayloadSchema });
/** Batch 6A: starred elements reuse the same validated item shape. */
export const RecentItemSchema = ItemSchema;

const EnvelopeSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string().max(40).optional(),
  items: z.array(z.unknown()).max(100),
});

/** Validate stored recents: bad items are dropped (never the whole list), duplicates removed. */
export function parseRecents(raw: string | null, max: number): RecentItem[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const env = EnvelopeSchema.safeParse(data);
  if (!env.success) return [];
  const out: RecentItem[] = [];
  for (const it of env.data.items) {
    const r = ItemSchema.safeParse(it);
    if (r.success && !out.some((o) => o.key === r.data.key)) out.push(r.data);
    if (out.length >= max) break;
  }
  return out;
}

export function serializeRecents(items: RecentItem[], now = new Date()): string {
  let budget = RECENT_IMAGE_BUDGET;
  const storable = items.filter((it) => {
    const p = it.payload as { kind?: string; src?: string };
    if (p?.kind !== "image") return true;
    if (typeof p.src !== "string" || p.src.length > RECENT_IMAGE_MAX || p.src.startsWith("blob:") || p.src.length > budget) return false;
    budget -= p.src.length;
    return true;
  });
  return JSON.stringify({ version: 1, updatedAt: now.toISOString(), items: storable });
}

/** Merge two lists (e.g. local + synced), first list wins on order and duplicates. */
export function mergeRecents(a: RecentItem[], b: RecentItem[], max: number): RecentItem[] {
  const out: RecentItem[] = [];
  for (const it of [...a, ...b]) if (!out.some((o) => o.key === it.key)) out.push(it);
  return out.slice(0, max);
}
