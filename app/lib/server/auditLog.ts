/**
 * Batch 33: the Kanvas activity / audit log behind the admin dashboard (/admin, /api/admin/logs). Server-only.
 *
 * Who did what, when: logins, team uploads, team folders and designs, deletes, cloud AI runs, share emails and
 * blocked attempts, as small structured events with a plain-English `summary` for non-technical admins.
 *
 * Storage: no database. The latest AUDIT_MAX (2,000) events live in ONE JSON file inside the same team library
 * the team-drive routes use (`Kanvas/_kanvas_system/_kanvas_audit_log.json` on the Shared Drive, or the same item
 * in the KANVAS_TEAM_DRIVE_LOCAL_DIR test store). That folder is a `system` item: hidden from every listing and
 * refused (403) by every /api/team-drive route. Without a configured library the events stay in a capped
 * in-memory ring (per server process) and the dashboard says so.
 *
 * Never blocking: `recordAuditEvent()` is synchronous, never throws and never awaits storage. Events are queued in
 * process memory (shared across route bundles through globalThis) and flushed after the response (`after()` from
 * next/server inside a request, a short timer elsewhere), one flush at a time, each bounded by a timeout. A failed
 * flush keeps its events queued for the next one; a user's upload, save, share or AI edit never waits on it.
 *
 * Never sensitive: only whitelisted scalar fields are stored. Free text is trimmed, stripped of control characters
 * and scrubbed of anything token-like (Bearer values, Google access / refresh tokens, data: URLs, long base64).
 */
import { after } from "next/server";
import { randomBytes } from "node:crypto";
import { AUDIT_FILE_NAME, SYSTEM_FOLDER_NAME, TeamDriveService, oldest, teamDriveService, type Env, type TeamItem } from "./teamDrive";

export const AUDIT_MAX = 2000;
export const AUDIT_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const AUDIT_FLUSH_TIMEOUT_MS = 8000;
export const AUDIT_CATEGORIES = ["auth", "upload", "folder", "design", "ai", "share", "security"] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];
export const AUDIT_STATUSES = ["ok", "blocked", "error"] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];
export const AUDIT_ACTIONS = [
  "login",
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

/** A clean event, or null when the input isn't one (unknown category / action, no actor). */
export function normalizeAuditEvent(input: Partial<AuditEvent> | AuditInput, now = Date.now()): AuditEvent | null {
  const email = typeof input.actorEmail === "string" ? input.actorEmail.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) return null;
  if (!(AUDIT_CATEGORIES as readonly string[]).includes(input.category as string)) return null;
  if (!(AUDIT_ACTIONS as readonly string[]).includes(input.action as string)) return null;
  const tsMs = typeof input.ts === "string" ? Date.parse(input.ts) : NaN;
  const summary = scrubText(input.summary, 160);
  if (!summary) return null;
  const targetName = scrubText(input.targetName, 100);
  const targetId = typeof input.targetId === "string" && ID_RE.test(input.targetId) ? input.targetId : "";
  const meta = cleanMeta(input.meta);
  const id = typeof (input as Partial<AuditEvent>).id === "string" && /^[a-f0-9]{8,32}$/.test((input as Partial<AuditEvent>).id!) ? (input as Partial<AuditEvent>).id! : randomBytes(8).toString("hex");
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
  locations: WeakMap<TeamDriveService, { folderId: string; fileId: string | null }>;
  /** Tests (and only tests) pin the store; undefined = the configured team library. */
  storeOverride?: TeamDriveService | null;
  lastFlushOk: boolean | null;
}

const KEY = Symbol.for("kanvas.audit.v1");
function state(): AuditState {
  const g = globalThis as unknown as Record<symbol, AuditState | undefined>;
  return (g[KEY] ??= { ring: [], pending: [], chain: Promise.resolve(), timer: null, locations: new WeakMap(), lastFlushOk: null });
}

/** Test hook: pin the storage service (null = memory only) and clear the in-memory state. */
export function configureAuditForTests(o: { store?: TeamDriveService | null; reset?: boolean }) {
  const s = state();
  if (o.reset) {
    s.ring = [];
    s.pending = [];
    s.chain = Promise.resolve();
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    s.lastFlushOk = null;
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

async function locate(svc: TeamDriveService): Promise<{ folderId: string; fileId: string | null }> {
  const s = state();
  const known = s.locations.get(svc);
  if (known) return known;
  const d = svc.driver;
  const root = await d.rootId();
  const sys = (items: TeamItem[], name: string) => oldest(items.filter((i) => i.name === name && i.kind === "system"));
  let folder = sys(await d.list(root), SYSTEM_FOLDER_NAME);
  if (!folder) {
    const made = await d.createFolder(root, SYSTEM_FOLDER_NAME, { kind: "system", creatorEmail: "system@kahanievents.in", creatorName: "Kanvas" });
    folder = sys(await d.list(root), SYSTEM_FOLDER_NAME) ?? made; // concurrent instances converge on the oldest
    if (folder.id !== made.id) await d.remove(made.id).catch(() => undefined);
  }
  const file = sys(await d.list(folder.id), AUDIT_FILE_NAME);
  const loc = { folderId: folder.id, fileId: file?.id ?? null };
  s.locations.set(svc, loc);
  return loc;
}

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

function parseLog(bytes: Uint8Array): AuditEvent[] {
  try {
    const j = JSON.parse(new TextDecoder().decode(bytes)) as { events?: unknown; rows?: unknown; actors?: unknown };
    const list = Array.isArray(j?.rows) ? rowsToEvents(j) : Array.isArray(j?.events) ? j.events : Array.isArray(j) ? (j as unknown[]) : [];
    const out: AuditEvent[] = [];
    for (const e of list) {
      const n = e && typeof e === "object" ? normalizeAuditEvent(e as Partial<AuditEvent>) : null;
      if (n) out.push(n);
    }
    return out;
  } catch {
    return [];
  }
}

async function readStored(svc: TeamDriveService): Promise<AuditEvent[]> {
  const loc = await locate(svc);
  if (!loc.fileId) return [];
  try {
    return parseLog((await svc.driver.read(loc.fileId, AUDIT_FILE_MAX_BYTES)).bytes);
  } catch {
    state().locations.delete(svc); // gone / moved: find it again next time
    return [];
  }
}

/** Merge (dedupe by id), oldest → newest, the latest AUDIT_MAX kept. */
export function mergeEvents(...lists: AuditEvent[][]): AuditEvent[] {
  const byId = new Map<string, AuditEvent>();
  for (const l of lists) for (const e of l) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id)).slice(-AUDIT_MAX);
}

export function serializeLog(events: AuditEvent[]): Uint8Array {
  const actors: [string, string][] = [];
  const index = new Map<string, number>();
  const rows: Row[] = events.slice(-AUDIT_MAX).map((e) => {
    const k = `${e.actorEmail}\n${e.actorName}`;
    let a = index.get(k);
    if (a === undefined) {
      a = actors.push([e.actorEmail, e.actorName]) - 1;
      index.set(k, a);
    }
    return [e.id, Date.parse(e.ts), a, e.category, e.action, e.summary, e.targetName ?? "", e.targetId ?? "", e.status, e.meta ?? 0];
  });
  return new TextEncoder().encode(JSON.stringify({ version: 2, actors, rows }));
}

/** Read a stored log (v1 or v2). */
export const parseStoredLog = (bytes: Uint8Array) => parseLog(bytes);


async function persist(svc: TeamDriveService, batch: AuditEvent[]): Promise<void> {
  const loc = await locate(svc);
  const merged = mergeEvents(await readStored(svc), batch);
  const bytes = serializeLog(merged);
  if (loc.fileId) {
    await svc.driver.updateFile(loc.fileId, AUDIT_FILE_NAME, bytes);
  } else {
    const f = await svc.driver.createFile(loc.folderId, AUDIT_FILE_NAME, "application/json", bytes, { kind: "system", creatorEmail: "system@kahanievents.in", creatorName: "Kanvas" });
    loc.fileId = f.id;
  }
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
  if (!s.pending.length) return;
  const svc = auditStore();
  if (!svc) {
    s.pending = []; // memory-only: the ring already has them
    return;
  }
  const batch = s.pending.splice(0);
  try {
    await withTimeout(persist(svc, batch), AUDIT_FLUSH_TIMEOUT_MS);
    s.lastFlushOk = true;
  } catch {
    s.lastFlushOk = false;
    s.locations.delete(svc);
    s.pending.unshift(...batch); // retried with the next flush
    if (s.pending.length > AUDIT_MAX) s.pending.splice(0, s.pending.length - AUDIT_MAX);
  }
}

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

/** True when this actor already has a `login` event in this process within `withinMs` (token renewals aren't new logins). */
export function recentlyLoggedIn(email: string, withinMs = 30 * 60_000, now = Date.now()): boolean {
  const e = email.trim().toLowerCase();
  return state().ring.some((x) => x.action === "login" && x.actorEmail === e && now - Date.parse(x.ts) < withinMs);
}

/** Every known event: the stored log merged with this process's not-yet-flushed / memory events. */
export async function loadAuditEvents(env: Env = process.env): Promise<AuditEvent[]> {
  const s = state();
  const svc = auditStore(env);
  if (!svc) return mergeEvents(s.ring);
  await withTimeout(flushAuditLog(), AUDIT_FLUSH_TIMEOUT_MS).catch(() => undefined);
  let stored: AuditEvent[] = [];
  try {
    stored = await withTimeout(readStored(svc), AUDIT_FLUSH_TIMEOUT_MS);
  } catch {
    stored = [];
  }
  return mergeEvents(stored, s.ring);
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
  if (range === "7d") return now - 7 * 86_400_000;
  if (range === "30d") return now - 30 * 86_400_000;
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
  return queryAuditEvents(await loadAuditEvents(env), f, now);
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
