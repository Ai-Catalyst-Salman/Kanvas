"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Eye, Home, Maximize, MessageSquare, MonitorPlay, Play, Redo2, Undo2 } from "lucide-react";
import { useEditor, useHistory, undo, redo } from "@/store/editor";
import { writePreviewSnapshot } from "@/lib/viewSource";
import { Menu } from "./ui";
import { ShareButton } from "./SharePopover";
import { ResizePopover } from "./ResizePopover";
import { AddGuidesDialog } from "./AddGuidesDialog";
import { confirmReplace, exportDocumentJson, importDocumentFromFile } from "./docActions";
import { AccountBadge, SaveStatus, useDriveFileItems } from "./drive/DriveUI";
import { openSaveTemplateDialog } from "@/store/savedTemplates";
import { goHome } from "../home/homeActions";
import { newDesign } from "./drive/driveRuntime";
import { useDrive } from "@/store/drive";
import { AdminLink } from "../admin/AdminLink";

/** New design: into the current Drive folder when signed in (no confirm: the open one is saved there). */
function startNew(w: number, h: number) {
  if (useDrive.getState().status === "signedIn") void newDesign(useDrive.getState().folderId, w, h).catch(() => undefined);
  else if (confirmReplace()) useEditor.getState().newDocument(w, h);
}

export { exportDocumentJson, importDocumentFromFile } from "./docActions";

/** Present split button: main segment starts full screen; the chevron lists present modes (parity spec batch 4 §4). */
function PresentSplit() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>('[role="menu"] [role="menuitem"]')?.focus();
  }, [open]);
  const modes = [
    { label: "Full screen", desc: "Present in full screen", Icon: Maximize, run: () => useEditor.getState().setPresenting(true) },
    {
      label: "Presenter view",
      desc: "Current and next slide, notes, timers and controls (P)",
      Icon: MonitorPlay,
      run: () => {
        useEditor.getState().setPresenterView(true);
        useEditor.getState().setPresenting(true);
      },
    },
    { label: "Client view", desc: "Open the view-only preview in a new tab", Icon: Eye, run: () => window.open(writePreviewSnapshot(useEditor.getState().doc), "_blank", "noopener") },
  ];
  return (
    <div ref={ref} data-kv-present="" className="relative flex">
      <button
        role="menuitem"
        type="button"
        aria-label="Present"
        title="Present full screen"
        onClick={() => useEditor.getState().setPresenting(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-l-md bg-white/15 pl-3 pr-2.5 text-sm font-medium hover:bg-white/25"
      >
        <Play size={16} /> <span className="kv-label">Present</span>
      </button>
      <button
        role="menuitem"
        type="button"
        aria-label="All present modes"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-r-md border-l border-white/25 bg-white/15 hover:bg-white/25"
      >
        <ChevronDown size={16} className={open ? "rotate-180 transition" : "transition"} />
      </button>
      {open && (
        <div role="menu" aria-label="Present modes" className="absolute right-0 top-full z-[60] mt-2 w-80 rounded-xl border border-neutral-200 bg-white p-1.5 text-neutral-900 shadow-2xl">
          {modes.map(({ label, desc, Icon, run }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                run();
              }}
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none"
            >
              <Icon size={20} className="mt-0.5 shrink-0 text-neutral-700" />
              <span>
                <span className="block text-sm">{label}</span>
                <span className="block text-xs text-neutral-500">{desc}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "View all comments" (parity §6): opens the comment card on the page's first thread. */
function CommentsButton() {
  const count = useEditor((s) => s.doc.pages.reduce((n, p) => n + (p.comments ?? []).filter((t) => !t.resolved).length, 0));
  const open = useEditor((s) => s.comments !== null);
  return (
    <button
      role="menuitem"
      type="button"
      aria-label="View all comments"
      data-kv-comments=""
      aria-haspopup="dialog"
      aria-expanded={open}
      title="View all comments"
      onClick={() => {
        const st = useEditor.getState();
        if (open) return st.setComments(null);
        const page = st.doc.pages.find((p) => p.id === st.activePageId);
        const first = (page?.comments ?? []).find((t) => !t.resolved) ?? page?.comments?.[0];
        st.setComments({ threadId: first?.id ?? null, composeFor: first ? null : "" });
      }}
      className={`relative inline-flex h-9 w-9 items-center justify-center rounded-md ${open ? "bg-white/30" : "bg-white/15 hover:bg-white/25"}`}
    >
      <MessageSquare size={17} />
      {count > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-amber-400 px-1 text-[10px] font-semibold leading-4 text-neutral-900">{count}</span>}
    </button>
  );
}

export function TopBar() {
  const title = useEditor((s) => s.doc.title);
  const saveState = useEditor((s) => s.saveState);
  const view = useEditor((s) => s.view);
  const [guidesDialog, setGuidesDialog] = useState(false);
  const { canUndo, canRedo } = useHistory();
  const driveItems = useDriveFileItems();
  const toggle = (k: "rulers" | "margins" | "bleed") => () => useEditor.getState().setView({ [k]: !useEditor.getState().view[k] });

  return (
    <header data-kv-topbar="" className="flex h-14 shrink-0 items-center gap-1 bg-gradient-to-r from-violet-700 to-indigo-600 px-3 text-white">
      <div role="menubar" aria-label="Main" aria-orientation="horizontal" className="flex flex-1 items-center gap-1">
        <div className="flex items-center gap-1" role="group" aria-label="Document controls">
          <span data-kv-wordmark="" className="mr-2 select-none font-semibold tracking-tight">Kanvas</span>
          <button
            role="menuitem"
            type="button"
            aria-label="Home"
            title="Home: your designs, templates and account"
            onClick={() => goHome()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-white/15"
          >
            <Home size={18} />
          </button>
          <Menu
            label="File"
            trigger={<>File <ChevronDown size={14} /></>}
            items={[
              { label: "New presentation (1920×1080)", onSelect: () => startNew(1920, 1080) },
              { label: "New poster (1414×2000)", onSelect: () => startNew(1414, 2000) },
              "divider",
              ...driveItems,
              { label: "Save as template…", onSelect: () => openSaveTemplateDialog() },
              "divider",
              { label: "Find and replace", hint: "Ctrl+F", onSelect: () => useEditor.getState().openFind("find") },
              "divider",
              {
                label: "Rulers and guides",
                submenu: [
                  { label: "Show rulers and guides", hint: "Shift+R", checked: view.rulers, onSelect: toggle("rulers") },
                  { label: "Add guides…", onSelect: () => setGuidesDialog(true) },
                  "divider",
                  { label: "Show margins", checked: view.margins, onSelect: toggle("margins") },
                  { label: "Show print bleed", checked: view.bleed, onSelect: toggle("bleed") },
                ],
              },
              "divider",
              { label: "Import JSON…", onSelect: () => confirmReplace() && importDocumentFromFile() },
              { label: "Export JSON", onSelect: exportDocumentJson },
            ]}
          />
          <ResizePopover />
          <div data-kv-divider="" className="mx-1 h-6 w-px bg-white/25" />
          <button role="menuitem" type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo} className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-white/15 disabled:opacity-40">
            <Undo2 size={18} />
          </button>
          <button role="menuitem" type="button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo} className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-white/15 disabled:opacity-40">
            <Redo2 size={18} />
          </button>
          <SaveStatus local={saveState} />
        </div>

        <div data-kv-title="" className="flex flex-1 justify-center">
          <input
            aria-label="Design title"
            value={title}
            onChange={(e) => useEditor.getState().setTitle(e.target.value)}
            className="w-72 rounded-md bg-transparent px-2 py-1 text-center text-sm outline-none hover:bg-white/10 focus:bg-white/15"
          />
        </div>

        <div className="flex items-center gap-2" role="group" aria-label="Share and publish">
          <CommentsButton />
          <PresentSplit />
          <ShareButton />
          <AdminLink variant="topbar" />
          <AccountBadge />

        </div>
      </div>
      {guidesDialog && <AddGuidesDialog onClose={() => setGuidesDialog(false)} />}
    </header>
  );
}
