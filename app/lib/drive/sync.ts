import { createKit, mergeBrandKits, parseBrandData, type BrandData, type BrandKit } from "../brand";
import { mergeRecents, parseRecents, serializeRecents } from "../recents";
import { mergeFontRecents, parseFontRecents, serializeFontRecents, type RecentFont } from "../fontRecents";
import { mergeStarred, parseStarred, sameStarred, serializeStarred, type StarredData } from "../elements";
import type { RecentItem } from "@/store/editor";
import type { DriveRepo } from "./repo";

/**
 * Batch 5: user-level data synced through `Easel Designs/.easel/*.json`, using
 * the merge hooks prepared in Batches 2 and 4E.
 *
 * - pull (sign-in, tab refocus): remote ⊕ local through the prepared merge
 *   (brand kits: per-kit last-writer-wins by updatedAt; recents: local order
 *   first, de-duplicated, capped). The merged result is written back if it
 *   differs from what Drive had.
 * - push (after local changes, debounced): the local list is authoritative,
 *   so deletions (a removed kit, a cleared recent) reach Drive and are not
 *   resurrected by the next merge.
 */

export interface PullResult<T> {
  value: T;
  /** True when Drive was updated with the merged value. */
  wrote: boolean;
}

export async function pullBrand(repo: DriveRepo, local: BrandData): Promise<PullResult<BrandData>> {
  const raw = await repo.readSettings("brand");
  const remote = parseBrandData(raw);
  if (!remote) {
    await repo.writeSettings("brand", JSON.stringify(local));
    return { value: local, wrote: true };
  }
  // A fresh browser's untouched starter kit must not pile up in Drive on every first sign-in.
  const localKits = local.kits.filter((k) => !isPristineKit(k));
  const kits = mergeBrandKits(localKits, remote.kits);
  const value: BrandData = { version: local.version, kits, activeKitId: kits.some((k) => k.id === local.activeKitId) ? local.activeKitId : kits[0].id };
  const text = JSON.stringify(value);
  const differs = JSON.stringify({ ...remote, activeKitId: value.activeKitId }) !== text;
  if (differs) await repo.writeSettings("brand", text);
  return { value, wrote: differs };
}

const STARTER = createKit();

/** The starter kit `defaultBrandData()` makes, never edited (ids and timestamps aside). */
export function isPristineKit(k: BrandKit): boolean {
  const shape = (x: BrandKit) => JSON.stringify([x.name, x.colors.map((c) => [c.hex, c.name]), x.fonts, x.logos]);
  return shape(k) === shape(STARTER);
}

export const pushBrand = (repo: DriveRepo, data: BrandData) => repo.writeSettings("brand", JSON.stringify(data));

const sameKeys = <T>(a: T[], b: T[], key: (x: T) => string) => a.length === b.length && a.every((x, i) => key(x) === key(b[i]));

export async function pullRecents(repo: DriveRepo, local: RecentItem[], max: number): Promise<PullResult<RecentItem[]>> {
  const raw = await repo.readSettings("recents");
  const remote = parseRecents(raw, max);
  const value = mergeRecents(local, remote, max);
  const wrote = raw === null || !sameKeys(value, remote, (r) => r.key);
  if (wrote) await repo.writeSettings("recents", serializeRecents(value));
  return { value, wrote };
}

export const pushRecents = (repo: DriveRepo, items: RecentItem[]) => repo.writeSettings("recents", serializeRecents(items));

export async function pullFontRecents(repo: DriveRepo, local: RecentFont[]): Promise<PullResult<RecentFont[]>> {
  const raw = await repo.readSettings("fontRecents");
  const remote = parseFontRecents(raw);
  const value = mergeFontRecents(local, remote);
  const wrote = raw === null || !sameKeys(value, remote, (r) => `${r.family.toLowerCase()}:${r.weight ?? ""}`);
  if (wrote) await repo.writeSettings("fontRecents", serializeFontRecents(value));
  return { value, wrote };
}

/**
 * Batch 6A: starred Elements. Merge = per-key latest event (star vs unstar
 * tombstone), so an unstar on one device is not resurrected by another.
 * Nothing is written while there is nothing to store (no empty file).
 */
export async function pullStarred(repo: DriveRepo, local: StarredData): Promise<PullResult<StarredData>> {
  const raw = await repo.readSettings("starred");
  const remote = parseStarred(raw);
  const value = mergeStarred(local, remote);
  const empty = !value.items.length && !value.removed.length;
  const wrote = !(raw === null && empty) && (raw === null || !sameStarred(value, remote));
  if (wrote) await repo.writeSettings("starred", serializeStarred(value));
  return { value, wrote };
}

export const pushStarred = (repo: DriveRepo, data: StarredData) => repo.writeSettings("starred", serializeStarred(data));

export const pushFontRecents = (repo: DriveRepo, items: RecentFont[]) => repo.writeSettings("fontRecents", serializeFontRecents(items));
