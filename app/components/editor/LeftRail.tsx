"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, ChevronLeft, FolderOpen, LayoutGrid, LayoutTemplate, Palette, Shapes, Sparkles, Type, Upload, Wrench } from "lucide-react";
import { useEditor, getActivePage, type RailTab } from "@/store/editor";
import { cx } from "./ui";
import { ElementsPanel } from "./panels/ElementsPanel";
import { TextPanel } from "./panels/TextPanel";
import { UploadsPanel } from "./panels/UploadsPanel";
import { TemplatesPanel } from "./panels/TemplatesPanel";
import { PlaceholderPanel, ToolsPanel } from "./panels/MiscPanels";
import { BrandPanel } from "./panels/BrandPanel";
import { EffectsPanel } from "./panels/SidePanels";
import { FontPanel } from "./panels/FontPanel";
import { CropPanel, ImageEditPanel } from "./panels/ImagePanels";
import { finishCrop } from "./imageActions";
import { NotesPanel } from "./panels/NotesPanel";
import { ShadowPanel } from "./panels/ShadowPanel";
import { ChartPanel } from "./panels/ChartPanel";
import { AnimatePanel } from "./panels/AnimatePanel";
import { TransitionsPanel } from "./panels/TransitionsPanel";
import { ProjectsPanel } from "./panels/ProjectsPanel";
import { LayersPanel } from "./panels/LayersPanel";

const SIDE_TITLES = { effects: "Effects", font: "Font", image: "Edit image", crop: "Crop", notes: "Notes", shadow: "Shadows", chart: "Chart", animate: "Animate", transition: "Transitions", table: "Table design", form: "Form builder", layers: "Layers" } as const;

// Batch 10: the Table / Sheet design panel and the form builder are their own chunks.
const TableDesignPanel = dynamic(() => import("./panels/TableDesignPanel"), { ssr: false, loading: () => <div className="h-40" aria-busy /> });
const FormPanel = dynamic(() => import("./panels/FormPanel"), { ssr: false, loading: () => <div className="h-40" aria-busy /> });

const TABS: { id: RailTab; label: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { id: "ai", label: "AI", Icon: Sparkles },
  { id: "templates", label: "Templates", Icon: LayoutTemplate },
  { id: "elements", label: "Elements", Icon: Shapes },
  { id: "text", label: "Text", Icon: Type },
  { id: "brand", label: "Brand", Icon: Palette },
  { id: "uploads", label: "Uploads", Icon: Upload },
  { id: "tools", label: "Tools", Icon: Wrench },
  { id: "projects", label: "Projects", Icon: FolderOpen },
  { id: "apps", label: "Apps", Icon: LayoutGrid },
];

function PanelBody({ tab }: { tab: RailTab }) {
  switch (tab) {
    case "templates":
      return <TemplatesPanel />;
    case "elements":
      return <ElementsPanel />;
    case "text":
      return <TextPanel />;
    case "uploads":
      return <UploadsPanel />;
    case "brand":
      return <BrandPanel />;
    case "tools":
      return <ToolsPanel />;
    case "ai":
      return <PlaceholderPanel title="AI assistant" milestone="a later milestone" body="Describe what you want and get text, layouts or images as edits you can undo." />;
    case "projects":
      return <ProjectsPanel />;
    case "apps":
      return <PlaceholderPanel title="Apps" milestone="a later milestone" body="Sandboxed plugins that can add content to your design." />;
  }
}

/**
 * Drawer contents. On open the drawer takes its final width at once (the stage
 * resizes exactly once) and only the contents slide in, using a GPU-composited
 * transform + opacity animation. `will-change` is set for the animation alone.
 * Pointer events are off while it runs, so tiles sliding under a still cursor
 * cannot start hover previews. Reduced motion skips the animation.
 */
function DrawerContent({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const n = ref.current;
    if (!n || typeof n.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    n.style.willChange = "transform, opacity";
    n.style.pointerEvents = "none";
    const a = n.animate(
      [
        { transform: "translate3d(-12px, 0, 0)", opacity: 0 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      { duration: 160, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    const clear = () => {
      n.style.willChange = "";
      n.style.pointerEvents = "";
    };
    a.onfinish = clear;
    a.oncancel = clear;
    return () => a.cancel();
  }, []);
  return (
    <div ref={ref} data-drawer-content="" className="flex min-h-0 flex-1 flex-col">
      {children}
    </div>
  );
}

export function LeftRail() {
  const railTab = useEditor((s) => s.railTab);
  const drawerOpen = useEditor((s) => s.drawerOpen);
  const sidePanel = useEditor((s) => s.sidePanel);
  // Remount the chart panel per chart so a new chart opens on its Data tab.
  const selectedChartKey = useEditor((s) => (s.sidePanel === "chart" ? (s.selectedIds[0] ?? "none") : "none"));
  const active = TABS.find((t) => t.id === railTab)!;
  const hasSelection = useEditor((s) => s.selectedIds.length > 0);
  const isSheet = useEditor((s) => s.sidePanel === "table" && s.selectedIds.length === 1 && getActivePage().elements.some((e) => e.id === s.selectedIds[0] && e.type === "table" && !!e.sheet));
  const title = sidePanel === "animate" && !hasSelection ? "Page Animations" : isSheet ? "Sheet" : sidePanel ? SIDE_TITLES[sidePanel] : active.label;
  const wide = !sidePanel && railTab === "brand";
  const mid = !sidePanel && railTab === "templates";
  const asideRef = useRef<HTMLElement>(null);

  // Batch 18: phones open the editor with the canvas visible (the sheet opens from the dock).
  useEffect(() => {
    if (window.innerWidth < 768) useEditor.getState().setDrawerOpen(false);
  }, []);

  // Batch 18: below 1024 px the panel floats over the canvas (tablet overlay, mobile bottom sheet; globals.css),
  // so a tap outside it closes it. At 1024 px and up the panel is pinned and this does nothing.
  useEffect(() => {
    if (!drawerOpen || sidePanel) return;
    const onDown = (e: PointerEvent) => {
      if (window.innerWidth >= 1024) return;
      const t = e.target;
      if (!(t instanceof Element) || asideRef.current?.contains(t)) return;
      if (t.closest('[role="dialog"],[role="menu"],[role="listbox"],[data-kv-topbar]')) return;
      useEditor.getState().setDrawerOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [drawerOpen, sidePanel]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    const i = TABS.findIndex((t) => t.id === railTab);
    const next = TABS[(i + (e.key === "ArrowDown" ? 1 : -1) + TABS.length) % TABS.length];
    useEditor.setState({ railTab: next.id, drawerOpen: true, sidePanel: null });
    document.getElementById(`rail-tab-${next.id}`)?.focus();
  }

  return (
    <aside ref={asideRef} data-kv-rail="" aria-label="Side Panel" className="flex h-full shrink-0 border-r border-neutral-200 bg-white">
      <div role="tablist" data-kv-tabs="" aria-label="Side Panel" aria-orientation="vertical" onKeyDown={onKeyDown} className="flex w-[72px] flex-col items-center gap-1 overflow-y-auto border-r border-neutral-100 py-2">
        {TABS.map(({ id, label, Icon }) => {
          const selected = railTab === id && drawerOpen && !sidePanel;
          return (
            <button
              key={id}
              id={`rail-tab-${id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls="rail-panel"
              tabIndex={railTab === id ? 0 : -1}
              onClick={() => useEditor.getState().setRailTab(id)}
              className={cx(
                "flex w-16 flex-col items-center gap-1 rounded-lg py-2 text-[11px]",
                selected ? "bg-violet-50 text-violet-700" : "text-neutral-600 hover:bg-neutral-100",
              )}
            >
              <Icon size={20} />
              {label}
            </button>
          );
        })}
      </div>
      {drawerOpen && (
        <div
          id="rail-panel"
          data-kv-panel={wide ? "wide" : ""}
          role={sidePanel ? "region" : "tabpanel"}
          aria-label={title}
          // Width switches in one step (never animated: animating width reflows the
          // stage every frame). The scrolling body below carries the containment;
          // the frame itself must not, or the Collapse tab loses its z-order over the stage.
          className={cx("relative flex flex-col", wide ? "w-[560px]" : mid || sidePanel === "image" || sidePanel === "crop" || sidePanel === "chart" || sidePanel === "animate" || sidePanel === "transition" || sidePanel === "table" || sidePanel === "form" || sidePanel === "layers" ? "w-[340px]" : "w-[300px]")}
        >
          <DrawerContent>
          <div className="flex h-12 shrink-0 items-center gap-2 px-4">
            {sidePanel && (
              <button
                type="button"
                aria-label={`Close ${title.toLowerCase()} panel`}
                onClick={() => (sidePanel === "crop" ? finishCrop(false) : useEditor.getState().setSidePanel(null))}
                className="-ml-2 flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <h2 className="text-sm font-semibold">{title}</h2>
          </div>
          <div data-rail-body="" className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 [contain:layout_style_paint] [overflow-anchor:none] [scrollbar-gutter:stable]">
            {sidePanel === "effects" ? (
              <EffectsPanel />
            ) : sidePanel === "font" ? (
              <FontPanel />
            ) : sidePanel === "image" ? (
              <ImageEditPanel />
            ) : sidePanel === "crop" ? (
              <CropPanel />
            ) : sidePanel === "notes" ? (
              <NotesPanel />
            ) : sidePanel === "shadow" ? (
              <ShadowPanel showHeader />
            ) : sidePanel === "chart" ? (
              <ChartPanel key={selectedChartKey} />
            ) : sidePanel === "animate" ? (
              <AnimatePanel />
            ) : sidePanel === "transition" ? (
              <TransitionsPanel />
            ) : sidePanel === "table" ? (
              <TableDesignPanel />
            ) : sidePanel === "form" ? (
              <FormPanel />
            ) : sidePanel === "layers" ? (
              <LayersPanel />
            ) : (
              <PanelBody tab={railTab} />
            )}
          </div>
          </DrawerContent>
          <button
            type="button"
            aria-label="Collapse"
            data-kv-collapse=""
            title="Collapse panel"
            onClick={() => useEditor.getState().setDrawerOpen(false)}
            className="absolute -right-4 top-1/2 z-10 flex h-16 w-4 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-neutral-200 bg-white text-neutral-500 hover:text-neutral-900"
          >
            <ChevronLeft size={14} />
          </button>
        </div>
      )}
    </aside>
  );
}
