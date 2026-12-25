import type { Metadata } from "next";
import { ClientLogin } from "@/components/login/ClientLogin";

export const metadata: Metadata = {
  title: "Sign in · Kanvas",
  description: "Sign in to Kanvas with your Google Workspace account, or continue in this browser only.",
  robots: { index: false, follow: false },
};

/** Batch 8: dedicated sign-in page (`/login?next=/…`, `/login?signedOut=1`). */
export default function LoginPage() {
  return <ClientLogin />;
}
