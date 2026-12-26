"use client";

import dynamic from "next/dynamic";
import { takeRedirectCallback } from "@/lib/drive/redirect";

// Batch 18: a same-tab Google sign-in returns to /login#access_token=…&state=…. This module is the first
// client code of /login, so the fragment is scrubbed (history.replaceState) as soon as it evaluates,
// before the sign-in screen chunk, GIS or anything else loads. The checked result waits in memory.
if (typeof window !== "undefined") takeRedirectCallback();

/** The sign-in screen reads `location`, the in-memory Drive session and GIS: client only. */
const LoginScreen = dynamic(() => import("./LoginScreen"), {
  ssr: false,
  loading: () => <div data-login-loading="" className="flex h-dvh items-center justify-center bg-[#09090f] text-sm text-neutral-400">Loading…</div>,
});

export function ClientLogin() {
  return <LoginScreen />;
}
