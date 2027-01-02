/**
 * Batch 37: tells our own server about work in the teammate's personal Drive (POST /api/activity), so Team Activity
 * shows it. Fire-and-forget: never awaited by the editor, never throws, no retry. Who did it comes from the HttpOnly
 * session cookie on the server; nothing here names a person.
 */
import { aiToken } from "./image/aiToken";
import { sessionPersisted } from "./drive/persist";

/** Autosave runs every few seconds of editing: one "saved" line per design per 10 minutes is enough. */
const SAVED_EVERY_MS = 10 * 60_000;
const lastSaved = new Map<string, number>();

export function reportActivity(action: "design_created" | "design_saved" | "design_exported" | "pdf_imported", target: string, o: { format?: string; docId?: string } = {}): void {
  if (!aiToken()) return; // signed out
  if (o.docId && action !== "design_exported") {
    const now = Date.now();
    if (action === "design_saved" && now - (lastSaved.get(o.docId) ?? 0) < SAVED_EVERY_MS) return;
    lastSaved.set(o.docId, now);
  }
  void (async () => {
    try {
      if (!(await sessionPersisted())) return; // no cookie: the server couldn't tell who it was
      await fetch("/api/activity", { method: "POST", credentials: "same-origin", keepalive: true, referrerPolicy: "no-referrer", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, target: target.slice(0, 120), format: o.format }) });
    } catch {
      /* offline: activity is never worth an error */
    }
  })();
}
