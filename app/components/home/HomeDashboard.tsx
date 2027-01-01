"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  CreditCard,
  FileText,
  FolderOpen,
  Hexagon,
  Home,
  ImageIcon,
  LayoutTemplate,
  Loader2,
  Maximize2,
  Moon,
  MoreHorizontal,
  Plus,
  Presentation,
  PenLine,
  Search,
  Smartphone,
  Sparkles,
  Square,
  Star,
  Sun,
  Upload,
  User,
  Palette,
  MonitorPlay,
  Wand2,
  X,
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
import { openTeamDesign } from "../editor/drive/teamDesign";
import { goEditor, openPhotoEditor, startFromTemplate, uploadFromHome } from "./homeActions";
import { TEMPLATE_ID_RE, launchInNewTab, newDesignLaunch } from "@/lib/editorLaunch";

/**
 * Batch 35: launching from Home opens the editor in a NEW tab, Canva-style (noopener; a blocked pop-up falls back to
 * this tab), so Home stays where it was. Rail tabs (Home / Projects / Templates / Brand / Starred), ★ and ⋯ stay here.
 * The browser-only design (signed out / "This browser") stays in this tab: two tabs must not autosave one local copy.
 */
const launchNew = (o: { id?: string; width: number; height: number }) => void launchInNewTab(newDesignLaunch(o));
const launchTemplate = (t: Template) => (TEMPLATE_ID_RE.test(t.id) ? void launchInNewTab({ kind: "template", id: t.id }) : void startFromTemplate(t));
import { SharedWithMeList, useSharedDesigns } from "./SharedWithMe";
import { openTeamFolder, starKey, useWorkspace, type StarEntry } from "@/store/workspace";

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
  poster: LayoutTemplate,
  "business-card": CreditCard,
  whiteboard: PenLine,
};
const TILE_TINT: Record<string, string> = {
  presentation: "bg-orange-100 text-orange-600",
  "instagram-post": "bg-pink-100 text-pink-600",
  "instagram-story": "bg-fuchsia-100 text-fuchsia-600",
  "mobile-video": "bg-rose-100 text-rose-600",
  a4: "bg-sky-100 text-sky-600",
  logo: "bg-amber-100 text-amber-700",
  "youtube-thumbnail": "bg-red-100 text-red-600",
  poster: "bg-indigo-100 text-indigo-600",
  "business-card": "bg-teal-100 text-teal-700",
  whiteboard: "bg-lime-100 text-lime-700",
};

/** Batch 34: extra quick-launch sizes (Home only; File › Create new design has its own presets). */
const EXTRA_CREATE = {
  poster: { id: "poster", label: "Poster", hint: "1414 × 2000", width: 1414, height: 2000 },
  "business-card": { id: "business-card", label: "Business Card", hint: "1050 × 600", width: 1050, height: 600 },
  whiteboard: { id: "whiteboard", label: "Whiteboard", hint: "2400 × 1600", width: 2400, height: 1600 },
} as const;
const byId = Object.fromEntries(QUICK_CREATE.map((q) => [q.id, q])) as Record<string, (typeof QUICK_CREATE)[number]>;
/** The quick-launch strip, in Canva's order; "photo-editor" is the special photo tile. */
const LAUNCH = ["presentation", "instagram-post", "instagram-story", "mobile-video", "photo-editor", "poster", "business-card", "a4", "logo", "whiteboard", "youtube-thumbnail"] as const;
const launchPreset = (id: string) => byId[id] ?? EXTRA_CREATE[id as keyof typeof EXTRA_CREATE];

/** Home cards shown before "Show more" (two rows on a wide screen). */
export const HOME_CARDS_INITIAL = 10;

/** Batch 34: Kahani Team name matches under the hero search (lazy). */
const TeamSearchResults = dynamic(() => import("../editor/drive/TeamSearchResults").then((m) => m.TeamSearchResults), { ssr: false, loading: () => <p className="h-10 text-sm text-neutral-500">Searching Kahani Team…</p> });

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
        launchNew(ok);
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
                launchNew(p);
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

/** Batch 34: the ⋯ menu of a Home card (Open, Rename, Make a copy, Move to folder, Move to trash). */
function CardMenu({ c, onOpen, onClose }: { c: DesignCard; onOpen: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const signedIn = useDrive((s) => s.status === "signedIn");
  useDismiss(true, ref, onClose);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);
  const local = c.source === "browser";
  const localWhy = "Sign in with Google to make copies, move and trash designs";
  const items: { label: string; run: () => void; disabled?: boolean; title?: string; danger?: boolean }[] = [
    { label: "Open", run: onOpen },
    { label: "Rename…", run: () => useDrive.getState().set({ dialog: local ? { kind: "renameLocal", name: c.title } : { kind: "rename", fileId: c.id, name: c.title } }) },
    { label: "Make a copy", run: () => void duplicateFile(c.id, c.title), disabled: local || !signedIn, title: local ? localWhy : undefined },
    { label: "Move to folder…", run: () => useDrive.getState().set({ dialog: { kind: "move", fileId: c.id, name: c.title, fromFolderId: null } }), disabled: local || !signedIn, title: local ? localWhy : undefined },
    { label: "Move to trash", run: () => void trashFile(c.id).catch(() => undefined), disabled: local || !signedIn || !c.owned, title: local ? localWhy : c.owned ? undefined : "Only the design owner can delete this design", danger: true },
  ];
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${c.title}`}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
      }}
      className="absolute right-2 top-11 z-[86] w-48 max-w-[calc(100vw-2rem)] rounded-xl border border-neutral-200 bg-white py-1 text-neutral-800 shadow-2xl"
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          disabled={it.disabled}
          title={it.title}
          onClick={() => {
            onClose();
            it.run();
          }}
          className={cx("flex h-9 w-full items-center px-3 text-left text-sm hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none disabled:opacity-40 disabled:hover:bg-transparent", it.danger && "text-red-700")}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function StarButton({ entry, className }: { entry: Omit<StarEntry, "key" | "at">; className?: string }) {
  const key = starKey(entry.source, entry.id);
  const on = useWorkspace((s) => s.stars.some((e) => e.key === key));
  return (
    <button
      type="button"
      data-star={on ? "on" : "off"}
      aria-pressed={on}
      aria-label={on ? `Unstar ${entry.title}` : `Star ${entry.title}`}
      title={on ? "Starred" : "Star"}
      onClick={() => useWorkspace.getState().toggleStar(entry)}
      className={cx("flex h-8 w-8 items-center justify-center rounded-md bg-white/95 shadow hover:bg-white", on ? "text-amber-500" : "text-neutral-600", className)}
    >
      <Star size={15} className={on ? "fill-amber-400" : ""} />
    </button>
  );
}

const CARD_THUMB = "block w-full overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100 p-2 text-left ring-violet-500 hover:ring-2 focus-visible:ring-2";

function DesignCardView({ c, busy, onOpen }: { c: DesignCard; busy: boolean; onOpen: () => void }) {
  const doc = useEditor((s) => s.doc);
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const thumbFile = useMemo(() => ({ id: c.id, name: c.title, mimeType: "", thumbnailLink: c.thumbnailLink }) as DriveFile, [c.id, c.title, c.thumbnailLink]);
  const local = c.source === "browser";
  const size = local ? getPageSize(doc, doc.pages[0]) : null;
  const star = { source: local ? ("local" as const) : ("drive" as const), id: c.id, title: c.title };
  return (
    <li role="group" aria-label={c.title} className="group relative min-w-0" data-design-card={c.id}>
      <button type="button" onClick={onOpen} aria-label={`Open design ${c.title}`} className={CARD_THUMB} data-card-thumb="">
        <span className="flex aspect-[16/10] items-center justify-center overflow-hidden rounded-md">
          {busy ? (
            <Loader2 size={20} className="animate-spin text-neutral-400" />
          ) : local && size ? (
            <span className="shadow-sm ring-1 ring-black/10">
              <ScaledPage page={doc.pages[0]} width={size.width} height={size.height} boxWidth={Math.min(200, (120 * size.width) / size.height)} />
            </span>
          ) : (
            <DriveThumb file={thumbFile} className="h-full w-full" />
          )}
        </span>
      </button>
      <div className={cx("absolute right-2 top-2 flex gap-1 transition-opacity", menu ? "opacity-100" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100")}>
        <StarButton entry={star} />
        <button type="button" aria-label={`More options for ${c.title}`} aria-haspopup="menu" aria-expanded={menu} title="More options" onClick={() => setMenu((m) => !m)} className="flex h-8 w-8 items-center justify-center rounded-md bg-white/95 text-neutral-700 shadow hover:bg-white">
          <MoreHorizontal size={16} />
        </button>
      </div>
      {menu && <CardMenu c={c} onOpen={onOpen} onClose={closeMenu} />}
      <p className="mt-2 truncate text-sm font-medium text-neutral-900">{c.title}</p>
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-neutral-500" data-design-type={c.kind ?? c.type}>
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />
        <span className="truncate">
          {c.kind ?? c.type}
          {c.editedAt ? ` · Edited ${relativeTime(c.editedAt)}` : ""}
          {local ? " · This browser" : ""}
        </span>
      </p>
    </li>
  );
}

/** Batch 34: Home › Starred (designs starred anywhere: File menu, Home cards, any tab). */
function StarredList({ query, onOpenDrive }: { query: string; onOpenDrive: (id: string) => void }) {
  const stars = useWorkspace((s) => s.stars);
  const doc = useEditor((s) => s.doc);
  const [error, setError] = useState<string | null>(null);
  const shown = stars.filter((s) => !query.trim() || matchesQuery(s.title, query));
  if (!shown.length)
    return (
      <p data-starred-empty className="flex items-center gap-2 rounded-xl bg-neutral-50 p-4 text-sm text-neutral-600">
        <Star size={16} className="shrink-0 text-amber-500" /> {query.trim() ? `No starred designs match “${query}”.` : "Nothing starred yet. Hover a design and click ★ (or File › Star) to keep it here."}
      </p>
    );
  const open = (s: StarEntry) => {
    setError(null);
    if (s.source === "drive") return onOpenDrive(s.id);
    if (s.source === "local") return goEditor();
    if (launchInNewTab({ kind: "teamFile", id: s.id }) !== "refused") return;
    openTeamDesign({ id: s.id, name: s.title }, null).then(
      () => goEditor(),
      (e: Error) => setError(e.message),
    );
  };
  const size = getPageSize(doc, doc.pages[0]);
  return (
    <>
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <ul aria-label="Starred designs" className="grid grid-cols-[repeat(auto-fill,minmax(min(200px,100%),1fr))] gap-x-5 gap-y-6">
        {shown.map((s) => (
          <li key={s.key} role="group" aria-label={s.title} data-starred-card={s.key} className="group relative min-w-0">
            <button type="button" onClick={() => open(s)} aria-label={`Open starred design ${s.title}`} className={CARD_THUMB} data-card-thumb="">
              <span className="flex aspect-[16/10] items-center justify-center overflow-hidden rounded-md">
                {s.source === "drive" ? (
                  <DriveThumb file={{ id: s.id, name: s.title, mimeType: "" } as DriveFile} className="h-full w-full" />
                ) : s.source === "local" ? (
                  <span className="shadow-sm ring-1 ring-black/10">
                    <ScaledPage page={doc.pages[0]} width={size.width} height={size.height} boxWidth={Math.min(200, (120 * size.width) / size.height)} />
                  </span>
                ) : (
                  <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-violet-100 text-lg font-semibold text-violet-700">K</span>
                )}
              </span>
            </button>
            <StarButton entry={s} className="absolute right-2 top-2" />
            <p className="mt-2 truncate text-sm font-medium text-neutral-900">{s.title}</p>
            <p className="truncate text-xs text-neutral-500">
              {s.source === "team" ? "Kahani Team" : s.source === "drive" ? "Your projects" : "This browser"}
              {s.width && s.height ? ` · ${s.width} × ${s.height}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </>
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
  const theme = useWorkspace((s) => s.prefs.homeTheme);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<TemplateCategory | "All">("All");
  const [createOpen, setCreateOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const stripRef = useRef<HTMLUListElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const designsRef = useRef<HTMLElement>(null);
  const closeCreate = useCallback(() => setCreateOpen(false), []);
  const closeCustom = useCallback(() => setCustomOpen(false), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);

  const recent = useRecentDesigns(status === "signedIn");
  // Batch 25: My designs | Shared with me (signed in only). Batch 34: + Kahani Team, Starred.
  const [designsTab, setDesignsTab] = useState<"mine" | "shared" | "team" | "starred">("mine");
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
  const shownCards = expanded ? designs.cards : designs.cards.slice(0, HOME_CARDS_INITIAL);
  const teamSearch = status === "signedIn" && mode === "home" && query.trim().length > 0;

  useEffect(() => {
    document.title = `${mode === "templates" ? "Templates" : "Home"} – Kanvas`;
    return () => {
      document.title = "Kanvas";
    };
  }, [mode]);

  const setMode = (m: "home" | "templates") => useApp.getState().set({ homeMode: m });
  const open = (id: string) => {
    setError(null);
    if (id === "local") return goEditor();
    if (launchInNewTab({ kind: "file", id }) === "refused") setError("That design can't be opened.");
  };
  const showStarred = () => {
    setMode("home");
    setDesignsTab("starred");
    requestAnimationFrame(() => designsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  const scrollStrip = (dir: 1 | -1) => stripRef.current?.scrollBy({ left: dir * 480, behavior: "smooth" });
  const name = user?.displayName || user?.emailAddress || hint?.name || "";
  const firstName = (user?.displayName ?? hint?.name ?? "").split(" ")[0];
  const tile = "flex w-[96px] flex-col items-center gap-2 rounded-xl py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50";
  const squircle = "flex h-14 w-14 items-center justify-center rounded-2xl shadow-sm ring-1 ring-black/5";

  return (
    <div data-home data-home-theme={theme} className="fixed inset-0 z-[70] flex bg-white text-neutral-900">
      {/* The nav itself never scrolls (its Create / Account flyouts overflow it); only the middle buttons scroll on short screens. */}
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
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto [scrollbar-width:none]">
          <RailButton label="Home" icon={Home} active={mode === "home" && designsTab !== "starred"} onClick={() => (setMode("home"), designsTab === "starred" && setDesignsTab("mine"))} />
          <RailButton label="Projects" icon={FolderOpen} onClick={() => goEditor("projects")} />
          <RailButton label="Templates" icon={LayoutTemplate} active={mode === "templates"} onClick={() => setMode("templates")} />
          <RailButton label="Brand" icon={Palette} onClick={() => goEditor("brand")} />
          <RailButton label="Kanvas AI" icon={Sparkles} onClick={() => void launchInNewTab({ kind: "panel", panel: "ai" })} />
          <RailButton label="Starred" icon={Star} active={mode === "home" && designsTab === "starred"} onClick={showStarred} />
        </div>
        <button
          type="button"
          data-home-theme-toggle={theme}
          aria-pressed={theme === "dark"}
          aria-label={theme === "dark" ? "Switch Home to light appearance" : "Switch Home to dark appearance"}
          title={theme === "dark" ? "Light appearance" : "Dark appearance"}
          onClick={() => useWorkspace.getState().setPrefs({ homeTheme: theme === "dark" ? "light" : "dark" })}
          className="mb-1 flex h-9 w-9 items-center justify-center rounded-xl text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
        >
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <AdminLink variant="rail" />

        <Popover open={accountOpen} onClose={closeAccount}>
          <button
            type="button"
            aria-label={user ? `Account: ${name}` : "Account"}
            aria-expanded={accountOpen}
            onClick={() => setAccountOpen((o) => !o)}
            className={cx("flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold ring-violet-500 hover:ring-2", user ? "bg-amber-300 text-neutral-900" : "bg-neutral-200 text-neutral-600")}
          >
            {user ? initials(name) : <User size={18} />}
          </button>
          {accountOpen && <AccountPopover className="bottom-0 left-full ml-3" style={{ maxWidth: "calc(100vw - 6.5rem)" }} onClose={closeAccount} />}
        </Popover>
      </nav>

      <main aria-label={mode === "templates" ? "Templates" : "Home"} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1280px] px-4 pb-16 pt-6 sm:px-8">
          <section aria-labelledby="home-hero" data-home-hero="" className="rounded-3xl bg-gradient-to-br from-teal-200 via-sky-200 to-violet-300 px-4 pb-8 pt-10 text-center sm:px-6">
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
              <Search size={18} className="shrink-0 text-neutral-400" />
              <input
                ref={searchRef}
                type="search"
                role="searchbox"
                aria-label="Search your designs and templates"
                placeholder={mode === "templates" ? "Search templates" : "Search designs, Kahani Team and templates"}
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
                className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-neutral-400 [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button type="button" aria-label="Clear search" onClick={() => (setQuery(""), searchRef.current?.focus())} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100">
                  <X size={16} />
                </button>
              )}
            </label>
          </section>

          {mode === "home" && (
            <section aria-label="Quick create" className="relative mt-6">
              <ul ref={stripRef} className="flex snap-x gap-2 overflow-x-auto scroll-smooth px-1 pb-2 [scrollbar-width:none]">
                {LAUNCH.map((id) => {
                  if (id === "photo-editor")
                    return (
                      <li key={id} className="snap-start">
                        <button type="button" data-quick-launch="photo-editor" aria-label="Photo editor: open a photo to edit" title="Open a photo and edit it" onClick={() => photoRef.current?.click()} className={tile}>
                          <span className={cx(squircle, "bg-gradient-to-br from-fuchsia-500 to-violet-600 text-white")}>
                            <Wand2 size={22} />
                          </span>
                          <span className="text-center leading-tight">Photo editor</span>
                        </button>
                        <input
                          ref={photoRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          hidden
                          aria-label="Open a photo to edit"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void openPhotoEditor(f).then((ok) => !ok && setError("That photo couldn't be opened. Use a PNG, JPEG, WebP or GIF image."));
                          }}
                        />
                      </li>
                    );
                  const p = launchPreset(id);
                  const Icon = ICONS[p.id] ?? Square;
                  return (
                    <li key={p.id} className="snap-start">
                      <button type="button" data-quick-create={p.id} aria-label={`Create ${p.label}, ${p.width} × ${p.height} px`} title={p.hint} onClick={() => launchNew(p)} className={tile}>
                        <span className={cx(squircle, TILE_TINT[p.id])}>
                          <Icon size={22} />
                        </span>
                        <span className="text-center leading-tight">{p.label}</span>
                      </button>
                    </li>
                  );
                })}
                <li className="snap-start">
                  <Popover open={customOpen} onClose={closeCustom}>
                    <button type="button" aria-expanded={customOpen} onClick={() => setCustomOpen((o) => !o)} className={tile}>
                      <span className={cx(squircle, "bg-violet-100 text-violet-700")}>
                        <Maximize2 size={20} />
                      </span>
                      Custom size
                    </button>
                  </Popover>
                </li>
                <li className="snap-start">
                  <button type="button" onClick={() => fileRef.current?.click()} className={tile}>
                    <span className={cx(squircle, "bg-emerald-100 text-emerald-700")}>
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
                <div role="dialog" aria-label="Custom size" className="absolute left-1/2 top-full z-[85] mt-1 w-80 max-w-[calc(100vw-7rem)] -translate-x-1/2 rounded-xl border border-neutral-200 bg-white p-4 shadow-2xl">
                  <CustomSizeForm onDone={closeCustom} />
                </div>
              )}
              <button type="button" aria-label="Scroll quick create left" onClick={() => scrollStrip(-1)} className="absolute -left-3 top-7 hidden h-8 w-8 items-center justify-center rounded-full bg-white shadow-md hover:bg-neutral-50 xl:flex">
                <ChevronLeft size={16} />
              </button>
              <button type="button" aria-label="Scroll quick create right" onClick={() => scrollStrip(1)} className="absolute -right-3 top-7 hidden h-8 w-8 items-center justify-center rounded-full bg-white shadow-md hover:bg-neutral-50 xl:flex">
                <ChevronRight size={16} />
              </button>
            </section>
          )}

          {error && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          {teamSearch && (
            <section aria-labelledby="home-team-search" className="mt-8" data-home-team-search="">
              <h2 id="home-team-search" className="mb-2 text-lg font-semibold">
                Kahani Team matches
              </h2>
              <TeamSearchResults
                q={query}
                compact
                onFolder={(id) => {
                  openTeamFolder(id);
                  goEditor("projects");
                }}
                onOpened={() => goEditor()}
                newTab
              />
            </section>
          )}

          {mode === "home" && (
            <section ref={designsRef} aria-labelledby="home-continue" className="mt-8 scroll-mt-4" data-designs-source={designs.source}>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 id="home-continue" className="text-lg font-semibold">
                  Continue designing
                </h2>
                <button type="button" onClick={() => goEditor("projects")} className="text-sm font-medium text-violet-700 hover:underline">
                  See all
                </button>
              </div>
              {(status === "signedIn" || designsTab === "starred") && (
                <div role="tablist" aria-label="Your designs" className="mb-3 flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-neutral-100 p-1 text-sm font-medium [scrollbar-width:none] sm:inline-flex">
                  {(status === "signedIn" ? (["mine", "shared", "team", "starred"] as const) : (["mine", "starred"] as const)).map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={designsTab === t}
                      data-designs-tab={t}
                      onClick={() => setDesignsTab(t)}
                      className={cx("inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3", designsTab === t ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900")}
                    >
                      {t === "mine" ? (
                        "My designs"
                      ) : t === "shared" ? (
                        <span>
                          Shared<span className="max-sm:sr-only"> with me</span>
                        </span>
                      ) : t === "team" ? (
                        "Kahani Team"
                      ) : (
                        <>
                          <Star size={13} className="text-amber-500" /> Starred
                        </>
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
              {designsTab === "starred" ? (
                <StarredList query={query} onOpenDrive={(id) => void open(id)} />
              ) : status === "signedIn" && designsTab === "team" ? (
                <TeamProjects layout="grid" onOpened={() => goEditor()} newTab />
              ) : showShared ? (
                <SharedWithMeList state={shared} layout="grid" filter={query} newTab />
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
                <>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(200px,100%),1fr))] gap-x-5 gap-y-6">
                    {shownCards.map((c) => (
                      <DesignCardView key={c.id} c={c} busy={false} onOpen={() => open(c.source === "browser" ? "local" : c.id)} />
                    ))}
                  </ul>
                  {designs.cards.length > HOME_CARDS_INITIAL && (
                    <div className="mt-5 flex justify-center">
                      <button type="button" data-home-show-more={expanded ? "less" : "more"} aria-expanded={expanded} onClick={() => setExpanded((x) => !x)} className="h-9 rounded-full border border-neutral-300 px-5 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
                        {expanded ? "Show less" : `Show more (${designs.cards.length - HOME_CARDS_INITIAL})`}
                      </button>
                    </div>
                  )}
                </>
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
                  <TemplateCard key={t.id} t={t} onUse={() => launchTemplate(t)} />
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
