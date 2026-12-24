"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { LazyPack } from "@/lib/lazyPacks";

/** Batch 11: re-render when a lazy catalogue arrives; fetch it (once) while `want` is true. */
export function useLazyPack<T>(pack: LazyPack<T>, want = true): { version: number; ready: boolean; failed: boolean } {
  const version = useSyncExternalStore(pack.subscribe, pack.version, pack.version);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!want || pack.get()) return;
    let alive = true;
    pack.load().catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [pack, want]);
  return { version, ready: !!pack.get(), failed };
}
