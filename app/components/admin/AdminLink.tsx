"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { useDrive } from "@/store/drive";
import { aiToken } from "@/lib/image/aiToken";

/** One answer per signed-in address per page load (never stored: the server decides on every /admin request). */
const known = new Map<string, boolean>();

/**
 * Batch 33: a small "Admin" shield link, shown only when GET /api/admin/status says this signed-in teammate is in
 * KANVAS_TEAM_ADMIN_EMAILS. Renders nothing for everyone else (no layout change for designers). The link is only
 * a shortcut: /admin and /api/admin/logs enforce admin access server-side.
 */
/** Batch 34: true when the signed-in teammate is a team admin (same cached /api/admin/status answer as the links). */
export function useIsAdmin(): boolean {
  const status = useDrive((s) => s.status);
  const email = useDrive((s) => s.user?.emailAddress?.toLowerCase() ?? null);
  const [answer, setAnswer] = useState<{ email: string; admin: boolean } | null>(null);

  useEffect(() => {
    if (status !== "signedIn" || !email) return;
    let live = true;
    void (async () => {
      let admin = known.get(email);
      if (admin === undefined) {
        try {
          const t = aiToken();
          const r = await fetch("/api/admin/status", { headers: t ? { authorization: `Bearer ${t}` } : {}, credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10_000) });
          const j = r.ok ? ((await r.json().catch(() => null)) as { isAdmin?: unknown } | null) : null;
          if (!j) return;
          admin = j.isAdmin === true;
          known.set(email, admin);
        } catch {
          return;
        }
      }
      if (live) setAnswer({ email, admin });
    })();
    return () => {
      live = false;
    };
  }, [status, email]);

  return status === "signedIn" && !!email && answer?.email === email && answer.admin;
}

export function AdminLink({ variant }: { variant: "topbar" | "rail" | "menu" }) {
  const admin = useIsAdmin();
  if (!admin) return null;
  if (variant === "menu")
    return (
      <Link data-admin-menu-link="" href="/admin" prefetch={false} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium text-violet-700 hover:bg-violet-50">
        <ShieldCheck size={15} /> Admin Dashboard
      </Link>
    );
  if (variant === "rail")
    return (
      <Link data-admin-link="" href="/admin" prefetch={false} aria-label="Admin: team activity" title="Admin · Team activity" className="mb-1 flex w-16 flex-col items-center gap-1 text-[11px] font-medium text-neutral-700">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl text-violet-700 hover:bg-violet-50">
          <ShieldCheck size={20} />
        </span>
        Admin
      </Link>
    );
  return (
    <Link data-admin-link="" role="menuitem" href="/admin" prefetch={false} aria-label="Admin: team activity" title="Admin · Team activity" className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm font-medium hover:bg-white/15">
      <ShieldCheck size={16} />
      <span className="hidden lg:inline">Admin</span>
    </Link>
  );
}
