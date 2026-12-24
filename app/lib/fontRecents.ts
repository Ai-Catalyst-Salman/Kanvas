/**
 * Batch 4E-2: "Recently used" fonts, persisted per browser in the same kind of
 * versioned envelope as element recents (lib/recents), so Batch 5 can merge a
 * Drive copy with `mergeFontRecents`: `{ version: 1, updatedAt, items }`.
 */
import { z } from "./zod";
import { CUSTOM_FONT_NAME } from "./schema";
import { findFont } from "./fonts";

export const FONT_RECENTS_KEY = "easel:recent-fonts:v1";
export const FONT_RECENTS_MAX = 8;

export interface RecentFont {
  family: string;
  weight?: number;
}

const ItemSchema = z.object({
  // Catalogue fonts by name; uploaded fonts only with a safe CSS name.
  family: z.string().min(1).max(60).refine((f) => !!findFont(f) || CUSTOM_FONT_NAME.test(f)),
  weight: z.number().int().min(100).max(900).optional(),
});

const EnvelopeSchema = z.object({ version: z.literal(1), updatedAt: z.string().max(40).optional(), items: z.array(z.unknown()).max(100) });

const key = (f: RecentFont) => f.family.toLowerCase();

/** Newest first, de-duplicated by family, capped. */
export function pushFontRecent(list: RecentFont[], item: RecentFont, max = FONT_RECENTS_MAX): RecentFont[] {
  const family = findFont(item.family)?.family ?? item.family;
  return [{ ...item, family }, ...list.filter((r) => key(r) !== family.toLowerCase())].slice(0, max);
}

export function parseFontRecents(raw: string | null, max = FONT_RECENTS_MAX): RecentFont[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const env = EnvelopeSchema.safeParse(data);
  if (!env.success) return [];
  const out: RecentFont[] = [];
  for (const it of env.data.items) {
    const r = ItemSchema.safeParse(it);
    if (r.success && !out.some((o) => key(o) === key(r.data))) out.push(r.data);
    if (out.length >= max) break;
  }
  return out;
}

export function serializeFontRecents(items: RecentFont[], now = new Date()): string {
  return JSON.stringify({ version: 1, updatedAt: now.toISOString(), items });
}

/** Merge (e.g. local + Drive): the first list wins on order and duplicates. */
export function mergeFontRecents(a: RecentFont[], b: RecentFont[], max = FONT_RECENTS_MAX): RecentFont[] {
  const out: RecentFont[] = [];
  for (const it of [...a, ...b]) if (!out.some((o) => key(o) === key(it))) out.push(it);
  return out.slice(0, max);
}
