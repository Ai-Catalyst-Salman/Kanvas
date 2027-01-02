"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronDown,
  Download,
  FileText,
  FolderPlus,
  ImageUp,
  LogIn,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Activity,
  type LucideIcon,
} from "lucide-react";
import { aiToken } from "@/lib/image/aiToken";

/**
 * Batch 33: Kanvas Admin · Team Activity. Plain-English "who did what, when" for KANVAS_TEAM_ADMIN_EMAILS admins.
 * Everything comes from GET /api/admin/logs (admins only, enforced by the server); a non-admin gets 403 and sees
 * the "Admin Access Only" card with no data. The signed-in Google token goes only in an Authorization header to
 * this origin (the HttpOnly session cookie works too).
 */

type Category = "auth" | "upload" | "folder" | "design" | "ai" | "share" | "security";
type Status = "ok" | "blocked" | "error";

interface AuditEvent {
  id: string;
  ts: string;
  actorEmail: string;
  actorName: string;
  category: Category;
  action: string;
  summary: string;
  targetName?: string;
  targetId?: string;
  status: Status;
  meta?: Record<string, string | number | boolean>;
}

interface Person {
  email: string;
  name: string;
  count: number;
  lastActiveTs: string;
}

interface LogsAnswer {
  storageMode: "drive" | "local" | "memory";
  storageHealth: { mode: "drive" | "local" | "degraded"; totalStored: number | null; lastPersistedAt: string | null; duplicateFilesMerged: number; lastErrorCode: string | null };
  health: { teamDriveDriver: "oauth" | "service-account" | "local" | "none"; gemini: boolean; cloudflare: boolean; modal: boolean; ocrSpace: boolean };
  total: number;
  stats: { activeUsersToday: number; actionsToday: number; uploadsTotal: number; foldersAndDesignsTotal: number; aiRunsTotal: number; deletesTotal: number };
  people: Person[];
  events: AuditEvent[];
}

type Range = "today" | "7d" | "30d" | "all";
const RANGES: { id: Range; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "all", label: "All time" },
];
const GROUPS = [
  { id: "all", label: "All" },
  { id: "uploads", label: "Uploads" },
  { id: "designs", label: "Folders & Designs" },
  { id: "ai", label: "AI Tools" },
  { id: "access", label: "Shares & Logins" },
  { id: "deletes", label: "Deletes" },
  { id: "security", label: "Blocked" },
] as const;

const LOOK: Record<Category | "delete", { icon: LucideIcon; tint: string; word: string }> = {
  auth: { icon: LogIn, tint: "bg-sky-100 text-sky-700", word: "Login" },
  upload: { icon: ImageUp, tint: "bg-emerald-100 text-emerald-700", word: "Upload" },
  folder: { icon: FolderPlus, tint: "bg-amber-100 text-amber-700", word: "Folder" },
  design: { icon: FileText, tint: "bg-violet-100 text-violet-700", word: "Design" },
  ai: { icon: Sparkles, tint: "bg-fuchsia-100 text-fuchsia-700", word: "AI tool" },
  share: { icon: Send, tint: "bg-blue-100 text-blue-700", word: "Share" },
  security: { icon: ShieldAlert, tint: "bg-red-100 text-red-700", word: "Security" },
  delete: { icon: Trash2, tint: "bg-rose-100 text-rose-700", word: "Delete" },
};
const STATUS_PILL: Record<Status, [string, string]> = {
  ok: ["Done", "bg-emerald-50 text-emerald-700 ring-emerald-200"],
  blocked: ["Blocked", "bg-amber-50 text-amber-800 ring-amber-200"],
  error: ["Error", "bg-red-50 text-red-700 ring-red-200"],
};
const DRIVE_WORD: Record<LogsAnswer["health"]["teamDriveDriver"], string> = { oauth: "OAuth", "service-account": "Service Account", local: "Local test store", none: "Not connected" };

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const initial = (s: string) => (s.trim()[0] ?? "?").toUpperCase();

const IST = "Asia/Kolkata";
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(d);
const clock = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true }).format(d).toUpperCase();

/** "Today, 2:45 PM" / "Yesterday, 9:10 AM" / "28 Dec, 2:45 PM" (India time). */
export function friendlyTime(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const k = dayKey(d);
  if (k === dayKey(new Date(now))) return `Today, ${clock(d)}`;
  if (k === dayKey(new Date(now - 86_400_000))) return `Yesterday, ${clock(d)}`;
  return `${new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" }).format(d)}, ${clock(d)}`;
}

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 45) return "just now";
  const u = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (s < 3600) return u(Math.max(1, Math.round(s / 60)), "min");
  if (s < 86400) return u(Math.round(s / 3600), "hour");
  return u(Math.round(s / 86400), "day");
}

type Load = { state: "loading" } | { state: "ok"; data: LogsAnswer } | { state: "forbidden" } | { state: "signin" } | { state: "error"; message: string };

function authHeaders(): Record<string, string> {
  const t = aiToken();
  return t ? { authorization: `Bearer ${t}` } : {};
}

function queryString(f: { range: Range; group: string; actor: string; search: string }, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({ range: f.range, category: f.group, limit: "300", ...extra });
  if (f.actor) q.set("actor", f.actor);
  if (f.search.trim()) q.set("search", f.search.trim());
  return q.toString();
}

export default function AdminDashboard() {
  const [range, setRange] = useState<Range>("7d");
  const [group, setGroup] = useState<string>("all");
  const [actor, setActor] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [auto, setAuto] = useState(true);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [csvNote, setCsvNote] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seq = useRef(0);

  const filters = useMemo(() => ({ range, group, actor, search }), [range, group, actor, search]);

  const fetchLogs = useCallback(async () => {
    const my = ++seq.current;
    setRefreshing(true);
    try {

      const r = await fetch(`/api/admin/logs?${queryString(filters)}`, { headers: authHeaders(), credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20_000) });
      if (my !== seq.current) return;
      if (r.status === 403) {
        const j = (await r.json().catch(() => null)) as { code?: string } | null;
        setLoad(j?.code === "ADMIN_ONLY" || j?.code === "NOT_WORKSPACE" ? { state: "forbidden" } : { state: "error", message: "This page can only be opened from Kanvas itself." });
        return;
      }
      if (r.status === 401) return setLoad({ state: "signin" });
      if (r.status === 429) return setLoad((l) => (l.state === "ok" ? l : { state: "error", message: "Too many refreshes. Wait a minute and try again." }));
      const j = (await r.json().catch(() => null)) as LogsAnswer | null;
      if (!r.ok || !j) return setLoad({ state: "error", message: "Team activity couldn't be loaded. Try again." });
      setLoad({ state: "ok", data: j });
      setNow(Date.now());
    } catch {
      if (my === seq.current) setLoad((l) => (l.state === "ok" ? l : { state: "error", message: "Kanvas couldn't be reached. Check the connection and try again." }));
    } finally {
      if (my === seq.current) setRefreshing(false);
    }
  }, [filters]);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const t = setTimeout(() => void fetchLogs(), 0); // a callback, never a synchronous setState in the effect
    return () => clearTimeout(t);
  }, [fetchLogs]);


  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void fetchLogs();
    }, 60_000);
    return () => clearInterval(t);
  }, [auto, fetchLogs]);

  const downloadCsv = async () => {
    setCsvNote(null);
    try {
      const r = await fetch(`/api/admin/logs?${queryString(filters, { format: "csv" })}`, { headers: authHeaders(), credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kanvas-activity-logs.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setCsvNote(r.headers.get("x-kanvas-audit-storage") === "degraded" && data?.storageMode !== "memory" ? "CSV downloaded, but the saved log couldn't be fully read or written: it may be incomplete." : "CSV downloaded.");
    } catch {
      setCsvNote("The CSV couldn't be downloaded. Try again.");
    }
  };

  if (load.state === "forbidden" || load.state === "signin") {
    return (
      <main data-admin-gate="" className="flex h-dvh items-center justify-center overflow-y-auto bg-neutral-50 p-4 text-neutral-900">
        <section className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-sm">
          <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-violet-100 text-violet-700">
            <ShieldCheck size={24} />
          </span>
          <h1 className="text-lg font-semibold">{load.state === "forbidden" ? "Admin Access Only" : "Please sign in again"}</h1>
          <p className="mt-2 text-sm text-neutral-600">
            {load.state === "forbidden"
              ? "Team activity is visible to Kanvas admins only. If you need access, ask your Kanvas admin."
              : "Your session has ended. Go back to Kanvas and sign in with your @kahanievents.in account."}
          </p>
          <Link href="/" prefetch={false} className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700">
            <ArrowLeft size={16} /> Back to Kanvas
          </Link>
        </section>
      </main>
    );
  }

  const data = load.state === "ok" ? load.data : null;
  const h = data?.health;
  const st = data?.storageHealth;
  const health: { label: string; value: string; good: boolean; title?: string }[] = h
    ? [
        { label: "Universal Drive", value: DRIVE_WORD[h.teamDriveDriver], good: h.teamDriveDriver !== "none" },
        // Batch 37: whether the log itself is being stored (a configured Drive can still be failing).
        ...(st
          ? [
              {
                label: "Audit Log",
                value: st.mode === "degraded" ? `Degraded (${st.lastErrorCode ?? "UNKNOWN"})` : `${st.mode === "local" ? "Local" : "Drive"} Synced (${(st.totalStored ?? 0).toLocaleString("en-IN")} saved)`,
                good: st.mode !== "degraded",
                title: [st.lastPersistedAt && `Last saved ${friendlyTime(st.lastPersistedAt, now)} IST`, st.duplicateFilesMerged > 0 && `${st.duplicateFilesMerged} duplicate log file(s) merged`].filter(Boolean).join(" · ") || undefined,
              },
            ]
          : []),
        { label: "Gemini AI", value: h.gemini ? "Connected" : "Not set up", good: h.gemini },
        { label: "Cloudflare AI", value: h.cloudflare ? "Connected" : "Not set up", good: h.cloudflare },
        { label: "Modal GPU", value: h.modal ? "Connected" : "Not set up", good: h.modal },
      ]
    : [];
  const cards = data
    ? [
        { label: "Active teammates today", value: data.stats.activeUsersToday, icon: Users, tint: "text-violet-700 bg-violet-100" },
        { label: "Actions today", value: data.stats.actionsToday, icon: Activity, tint: "text-sky-700 bg-sky-100" },
        { label: "Team uploads & folders", value: data.stats.uploadsTotal + data.stats.foldersAndDesignsTotal, icon: FolderPlus, tint: "text-emerald-700 bg-emerald-100", sub: `${data.stats.uploadsTotal} uploads · ${data.stats.foldersAndDesignsTotal} folders & designs` },
        { label: "AI tools used", value: data.stats.aiRunsTotal, icon: Sparkles, tint: "text-fuchsia-700 bg-fuchsia-100" },
      ]
    : [];
  const peopleTotal = data ? data.people.reduce((n, p) => n + p.count, 0) : 0;

  return (
    <main data-admin-dashboard="" className="h-dvh overflow-y-auto overflow-x-hidden bg-neutral-50 text-neutral-900">
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 py-3 sm:px-6">
          <Link href="/" prefetch={false} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100">
            <ArrowLeft size={16} /> <span className="hidden sm:inline">Back to Kanvas</span>
          </Link>
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold sm:text-lg">
            Kanvas Admin <span className="text-neutral-400">·</span> Team Activity
          </h1>
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-xs font-medium text-neutral-600 hover:bg-neutral-100">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-violet-600" aria-label="Auto-refresh every minute" />
            <span className="hidden sm:inline">Auto-refresh</span>
          </label>
          <button type="button" onClick={() => void fetchLogs()} aria-label="Refresh" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-sm font-medium hover:bg-neutral-50">
            <RefreshCw size={15} className={cx(refreshing && "animate-spin motion-reduce:animate-none")} /> <span className="hidden sm:inline">Refresh</span>
          </button>
          <button type="button" onClick={() => void downloadCsv()} disabled={!data} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50">
            <Download size={15} /> Download CSV
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-5 px-3 py-5 sm:px-6">
        {csvNote && (
          <p role="status" className="rounded-lg bg-white px-3 py-2 text-sm text-neutral-600 ring-1 ring-neutral-200">
            {csvNote}
          </p>
        )}
        {load.state === "error" && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
            {load.message}
          </p>
        )}
        {data?.storageMode === "memory" && (
          <p data-admin-memory-banner="" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            Showing activity since this server started. Connect Kanvas Drive to persist logs permanently.
          </p>
        )}

        {data?.storageHealth?.mode === "degraded" && data.storageMode !== "memory" && (
          <p role="alert" data-admin-degraded="" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            {data.storageHealth.totalStored === null ? "The saved activity log couldn't be read just now, so this list is incomplete. Saved history is not affected." : "Some recent activity couldn't be saved yet. Kanvas keeps retrying."} Code: {data.storageHealth.lastErrorCode ?? "UNKNOWN"}
          </p>
        )}

        <section aria-label="System health" className="flex flex-wrap gap-2">
          {health.map((x) => (
            <span key={x.label} data-health={x.label} data-good={x.good} title={x.title} className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs ring-1 ring-neutral-200">
              <span className={cx("h-2 w-2 rounded-full", x.good ? "bg-emerald-500" : "bg-amber-400")} aria-hidden />
              <span className="font-medium text-neutral-800">{x.label}</span>
              <span className="text-neutral-500">{x.value}</span>
            </span>
          ))}
        </section>

        <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(data ? cards : [0, 1, 2, 3].map(() => null)).map((c, i) =>
            c ? (
              <div key={c.label} data-admin-card={c.label} className="min-w-0 rounded-2xl bg-white p-4 ring-1 ring-neutral-200">
                <span className={cx("mb-2 flex h-9 w-9 items-center justify-center rounded-xl", c.tint)}>
                  <c.icon size={18} />
                </span>
                <p className="text-2xl font-semibold tabular-nums">{c.value}</p>
                <p className="truncate text-xs text-neutral-600">{c.label}</p>
                {"sub" in c && c.sub && <p className="truncate text-[11px] text-neutral-400">{c.sub}</p>}
              </div>
            ) : (
              <div key={i} className="h-[118px] animate-pulse rounded-2xl bg-white ring-1 ring-neutral-200 motion-reduce:animate-none" />
            ),
          )}
        </section>

        <section aria-label="Filter by person" className="space-y-2">
          <h2 className="text-sm font-semibold text-neutral-700">Filter by person</h2>
          <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
            <button type="button" aria-pressed={!actor} onClick={() => setActor("")} className={cx("inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm ring-1", !actor ? "bg-violet-600 text-white ring-violet-600" : "bg-white text-neutral-700 ring-neutral-200 hover:bg-neutral-50")}>
              <Users size={15} /> All Team <span className="tabular-nums opacity-75">{peopleTotal}</span>
            </button>
            {data?.people.map((p) => (
              <button
                key={p.email}
                type="button"
                data-person-chip={p.email}
                aria-pressed={actor === p.email}
                title={`${p.email} · last active ${ago(p.lastActiveTs, now)}`}
                onClick={() => setActor(actor === p.email ? "" : p.email)}
                className={cx("inline-flex shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm ring-1", actor === p.email ? "bg-violet-600 text-white ring-violet-600" : "bg-white text-neutral-700 ring-neutral-200 hover:bg-neutral-50")}
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-300 text-xs font-semibold text-neutral-900">{initial(p.name || p.email)}</span>
                <span className="max-w-[10rem] truncate">{p.name || p.email}</span>
                <span className="tabular-nums opacity-75" data-person-count="">{p.count}</span>
                <span className="hidden text-xs opacity-70 md:inline">· {ago(p.lastActiveTs, now)}</span>
              </button>
            ))}
          </div>
        </section>

        <section aria-label="Filters" className="flex flex-col gap-3 rounded-2xl bg-white p-3 ring-1 ring-neutral-200 lg:flex-row lg:items-center">
          <label className="relative min-w-0 flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by person, file, or folder..."
              aria-label="Search activity"
              className="h-10 w-full rounded-lg border border-neutral-200 bg-neutral-50 pl-9 pr-3 text-sm outline-none focus:border-violet-400 focus:bg-white"
            />
          </label>
          <div role="group" aria-label="Category" className="flex flex-wrap gap-1.5">
            {GROUPS.map((g) => (
              <button key={g.id} type="button" aria-pressed={group === g.id} onClick={() => setGroup(g.id)} className={cx("h-8 rounded-full px-3 text-xs font-medium ring-1", group === g.id ? "bg-neutral-900 text-white ring-neutral-900" : "bg-white text-neutral-700 ring-neutral-200 hover:bg-neutral-50")}>
                {g.label}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-neutral-600">
            <span className="sr-only sm:not-sr-only">When</span>
            <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Date range" className="h-9 rounded-lg border border-neutral-200 bg-white px-2 text-sm">
              {RANGES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </section>

        <section aria-label="Activity" className="overflow-hidden rounded-2xl bg-white ring-1 ring-neutral-200">
          <div className="hidden grid-cols-[minmax(0,15rem)_minmax(0,1fr)_6rem_10rem] gap-3 border-b border-neutral-100 px-4 py-2 text-xs font-medium uppercase tracking-wide text-neutral-500 md:grid">
            <span>Person</span>
            <span>What happened</span>
            <span>Status</span>
            <span>When</span>
          </div>
          {!data && load.state === "loading" && <p className="px-4 py-8 text-center text-sm text-neutral-500">Loading team activity…</p>}
          {data && data.events.length === 0 && <p data-admin-empty="" className="px-4 py-10 text-center text-sm text-neutral-500">No activity matches these filters yet.</p>}
          <ul data-admin-feed="">
            {data?.events.map((e) => {
              const look = LOOK[e.action === "delete_item" ? "delete" : e.category] ?? LOOK.design;
              const [word, pill] = STATUS_PILL[e.status] ?? STATUS_PILL.ok;
              const expanded = open === e.id;
              const details: [string, string][] = [
                ["Item", e.targetName ?? "—"],
                ["Category", look.word],
                ...(e.meta?.provider ? ([["Engine", `${e.meta.engine === "cloud" ? "Cloud AI" : "In-browser"} · ${e.meta.provider}`]] as [string, string][]) : e.meta?.engine ? ([["Engine", e.meta.engine === "local-fallback" ? "In-browser (cloud unavailable)" : String(e.meta.engine)]] as [string, string][]) : []),
                ...(e.meta?.sizeKb ? ([["Size", `${e.meta.sizeKb} KB${e.meta.format ? ` · ${e.meta.format}` : ""}${e.meta.width && e.meta.height ? ` · ${e.meta.width}×${e.meta.height}` : ""}`]] as [string, string][]) : []),
                ["Exact time", `${friendlyTime(e.ts, now)} IST`],
              ];
              return (
                <li key={e.id} data-admin-event={e.action} data-actor={e.actorEmail} className="border-b border-neutral-100 last:border-0">
                  <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : e.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3 text-left hover:bg-neutral-50 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_6rem_10rem] md:items-center">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-300 text-xs font-semibold text-neutral-900">{initial(e.actorName || e.actorEmail)}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{e.actorName || e.actorEmail}</span>
                        <span className="block truncate text-xs text-neutral-500">{e.actorEmail}</span>
                      </span>
                    </span>
                    <span className="col-span-2 flex min-w-0 items-start gap-2 md:order-none md:col-span-1">
                      <span className={cx("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", look.tint)} title={look.word}>
                        <look.icon size={15} />
                      </span>
                      <span data-summary="" className="min-w-0 break-words pt-1 text-sm text-neutral-800">
                        {e.summary}
                      </span>
                    </span>
                    <span className="row-start-1 col-start-2 justify-self-end md:col-start-auto md:row-start-auto md:justify-self-start">
                      <span data-status={e.status} className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1", pill)}>
                        {word}
                      </span>
                    </span>
                    <span className="col-span-2 flex items-center justify-between gap-2 text-xs text-neutral-500 md:col-span-1 md:block">
                      <span className="block text-neutral-700">{ago(e.ts, now)}</span>
                      <span className="flex items-center gap-1">
                        {friendlyTime(e.ts, now)}
                        <ChevronDown size={14} className={cx("transition-transform motion-reduce:transition-none", expanded && "rotate-180")} />
                      </span>
                    </span>
                  </button>
                  {expanded && (
                    <dl data-admin-details="" className="grid grid-cols-1 gap-x-6 gap-y-1 bg-neutral-50 px-4 py-3 text-sm sm:grid-cols-2 md:pl-14">
                      {details.map(([k, v]) => (
                        <div key={k} className="flex min-w-0 gap-2">
                          <dt className="shrink-0 text-neutral-500">{k}:</dt>
                          <dd className="min-w-0 break-words text-neutral-800">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
          {data && data.total > data.events.length && (
            <p className="border-t border-neutral-100 px-4 py-2 text-center text-xs text-neutral-500">
              Showing the latest {data.events.length} of {data.total}. Narrow the filters or download the CSV for everything.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
