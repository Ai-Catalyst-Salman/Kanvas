"use client";

import dynamic from "next/dynamic";

/** The sign-in screen reads `location`, the in-memory Drive session and GIS: client only. */
const LoginScreen = dynamic(() => import("./LoginScreen"), {
  ssr: false,
  loading: () => <div className="flex h-dvh items-center justify-center bg-neutral-100 text-sm text-neutral-500">Loading…</div>,
});

export function ClientLogin() {
  return <LoginScreen />;
}
