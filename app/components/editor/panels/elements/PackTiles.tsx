"use client";

import { memo, useMemo } from "react";
import { createFrame } from "@/lib/factory";
import { framePacks, threeDPacks } from "@/lib/lazyPacks";
import type { FrameShape } from "@/lib/framePacks/geom";
import { FrameGraphic } from "../../ElementView";
import { dragProps, insertAtCenter } from "../insert";
import { InfoTile } from "./InfoTile";
import { framePayload, svg3dMarkup, svg3dPayload } from "./payloads";
import { useLazyPack } from "./lazyHooks";

/**
 * Batch 11: tiles for the lazy catalogues. 3D thumbnails are the exact
 * sanitized markup that gets inserted, shown through an <img> data URL
 * (no live SVG DOM per tile, no id clashes between tiles); frame tiles use
 * the real frame renderer, so the thumbnail is the inserted geometry.
 */

export function Svg3DTile({ id }: { id: string }) {
  useLazyPack(threeDPacks, false);
  const item = threeDPacks.get()?.byId.get(id);
  const src = useMemo(() => {
    const m = svg3dMarkup(id);
    return m ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(m)}` : null;
  }, [id]);
  if (!item || !src) return null;
  const key = `3d:${id}`;
  const recent = { key, label: `${item.n} 3D` };
  const payload = svg3dPayload(id)!;
  return (
    <InfoTile itemKey={key}>
      <button
        type="button"
        title={`${item.n}: click to add or drag onto the page`}
        aria-label={`Add ${item.n} 3D graphic to the canvas`}
        data-3d-svg={id}
        onClick={() => void insertAtCenter(payload, recent)}
        {...dragProps(payload, recent)}
        className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-neutral-100 p-1.5 transition-colors hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- sanitized inline SVG as a data URL, fixed box */}
        <img src={src} alt="" width={200} height={200} loading="lazy" decoding="async" draggable={false} className="h-full w-full object-contain" />
      </button>
    </InfoTile>
  );
}

/** Mini rendering of a pack frame / mockup with its real geometry. */
export const PackFrameThumb = memo(function PackFrameThumb({ fr, box = 72 }: { fr: FrameShape; box?: number }) {
  const el = useMemo(
    () => ({
      ...createFrame("custom", 0, 0, { width: fr.width, height: fr.height, framePath: fr.path, ...(fr.chrome ? { frameChrome: fr.chrome } : {}) }),
      id: `thumb-${fr.id}`,
      x: 0,
      y: 0,
    }),
    [fr],
  );
  const s = box / Math.max(fr.width, fr.height);
  return (
    <span className="block" style={{ width: fr.width * s, height: fr.height * s }}>
      <FrameGraphic el={el} />
    </span>
  );
});

export function PackFrameTile({ id }: { id: string }) {
  useLazyPack(framePacks, false);
  const fr = framePacks.get()?.byId.get(id);
  if (!fr) return null;
  const mock = fr.chip === "mockups";
  const label = mock ? `${fr.label} mockup` : `${fr.label} frame`;
  const payload = framePayload(id);
  const recent = { key: `frame:${id}`, label };
  return (
    <InfoTile itemKey={recent.key}>
      <button
        type="button"
        title={`${label}: click to add, then drop a photo into it`}
        aria-label={`Add ${label} to the canvas`}
        data-frame-tile={id}
        data-frame-chip={fr.chip}
        onClick={() => void insertAtCenter(payload, recent)}
        {...dragProps(payload, recent)}
        className="flex aspect-square w-full items-center justify-center rounded-lg bg-neutral-100 hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"
      >
        <PackFrameThumb fr={fr} />
      </button>
    </InfoTile>
  );
}
