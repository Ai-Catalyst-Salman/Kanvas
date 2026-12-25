import type { Metadata } from "next";
import { Suspense } from "react";
import { ClientViewer } from "@/components/viewer/ClientViewer";

export const metadata: Metadata = {
  title: "View design · Kanvas",
  robots: { index: false, follow: false },
  // The file id is a capability: don't leak it to linked sites.
  referrer: "no-referrer",
};

const Loading = () => <div className="flex h-dvh items-center justify-center bg-neutral-100 text-sm text-neutral-500">Loading design…</div>;

/** Batch 5: view-only link for a design stored in Google Drive (`/view/<driveFileId>`). */
export default function DriveViewPage({ params }: { params: Promise<{ fileId: string }> }) {
  return (
    <Suspense fallback={<Loading />}>
      {params.then(({ fileId }) => (
        <ClientViewer driveFileId={decodeURIComponent(fileId)} />
      ))}
    </Suspense>
  );
}
