"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, Pencil, Star } from "lucide-react";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { showToast, useApp } from "@/store/app";
import { activeRoleOf } from "@/lib/drive/rbac";
import { classifyDesignType } from "@/lib/designType";
import { saveVersion } from "@/lib/versionHistory";
import { openSaveTemplateDialog } from "@/store/savedTemplates";
import { openTeamFolder, starKey, useWorkspace, useWorkspaceNav, type StarEntry } from "@/store/workspace";
import { SizeFields } from "@/components/ui/DimensionInput";
import { CUSTOM_MAX, CUSTOM_MIN, parseCustomSize } from "@/lib/home";
import type { Unit } from "@/lib/units";
import { MenuList, cx, type MenuItem } from "./ui";
import { confirmReplace, exportDocumentJson, importDocumentFromFile } from "./docActions";
import { openDownloadPanel } from "./SharePopover";
import { newDesign, saveWithFeedback, signIn, trashFile } from "./drive/driveRuntime";
import { showProjects } from "./drive/DriveUI";
import { useTeamDesign } from "./drive/teamDesign";
import { useDismiss } from "./drive/AccountPopover";
import { uploadFromHome } from "../home/homeActions";

/**
 * Batch 34: the Canva-style File menu. Header: inline editable title and "Kahani Team · Presentation · By Asha ·
 * 1920px × 1080px". Then Create & import, View & guides, Save / organise / export / history, Tools / settings /
 * help. Viewport-clamped (scrolls on a short screen; flyouts are fixed so they never clip), Esc closes. Version
 * history and Keyboard shortcuts load on first open. No "Open in desktop app" / "Make available offline".
 */

const VersionHistoryDrawer = dynamic(() => import("./VersionHistoryDrawer").then((m) => m.VersionHistoryDrawer), { ssr: false });
const ShortcutsModal = dynamic(() => import("./ShortcutsModal").then((m) => m.ShortcutsModal), { ssr: false });

/** File › Create new design presets (px). */
export const CREATE_PRESETS = [
  { label: "Presentation", width: 1920, height: 1080 },
  { label: "Instagram Post", width: 1080, height: 1350 },
  { label: "Instagram Story", width: 1080, height: 1920 },
  { label: "Poster", width: 1414, height: 2000 },
  { label: "Business Card", width: 1050, height: 600 },
] as const;

/** New design: into the current Drive folder when signed in (no confirm: the open one is saved there). */
export function startNew(w: number, h: number) {
  if (useDrive.getState().status === "signedIn") void newDesign(useDrive.getState().folderId, w, h).catch(() => undefined);
  else if (confirmReplace()) useEditor.getState().newDocument(w, h);
}

/** The open design as a star entry (team design, Drive file, or the design kept in this browser). */
export function currentStar(): Omit<StarEntry, "key" | "at"> {
  const doc = useEditor.getState().doc;
  const team = useTeamDesign.getState().open;
  const fileId = useDrive.getState().fileId;
  const size = { width: doc.size.width, height: doc.size.height };
  if (team && team.docId === doc.id) return { source: "team", id: team.id, title: doc.title, ...size };
  if (fileId) return { source: "drive", id: fileId, title: doc.title, ...size };
  return { source: "local", id: "local", title: doc.title, ...size };
}

function useCurrentStarKey(): string {
  const docId = useEditor((s) => s.doc.id);
  const team = useTeamDesign((s) => (s.open && s.open.docId === docId ? s.open.id : null));
  const fileId = useDrive((s) => s.fileId);
  return team ? starKey("team", team) : fileId ? starKey("drive", fileId) : starKey("local", "local");
}

/** Images (and frames / graphics with a picture) that have no alternative text. */
export function missingAltText(): { count: number; firstId: string | null; pageId: string | null } {
  let count = 0;
  let firstId: string | null = null;
  let pageId: string | null = null;
  for (const p of useEditor.getState().doc.pages)
    for (const e of p.elements) {
      if (e.type !== "image") continue;
      if ((e.alt ?? "").trim()) continue;
      count++;
      if (!firstId) [firstId, pageId] = [e.id, p.id];
    }
  return { count, firstId, pageId };
}

export function checkAltText() {
  const r = missingAltText();
  if (!r.count) return showToast("Every image has alternative text.");
  const st = useEditor.getState();
  if (r.pageId && r.pageId !== st.activePageId) st.setActivePage(r.pageId);
  st.select([r.firstId!]);
  showToast(`${r.count} image${r.count === 1 ? " has" : "s have"} no alt text: the first one is selected (right-click › Alternative text).`);
}

/** Canvas-only print of the active page (@media print in globals.css hides everything else). */
export function printDesign() {
  useEditor.setState({ selectedIds: [], editingId: null });
  requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
}

function CustomSizeDialog({ onClose }: { onClose: () => void }) {
  const [size, setSize] = useState({ width: 1080, height: 1080 });
  const [unit, setUnit] = useState<Unit>("px");
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, ref, onClose);
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/30 p-4">
      <div ref={ref} role="dialog" aria-label="Custom size" className="w-80 max-w-full rounded-xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-2xl" onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
        <p className="mb-3 text-sm font-semibold">Create a custom size design</p>
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = parseCustomSize(size.width, size.height);
            if (!ok) return;
            onClose();
            startNew(ok.width, ok.height);
          }}
        >
          <SizeFields width={size.width} height={size.height} onChange={setSize} unit={unit} onUnit={setUnit} min={CUSTOM_MIN} max={CUSTOM_MAX} widthLabel="Custom width" heightLabel="Custom height" />
          <button type="submit" className="h-9 rounded-md bg-violet-600 text-sm font-medium text-white hover:bg-violet-700">
            Create new design
          </button>
        </form>
      </div>
    </div>
  );
}

function FilePanel({ onClose, onAddGuides, onUpload, onCustom }: { onClose: () => void; onAddGuides: () => void; onUpload: () => void; onCustom: () => void }) {
  const title = useEditor((s) => s.doc.title);
  const size = useEditor((s) => s.doc.size);
  const view = useEditor((s) => s.view);
  const showStrip = useEditor((s) => s.showStrip);
  const gridView = useEditor((s) => s.gridView);
  const saveState = useEditor((s) => s.saveState);
  const status = useDrive((s) => s.status);
  const sync = useDrive((s) => s.sync);
  const fileId = useDrive((s) => s.fileId);
  const user = useDrive((s) => s.user);
  const isOwner = useDrive((s) => activeRoleOf(s)) === "owner";
  const docId = useEditor((s) => s.doc.id);
  const team = useTeamDesign((s) => (s.open && s.open.docId === docId ? s.open : null));
  const prefs = useWorkspace((s) => s.prefs);
  const setPrefs = useWorkspace((s) => s.setPrefs);
  const starredKey = useCurrentStarKey();
  const starred = useWorkspace((s) => s.stars.some((e) => e.key === starredKey));
  const signedIn = status === "signedIn";
  const type = classifyDesignType(size);
  const where = team ? "Kahani Team" : signedIn ? "Your projects" : "This browser";
  const by = user?.displayName || user?.emailAddress || "you";
  const saving = signedIn ? sync === "saving" : saveState === "saving";
  const failed = signedIn ? sync === "error" : saveState === "error";
  const saveDetail = saving ? "Saving…" : failed ? "Not saved" : "All changes saved";
  const st = useEditor.getState;
  const toggleView = (k: "rulers" | "margins" | "bleed") => () => st().setView({ [k]: !st().view[k] });
  const dialog = (d: NonNullable<ReturnType<typeof useDrive.getState>["dialog"]>) => useDrive.getState().set({ dialog: d });
  const signInWhy = "Sign in with Google to keep designs in Your projects";

  const items: MenuItem[] = [
    {
      label: "Create new design",
      submenu: [...CREATE_PRESETS.map((p) => ({ label: p.label, detail: `${p.width}×${p.height}`, onSelect: () => startNew(p.width, p.height) })), "divider" as const, { label: "Custom size…", onSelect: onCustom }],
    },
    { label: "Upload files", onSelect: onUpload },
    signedIn ? { label: "Make a copy…", onSelect: () => dialog({ kind: "saveAs", name: `Copy of ${title || "design"}` }) } : { label: "Make a copy…", disabled: true, title: signInWhy },
    "divider",
    {
      label: "Page view",
      submenu: [
        { label: "Show thumbnails", checked: showStrip && !gridView, onSelect: () => (st().setGridView(false), st().setShowStrip(true)) },
        { label: "Grid view", checked: gridView, onSelect: () => st().setGridView(true) },
        { label: "Hide thumbnails", checked: !showStrip && !gridView, onSelect: () => (st().setGridView(false), st().setShowStrip(false)) },
      ],
    },
    {
      label: "Rulers and guides",
      submenu: [
        { label: "Show rulers", hint: "Shift+R", checked: view.rulers, onSelect: toggleView("rulers") },
        { label: "Show guides", checked: prefs.showGuides, onSelect: () => setPrefs({ showGuides: !prefs.showGuides }) },
        { label: "Add guides…", onSelect: onAddGuides },
        "divider",
        { label: "Show margins", checked: view.margins, onSelect: toggleView("margins") },
        { label: "Show print bleed", checked: view.bleed, onSelect: toggleView("bleed") },
        "divider",
        { label: "Lock guides", checked: prefs.lockGuides, onSelect: () => setPrefs({ lockGuides: !prefs.lockGuides }) },
        { label: "Clear guides", onSelect: () => st().clearRulerGuides() },
      ],
    },
    "divider",
    {
      label: "Save",
      detail: saveDetail,
      hint: "Ctrl+S",
      onSelect: () => {
        void saveVersion(st().doc, "Saved").catch(() => undefined);
        if (signedIn) void saveWithFeedback();
        else if (status === "expired") void signIn();
        else showToast("Saved in this browser. Sign in to keep it in Google Drive.");
      },
    },
    ...(signedIn ? [{ label: "Save to folder…", onSelect: () => dialog({ kind: "saveTo" }) }] : []),
    { label: "Save as Brand Template…", onSelect: () => openSaveTemplateDialog() },
    {
      label: starred ? "Starred ★" : "Star",
      onSelect: () => {
        const on = useWorkspace.getState().toggleStar(currentStar());
        showToast(on ? "Starred: find it in Home › Starred" : "Removed from Starred");
      },
    },
    {
      label: "Move",
      submenu: [
        {
          label: "To a folder in Your projects…",
          disabled: !signedIn || !fileId,
          title: signedIn ? "Save the design first" : signInWhy,
          onSelect: () => fileId && dialog({ kind: "move", fileId, name: title, fromFolderId: useDrive.getState().folderId }),
        },
        {
          label: "To Kahani Team…",
          disabled: !signedIn,
          title: signInWhy,
          onSelect: () => {
            openTeamFolder(team?.folderId ?? null);
            showProjects();
          },
        },
      ],
    },
    { label: "Download", onSelect: openDownloadPanel },
    { label: "Print", hint: "Ctrl+P", onSelect: printDesign },
    { label: "Version history", onSelect: () => useWorkspaceNav.setState({ versionsOpen: true }) },
    {
      label: "Move to trash",
      disabled: team ? !team.canEdit : !fileId || !isOwner, // Batch 21: only the owner deletes
      title: team || fileId ? undefined : "Only designs saved in Google Drive can be trashed",
      onSelect: () => {
        if (team) {
          if (!confirm(`Delete the team design “${title}” for everyone?`)) return;
          void import("@/lib/teamDrive/client").then(({ teamDrive }) =>
            teamDrive.deleteItem(team.id).then(
              () => (useTeamDesign.setState({ open: null }), showToast("Team design deleted")),
              (e: Error) => showToast(e.message),
            ),
          );
          return;
        }
        if (fileId && confirm(`Move “${title}” to the trash? You can restore it from Projects › Trash.`)) void trashFile(fileId).catch(() => undefined);
      },
    },
    "divider",
    { label: "Find and replace text", hint: "Ctrl+F", onSelect: () => st().openFind("find") },
    {
      label: "Settings",
      submenu: [
        { label: "Snap to guides", checked: prefs.snap, onSelect: () => setPrefs({ snap: !prefs.snap }) },
        { label: "Auto-save", checked: prefs.autosave, onSelect: () => setPrefs({ autosave: !prefs.autosave }) },
        "divider",
        { label: "Import JSON…", onSelect: () => confirmReplace() && importDocumentFromFile() },
        { label: "Export JSON", onSelect: exportDocumentJson },
      ],
    },
    {
      label: "Accessibility",
      submenu: [
        { label: "High-contrast focus", checked: prefs.highContrast, onSelect: () => setPrefs({ highContrast: !prefs.highContrast }) },
        { label: "Reduce motion", checked: prefs.reduceMotion, onSelect: () => setPrefs({ reduceMotion: !prefs.reduceMotion }) },
        { label: "Check alt text", onSelect: checkAltText },
      ],
    },
    { label: "Help", submenu: [{ label: "Keyboard shortcuts", hint: "?", onSelect: () => useWorkspaceNav.setState({ shortcutsOpen: true }) }] },
  ];

  return (
    <div data-kv-menu-pop="" data-file-menu="" className="absolute left-0 top-full z-50 mt-1 flex max-h-[calc(100dvh-4rem)] w-[min(20rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white text-neutral-800 shadow-2xl">
      <div className="shrink-0 border-b border-neutral-100 px-3 pb-2.5 pt-3">
        <label className="group flex items-center gap-1.5 rounded-md px-1 hover:bg-neutral-50 focus-within:bg-neutral-50">
          <input
            aria-label="Design name"
            data-file-title=""
            value={title}
            maxLength={200}
            onChange={(e) => st().setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key !== "Escape") e.stopPropagation();
            }}
            className="h-8 min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-neutral-900 outline-none"
          />
          <Pencil size={14} aria-hidden className="shrink-0 text-neutral-400 group-hover:text-neutral-700" />
        </label>
        <p data-file-meta="" className="mt-0.5 flex flex-wrap items-center gap-x-1 px-1 text-xs text-neutral-500">
          {starred && <Star size={11} aria-label="Starred" className="fill-amber-400 text-amber-500" />}
          <span>{where}</span>
          <span aria-hidden>·</span>
          <span>{type.label}</span>
          <span aria-hidden>·</span>
          <span className="max-w-[9rem] truncate">By {by}</span>
          <span aria-hidden>·</span>
          <span className="whitespace-nowrap">
            {size.width}px × {size.height}px
          </span>
        </p>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <MenuList items={items} onDone={onClose} label="File" fixedSub className="rounded-none border-0 shadow-none" />
      </div>
    </div>
  );
}

/** File › Upload files: a one-off picker (nothing stays mounted in the DOM), then the same upload path as Home. */
function pickUploads() {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml";
  input.addEventListener("change", () => {
    const files = input.files;
    if (files?.length) void uploadFromHome(Array.from(files)).then((n) => showToast(n ? `Uploaded ${n} file${n === 1 ? "" : "s"}` : "Those files couldn't be read"));
  });
  input.click();
}

/** Top-bar File button + panel + the lazily loaded File dialogs (Version history, Keyboard shortcuts, Custom size). */
export function FileMenu({ onAddGuides }: { onAddGuides: () => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, ref, close);
  const versionsOpen = useWorkspaceNav((s) => s.versionsOpen);
  const shortcutsOpen = useWorkspaceNav((s) => s.shortcutsOpen);
  // Leaving for Home closes the menu.
  useEffect(() => useApp.subscribe((s) => s.view === "home" && setOpen(false)), []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="File"
        onClick={() => setOpen((o) => !o)}
        className={cx("inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-sm hover:bg-white/15", open && "bg-white/15")}
      >
        File <ChevronDown size={14} />
      </button>
      {open && <FilePanel onClose={close} onAddGuides={onAddGuides} onUpload={pickUploads} onCustom={() => setCustom(true)} />}
      {custom && <CustomSizeDialog onClose={() => setCustom(false)} />}
      {versionsOpen && <VersionHistoryDrawer onClose={() => useWorkspaceNav.setState({ versionsOpen: false })} />}
      {shortcutsOpen && <ShortcutsModal onClose={() => useWorkspaceNav.setState({ shortcutsOpen: false })} />}
    </div>
  );
}
