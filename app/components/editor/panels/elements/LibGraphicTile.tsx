"use client";

import { memo, useEffect, useState, useSyncExternalStore } from "react";
import { graphicsManifest, graphicsVersion, libGraphic, loadGraphicsManifest, loadGraphicsPack, subscribeGraphics } from "@/lib/graphicsLibrary";
import { cx } from "../../ui";
import { dragProps, insertAtCenter } from "../insert";
import { InfoTile } from "./InfoTile";
import { libArtworkMarkup, libGraphicPayload } from "./payloads";

/** Batch 6B: library graphic tiles and the hooks that load the library lazily (lib/graphicsLibrary). */

/** Re-render on "manifest / pack arrived"; returns the library version. */
export function useGraphicsVersion(): number {
  return useSyncExternalStore(subscribeGraphics, graphicsVersion, graphicsVersion);
}

/** Fetch the manifest once `want` is true (Graphics open, or a search that needs it). */
export function useGraphicsLibrary(want = true): { version: number; ready: boolean; failed: boolean } {
  const version = useGraphicsVersion();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!want || graphicsManifest()) return;
    let alive = true;
    loadGraphicsManifest().catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [want]);
  return { version, ready: !!graphicsManifest(), failed };
}

const tileClass =
  "group relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-neutral-100 transition-colors hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600";

const Art = memo(function Art({ markup, wide }: { markup: string; wide: boolean }) {
  return <span aria-hidden className={cx("block h-full w-full [&>svg]:h-full [&>svg]:w-full", wide ? "px-1.5 py-4" : "p-2")} dangerouslySetInnerHTML={{ __html: markup }} />;
});

/** A library graphic: click adds at the visible centre, drag drops onto the page or a frame. Loads its pack if needed. */
export function LibGraphicTile({ id }: { id: string }) {
  useGraphicsVersion();
  const g = libGraphic(id);
  const markup = libArtworkMarkup(id);
  useEffect(() => {
    if (g && !markup) void loadGraphicsPack(g.s).catch(() => undefined);
  }, [g, markup]);
  if (!g) return null;
  const key = `gfx:${id}`;
  const recent = { key, label: g.n };
  const payload = markup ? libGraphicPayload(id) : null;
  return (
    <InfoTile itemKey={key}>
      <button
        type="button"
        title={`${g.n}: click to add or drag onto the page or a frame`}
        aria-label={`Add ${g.n} graphic to the canvas`}
        data-graphic={id}
        data-styles={g.st.join(" ")}
        disabled={!payload}
        onClick={() => payload && void insertAtCenter(payload, recent)}
        {...(payload ? dragProps(payload, recent) : {})}
        className={tileClass}
      >
        {markup ? <Art markup={markup} wide={g.w / g.h > 2} /> : <span aria-hidden className="block h-1/2 w-1/2 animate-pulse rounded-md bg-neutral-200 motion-reduce:animate-none" />}
      </button>
    </InfoTile>
  );
}

