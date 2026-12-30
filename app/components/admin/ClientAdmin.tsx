"use client";

import dynamic from "next/dynamic";

/** Batch 33: the admin dashboard is client-only and lives in its own chunk (never in the editor's startup JS). */
const AdminDashboard = dynamic(() => import("./AdminDashboard"), {
  ssr: false,
  loading: () => <div className="flex h-dvh items-center justify-center bg-neutral-50 text-sm text-neutral-500">Loading team activity…</div>,
});

export function ClientAdmin() {
  return <AdminDashboard />;
}
