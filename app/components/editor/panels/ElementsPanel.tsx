"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { FrameMaskKind, ShapeElement } from "@/lib/schema";
import { FRAME_MASKS } from "@/lib/frames";
import { FrameGraphic } from "../ElementView";
import { SHAPE_PRESETS, SHAPE_SECTIONS, searchPresets, shapeGeometry, linearVector, type ShapePreset } from "@/lib/shapes";
import { createFrame, shapeDefaults } from "@/lib/factory";
import { chartPreset } from "@/lib/chartCatalog";
import { searchGraphics, searchStickers } from "@/lib/graphics";
import { sanitizeSvg } from "@/lib/sanitize";
import { useEditor } from "@/store/editor";
import type { InsertPayload } from "../Stage";
import { SearchBox, SectionTitle, cx } from "../ui";
import { GridsSection, TablesSection, gridHits, tableHits } from "./DataElements";
import { ChartLibrary, ChartLibraryBody, ChartResults, ChartThumb, ChartsSection, chartHitCount } from "./ChartLibrary";
import { GRAPHIC_SAMPLER, GraphicCategories, GraphicGrid, STICKERS, SeeAll, StickerGrid } from "./GraphicsLibrary";
import { dragProps, insertAtCenter } from "./insert";
import { IconGrid, useIconSearch } from "./IconPicker";
import { PhotoGrid, StockIconResults, TopicChips, usePhotoSearch } from "./StockMedia";

/**
 * Elements drawer (batch 4E-1 layout): a sticky search box with category
 * pills (All, Graphics, Photos, Shapes, Lines, Frames, Grids, Charts,
 * Stickers). The pills filter both browsing and search results. Photos,
 * Icons and the full Charts library open as sub-views with a back button.
 */
export const ELEMENT_PILLS = [
  { id: "all", label: "All" },
  { id: "graphics", label: "Graphics" },
  { id: "photos", label: "Photos" },
  { id: "shapes", label: "Shapes" },
  { id: "lines", label: "Lines" },
  { id: "frames", label: "Frames" },
  { id: "grids", label: "Grids" },
  { id: "charts", label: "Charts" },
  { id: "stickers", label: "Stickers" },
] as const;

type Pill = (typeof ELEMENT_PILLS)[number]["id"];
type View = { kind: "root" } | { kind: "charts" } | { kind: "photos" } | { kind: "icons" };

/** Mini rendering of an empty frame with the real frame geometry. */
function FrameThumb({ mask, box = 64 }: { mask: FrameMaskKind; box?: number }) {
  const def = FRAME_MASKS.find((m) => m.mask === mask)!;
  const s = box / Math.max(def.width, def.height);
  const el = useMemo(() => createFrame(mask, 0, 0), [mask]);
  return (
    <span className="block" style={{ width: def.width * s, height: def.height * s }}>
      <FrameGraphic el={el} />
    </span>
  );
}

function FrameTile({ mask, label, large }: { mask: FrameMaskKind; label: string; large?: boolean }) {
  const payload: InsertPayload = { kind: "frame", mask };
  const recent = { key: `frame:${mask}`, label: `${label} frame` };
  return (
    <button
      type="button"
      title={`${label} frame: click to add, then drop an image into it`}
      aria-label={`Add ${label} frame to the canvas`}
      onClick={() => void insertAtCenter(payload, recent)}
      {...dragProps(payload, recent)}
      className={cx("flex items-center justify-center rounded-lg bg-neutral-100 hover:bg-neutral-200", large ? "aspect-square" : "h-20")}
    >
      <FrameThumb mask={mask} box={large ? 72 : 56} />
    </button>
  );
}

function FramesGrid({ items, cols = 4 }: { items: typeof FRAME_MASKS; cols?: 3 | 4 }) {
  return (
    <div className={cx("grid gap-2", cols === 3 ? "grid-cols-3" : "grid-cols-4")}>
      {items.map((f) => (
        <FrameTile key={f.mask} mask={f.mask} label={f.label} large={cols === 3} />
      ))}
    </div>
  );
}

const searchFrames = (q: string) => {
  const s = q.trim().toLowerCase();
  if (!s) return FRAME_MASKS;
  return FRAME_MASKS.filter((f) => `${f.label} ${f.mask} frame mask photo`.toLowerCase().includes(s));
};

const presetPayload = (p: ShapePreset): InsertPayload => ({ kind: "shape", shape: p.shape, props: p.props });

/** Small original preview of a shape preset, drawn with the same geometry as the canvas. */
export function ShapeThumb({ shape, props, size = 44 }: { shape: ShapeElement["shape"]; props?: Partial<ShapeElement>; size?: number }) {
  const line = shape === "line" || shape === "arrow" || shape === "divider";
  const el = { ...shapeDefaults(shape), ...props, width: size, height: line ? 12 : size, strokeWidth: line ? 2.5 : 0 } as ShapeElement;
  const gid = `thumb-${shape}-${props?.gradient ? props.gradient.type : "s"}`;
  const fill = el.gradient ? `url(#${gid})` : "currentColor";
  if (line) {
    const w = size;
    const h = 12;
    const dash = el.strokeDash === "dashed" ? "6 4" : el.strokeDash === "dotted" ? "0 5" : undefined;
    const cap = (kind: ShapeElement["startCap"], x: number, dir: 1 | -1) =>
      kind === "arrow" ? (
        <polygon points={`${x - dir * 7},${h / 2 - 4} ${x},${h / 2} ${x - dir * 7},${h / 2 + 4}`} fill="currentColor" />
      ) : kind === "circle" ? (
        <circle cx={x - dir * 3} cy={h / 2} r={3} fill="currentColor" />
      ) : kind === "diamond" ? (
        <polygon points={`${x},${h / 2} ${x - dir * 3.5},${h / 2 - 3.5} ${x - dir * 7},${h / 2} ${x - dir * 3.5},${h / 2 + 3.5}`} fill="currentColor" />
      ) : null;
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} overflow="visible" aria-hidden>
        {shape === "divider" ? (
          <>
            <line x1={0} y1={h / 2} x2={w / 2 - 6} y2={h / 2} stroke="currentColor" strokeWidth={2} />
            <line x1={w / 2 + 6} y1={h / 2} x2={w} y2={h / 2} stroke="currentColor" strokeWidth={2} />
            <polygon points={`${w / 2},${h / 2 - 4} ${w / 2 + 4},${h / 2} ${w / 2},${h / 2 + 4} ${w / 2 - 4},${h / 2}`} fill="currentColor" />
          </>
        ) : (
          <>
            <line x1={el.startCap === "none" ? 0 : 6} y1={h / 2} x2={el.endCap === "none" ? w : w - 6} y2={h / 2} stroke="currentColor" strokeWidth={2.5} strokeDasharray={dash} strokeLinecap="round" />
            {cap(el.startCap, 0, -1)}
            {cap(el.endCap, w, 1)}
          </>
        )}
      </svg>
    );
  }
  const g = shapeGeometry({ ...el, cornerRadius: (el.cornerRadius ?? 0) * (size / 320) });
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      {el.gradient && (
        <defs>
          {el.gradient.type === "linear" ? (
            <linearGradient id={gid} {...linearVector(el.gradient.angle)}>
              {el.gradient.stops.map((s, i) => <stop key={i} offset={s.offset} stopColor={s.color} />)}
            </linearGradient>
          ) : (
            <radialGradient id={gid}>{el.gradient.stops.map((s, i) => <stop key={i} offset={s.offset} stopColor={s.color} />)}</radialGradient>
          )}
        </defs>
      )}
      {g?.kind === "rect" && <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={g.rx} fill={fill} />}
      {g?.kind === "ellipse" && <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} fill={fill} />}
      {g?.kind === "path" && <path d={g.d} fill={fill} />}
    </svg>
  );
}

function PresetTile({ preset, large }: { preset: ShapePreset; large?: boolean }) {
  const payload = presetPayload(preset);
  const recent = { key: `shape:${preset.id}`, label: preset.name };
  return (
    <button
      type="button"
      title={`${preset.name}: click to add or drag onto the page`}
      aria-label={`Add ${preset.name} graphic to the canvas`}
      onClick={() => void insertAtCenter(payload, recent)}
      {...dragProps(payload, recent)}
      className={cx(
        "flex items-center justify-center rounded-lg bg-neutral-100 text-neutral-800 hover:bg-neutral-200",
        large ? "aspect-square" : "h-16",
      )}
    >
      <ShapeThumb shape={preset.shape} props={preset.props} size={large ? 64 : 44} />
    </button>
  );
}

function Section({ title, items, limit = 5, onSeeAll }: { title: string; items: ShapePreset[]; limit?: number; onSeeAll?: () => void }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, limit);
  return (
    <section aria-label={title}>
      <SectionTitle
        action={
          items.length > limit || onSeeAll ? (
            <button type="button" className="text-xs font-medium text-neutral-600 hover:text-neutral-900" onClick={() => (onSeeAll ? onSeeAll() : setAll((a) => !a))}>
              {all ? "Show less" : "See all"}
            </button>
          ) : undefined
        }
      >
        {title}
      </SectionTitle>
      <div className="grid grid-cols-4 gap-2">
        {shown.map((p) => (
          <PresetTile key={p.id} preset={p} />
        ))}
      </div>
    </section>
  );
}

/** Sanitized thumbnail for a recent SVG (recents are read back from storage). */
function RecentSvg({ markup }: { markup: string }) {
  const clean = useMemo(() => sanitizeSvg(markup) ?? "", [markup]);
  return <span className="h-9 w-9 text-neutral-800 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: clean }} />;
}

function RecentThumb({ payload, label }: { payload: InsertPayload; label: string }) {
  switch (payload.kind) {
    case "shape":
      return <ShapeThumb shape={payload.shape} props={payload.props} size={36} />;
    case "frame":
      return <FrameThumb mask={payload.mask} box={38} />;
    case "svg":
      return <RecentSvg markup={payload.markup} />;
    case "chart": {
      const preset = payload.preset ? chartPreset(payload.preset) : undefined;
      return preset ? <ChartThumb preset={preset} theme={payload.theme} w={48} h={34} /> : <span className="text-[10px]">{label}</span>;
    }
    default:
      return <span className="line-clamp-2 px-1 text-center text-[10px] leading-tight text-neutral-600">{label}</span>;
  }
}

function RecentRow() {
  const recents = useEditor((s) => s.recents);
  if (!recents.length) return null;
  return (
    <section aria-label="Recently used">
      <SectionTitle>Recently used</SectionTitle>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
        {recents.map((r) => {
          const payload = r.payload as InsertPayload;
          return (
            <button
              key={r.key}
              type="button"
              aria-label={`Add ${r.label} graphic to the canvas`}
              title={r.label}
              data-recent={r.key}
              onClick={() => void insertAtCenter(payload, { key: r.key, label: r.label })}
              {...dragProps(payload)}
              className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-neutral-100 text-neutral-800 transition-colors hover:bg-neutral-200"
            >
              <RecentThumb payload={payload} label={r.label} />
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Category pills: a single-row, sideways-scrolling tab list (fixed height, no reflow). */
function PillBar({ value, onChange, label }: { value: Pill; onChange: (p: Pill) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Mouse wheels scroll the row sideways (only the row: never the drawer).
  useEffect(() => {
    const n = ref.current;
    if (!n) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || n.scrollWidth <= n.clientWidth) return;
      e.preventDefault();
      n.scrollLeft += e.deltaY;
    };
    n.addEventListener("wheel", onWheel, { passive: false });
    return () => n.removeEventListener("wheel", onWheel);
  }, []);
  // Keep the selected pill visible by moving the row's own scrollLeft (no scrollIntoView: it could scroll the drawer).
  useLayoutEffect(() => {
    const n = ref.current;
    const pill = n?.querySelector<HTMLElement>(`[data-pill="${value}"]`);
    if (!n || !pill) return;
    const left = pill.offsetLeft; // the row is the pills' offsetParent (relative)
    if (left < n.scrollLeft) n.scrollLeft = Math.max(0, left - 8);
    else if (left + pill.offsetWidth > n.scrollLeft + n.clientWidth) n.scrollLeft = left + pill.offsetWidth - n.clientWidth + 8;
  }, [value]);
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    e.stopPropagation();
    const i = ELEMENT_PILLS.findIndex((p) => p.id === value);
    const next = ELEMENT_PILLS[(i + (e.key === "ArrowRight" ? 1 : -1) + ELEMENT_PILLS.length) % ELEMENT_PILLS.length];
    onChange(next.id);
    (e.currentTarget.querySelector(`[data-pill="${next.id}"]`) as HTMLElement | null)?.focus();
  }
  return (
    <div ref={ref} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="relative -mx-1 flex h-9 items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {ELEMENT_PILLS.map((p) => (
        <button
          key={p.id}
          role="tab"
          type="button"
          data-pill={p.id}
          aria-selected={value === p.id}
          tabIndex={value === p.id ? 0 : -1}
          onClick={() => onChange(p.id)}
          className={cx(
            "h-8 shrink-0 rounded-full border px-3 text-[13px] font-medium transition-colors",
            value === p.id ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100",
          )}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

function SubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <button type="button" aria-label="Go back" onClick={onBack} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
        <ArrowLeft size={18} />
      </button>
      <h3 className="text-sm font-semibold">{title}</h3>
    </div>
  );
}

function Titled({ title, onSeeAll, children, seeAllLabel }: { title: string; onSeeAll?: () => void; children: React.ReactNode; seeAllLabel?: string }) {
  return (
    <section aria-label={title}>
      <SectionTitle action={onSeeAll ? <SeeAll onClick={onSeeAll} label={seeAllLabel} /> : undefined}>{title}</SectionTitle>
      {children}
    </section>
  );
}

function LinesGrid({ items }: { items: ShapePreset[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((p) => (
        <PresetTile key={p.id} preset={p} />
      ))}
    </div>
  );
}

function ShapesGrid({ items, limit }: { items: ShapePreset[]; limit?: number }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {(limit ? items.slice(0, limit) : items).map((p) => (
        <PresetTile key={p.id} preset={p} large />
      ))}
    </div>
  );
}

const NoMatch = ({ what, query }: { what: string; query: string }) => <p className="text-sm text-neutral-500">No {what} match “{query}”.</p>;

export function ElementsPanel() {
  const [view, setView] = useState<View>({ kind: "root" });
  const [query, setQuery] = useState("");
  const [pill, setPillState] = useState<Pill>("all");
  const rootRef = useRef<HTMLDivElement>(null);
  const searching = query.trim().length > 0;

  // Switching pills starts the list at the top (the sticky header stays put).
  const setPill = (p: Pill) => {
    setPillState(p);
    const body = rootRef.current?.closest("[data-rail-body]");
    if (body) body.scrollTop = 0;
  };

  const shapes = useMemo(() => SHAPE_PRESETS.filter((p) => p.section !== "Lines"), []);
  const lines = useMemo(() => SHAPE_PRESETS.filter((p) => p.section === "Lines"), []);
  const shapeHits = useMemo(() => searchPresets(query, shapes), [query, shapes]);
  const lineHits = useMemo(() => searchPresets(query, lines), [query, lines]);
  const frameHits = useMemo(() => searchFrames(query), [query]);
  const graphicHits = useMemo(() => searchGraphics(query), [query]);
  const stickerHits = useMemo(() => searchStickers(query), [query]);
  // Icons load lazily: only where they are shown (Graphics, search All, the Icons view).
  const wantIcons = view.kind === "icons" || (view.kind === "root" && (pill === "graphics" || (searching && pill === "all")));
  const iconSearch = useIconSearch(wantIcons ? query : null);
  const wantPhotos = view.kind === "photos" || (view.kind === "root" && (pill === "all" || pill === "photos"));
  const photoSearch = usePhotoSearch(wantPhotos ? query : null);

  const onQuery = (v: string) => setQuery(v);

  // ---- Sub-views
  if (view.kind === "charts") return <ChartLibrary onBack={() => setView({ kind: "root" })} />;

  if (view.kind === "photos") {
    return (
      <div className="space-y-3">
        <SubHeader title="Photos" onBack={() => { setView({ kind: "root" }); setQuery(""); }} />
        <SearchBox label="Search photos" value={query} onChange={onQuery} />
        <TopicChips active={query} onPick={(t) => setQuery(t)} />
        <p className="text-xs text-neutral-500">Click to add (or fill the selected frame or grid slot). Drag onto the page, a frame or a grid slot.</p>
        <PhotoGrid search={photoSearch} />
      </div>
    );
  }

  if (view.kind === "icons") {
    return (
      <div className="space-y-3">
        <SubHeader title="Icons" onBack={() => { setView({ kind: "root" }); setQuery(""); }} />
        <SearchBox label="Search icons" value={query} onChange={onQuery} />
        <IconGrid search={iconSearch} />
        <StockIconResults query={query} />
      </div>
    );
  }

  const openPhotos = () => setView({ kind: "photos" });
  const openIcons = () => setView({ kind: "icons" });

  const header = (
    <div className="sticky top-0 z-[1] -mx-4 space-y-2 bg-white px-4 pb-2 pt-0.5">
      <SearchBox label="Search elements" value={query} onChange={onQuery} placeholder="Search elements" />
      <PillBar value={pill} onChange={setPill} label={searching ? "Result type" : "Element categories"} />
    </div>
  );

  const iconsBlock = (limit?: number) => (
    <Titled title="Icons" onSeeAll={openIcons} seeAllLabel="See all icons">
      <IconGrid search={iconSearch} limit={limit} />
    </Titled>
  );

  let body: React.ReactNode;
  if (!searching) {
    // ---------------------------------------------------------------- browse
    switch (pill) {
      case "all":
        body = (
          <>
            <RecentRow />
            <Titled title="Graphics" onSeeAll={() => setPill("graphics")} seeAllLabel="See all graphics">
              <GraphicGrid items={GRAPHIC_SAMPLER} />
            </Titled>
            <Titled title="Photos" onSeeAll={openPhotos}>
              <PhotoGrid search={photoSearch} limit={4} />
            </Titled>
            <Section title="Basic shapes" items={shapes.filter((p) => p.section === "Basic shapes")} onSeeAll={() => setPill("shapes")} />
            <Section title="Lines" items={lines} limit={4} onSeeAll={() => setPill("lines")} />
            <Titled title="Frames" onSeeAll={() => setPill("frames")} seeAllLabel="See all frames">
              <FramesGrid items={FRAME_MASKS} />
            </Titled>
            <Titled title="Stickers" onSeeAll={() => setPill("stickers")} seeAllLabel="See all stickers">
              <StickerGrid items={STICKERS} limit={4} />
            </Titled>
            <TablesSection />
            <GridsSection />
            <ChartsSection onSeeAll={() => setView({ kind: "charts" })} />
            <p className="text-xs text-neutral-500">
              Tip: hold <kbd className="rounded border px-1">Shift</kbd> while resizing to keep proportions, and <kbd className="rounded border px-1">Alt</kbd> while dragging to turn off snapping.
            </p>
          </>
        );
        break;
      case "graphics":
        body = (
          <>
            <RecentRow />
            <GraphicCategories />
            {iconsBlock(18)}
          </>
        );
        break;
      case "photos":
        body = (
          <>
            <TopicChips active={query} onPick={(t) => setQuery(t)} />
            <PhotoGrid search={photoSearch} />
          </>
        );
        break;
      case "shapes":
        body = SHAPE_SECTIONS.map((sec) => <Section key={sec} title={sec} items={shapes.filter((p) => p.section === sec)} />);
        break;
      case "lines":
        body = (
          <Titled title="Lines">
            <LinesGrid items={lines} />
          </Titled>
        );
        break;
      case "frames":
        body = (
          <>
            <p className="text-xs text-neutral-500">Add a frame, then drop a photo or graphic onto it (or select it and click an upload). Double-click a filled frame to reposition.</p>
            <FramesGrid items={FRAME_MASKS} cols={3} />
          </>
        );
        break;
      case "grids":
        body = (
          <>
            <GridsSection />
            <TablesSection />
          </>
        );
        break;
      case "charts":
        body = <ChartLibraryBody query="" />;
        break;
      case "stickers":
        body = (
          <Titled title="Animated stickers">
            <p className="mb-2 text-xs text-neutral-500">Stickers come with an animation that plays in Present, view-only links and GIF export.</p>
            <StickerGrid items={STICKERS} />
          </Titled>
        );
        break;
    }
  } else {
    // ---------------------------------------------------------------- search results
    const charts = chartHitCount(query);
    const grids = gridHits(query).length + tableHits(query).length;
    const iconCount = iconSearch.results?.length ?? 0;
    const none = (n: number, what: string) => (n ? null : <NoMatch what={what} query={query} />);
    switch (pill) {
      case "all": {
        const total = graphicHits.length + stickerHits.length + photoSearch.items.length + shapeHits.length + lineHits.length + frameHits.length + grids + charts + iconCount;
        body = (
          <>
            {graphicHits.length > 0 && (
              <Titled title="Graphics" onSeeAll={() => setPill("graphics")} seeAllLabel="See all graphics">
                <GraphicGrid items={graphicHits} limit={8} />
              </Titled>
            )}
            {stickerHits.length > 0 && (
              <Titled title="Stickers" onSeeAll={() => setPill("stickers")} seeAllLabel="See all stickers">
                <StickerGrid items={stickerHits} limit={4} />
              </Titled>
            )}
            <Titled title="Photos" onSeeAll={() => setPill("photos")}>
              <PhotoGrid search={photoSearch} limit={4} />
            </Titled>
            {shapeHits.length > 0 && (
              <Titled title="Shapes" onSeeAll={shapeHits.length > 9 ? () => setPill("shapes") : undefined} seeAllLabel="See all shapes">
                <ShapesGrid items={shapeHits} limit={9} />
              </Titled>
            )}
            {lineHits.length > 0 && <Section title="Lines" items={lineHits} limit={4} onSeeAll={() => setPill("lines")} />}
            {iconCount > 0 && iconsBlock(12)}
            {frameHits.length > 0 && (
              <Titled title="Frames" onSeeAll={() => setPill("frames")} seeAllLabel="See all frames">
                <FramesGrid items={frameHits.slice(0, 4)} />
              </Titled>
            )}
            <GridsSection query={query} />
            <TablesSection query={query} />
            {charts > 0 && (
              <Titled title="Charts" onSeeAll={() => setPill("charts")} seeAllLabel="See all charts">
                <ChartResults query={query} limit={6} />
              </Titled>
            )}
            {total === 0 && !iconSearch.loading && <NoMatch what="elements" query={query} />}
          </>
        );
        break;
      }
      case "graphics":
        body = (
          <>
            {graphicHits.length ? <GraphicCategories items={graphicHits} /> : <NoMatch what="graphics" query={query} />}
            {iconsBlock()}
            <StockIconResults query={query} />
          </>
        );
        break;
      case "photos":
        body = <PhotoGrid search={photoSearch} />;
        break;
      case "shapes":
        body = shapeHits.length ? <ShapesGrid items={shapeHits} /> : <NoMatch what="shapes" query={query} />;
        break;
      case "lines":
        body = lineHits.length ? <LinesGrid items={lineHits} /> : <NoMatch what="lines" query={query} />;
        break;
      case "frames":
        body = frameHits.length ? <FramesGrid items={frameHits} cols={3} /> : <NoMatch what="frames" query={query} />;
        break;
      case "grids":
        body = (
          <>
            <GridsSection query={query} />
            <TablesSection query={query} />
            {none(grids, "grids or tables")}
          </>
        );
        break;
      case "charts":
        body = charts ? <ChartLibraryBody query={query} /> : <NoMatch what="charts" query={query} />;
        break;
      case "stickers":
        body = stickerHits.length ? <StickerGrid items={stickerHits} /> : <NoMatch what="stickers" query={query} />;
        break;
    }
  }

  return (
    <div ref={rootRef} className="space-y-4" data-elements-pill={pill}>
      {header}
      <div id="elements-results" aria-label={`${ELEMENT_PILLS.find((p) => p.id === pill)!.label} elements`} role="group" className="space-y-5">
        {body}
      </div>
    </div>
  );
}
