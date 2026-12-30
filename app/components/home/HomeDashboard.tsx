"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Copy,
  FileText,
  FolderOpen,
  Hexagon,
  Home,
  ImageIcon,
  LayoutTemplate,
  Loader2,
  Maximize2,
  Pencil,
  Plus,
  Presentation,
  Search,
  Smartphone,
  Square,
  Trash2,
  Upload,
  User,
  Palette,
  MonitorPlay,
} from "lucide-react";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { useApp } from "@/store/app";
import { relativeTime } from "@/lib/comments";
import { DriveError, describeDriveError, type DriveFile } from "@/lib/drive/client";
import { SizeFields } from "@/components/ui/DimensionInput";
import { getPageSize } from "@/lib/schema";
import type { Unit } from "@/lib/units";
import { CUSTOM_MAX, CUSTOM_MIN, QUICK_CREATE, homeDesigns, initials, matchesQuery, parseCustomSize, type DesignCard } from "@/lib/home";
import { TEMPLATES, TEMPLATE_CATEGORIES, type Template, type TemplateCategory } from "@/lib/templates";
import { ScaledPage } from "../editor/PageView";
import { AdminLink } from "../admin/AdminLink";
import { cx } from "../editor/ui";
import { DriveThumb } from "../editor/drive/DriveUI";
import { AccountPopover, useDismiss } from "../editor/drive/AccountPopover";
import { duplicateFile, getRepo, trashFile } from "../editor/drive/driveRuntime";
import { previewPages, useTemplateFonts } from "../editor/panels/TemplatesPanel";
import { createDesign, goEditor, openCard, startFromTemplate, uploadFromHome } from "./homeActions";
import { SharedWithMeList, TypePill, useSharedDesigns } from "./SharedWithMe";

/**
 * Batch 5B: Home dashboard (logged-in landing view). Left rail, pastel hero
 * with live search, quick-create sizes, Continue designing (Google Drive, or
 * this browser when signed out / offline) and Templates for you. The editor
 * stays mounted underneath (inert), so switching back is instant and nothing
 * here touches the undo history.
 */

const ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  presentation: Presentation,
  "instagram-post": ImageIcon,
  "instagram-story": Smartphone,
  "mobile-video": Clapperboard,
  a4: FileText,
  logo: Hexagon,
  "youtube-thumbnail": MonitorPlay,
};
const TILE_TINT: Record<string, string> = {
  presentation: "bg-orange-100 text-orange-600",
  "instagram-post": "bg-pink-100 text-pink-600",
  "instagram-story": "bg-fuchsia-100 text-fuchsia-600",
  "mobile-video": "bg-rose-100 text-rose-600",
  a4: "bg-sky-100 text-sky-600",
  logo: "bg-amber-100 text-amber-700",
  "youtube-thumbnail": "bg-red-100 text-red-600",
};

/** Batch 32: Home › Kahani Team (lazy): the shared company `Kanvas` folders and designs. */
const TeamProjects = dynamic(() => import("../editor/drive/TeamDrive").then((m) => m.TeamProjects), { ssr: false, loading: () => <p className="h-14 text-sm text-neutral-500">Loading Kahani Team…</p> });

// ---------------------------------------------------------------- data: recent Drive designs

function useRecentDesigns(enabled: boolean) {
  const version = useDrive((s) => s.listVersion);
  const [state, setState] = useState<{ key: string; files: DriveFile[] | null; error: string | null }>({ key: "", files: null, error: null });
  const key = `${enabled}|${version}`;
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    getRepo()
      .listRecentDesigns(24)
      .then((files) => alive && setState({ key, files, error: null }))
      .catch((e) => alive && setState({ key, files: null, error: e instanceof DriveError && e.kind === "offline" ? "offline" : describeDriveError(e) }));
    return () => {
      alive = false;
    };
  }, [enabled, key]);
  // Keep the previous list while a refresh loads (no flash).
  return { files: enabled ? state.files : null, error: enabled && state.key === key ? state.error : null };
}

// ---------------------------------------------------------------- pieces

function RailButton({ label, icon: Icon, active, onClick }: { label: string; icon: React.ComponentType<{ size?: number }>; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx("flex w-16 flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-medium", active ? "text-violet-700" : "text-neutral-600 hover:text-neutral-900")}
    >
      <span className={cx("flex h-9 w-9 items-center justify-center rounded-lg", active ? "bg-violet-100" : "hover:bg-neutral-100")}>
        <Icon size={20} />
      </span>
      {label}
    </button>
  );
}

function CustomSizeForm({ onDone }: { onDone: () => void }) {
  // Batch 27: whole px held as committed numbers; DimensionInput keeps the typed draft and clamps on blur / Enter only.
  const [size, setSize] = useState({ width: 1080, height: 1080 });
  const [unit, setUnit] = useState<Unit>("px");
  return (
    <form
      aria-label="Custom size"
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const ok = parseCustomSize(size.width, size.height);
        if (!ok) return;
        onDone();
        void createDesign(ok);
      }}
    >
      <SizeFields width={size.width} height={size.height} onChange={setSize} unit={unit} onUnit={setUnit} min={CUSTOM_MIN} max={CUSTOM_MAX} widthLabel="Custom width" heightLabel="Custom height" />
      <p className="text-xs text-neutral-500">
        {size.width} × {size.height} px · {CUSTOM_MIN}–{CUSTOM_MAX} px
      </p>
      <button type="submit" className="h-9 rounded-md bg-violet-600 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40">
        Create new design
      </button>
    </form>
  );
}

function CreateMenu({ onClose }: { onClose: () => void }) {
  return (
    <div role="dialog" aria-label="Create a design" className="absolute left-full top-0 z-[85] ml-2 w-80 rounded-xl border border-neutral-200 bg-white p-3 shadow-2xl">
      <p className="mb-2 px-1 text-sm font-semibold">Create a design</p>
      <div className="grid gap-0.5">
        {QUICK_CREATE.map((p) => {
          const Icon = ICONS[p.id] ?? Square;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onClose();
                void createDesign({ width: p.width, height: p.height });
              }}
              className="flex h-10 items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-neutral-100"
            >
              <span className={cx("flex h-7 w-7 items-center justify-center rounded-md", TILE_TINT[p.id])}>
                <Icon size={15} />
              </span>
              <span className="flex-1">{p.label}</span>
              <span className="text-xs text-neutral-500">
                {p.width} × {p.height}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 border-t border-neutral-100 px-1 pt-3">
        <CustomSizeForm onDone={onClose} />
      </div>
    </div>
  );
}

function Popover({ open, onClose, children, className }: { open: boolean; onClose: () => void; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, onClose);
  return (
    <div ref={ref} className={cx("relative", className)}>
      {children}
    </div>
  );
}

function DesignCardView({ c, busy, onOpen }: { c: DesignCard; busy: boolean; onOpen: () => void }) {
  const doc = useEditor((s) => s.doc);
  const signedIn = useDrive((s) => s.status === "signedIn");
  const thumbFile = useMemo(() => ({ id: c.id, name: c.title, mimeType: "", thumbnailLink: c.thumbnailLink }) as DriveFile, [c.id, c.title, c.thumbnailLink]);
  const local = c.source === "browser";
  const act = "flex h-8 w-8 items-center justify-center rounded-md bg-white/95 text-neutral-700 shadow hover:bg-white disabled:cursor-not-allowed disabled:opacity-40";
  const localWhy = "Sign in with Google to make copies and keep a trash of your designs";
  return (
    <li role="group" aria-label={c.title} className="group relative min-w-0" data-design-card={c.id}>
      <button type="button" onClick={onOpen} aria-label={`Open design ${c.title}`} className="block w-full overflow-hidden rounded-xl bg-neutral-100 text-left ring-violet-500 hover:ring-2 focus-visible:ring-2">
        <span className="flex aspect-[16/10] items-center justify-center overflow-hidden">
          {busy ? (
            <Loader2 size={20} className="animate-spin text-neutral-400" />
          ) : local ? (
            <ScaledPage page={doc.pages[0]} width={getPageSize(doc, doc.pages[0]).width} height={getPageSize(doc, doc.pages[0]).height} boxWidth={Math.min(220, (132 * getPageSize(doc, doc.pages[0]).width) / getPageSize(doc, doc.pages[0]).height)} />
          ) : (
            <DriveThumb file={thumbFile} className="h-full w-full" />
          )}
        </span>
      </button>
      <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        <button
          type="button"
          aria-label={`Rename ${c.title}`}
          title="Rename"
          className={act}
          onClick={() => useDrive.getState().set({ dialog: local ? { kind: "renameLocal", name: c.title } : { kind: "rename", fileId: c.id, name: c.title } })}
        >
          <Pencil size={14} />
        </button>
        <button type="button" aria-label={`Make a copy of ${c.title}`} title={local ? localWhy : "Make a copy"} disabled={local || !signedIn} className={act} onClick={() => void duplicateFile(c.id, c.title)}>
          <Copy size={14} />
        </button>
        <button
          type="button"
          aria-label={`Move ${c.title} to trash`}
          title={local ? localWhy : c.owned ? "Move to trash" : "Only the design owner can delete this design"}
          disabled={local || !signedIn || !c.owned}
          className={act}
          onClick={() => void trashFile(c.id).catch(() => undefined)}
        >
          <Trash2 size={14} />
        </button>
      </div>
      <p className="mt-2 truncate text-sm font-medium text-neutral-900">{c.title}</p>
      {c.kind && <TypePill label={c.kind} className="mt-1" />}
      <p className="truncate text-xs text-neutral-500">
        {c.type}
        {c.editedAt ? ` • Edited ${relativeTime(c.editedAt)}` : ""}
        {local ? " • This browser" : ""}
      </p>
    </li>
  );
}

function TemplateCard({ t, onUse }: { t: Template; onUse: () => void }) {
  const first = previewPages(t)[0];
  return (
    <li role="group" aria-label={t.name} className="min-w-0" data-template-card={t.id}>
      <div className="group relative overflow-hidden rounded-xl bg-neutral-100">
        <span className="flex aspect-[4/3] items-center justify-center overflow-hidden">
          <ScaledPage page={first} width={t.width} height={t.height} boxWidth={Math.min(200, (140 * t.width) / t.height)} />
        </span>
        <button
          type="button"
          onClick={onUse}
          aria-label={`Use template ${t.name}`}
          className="absolute inset-x-3 bottom-3 h-9 rounded-lg bg-violet-600 text-sm font-medium text-white opacity-0 shadow-lg transition-opacity hover:bg-violet-700 focus-visible:opacity-100 group-hover:opacity-100"
        >
          Use template
        </button>
      </div>
      <p className="mt-2 truncate text-sm font-medium text-neutral-900">{t.name}</p>
      <p className="truncate text-xs text-neutral-500">
        {t.categories[0]} • {t.width} × {t.height}
      </p>
    </li>
  );
}

// ---------------------------------------------------------------- dashboard

export function HomeDashboard() {
  const mode = useApp((s) => s.homeMode);
  const status = useDrive((s) => s.status);
  const sync = useDrive((s) => s.sync);
  const user = useDrive((s) => s.user);
  const hint = useDrive((s) => s.hint);
  const openFileId = useDrive((s) => s.fileId);
  const doc = useEditor((s) => s.doc);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<TemplateCategory | "All">("All");
  const [createOpen, setCreateOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stripRef = useRef<HTMLUListElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeCreate = useCallback(() => setCreateOpen(false), []);
  const closeCustom = useCallback(() => setCustomOpen(false), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);

  const recent = useRecentDesigns(status === "signedIn");
  // Batch 25: My designs | Shared with me (signed in only).
  const [designsTab, setDesignsTab] = useState<"mine" | "shared" | "team">("mine");
  const shared = useSharedDesigns(status === "signedIn");
  const showShared = status === "signedIn" && designsTab === "shared";
  const sharedCount = shared.items?.length ?? 0;
  const designs = homeDesigns({
    status,
    sync,
    driveFiles: recent.files,
    driveError: recent.error,
    local: { title: doc.title, updatedAt: doc.updatedAt, width: doc.size.width, height: doc.size.height, hasContent: doc.pages.some((p) => p.elements.length > 0) },
    openFileId,
    query,
  });
  const templates = useMemo(() => TEMPLATES.filter((t) => (cat === "All" || t.categories.includes(cat)) && (!query.trim() || matchesQuery(`${t.name} ${t.categories.join(" ")} ${t.tags.join(" ")}`, query))), [cat, query]);
  useTemplateFonts(templates);
  const shownTemplates = mode === "templates" ? templates : templates.slice(0, 8);

  useEffect(() => {
    document.title = `${mode === "templates" ? "Templates" : "Home"} – Kanvas`;
    return () => {
      document.title = "Kanvas";
    };
  }, [mode]);

  const setMode = (m: "home" | "templates") => useApp.getState().set({ homeMode: m });
  const open = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await openCard(id);
    } catch (e) {
      setError(describeDriveError(e));
    } finally {
      setBusyId(null);
    }
  };
  const scrollStrip = (dir: 1 | -1) => stripRef.current?.scrollBy({ left: dir * 480, behavior: "smooth" });
  const name = user?.displayName || user?.emailAddress || hint?.name || "";
  const firstName = (user?.displayName ?? hint?.name ?? "").split(" ")[0];

  return (
    <div data-home className="fixed inset-0 z-[70] flex bg-white text-neutral-900">
      <nav aria-label="Main menu" className="flex w-[84px] shrink-0 flex-col items-center gap-1 border-r border-neutral-100 bg-neutral-50/60 py-3">
        <Popover open={createOpen} onClose={closeCreate} className="mb-2">
          <button type="button" aria-label="Create a design" aria-expanded={createOpen} onClick={() => setCreateOpen((o) => !o)} className="flex w-16 flex-col items-center gap-1 text-[11px] font-medium text-neutral-700">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-600 text-white shadow-md hover:bg-violet-700">
              <Plus size={22} />
            </span>
            Create
          </button>
          {createOpen && <CreateMenu onClose={closeCreate} />}
        </Popover>
        <RailButton label="Home" icon={Home} active={mode === "home"} onClick={() => setMode("home")} />
        <RailButton label="Projects" icon={FolderOpen} onClick={() => goEditor("projects")} />
        <RailButton label="Templates" icon={LayoutTemplate} active={mode === "templates"} onClick={() => setMode("templates")} />
        <RailButton label="Brand" icon={Palette} onClick={() => goEditor("brand")} />
        <div className="flex-1" />
        <AdminLink variant="rail" />

        <Popover open={accountOpen} onClose={closeAccount}>
          <button
            type="button"
            aria-label={user ? `Account: ${name}` : "Account"}
            aria-expanded={accountOpen}
            onClick={() => setAccountOpen((o) => !o)}
            className={cx("flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold ring-violet-500 hover:ring-2", user ? "bg-amber-300" : "bg-neutral-200 text-neutral-600")}
          >
            {user ? initials(name) : <User size={18} />}
          </button>
          {accountOpen && <AccountPopover className="bottom-0 left-full ml-3" onClose={closeAccount} onNavigate={{ label: "Back to the editor", run: () => goEditor(), icon: "home" }} />}
        </Popover>
      </nav>

      <main aria-label={mode === "templates" ? "Templates" : "Home"} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1280px] px-8 pb-16 pt-6">
          <section aria-labelledby="home-hero" className="rounded-3xl bg-gradient-to-br from-teal-200 via-sky-200 to-violet-300 px-6 pb-8 pt-10 text-center">
            <h1 id="home-hero" className="text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">
              {mode === "templates" ? "Find a template to start from" : firstName ? `What will you design today, ${firstName}?` : "What will you design today?"}
            </h1>
            <div role="group" aria-label="Search in" className="mt-5 inline-flex rounded-full bg-white/60 p-1 text-sm font-medium">
              {(["home", "templates"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cx("h-8 rounded-full px-4", mode === m ? "bg-white text-violet-700 shadow" : "text-neutral-700 hover:bg-white/50")}>
                  {m === "home" ? "Home" : "Templates"}
                </button>
              ))}
            </div>
            <label className="mx-auto mt-4 flex h-12 max-w-2xl items-center gap-2 rounded-full bg-white px-4 shadow-sm ring-violet-500 focus-within:ring-2">
              <Search size={18} className="text-neutral-400" />
              <input
                ref={searchRef}
                type="search"
                role="searchbox"
                aria-label="Search your designs and templates"
                placeholder={mode === "templates" ? "Search templates" : "Search your designs and templates"}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-neutral-400"
              />
            </label>
          </section>

          {mode === "home" && (
            <section aria-label="Quick create" className="relative mt-6">
              <ul ref={stripRef} className="flex snap-x gap-3 overflow-x-auto scroll-smooth px-1 pb-2 [scrollbar-width:none]">
                {QUICK_CREATE.map((p) => {
                  const Icon = ICONS[p.id] ?? Square;
                  return (
                    <li key={p.id} className="snap-start">
                      <button type="button" data-quick-create={p.id} aria-label={`Create ${p.label}, ${p.width} × ${p.height} px`} title={p.hint} onClick={() => void createDesign({ width: p.width, height: p.height })} className="flex w-[104px] flex-col items-center gap-2 rounded-xl py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                        <span className={cx("flex h-12 w-12 items-center justify-center rounded-full", TILE_TINT[p.id])}>
                          <Icon size={22} />
                        </span>
                        <span className="text-center leading-tight">{p.label}</span>
                      </button>
                    </li>
                  );
                })}
                <li className="snap-start">
                  <Popover open={customOpen} onClose={closeCustom}>
                    <button type="button" aria-expanded={customOpen} onClick={() => setCustomOpen((o) => !o)} className="flex w-[104px] flex-col items-center gap-2 rounded-xl py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-100 text-violet-700">
                        <Maximize2 size={20} />
                      </span>
                      Custom size
                    </button>
                  </Popover>
                </li>
                <li className="snap-start">
                  <button type="button" onClick={() => fileRef.current?.click()} className="flex w-[104px] flex-col items-center gap-2 rounded-xl py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                      <Upload size={20} />
                    </span>
                    Upload
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                    multiple
                    hidden
                    aria-label="Upload images"
                    onChange={(e) => {
                      const files = e.target.files;
                      if (files?.length) void uploadFromHome(Array.from(files));
                      e.target.value = "";
                    }}
                  />
                </li>
              </ul>
              {customOpen && (
                <div role="dialog" aria-label="Custom size" className="absolute left-1/2 top-full z-[85] mt-1 w-80 -translate-x-1/2 rounded-xl border border-neutral-200 bg-white p-4 shadow-2xl">
                  <CustomSizeForm onDone={closeCustom} />
                </div>
              )}
              <button type="button" aria-label="Scroll quick create left" onClick={() => scrollStrip(-1)} className="absolute -left-3 top-6 hidden h-8 w-8 items-center justify-center rounded-full bg-white shadow-md hover:bg-neutral-50 xl:flex">
                <ChevronLeft size={16} />
              </button>
              <button type="button" aria-label="Scroll quick create right" onClick={() => scrollStrip(1)} className="absolute -right-3 top-6 hidden h-8 w-8 items-center justify-center rounded-full bg-white shadow-md hover:bg-neutral-50 xl:flex">
                <ChevronRight size={16} />
              </button>
            </section>
          )}

          {error && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          {mode === "home" && (
            <section aria-labelledby="home-continue" className="mt-8" data-designs-source={designs.source}>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 id="home-continue" className="text-lg font-semibold">
                  Continue designing
                </h2>
                <button type="button" onClick={() => goEditor("projects")} className="text-sm font-medium text-violet-700 hover:underline">
                  See all
                </button>
              </div>
              {status === "signedIn" && (
                <div role="tablist" aria-label="Your designs" className="mb-3 inline-flex max-w-full rounded-full bg-neutral-100 p-1 text-sm font-medium">
                  {(["mine", "shared", "team"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={designsTab === t}
                      data-designs-tab={t}
                      onClick={() => setDesignsTab(t)}
                      className={cx("inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3", designsTab === t ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900")}
                    >
                      {t === "mine" ? (
                        "My designs"
                      ) : t === "shared" ? (
                        <span>
                          Shared<span className="max-sm:sr-only"> with me</span>
                        </span>
                      ) : (
                        "Kahani Team"
                      )}
                      {t === "shared" && sharedCount > 0 && (
                        <span data-shared-count={sharedCount} className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-violet-600 px-1.5 text-[11px] text-white">
                          {sharedCount}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {status === "signedIn" && designsTab === "team" ? (
                <TeamProjects layout="grid" onOpened={() => goEditor()} />
              ) : showShared ? (
                <SharedWithMeList state={shared} layout="grid" />
              ) : (
              <>
              {designs.notice && (
                <p data-home-notice className="mb-3 rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
                  {designs.notice}
                </p>
              )}
              {designs.source === "loading" ? (
                <p className="flex items-center gap-2 text-sm text-neutral-500">
                  <Loader2 size={16} className="animate-spin" /> Loading your designs from Google Drive…
                </p>
              ) : designs.cards.length ? (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-5 gap-y-6">
                  {designs.cards.map((c) => (
                    <DesignCardView key={c.id} c={c} busy={busyId === c.id} onOpen={() => void open(c.id)} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-neutral-500">{query ? `No designs match “${query}”.` : "No designs yet: pick a size above to start one."}</p>
              )}
              </>
              )}
            </section>
          )}

          <section aria-labelledby="home-templates" className="mt-10">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="home-templates" className="text-lg font-semibold">
                {mode === "templates" ? "All templates" : "Templates for you"}
              </h2>
              {mode === "home" && (
                <button type="button" onClick={() => setMode("templates")} className="text-sm font-medium text-violet-700 hover:underline">
                  See all templates
                </button>
              )}
            </div>
            <div role="group" aria-label="Template categories" className="mb-4 flex flex-wrap gap-2">
              {(["All", ...TEMPLATE_CATEGORIES] as const).map((c) => (
                <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={cx("h-8 rounded-full border px-3 text-sm", cat === c ? "border-violet-600 bg-violet-50 text-violet-700" : "border-neutral-200 text-neutral-700 hover:bg-neutral-50")}>
                  {c}
                </button>
              ))}
            </div>
            {shownTemplates.length ? (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-5 gap-y-6">
                {shownTemplates.map((t) => (
                  <TemplateCard key={t.id} t={t} onUse={() => void startFromTemplate(t)} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-neutral-500">No templates match{query ? ` “${query}”` : ""}{cat !== "All" ? ` in ${cat}` : ""}.</p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
