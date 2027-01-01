"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEditor } from "@/store/editor";
import { openUploadImport, useWorkspace, useWorkspaceNav } from "@/store/workspace";
import { isOneShot, parseLaunch, type LaunchIntent } from "@/lib/editorLaunch";
import { TEMPLATES } from "@/lib/templates";
import { createDesign, goEditor, startFromTemplate } from "../home/homeActions";
import { openTeamDesign } from "./drive/teamDesign";
import { useShortcuts } from "@/hooks/useShortcuts";
import { parseDocument, serializeDocument } from "@/lib/io";
import { loadDocumentFonts } from "@/lib/fonts";
import { DrawDock } from "./DrawDock";
import { TopBar } from "./TopBar";
import { LeftRail } from "./LeftRail";
import { Stage } from "./Stage";
import { ContextToolbar } from "./ContextToolbar";
import { PageStrip } from "./PageStrip";
import { BottomBar } from "./BottomBar";
import { PresentMode } from "./PresentMode";
import { DOC_STORAGE_KEY as STORAGE_KEY } from "@/lib/viewSource";
import { GridView } from "./GridView";
import { CommentCard } from "./CommentCard";
import { FindReplaceBar } from "./FindReplaceBar";
import { DEFAULT_VIEW, RECENTS_MAX, type ViewPrefs } from "@/store/editor";
import { RECENTS_STORAGE_KEY, mergeRecents, parseRecents, serializeRecents } from "@/lib/recents";
import { FONT_RECENTS_KEY, mergeFontRecents, parseFontRecents, serializeFontRecents } from "@/lib/fontRecents";
import { useDrive } from "@/store/drive";
import { initDrive, openDesign, watchDocument, watchUserData } from "./drive/driveRuntime";
import { isDriveId } from "@/lib/drive/config";
import { DriveError } from "@/lib/drive/client";
import { DriveDialogHost, SessionExpiredBanner } from "./drive/DriveUI";
import { SignOutDialogHost } from "./drive/SignOutDialog";
import { SaveTemplateDialogHost } from "./SaveTemplateDialog";
import { showToast, useApp } from "@/store/app";
import { persistElementsPrefs } from "@/store/elements";
import { Toaster } from "./Toaster";
import { ElementContextMenu } from "./ContextMenu";
import { HomeDashboard } from "../home/HomeDashboard";

const VIEW_KEY = "easel:view:v1";

/** Batch 35 (lazy): the Upload & Import dialog, loaded on first use. */
const UploadImportModal = dynamic(() => import("./UploadImportModal"), { ssr: false });
function UploadImportHost() {
  const open = useWorkspaceNav((s) => s.uploadImport !== null);
  return open ? <UploadImportModal /> : null;
}

/**
 * Batch 35: run a validated one-shot launch (a Home card / squircle / template / Kanvas AI opened in a new tab)
 * once the session is back. Nothing here trusts the URL beyond lib/editorLaunch's allowlists.
 */
export async function runLaunch(l: LaunchIntent): Promise<void> {
  switch (l.kind) {
    case "new":
      await createDesign({ width: l.width, height: l.height });
      return;
    case "template": {
      const t = TEMPLATES.find((x) => x.id === l.id);
      if (!t) return showToast("That template isn't available.");
      await startFromTemplate(t);
      return;
    }
    case "panel":
      goEditor(l.panel);
      return;
    case "teamFile":
      goEditor();
      await openTeamDesign({ id: l.id, name: "Kahani Team design" }, null).catch((e: Error) => showToast(e.message));
      return;
    case "importTeamPdf":
      goEditor();
      openUploadImport({ source: "launch", teamPdf: { id: l.id, name: "Kahani Team PDF" } });
      return;
    case "file":
      return;
  }
}

/** Rulers / margins / bleed / units / notes size persist per browser (never in the document). */
function useViewPrefs() {
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null") as Partial<ViewPrefs> | null;
      if (raw && typeof raw === "object") {
        const v: ViewPrefs = { ...DEFAULT_VIEW };
        for (const k of ["rulers", "margins", "bleed"] as const) if (typeof raw[k] === "boolean") v[k] = raw[k];
        if (raw.unit && ["px", "in", "mm", "cm"].includes(raw.unit)) v.unit = raw.unit;
        if (raw.notesSize && ["small", "medium", "large"].includes(raw.notesSize)) v.notesSize = raw.notesSize;
        useEditor.getState().setView(v);
      }
    } catch {
      /* ignore corrupt prefs */
    }
    return useEditor.subscribe((s, prev) => {
      if (s.view !== prev.view) localStorage.setItem(VIEW_KEY, JSON.stringify(s.view));
    });
  }, []);
}

/** Batch 4E-1: Elements › Recently used persists per browser (validated on load). */
function useRecentsPersistence() {
  useEffect(() => {
    try {
      const stored = parseRecents(localStorage.getItem(RECENTS_STORAGE_KEY), RECENTS_MAX);
      if (stored.length) useEditor.setState((s) => ({ recents: mergeRecents(s.recents, stored, RECENTS_MAX) }));
      // Batch 4E-2: recently used fonts (same envelope format).
      const fonts = parseFontRecents(localStorage.getItem(FONT_RECENTS_KEY));
      if (fonts.length) useEditor.setState((s) => ({ recentFonts: mergeFontRecents(s.recentFonts, fonts) }));
    } catch {
      /* storage unavailable */
    }
    // Batch 6A: starred Elements + recent element searches (signed-out fallback; Drive merges on sign-in).
    const unElements = persistElementsPrefs();
    const unRecents = useEditor.subscribe((s, prev) => {
      try {
        if (s.recents !== prev.recents) localStorage.setItem(RECENTS_STORAGE_KEY, serializeRecents(s.recents));
        if (s.recentFonts !== prev.recentFonts) localStorage.setItem(FONT_RECENTS_KEY, serializeFontRecents(s.recentFonts));
      } catch {
        /* quota / private mode: recents stay in memory */
      }
    });
    return () => {
      unElements();
      unRecents();
    };
  }, []);
}

/**
 * Batch 5: Google Drive. Restores the tab's session, autosaves the open design
 * to Drive while signed in, and syncs brand kits / recents. The browser
 * autosave below keeps running in every state (signed out, offline, expired).
 */
function useDriveSync() {
  const router = useRouter();
  // Batch 21: a design this account may only view is never edited here: /view/<id> instead (client navigation).
  const viewOnly = useDrive((s) => s.viewOnly);
  useEffect(() => {
    if (!viewOnly) return;
    useDrive.getState().set({ viewOnly: null });
    router.replace("/view/" + encodeURIComponent(viewOnly));
  }, [viewOnly, router]);
  useEffect(() => {
    const landing = landingFromUrl();
    // Batch 19: /?file=<driveFileId> ("Edit in Kanvas" / "Make a copy" on /view) opens that Drive design in the editor.
    const file = new URLSearchParams(location.search).get("file");
    const openFile = file && isDriveId(file) ? file : null;
    // Batch 35: a one-shot launch from Home (new tab): read once, scrubbed from the address bar at once.
    const launch = openFile ? null : parseLaunch(location.search);
    if (launch && isOneShot(launch)) {
      try {
        window.history.replaceState(window.history.state, "", "/?view=editor");
      } catch {
        /* history unavailable */
      }
      useApp.getState().set({ view: "editor" });
    }
    if (!launch && (landing === "home" || landing === "templates")) useApp.getState().set({ view: "home", homeMode: landing });
    void initDrive().then((r) => {
      if (launch && isOneShot(launch)) {
        if (r === "restored") void runLaunch(launch);
        return;
      }
      if (openFile) {
        window.history.replaceState(null, "", "/?view=editor");
        if (r !== "restored") return;
        useApp.getState().set({ view: "editor" });
        void openDesign(openFile).then(
          (role) => role !== "viewer" && showToast("Opened from Google Drive: changes save to this design"),
          (e) => {
            // Batch 21: a design this account can't open for editing (someone else's, not shared for editing with
            // this app's access) is never edited here: fail closed to the read-only /view/<id> page.
            if (e instanceof DriveError && (e.kind === "notFound" || e.kind === "permission")) useDrive.getState().set({ viewOnly: openFile });
            else showToast(useDrive.getState().syncError ?? "This design couldn't be opened from Google Drive.");
          },
        );
        return;
      }
      // Batch 5B: a reconnected session lands on Home, unless the user already started working or asked for the editor.
      const untouched = !useEditor.getState().selectedIds.length && useApp.getState().view === "editor" && !useEditor.temporal.getState().pastStates.length;
      if (r === "restored" && landing === null && untouched) useApp.getState().set({ view: "home", homeMode: "home" });
    });
    const unDoc = watchDocument();
    const unUser = watchUserData();
    const onUnload = (e: BeforeUnloadEvent) => {
      const d = useDrive.getState();
      if (d.status === "signedIn" && d.sync === "saving") e.preventDefault(); // unsaved Drive changes (still kept in this browser)
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      unDoc();
      unUser();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);
}

/**
 * Batch 26: the address bar names the open Drive design (`/?file=<id>`), so a refresh (F5)
 * reopens exactly that design (the session itself comes back from the HttpOnly session cookie,
 * AuthGate). `replaceState` keeps the router's own history state and adds no entry, so the
 * Batch 19 Back / Forward lock is unaffected. Home drops the parameter. Declared after
 * useDriveSync, so an incoming `?file=` is read before this rewrites the URL.
 */
export function syncFileUrl(win: Pick<Window, "location" | "history"> = window) {
  if (win.location.pathname !== "/") return;
  const d = useDrive.getState();
  const view = useApp.getState().view;
  const cur = new URLSearchParams(win.location.search);
  let want: string | null = null;
  if (view === "editor" && d.status === "signedIn" && d.fileId && !d.opening && isDriveId(d.fileId)) {
    if (cur.get("file") !== d.fileId) want = `/?file=${encodeURIComponent(d.fileId)}`;
  } else if (view === "home" && cur.has("file")) want = "/";
  if (!want) return;
  try {
    win.history.replaceState(win.history.state, "", want);
  } catch {
    /* history unavailable */
  }
}

function useFileUrl() {
  useEffect(() => {
    const sync = () => syncFileUrl();
    const a = useDrive.subscribe(sync);
    const b = useApp.subscribe(sync);
    return () => {
      a();
      b();
    };
  }, []);
}

/** Browser autosave: always on, the fallback when signed out / offline (Drive sync is useDriveSync). */
function useLocalAutosave() {
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const r = parseDocument(saved);
      if (r.ok) useEditor.getState().loadDocument(r.doc);
    }
    // Fetch the web fonts the document uses (text re-measures once document.fonts is ready).
    void loadDocumentFonts(useEditor.getState().doc.pages);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => {
      timer = undefined;
      try {
        localStorage.setItem(STORAGE_KEY, serializeDocument(useEditor.getState().doc));
        useEditor.getState().setSaveState("saved");
      } catch {
        useEditor.getState().setSaveState("error");
      }
    };
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.doc === prev.doc) return;
      useEditor.getState().setSaveState("saving");
      clearTimeout(timer);
      timer = setTimeout(write, 600);
    });
    // Batch 5B: a reload / tab close right after opening or editing a design must not lose it (flush the pending write).
    const flush = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      write();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      unsub();
      clearTimeout(timer);
      window.removeEventListener("pagehide", flush);
    };
  }, []);
}

/** Keep UI references valid after undo/redo or import. */
function useConsistency() {
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.doc === prev.doc) return;
        const page = s.doc.pages.find((p) => p.id === s.activePageId);
        if (!page) {
          useEditor.setState({ activePageId: s.doc.pages[0].id, selectedIds: [], editingId: null });
          return;
        }
        const ids = new Set(page.elements.map((e) => e.id));
        if (s.selectedIds.some((id) => !ids.has(id)))
          useEditor.setState({ selectedIds: s.selectedIds.filter((id) => ids.has(id)) });
        if (s.editingId && !ids.has(s.editingId)) useEditor.setState({ editingId: null });
        const c = s.comments;
        if (c?.threadId && !(page.comments ?? []).some((t) => t.id === c.threadId)) useEditor.setState({ comments: { threadId: null, composeFor: null } });
      }),
    [],
  );
}

/**
 * Batch 5B landing: `?view=home` opens Home; otherwise Home is the landing
 * view once a stored Google session reconnects on load (signed-out visitors
 * and direct editor links keep landing in the editor).
 */
function landingFromUrl(): "home" | "templates" | "editor" | null {
  const q = new URLSearchParams(location.search).get("view");
  return q === "home" || q === "templates" || q === "editor" ? q : null;
}

/** Batch 34: File › Accessibility (high-contrast focus, reduced motion) as attributes on <html>. */
function useA11yPrefs() {
  const highContrast = useWorkspace((s) => s.prefs.highContrast);
  const reduceMotion = useWorkspace((s) => s.prefs.reduceMotion);
  useEffect(() => {
    const el = document.documentElement;
    if (highContrast) el.setAttribute("data-a11y-contrast", "high");
    else el.removeAttribute("data-a11y-contrast");
    if (reduceMotion) el.setAttribute("data-a11y-motion", "reduce");
    else el.removeAttribute("data-a11y-motion");
  }, [highContrast, reduceMotion]);
}

export default function Editor() {
  const showStrip = useEditor((s) => s.showStrip);
  const presenting = useEditor((s) => s.presenting);
  const gridView = useEditor((s) => s.gridView);
  const view = useApp((s) => s.view);
  useShortcuts();
  useViewPrefs();
  useA11yPrefs();
  useRecentsPersistence();
  useLocalAutosave();
  useDriveSync();
  useFileUrl();
  useConsistency();

  return (
    <>
    <div data-kv-editor="" inert={view === "home"} aria-hidden={view === "home" || undefined} className="flex h-dvh flex-col overflow-hidden bg-neutral-100 text-neutral-900">
      <a href="#canvas" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to canvas
      </a>
      <h1 className="sr-only">Kanvas editor</h1>
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {!gridView && <LeftRail />}
        {gridView ? (
          <main id="canvas" aria-label="Pages grid" className="relative flex min-w-0 flex-1 flex-col">
            <GridView />
          </main>
        ) : (
          <main id="canvas" aria-label="Canvas" className="relative flex min-w-0 flex-1 flex-col">
            <ContextToolbar />
            <Stage />
            <CommentCard />
            <FindReplaceBar />
            <DrawDock />
            {showStrip && <PageStrip />}
          </main>
        )}
      </div>
      <BottomBar />
      {presenting && <PresentMode />}
      <ElementContextMenu />
    </div>
    {view === "home" && <HomeDashboard />}
    <DriveDialogHost />
    <SessionExpiredBanner />
    <SaveTemplateDialogHost />
    <SignOutDialogHost />
    <UploadImportHost />
    <Toaster />
    </>
  );
}
