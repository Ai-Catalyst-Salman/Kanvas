"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { loadThreeDManifest, subscribeThreeD, threeDItem, threeDManifest, threeDVersion } from "@/lib/threeDLibrary";
import type { InsertPayload } from "../../Stage";
import { dragProps, insertAtCenter } from "../insert";
import { InfoTile } from "./InfoTile";

/**
 * Batch 7T: Elements › 3D tiles. The pack index is fetched the first time
 * 3D (or the Graphics drill-down that nests it) opens; each 512 px PNG loads
 * lazily. A click adds the icon at the visible centre, a drag drops it onto
 * the page, a frame or a grid slot (one undo step either way).
 */

export function useThreeDVersion(): number {
  return useSyncExternalStore(subscribeThreeD, threeDVersion, threeDVersion);
}

export function useThreeDLibrary(want = true): { version: number; ready: boolean; failed: boolean } {
  const version = useThreeDVersion();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!want || threeDManifest()) return;
    let alive = true;
    loadThreeDManifest().catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [want]);
  return { version, ready: !!threeDManifest(), failed };
}

export function threeDPayload(id: string): Extract<InsertPayload, { kind: "image" }> | null {
  const i = threeDItem(id);
  return i ? { kind: "image", src: i.src, width: i.w, height: i.h, name: `${i.n} 3D` } : null;
}

export function ThreeDTile({ id }: { id: string }) {
  useThreeDVersion();
  const i = threeDItem(id);
  if (!i) return null;
  const key = `3d:${id}`;
  const recent = { key, label: `${i.n} 3D` };
  const payload = threeDPayload(id)!;
  return (
    <InfoTile itemKey={key}>
      <button
        type="button"
        title={`${i.n}: click to add or drag onto the page or a frame`}
        aria-label={`Add ${i.n} 3D icon to the canvas`}
        data-3d={id}
        onClick={() => void insertAtCenter(payload, recent)}
        {...dragProps(payload, recent)}
        className="group relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-neutral-100 p-1.5 transition-colors hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static same-origin asset, fixed box */}
        <img src={i.src} alt="" width={i.w} height={i.h} loading="lazy" decoding="async" draggable={false} className="h-full w-full object-contain" />
      </button>
    </InfoTile>
  );
}
