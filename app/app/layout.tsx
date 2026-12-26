import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { OAUTH_RETURN_SCRIPT } from "@/lib/drive/redirect";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Kanvas: presentation & poster editor",
  description: "Clean-room design editor (Milestone 1)",
};

/** Batch 18: `viewport-fit=cover` so the mobile dock can pad itself with env(safe-area-inset-bottom). */
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: browser extensions add attributes to <html>/<body>
    // before React hydrates. It only applies to these two elements' own
    // attributes, so mismatches inside the app are still reported.
    <html lang="en" className={`${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Batch 18: a same-tab Google sign-in returns to /login#access_token=…; this inline script runs while the
            HTML is parsed, before any app JS (and before Next.js reads location to seed its router), and moves the
            fragment out of the URL (lib/drive/redirect.ts). No-op on every other URL. */}
        <script id="kv-oauth-return" dangerouslySetInnerHTML={{ __html: OAUTH_RETURN_SCRIPT }} />
      </head>
      <body className="h-full" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
