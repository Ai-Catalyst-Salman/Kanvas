/**
 * Batch 33: the Kanvas activity / audit log behind the admin dashboard (/admin, /api/admin/logs). Server-only.
 *
 * Who did what, when: logins, team uploads, team folders and designs, deletes, cloud AI runs, share emails and
 * blocked attempts, as small structured events with a plain-English `summary` for non-technical admins.
 *
 * Storage: no database. Everything lives in `Kanvas/_kanvas_system/` in the team library (the Shared Drive, or the
 * KANVAS_TEAM_DRIVE_LOCAL_DIR test store), a `system` folder hidden from every listing and refused (403) by every
 * /api/team-drive route. Batch 37 layout:
 *   _kanvas_audit_log.json                    the newest AUDIT_ACTIVE_MAX (5,000) events
 *   _kanvas_audit_log_part_<ts>_<id>.json     journal: one immutable file per flush
 *   _kanvas_audit_log_archive_YYYY-MM.json    older events (immutable segments; a month may have several)
 *
 * Why a journal: Drive has no compare-and-swap, so serverless instances that read-modify-write ONE file overwrite
 * each other. A flush first creates its own part (a create can't overwrite anything), then merges every part it
 * lists into the main log. Nothing is ever lost to a race:
 * - a pass lists the folder BEFORE it reads the main log, and merges every listed part the log doesn't name yet;
 * - a part is trashed only once a later pass finds it named in the stored log AND it is PART_GRACE_MS old, far
 *   longer than any pass runs. So a slower instance that overwrites the log still had that part in its own listing.
 *
 * Never destructive: a failed or unparsable read of the main log aborts the write (never "assume empty"); it is
 * created only after a successful listing shows none. Same-named duplicates (concurrent first writes, or a folder
 * made by another OAuth client) are merged into the oldest file and left in place.
 *
 * Never blocking: `recordAuditEvent()` is synchronous, never throws and never awaits storage. Events are queued in
 * process memory (shared across route bundles through globalThis) and flushed with `after()` from next/server, which
 * keeps the serverless invocation alive until the write has finished; one flush at a time, 3 attempts with backoff.
 *
 * Never sensitive: only whitelisted scalar fields are stored. Free text is trimmed, stripped of control characters
 * and scrubbed of anything token-like (Bearer values, Google access / refresh tokens, data: URLs, long base64).
 */
import { after } from "next/server";
import { randomUUID } from "node:crypto";
import { AUDIT_FILE_NAME, SYSTEM_FOLDER_NAME, TeamDriveError, TeamDriveService, oldest, teamDriveService, type Env, type TeamItem } from "./teamDrive";

/** In-memory events kept per process (the unsaved queue, and the whole log when no team library is configured). */
export const AUDIT_MAX = 2000;
/** Batch 37: events in the main log; past it the oldest move to archives, down to AUDIT_TRIM_TO (one archive per ~500 events). */
export const AUDIT_ACTIVE_MAX = 5000;
export const AUDIT_TRIM_TO = 4500;
export const AUDIT_FILE_MAX_BYTES = 12 * 1024 * 1024;
/** One whole flush (3 attempts). It runs after the response, so it may take its time. */
export const AUDIT_FLUSH_TIMEOUT_MS = 45_000;
/** What an admin's page load waits for, per step. */
export const AUDIT_READ_TIMEOUT_MS = 9000;
export const PART_PREFIX = "_kanvas_audit_log_part_";
export const ARCHIVE_PREFIX = "_kanvas_audit_log_archive_";
export const PART_GRACE_MS = 10 * 60_000;
const ATTEMPTS = 3;
export const AUDIT_CATEGORIES = ["auth", "upload", "folder", "design", "ai", "share", "security"] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];
export const AUDIT_STATUSES = ["ok", "blocked", "error"] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];
export const AUDIT_ACTIONS = [
  "login",
  "logout",
  "upload_image",
  "upload_file",
  "import_pdf",
  "create_folder",
  "save_design",
  "open_design",
  "delete_item",
  "ai_grab_text",
  "ai_bg_generate",
  "ai_remove_bg",
  "ai_inpaint",
  "ai_upscale",
  "ai_grab_cutout",
  "share_email",
  "design_created",
  "design_saved",
  "design_exported",
  "pdf_imported",
  "blocked_access",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditMeta = Record<string, string | number | boolean>;

export interface AuditEvent {
  id: string;
  ts: string;
  actorEmail: string;
  actorName: string;
  category: AuditCategory;
  action: AuditAction;
  summary: string;
  targetName?: string;
  targetId?: string;
  status: AuditStatus;
  meta?: AuditMeta;
}

export type AuditInput = Omit<AuditEvent, "id" | "ts" | "status"> & { status?: AuditStatus; ts?: string };

/** The only meta keys ever kept (tiny scalars). */
export const AUDIT_META_KEYS = ["engine", "provider", "sizeKb", "format", "width", "height", "recipients", "role", "code", "kind"] as const;

// ---------------------------------------------------------------- scrubbing

const SECRET_PATTERNS: RegExp[] = [
  /data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=_-]*/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bya29\.[A-Za-z0-9._-]+/g,
  /\b1\/\/[A-Za-z0-9._-]{10,}/g,
  /\b(?:refresh_token|access_token|client_secret|api[_-]?key|password|authorization|cookie|token|secret)\b\s*[:=]\s*\S+/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
];
/** A long base64 / token-looking run (mixed case and digits): never a readable file or design name. */
const TOKENISH = /[A-Za-z0-9+/_-]{40,}={0,2}/g;
const looksRandom = (m: string) => /[a-z]/.test(m) && /[A-Z]/.test(m) && /[0-9]/.test(m);

/** Plain, short, single-line text with nothing token-like left in it. */
export function scrubText(v: unknown, max: number): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  let s = String(v).normalize("NFC").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ");
  for (const re of SECRET_PATTERNS) s = s.replace(re, "[hidden]");
  s = s.replace(TOKENISH, (m) => (looksRandom(m) ? "[hidden]" : m));
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function cleanMeta(meta: unknown): AuditMeta | undefined {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return undefined;
  const out: AuditMeta = {};
  for (const k of AUDIT_META_KEYS) {
    const v = (meta as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.round(v * 100) / 100;
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string" && v.trim()) out[k] = scrubText(v, 40);
  }
  return Object.keys(out).length ? out : undefined;
}

const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const TAG_RE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * A clean event, or null when the input isn't one (unknown category / action, no actor). `stored`: an event read
 * back from the log keeps a category / action this version doesn't know, so an older deployment never drops it.
 */
export function normalizeAuditEvent(input: Partial<AuditEvent> | AuditInput, now = Date.now(), stored = false): AuditEvent | null {
  const email = typeof input.actorEmail === "string" ? input.actorEmail.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) return null;
  const known = (list: readonly string[], v: unknown) => list.includes(v as string) || (stored && typeof v === "string" && TAG_RE.test(v));
  if (!known(AUDIT_CATEGORIES, input.category) || !known(AUDIT_ACTIONS, input.action)) return null;
  const tsMs = typeof input.ts === "string" ? Date.parse(input.ts) : NaN;
  const summary = scrubText(input.summary, 160);
  if (!summary) return null;
  const targetName = scrubText(input.targetName, 100);
  const targetId = typeof input.targetId === "string" && ID_RE.test(input.targetId) ? input.targetId : "";
  const meta = cleanMeta(input.meta);
  const id = typeof (input as Partial<AuditEvent>).id === "string" && /^[a-f0-9]{8,32}$/.test((input as Partial<AuditEvent>).id!) ? (input as Partial<AuditEvent>).id! : randomUUID().replace(/-/g, "");
  return {
    id,
    ts: new Date(Number.isFinite(tsMs) ? tsMs : now).toISOString(),
    actorEmail: email,
    actorName: scrubText(input.actorName, 60) || email.split("@")[0],
    category: input.category as AuditCategory,
    action: input.action as AuditAction,
    summary,
    ...(targetName ? { targetName } : {}),
    ...(targetId ? { targetId } : {}),
    status: (AUDIT_STATUSES as readonly string[]).includes(input.status as string) ? (input.status as AuditStatus) : "ok",
    ...(meta ? { meta } : {}),
  };
}

// ---------------------------------------------------------------- process-wide state (shared by every route bundle)

interface AuditState {
  ring: AuditEvent[];
  pending: AuditEvent[];
  chain: Promise<void>;
  timer: ReturnType<typeof setTimeout> | null;
  /** Tests (and only tests) pin the store; undefined = the configured team library. */
  storeOverride?: TeamDriveService | null;
  /** Bare code of this process's last failed flush; null once one has succeeded. */
  lastErrorCode: string | null;
  /** Archives never change, so their parsed events may be kept (by file id). Nothing else read from storage is. */
  archives: Map<string, AuditEvent[]>;
}

const KEY = Symbol.for("kanvas.audit.v2");
const blank = (): AuditState => ({ ring: [], pending: [], chain: Promise.resolve(), timer: null, lastErrorCode: null, archives: new Map() });
function state(): AuditState {
  const g = globalThis as unknown as Record<symbol, AuditState | undefined>;
  return (g[KEY] ??= blank());
}

/** Test hook: pin the storage service (null = memory only) and clear the in-memory state (a brand-new instance). */
export function configureAuditForTests(o: { store?: TeamDriveService | null; reset?: boolean }) {
  const s = state();
  if (o.reset) {
    if (s.timer) clearTimeout(s.timer);
    Object.assign(s, blank());
  }
  if ("store" in o) s.storeOverride = o.store;
}

function auditStore(env: Env = process.env): TeamDriveService | null {
  const s = state();
  if (s.storeOverride !== undefined) return s.storeOverride;
  try {
    return teamDriveService(env);
  } catch {
    return null;
  }
}

/** "drive" (Universal Kanvas Shared Drive), "local" (test dir) or "memory" (nothing configured: this process only). */
export function auditStorageMode(env: Env = process.env): "drive" | "local" | "memory" {
  const svc = auditStore(env);
  return !svc ? "memory" : svc.driver.kind === "local" ? "local" : "drive";
}

const pushCapped = (arr: AuditEvent[], items: AuditEvent[]) => {
  arr.push(...items);
  if (arr.length > AUDIT_MAX) arr.splice(0, arr.length - AUDIT_MAX);
};

// ---------------------------------------------------------------- storage (via the team-drive driver)

const SYSTEM_PROPS = { kind: "system" as const, creatorEmail: "system@kahanievents.in", creatorName: "Kanvas" };
const FOLDER_MIME = "application/vnd.google-apps.folder";

/** A stored file that isn't a Kanvas audit log (truncated, edited by hand…): never treated as an empty one. */
class AuditCorruptError extends Error {}

/** A bare, safe code for an admin: never a message, id, token or stack. */
export function auditErrorCode(e: unknown): string {
  if (e instanceof AuditCorruptError) return "AUDIT_LOG_CORRUPT";
  if (e instanceof TeamDriveError) return e.upstream ? `DRIVE_HTTP_${e.upstream}` : e.code;
  return e instanceof Error && e.message === "timeout" ? "TIMEOUT" : "STORAGE_ERROR";
}

/** Worth another attempt: 403 (rate limits), 404 (trashed / moved meanwhile), 409, 429, 5xx, network errors. */
function retryable(e: unknown): boolean {
  if (e instanceof AuditCorruptError) return false;
  if (e instanceof TeamDriveError) return e.upstream ? [403, 404, 408, 409, 429].includes(e.upstream) || e.upstream >= 500 : e.code !== "OAUTH_REFRESH_FAILED" && e.code !== "TEAM_DRIVE_NOT_CONFIGURED";
  return true;
}

async function withRetry<T>(run: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (i >= ATTEMPTS || !retryable(e)) throw e;
      await new Promise((r) => setTimeout(r, 200 * 2 ** i * (0.5 + Math.random())));
    }
  }
}

/** Map with at most 6 requests at a time (Drive's per-user rate limit). */
async function pooled<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

/**
 * Every `_kanvas_system` folder right under the root, oldest first. By NAME, not by appProperties: those are private
 * to the OAuth client that wrote them, so another client sees the folder without its `system` mark.
 */
async function systemFolders(svc: TeamDriveService): Promise<TeamItem[]> {
  const d = svc.driver;
  const root = await d.rootId();
  const named = d.findChildren ? await d.findChildren(root, SYSTEM_FOLDER_NAME) : (await d.list(root)).filter((i) => i.name === SYSTEM_FOLDER_NAME);
  return named.filter((i) => i.mimeType === FOLDER_MIME).sort(byAge);
}
const byAge = (a: TeamItem, b: TeamItem) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id);

/**
 * On-disk format v2 (compact, so 2,000 events stay well under 500 KB): one actor table plus one array row per
 * event: [id, epochMs, actorIndex, category, action, summary, targetName, targetId, status, meta | 0].
 * v1 (`{ events: AuditEvent[] }`) is still read.
 */
type Row = [string, number, number, string, string, string, string, string, string, AuditMeta | 0];

function rowsToEvents(j: { actors?: unknown; rows?: unknown }): unknown[] {
  const actors = Array.isArray(j.actors) ? (j.actors as unknown[]) : [];
  if (!Array.isArray(j.rows)) return [];
  return (j.rows as unknown[]).map((r) => {
    if (!Array.isArray(r)) return null;
    const [id, t, a, category, action, summary, targetName, targetId, status, meta] = r as Row;
    const who = Array.isArray(actors[a]) ? (actors[a] as unknown[]) : [];
    return { id, ts: typeof t === "number" ? new Date(t).toISOString() : "", actorEmail: who[0], actorName: who[1], category, action, summary, targetName, targetId, status, meta: meta || undefined };
  });
}

interface StoredLog {
  events: AuditEvent[];
  /** `fileKey`s of the parts / duplicates whose events this log already holds. */
  merged: string[];
  /** Events moved to archives so far. */
  archived: number;
}

/** Strict: anything that isn't an audit log throws AuditCorruptError. */
function parseLog(bytes: Uint8Array): StoredLog {
  let j: { events?: unknown; rows?: unknown; merged?: unknown; archived?: unknown } | null;
  try {
    j = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AuditCorruptError();
  }
  const list = Array.isArray(j?.rows) ? rowsToEvents(j) : Array.isArray(j?.events) ? j.events : Array.isArray(j) ? (j as unknown[]) : null;
  if (!list) throw new AuditCorruptError();
  const events: AuditEvent[] = [];
  for (const e of list) {
    const n = e && typeof e === "object" ? normalizeAuditEvent(e as Partial<AuditEvent>, undefined, true) : null;
    if (n) events.push(n);
  }
  return { events, merged: Array.isArray(j?.merged) ? j.merged.filter((x): x is string => typeof x === "string") : [], archived: typeof j?.archived === "number" && j.archived > 0 ? Math.floor(j.archived) : 0 };
}

/** Identifies one version of a stored file (a duplicate written to again is merged again). */
const fileKey = (f: TeamItem) => `${f.id}@${f.modifiedTime}`;

interface AuditView {
  home: TeamItem | null;
  main: TeamItem | null;
  /** The main log as stored (empty only when a successful listing shows no such file). */
  base: StoredLog;
  /** Main log + every part / duplicate it doesn't hold yet. */
  events: AuditEvent[];
  /** Parts and duplicates read just now because the main log doesn't name them. */
  fresh: number;
  sources: TeamItem[];
  parts: TeamItem[];
  archives: TeamItem[];
  duplicates: number;
  /** The main log can't be parsed: readable parts are still shown, but it must never be overwritten. */
  corrupt: boolean;
  /** A part / duplicate that can't be parsed (left alone, reported). */
  damaged: boolean;
  lastPersistedAt: string | null;
}

/**
 * Everything stored, read fresh. Any failed request throws: the caller must never mistake it for an empty log. The
 * listing comes before the main log is read (see the journal rules above). `own`: the part this flush just wrote.
 */
async function readView(svc: TeamDriveService, own?: { part: TeamItem; events: AuditEvent[] }): Promise<AuditView> {
  const d = svc.driver;
  const folders = await systemFolders(svc);
  const files = (await pooled(folders, (f) => d.list(f.id))).flat();
  if (own && !files.some((f) => f.id === own.part.id)) files.push(own.part);
  const mains = files.filter((f) => f.name === AUDIT_FILE_NAME).sort(byAge);
  const main = mains[0] ?? null;
  const parts = files.filter((f) => f.name.startsWith(PART_PREFIX)).sort(byAge);
  const archives = files.filter((f) => f.name.startsWith(ARCHIVE_PREFIX)).sort(byAge);
  let base: StoredLog = { events: [], merged: [], archived: 0 };
  let corrupt = false;
  if (main) {
    const { bytes } = await d.read(main.id, AUDIT_FILE_MAX_BYTES);
    try {
      base = parseLog(bytes);
    } catch {
      corrupt = true;
    }
  }
  const held = new Set(base.merged);
  const unread = [...mains.slice(1), ...parts].filter((f) => !held.has(fileKey(f)));
  let damaged = false;
  const sources: TeamItem[] = [...mains.slice(1), ...parts].filter((f) => held.has(fileKey(f)));
  const extra = await pooled(unread, async (f) => {
    if (own && f.id === own.part.id) return sources.push(f), own.events;
    const { bytes } = await d.read(f.id, AUDIT_FILE_MAX_BYTES);
    try {
      const { events } = parseLog(bytes);
      sources.push(f);
      return events;
    } catch {
      damaged = true;
      return [];
    }
  });
  const times = [...mains, ...parts].map((f) => f.modifiedTime || f.createdTime).filter(Boolean).sort();
  return {
    home: folders[0] ?? null,
    main,
    base,
    events: unionEvents(base.events, ...extra),
    fresh: unread.length,
    sources,
    parts,
    archives,
    duplicates: Math.max(0, mains.length - 1) + Math.max(0, folders.length - 1),
    corrupt,
    damaged,
    lastPersistedAt: times[times.length - 1] ?? null,
  };
}

/** Dedupe by id, oldest → newest. Never drops an event. */
function unionEvents(...lists: AuditEvent[][]): AuditEvent[] {
  const byId = new Map<string, AuditEvent>();
  for (const l of lists) for (const e of l) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}

/** Merge (dedupe by id), oldest → newest, the latest AUDIT_MAX kept (the in-memory cap). */
export function mergeEvents(...lists: AuditEvent[][]): AuditEvent[] {
  return unionEvents(...lists).slice(-AUDIT_MAX);
}

export function serializeLog(events: AuditEvent[], extra: { merged?: string[]; archived?: number } = {}): Uint8Array {
  const actors: [string, string][] = [];
  const index = new Map<string, number>();
  const rows: Row[] = events.map((e) => {
    const k = `${e.actorEmail}\n${e.actorName}`;
    let a = index.get(k);
    if (a === undefined) {
      a = actors.push([e.actorEmail, e.actorName]) - 1;
      index.set(k, a);
    }
    return [e.id, Date.parse(e.ts), a, e.category, e.action, e.summary, e.targetName ?? "", e.targetId ?? "", e.status, e.meta ?? 0];
  });
  return new TextEncoder().encode(JSON.stringify({ version: 2, actors, rows, ...(extra.merged?.length ? { merged: extra.merged } : {}), ...(extra.archived ? { archived: extra.archived } : {}) }));
}

/** Read a stored log (v1 or v2). */
export const parseStoredLog = (bytes: Uint8Array) => parseLog(bytes).events;

/** What one flush has already made durable, so a retry doesn't repeat it. */
interface FlushProgress {
  part: TeamItem | null;
  archived: Set<string>;
}

async function persistPass(svc: TeamDriveService, batch: AuditEvent[], done: FlushProgress): Promise<void> {
  const d = svc.driver;
  if (batch.length && !done.part) {
    let home = oldest(await systemFolders(svc));
    home ??= await d.createFolder(await d.rootId(), SYSTEM_FOLDER_NAME, SYSTEM_PROPS);
    done.part = await d.createFile(home.id, `${PART_PREFIX}${Date.now()}_${batch[0].id.slice(0, 12)}.json`, "application/json", serializeLog(batch), SYSTEM_PROPS);
  }
  // From here on the batch is durable; the rest folds it into the main log.
  const v = await readView(svc, done.part ? { part: done.part, events: batch } : undefined);
  if (v.corrupt) throw new AuditCorruptError(); // abort: never overwrite a log that couldn't be read
  if (v.fresh > 0) {
    let keep = v.events;
    let archived = v.base.archived;
    if (keep.length > AUDIT_ACTIVE_MAX) {
      // Older events become new, immutable archive files BEFORE they leave the main log.
      const old = keep.slice(0, keep.length - AUDIT_TRIM_TO);
      const months = new Map<string, AuditEvent[]>();
      for (const e of old) if (!done.archived.has(e.id)) months.set(e.ts.slice(0, 7), [...(months.get(e.ts.slice(0, 7)) ?? []), e]);
      for (const [month, list] of months) {
        await d.createFile((v.home ?? v.main!).id, `${ARCHIVE_PREFIX}${month}.json`, "application/json", serializeLog(list), SYSTEM_PROPS);
        for (const e of list) done.archived.add(e.id);
      }
      archived += old.length;
      keep = keep.slice(-AUDIT_TRIM_TO);
    }
    const bytes = serializeLog(keep, { merged: v.sources.map(fileKey), archived });
    if (v.main) await d.updateFile(v.main.id, AUDIT_FILE_NAME, bytes);
    else if (v.home) await d.createFile(v.home.id, AUDIT_FILE_NAME, "application/json", bytes, SYSTEM_PROPS);
  }
  // Journal parts the STORED log already named when this pass read it, and old enough that no running pass misses them.
  const held = new Set(v.base.merged);
  const spent = v.parts.filter((p) => held.has(fileKey(p)) && Date.now() - Date.parse(p.createdTime) > PART_GRACE_MS).slice(0, 20);
  await pooled(spent, (p) => d.remove(p.id).catch(() => undefined));
}

/** Store a batch of events durably (exported for tests: each call may stand for its own serverless instance). */
export async function persistAuditBatch(svc: TeamDriveService, batch: AuditEvent[], done: FlushProgress = { part: null, archived: new Set() }): Promise<void> {
  await withRetry(() => persistPass(svc, batch, done));
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });

async function flushOnce(): Promise<void> {
  const s = state();
  if (!s.pending.length && !s.lastErrorCode) return;
  const svc = auditStore();
  if (!svc) {
    s.pending = []; // memory-only: the ring already has them
    return;
  }
  const batch = s.pending.splice(0);
  const done: FlushProgress = { part: null, archived: new Set() };
  try {
    await withTimeout(persistAuditBatch(svc, batch, done), AUDIT_FLUSH_TIMEOUT_MS);
    s.lastErrorCode = null;
  } catch (e) {
    s.lastErrorCode = auditErrorCode(e);
    console.warn(`[kanvas-audit] activity log write failed: ${s.lastErrorCode} (${batch.length} event(s) ${done.part ? "kept in the journal" : "queued for retry"})`);
    if (!done.part) pushFront(s.pending, batch); // not stored anywhere yet: retried with the next flush
  }
}

const pushFront = (arr: AuditEvent[], items: AuditEvent[]) => {
  arr.unshift(...items);
  if (arr.length > AUDIT_MAX) arr.splice(0, arr.length - AUDIT_MAX);
};

/** Queue one serialized flush; resolves when it has run (never rejects). */
export function flushAuditLog(): Promise<void> {
  const s = state();
  s.chain = s.chain.then(flushOnce).catch(() => undefined);
  return s.chain;
}

function scheduleFlush() {
  try {
    after(() => flushAuditLog()); // inside a request: runs once the response has gone (Vercel waits for it)
    return;
  } catch {
    /* outside a request scope (tests, scripts) */
  }
  const s = state();
  if (s.timer) return;
  s.timer = setTimeout(() => {
    s.timer = null;
    void flushAuditLog();
  }, 150);
  (s.timer as { unref?: () => void }).unref?.();
}

/**
 * Record one event. Synchronous, never throws, never waits for storage: call it after the user's action has
 * succeeded (or been refused) and return the response as usual.
 */
export function recordAuditEvent(input: AuditInput): void {
  try {
    const e = normalizeAuditEvent(input);
    if (!e) return;
    const s = state();
    pushCapped(s.ring, [e]);
    pushCapped(s.pending, [e]);
    scheduleFlush();
  } catch {
    /* auditing must never break the request it describes */
  }
}

/** True when this actor's last login / sign-out in this process is a `login` within `withinMs` (token renewals aren't new logins). */
export function recentlyLoggedIn(email: string, withinMs = 30 * 60_000, now = Date.now()): boolean {
  const e = email.trim().toLowerCase();
  const last = state().ring.findLast((x) => x.actorEmail === e && (x.action === "login" || x.action === "logout"));
  return last?.action === "login" && now - Date.parse(last.ts) < withinMs;
}

/** Secret-free persistence health for the admin page. */
export interface AuditStorageHealth {
  mode: "drive" | "local" | "degraded";
  /** Events in storage (main log + unmerged parts + archives); null when it couldn't be read. */
  totalStored: number | null;
  lastPersistedAt: string | null;
  duplicateFilesMerged: number;
  lastErrorCode: string | null;
}

/**
 * Every event, read fresh from storage on every call (archives, which never change, are parsed once per process and
 * only read when `since` reaches back to them). When storage can't be read, the answer is this process's own events
 * with `mode: "degraded"` and a code: never a silent partial list.
 */
export async function loadAuditSnapshot(env: Env = process.env, since = -Infinity): Promise<{ events: AuditEvent[]; health: AuditStorageHealth }> {
  const s = state();
  const svc = auditStore(env);
  if (!svc) return { events: mergeEvents(s.ring), health: { mode: "degraded", totalStored: 0, lastPersistedAt: null, duplicateFilesMerged: 0, lastErrorCode: "NOT_CONFIGURED" } };
  await withTimeout(flushAuditLog(), AUDIT_READ_TIMEOUT_MS).catch(() => undefined);
  try {
    const { v, old } = await withTimeout(
      withRetry(async () => {
        const v = await readView(svc);
        const from = v.events.length ? Date.parse(v.events[0].ts) : Infinity;
        const old = since < from ? await pooled(v.archives, (f) => readArchive(svc, f)) : null;
        return { v, old };
      }),
      AUDIT_READ_TIMEOUT_MS,
    );
    const stored = unionEvents(...(old ?? []).map((x) => x ?? []), v.events);
    const code = v.corrupt ? "AUDIT_LOG_CORRUPT" : v.damaged || old?.includes(null) ? "AUDIT_PART_CORRUPT" : (s.lastErrorCode ?? (s.pending.length ? "WRITE_PENDING" : null));
    return {
      events: unionEvents(stored, s.pending),
      health: { mode: code ? "degraded" : svc.driver.kind === "local" ? "local" : "drive", totalStored: old ? stored.length : stored.length + v.base.archived, lastPersistedAt: v.lastPersistedAt, duplicateFilesMerged: v.duplicates, lastErrorCode: code },
    };
  } catch (e) {
    return { events: mergeEvents(s.ring), health: { mode: "degraded", totalStored: null, lastPersistedAt: null, duplicateFilesMerged: 0, lastErrorCode: auditErrorCode(e) } };
  }
}

/** An archive's events; null when it can't be parsed (reported, never hides the rest). */
async function readArchive(svc: TeamDriveService, f: TeamItem): Promise<AuditEvent[] | null> {
  const cache = state().archives;
  const key = fileKey(f);
  const hit = cache.get(key);
  if (hit) return hit;
  const { bytes } = await svc.driver.read(f.id, AUDIT_FILE_MAX_BYTES);
  try {
    const { events } = parseLog(bytes);
    cache.set(key, events);
    return events;
  } catch {
    return null;
  }
}

/** Every known event (see loadAuditSnapshot). */
export async function loadAuditEvents(env: Env = process.env): Promise<AuditEvent[]> {
  return (await loadAuditSnapshot(env)).events;
}

// ---------------------------------------------------------------- queries

export type AuditRange = "today" | "7d" | "30d" | "all";
export const AUDIT_RANGES: AuditRange[] = ["today", "7d", "30d", "all"];
/** Dashboard filter groups → categories. */
export const CATEGORY_GROUPS: Record<string, AuditCategory[] | "delete"> = {
  all: [...AUDIT_CATEGORIES],
  uploads: ["upload"],
  designs: ["folder", "design"],
  ai: ["ai"],
  access: ["auth", "share"],
  deletes: "delete",
  security: ["security"],
};

export interface AuditFilters {
  search?: string;
  actorEmail?: string;
  category?: string;
  status?: string;
  range?: string;
  limit?: number;
}

export interface AuditStats {
  activeUsersToday: number;
  actionsToday: number;
  uploadsTotal: number;
  foldersAndDesignsTotal: number;
  aiRunsTotal: number;
  deletesTotal: number;
}

export interface AuditPerson {
  email: string;
  name: string;
  count: number;
  lastActiveTs: string;
}

const IST_OFFSET_MS = 330 * 60_000; // Asia/Kolkata, no DST

/** Midnight (India time) of the day `now` falls in, as epoch ms. */
export function startOfIstDay(now: number): number {
  const day = 86_400_000;
  return Math.floor((now + IST_OFFSET_MS) / day) * day - IST_OFFSET_MS;
}

export function rangeStart(range: AuditRange, now: number): number {
  if (range === "today") return startOfIstDay(now);
  // Batch 37: whole India-time days, so the first day isn't cut off at the current time of day.
  if (range === "7d") return startOfIstDay(now - 7 * 86_400_000);
  if (range === "30d") return startOfIstDay(now - 30 * 86_400_000);
  return -Infinity;
}

const isDelete = (e: AuditEvent) => e.action === "delete_item";

export function matchesGroup(e: AuditEvent, group: string): boolean {
  const g = CATEGORY_GROUPS[group] ?? CATEGORY_GROUPS.all;
  return g === "delete" ? isDelete(e) : g.includes(e.category);
}

export function queryAuditEvents(all: AuditEvent[], f: AuditFilters, now = Date.now()) {
  const range: AuditRange = (AUDIT_RANGES as string[]).includes(f.range ?? "") ? (f.range as AuditRange) : "all";
  const from = rangeStart(range, now);
  const limit = Math.min(500, Math.max(1, Math.floor(Number(f.limit) || 100)));
  const search = scrubText(f.search ?? "", 80).toLowerCase();
  const actor = (f.actorEmail ?? "").trim().toLowerCase();
  const group = f.category && f.category in CATEGORY_GROUPS ? f.category : "all";
  const status = (AUDIT_STATUSES as readonly string[]).includes(f.status ?? "") ? f.status : null;

  const inRange = all.filter((e) => Date.parse(e.ts) >= from);
  const filtered = inRange
    .filter((e) => !actor || e.actorEmail === actor)
    .filter((e) => matchesGroup(e, group))
    .filter((e) => !status || e.status === status)
    .filter((e) => !search || `${e.actorName} ${e.actorEmail} ${e.summary} ${e.targetName ?? ""}`.toLowerCase().includes(search));
  const newestFirst = filtered.slice().sort((a, b) => b.ts.localeCompare(a.ts) || b.id.localeCompare(a.id));

  const today = startOfIstDay(now);
  const todays = all.filter((e) => Date.parse(e.ts) >= today);
  const ok = all.filter((e) => e.status === "ok");
  const stats: AuditStats = {
    activeUsersToday: new Set(todays.map((e) => e.actorEmail)).size,
    actionsToday: todays.length,
    uploadsTotal: ok.filter((e) => e.action === "upload_image").length,
    foldersAndDesignsTotal: ok.filter((e) => e.action === "create_folder" || e.action === "save_design").length,
    aiRunsTotal: all.filter((e) => e.category === "ai").length,
    deletesTotal: ok.filter(isDelete).length,
  };

  const people = new Map<string, AuditPerson>();
  for (const e of inRange) {
    const p = people.get(e.actorEmail) ?? { email: e.actorEmail, name: e.actorName, count: 0, lastActiveTs: e.ts };
    p.count++;
    if (e.ts >= p.lastActiveTs) {
      p.lastActiveTs = e.ts;
      p.name = e.actorName || p.name;
    }
    people.set(e.actorEmail, p);
  }

  return {
    range,
    total: newestFirst.length,
    events: newestFirst.slice(0, limit),
    allMatching: newestFirst,
    stats,
    people: [...people.values()].sort((a, b) => b.lastActiveTs.localeCompare(a.lastActiveTs)),
  };
}

/** Load + filter in one call (the admin route). */
export async function queryAuditLogs(f: AuditFilters, env: Env = process.env, now = Date.now()) {
  const range = (AUDIT_RANGES as string[]).includes(f.range ?? "") ? (f.range as AuditRange) : "all";
  const { events, health } = await loadAuditSnapshot(env, rangeStart(range, now));
  return { ...queryAuditEvents(events, f, now), storageHealth: health };
}

// ---------------------------------------------------------------- CSV (formula-injection safe)

/** One CSV cell: a leading = + - @ TAB or CR is neutralized with a leading ', quotes doubled, always quoted. */
export function csvCell(v: unknown): string {
  let s = v === undefined || v === null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** "30 Dec 2026, 2:45 pm" in India time. */
export function istTime(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}

const STATUS_WORD: Record<AuditStatus, string> = { ok: "Done", blocked: "Blocked", error: "Error" };

export function formatAuditCsv(events: AuditEvent[]): string {
  const rows = [["Time (IST)", "Time (UTC)", "Person", "Email", "Category", "Action", "What happened", "Item", "Status"]];
  for (const e of events) rows.push([istTime(e.ts), e.ts, e.actorName, e.actorEmail, e.category, e.action, e.summary, e.targetName ?? "", STATUS_WORD[e.status]]);
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
