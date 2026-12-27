"use client";

import dynamic from "next/dynamic";

const loading = () => <div className="flex h-dvh items-center justify-center bg-neutral-100 text-sm text-neutral-500">Loading design…</div>;

/** The viewer reads browser storage, so it renders on the client only (like the editor). */
const Viewer = dynamic(() => import("./Viewer"), { ssr: false, loading });
/** Batch 19: /view/<driveFileId>: public link, sign-in card, roles (components/viewer/SharedDesignView). */
const SharedDesignView = dynamic(() => import("./SharedDesignView"), { ssr: false, loading });

export function ClientViewer({ driveFileId }: { driveFileId?: string }) {
  return driveFileId ? <SharedDesignView fileId={driveFileId} /> : <Viewer />;
}
