/**
 * Batch 19 harness only (never imported by the app): a Node preload that stands in for Google Drive's public
 * download endpoint, so the /api/share/view proxy can be exercised end to end without any request to Google.
 *
 *   NODE_OPTIONS=--import=file:///…/scripts/fake-share-upstream.mjs
 *   KANVAS_FAKE_SHARE_FIXTURES=<json file>   { "<fileId>": { body, type?, status?, location?, private?, bytes? } }
 *   KANVAS_FAKE_SHARE_LOG=<file>             one JSON line per upstream request the server made
 *
 * Inactive unless KANVAS_FAKE_SHARE_FIXTURES is set. Google-ish hosts are answered from the fixtures, re-read on
 * every request; any other outbound host is refused with a network error and logged (proof that the proxy never
 * followed a redirect to a private / metadata / foreign host).
 */
import { appendFileSync, readFileSync } from "node:fs";

const FIXTURES = process.env.KANVAS_FAKE_SHARE_FIXTURES;
const LOG = process.env.KANVAS_FAKE_SHARE_LOG;

if (FIXTURES) {
  const real = globalThis.fetch;
  const log = (o) => {
    if (LOG) appendFileSync(LOG, JSON.stringify({ t: Date.now(), ...o }) + "\n");
  };
  const fixtures = () => {
    try {
      return JSON.parse(readFileSync(FIXTURES, "utf8"));
    } catch {
      return {};
    }
  };
  const html = (status, text) => new Response(`<!DOCTYPE html><html><head><title>${text}</title></head><body>${text}</body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });
  const redirect = (status, location) => new Response(null, { status, headers: { location } });
  const isGoogle = (h) => h === "drive.google.com" || h === "drive.usercontent.google.com" || h.endsWith(".googleusercontent.com") || h === "accounts.google.com";

  globalThis.fetch = async function fakeShareFetch(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let u;
    try {
      u = new URL(url);
    } catch {
      return real(input, init);
    }
    const host = u.hostname.toLowerCase();
    // Next.js's own requests to this server (and anything on loopback the app itself makes) pass through.
    if (!isGoogle(host) && (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") && u.port === (process.env.PORT ?? "3101")) return real(input, init);
    log({ host, path: u.pathname, search: u.search, redirect: init?.redirect ?? null, protocol: u.protocol });
    if (!isGoogle(host) || u.protocol !== "https:") throw new TypeError(`fake-share-upstream: refused ${u.protocol}//${host}`);
    const id = u.searchParams.get("id") ?? "";
    const fx = fixtures()[id];
    if (host === "drive.google.com" && u.pathname === "/uc") {
      if (!fx) return html(404, "Google Drive - Not Found");
      if (fx.location) return redirect(fx.status && fx.status >= 300 && fx.status < 400 ? fx.status : 302, fx.location);
      if (fx.private) return redirect(302, `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(url)}`);
      return redirect(303, `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download`);
    }
    if (host === "drive.usercontent.google.com" && u.pathname === "/download") {
      if (!fx) return html(404, "Not Found");
      if (fx.bytes) {
        // A large body, streamed in 64 KB chunks (the proxy must stop reading at its 4 MB cap).
        let sent = 0;
        const chunk = new Uint8Array(65536).fill(32);
        const stream = new ReadableStream({
          pull(c) {
            if (sent >= fx.bytes) return c.close();
            sent += chunk.length;
            c.enqueue(chunk);
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": fx.type ?? "application/octet-stream" } });
      }
      return new Response(fx.body ?? "", { status: fx.status ?? 200, headers: { "content-type": fx.type ?? "application/octet-stream" } });
    }
    if (host === "accounts.google.com") return html(200, "Sign in - Google Accounts");
    return html(404, "Not Found");
  };
}
