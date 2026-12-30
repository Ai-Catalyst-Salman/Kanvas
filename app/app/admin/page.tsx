import type { Metadata } from "next";
import { AuthGate } from "@/components/auth/AuthGate";
import { ClientAdmin } from "@/components/admin/ClientAdmin";

export const metadata: Metadata = {
  title: "Admin · Team Activity · Kanvas",
  robots: { index: false, follow: false },
};

/**
 * Batch 33: the admin activity dashboard. Signed-out visitors go to /login (AuthGate, unchanged); signed-in
 * teammates who aren't admins see "Admin Access Only" (the server answers 403 ADMIN_ONLY, no log data is sent).
 */
export default function AdminPage() {
  return (
    <AuthGate>
      <ClientAdmin />
    </AuthGate>
  );
}
