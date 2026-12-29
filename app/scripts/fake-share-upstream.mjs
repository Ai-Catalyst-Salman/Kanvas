/**
 * Batch 19 harness only (never imported by the app): a Node preload that stands in for Google Drive's public
 * download endpoint, so the /api/share/view proxy can be exercised end to end without any request to Google.
 *
 *   NODE_OPTIONS=--import=file:///…/scripts/fake-share-upstream.mjs
 *   KANVAS_FAKE_SHARE_FIXTURES=<json file>   { "<fileId>": { body, type?, status?, location?, private?, bytes? } }
 *   KANVAS_FAKE_SHARE_LOG=<file>             one JSON line per upstream request the server made
 *
 * Batch 23: also the Google endpoints /api/share/notify calls server-side (www.googleapis.com userinfo and Drive
 * files.get), answered from two fixture keys, and a loopback SMTP sink for the branded share email:
 *   "__userinfo__": { email, email_verified, hd, name }   who every fake-access-token* bearer is (default: test.user@)
 *   "__userinfo_by_token__": { "<token>": { email, … } }  Batch 32: per-token identities (User A / User B)
 *   "__files__":    { "<fileId>": { name, ownedByMe, owners, permissions } }   (404 otherwise)
 *   KANVAS_FAKE_SMTP_PORT=<port> KANVAS_FAKE_SMTP_LOG=<file>   a 127.0.0.1 SMTP listener that accepts any AUTH and
 *   writes one JSON line per message ({ from, to, data }); nothing is relayed anywhere.
 *
 * Inactive unless KANVAS_FAKE_SHARE_FIXTURES is set. Google-ish hosts are answered from the fixtures, re-read on
 * every request; any other outbound host is refused with a network error and logged (proof that the proxy never
 * followed a redirect to a private / metadata / foreign host).
 */
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:net";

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
  const isGoogle = (h) => h === "drive.google.com" || h === "drive.usercontent.google.com" || h.endsWith(".googleusercontent.com") || h === "accounts.google.com" || h === "www.googleapis.com";
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
  const DEFAULT_USER = { email: "test.user@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Test User" };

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
    if (host === "www.googleapis.com") {
      // Batch 23: the notify route's caller check and ownership / recipient check.
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      const known = /^Bearer (fake-access-token\S*|renewed-token)$/.test(auth); // Batch 26: smoke R16 renews the fake GIS token
      // Batch 32: "__userinfo_by_token__": { "<fake token>": identity } lets two browsers be two different teammates.
      const byToken = fixtures().__userinfo_by_token__?.[auth.slice(7)];
      if (u.pathname === "/oauth2/v3/userinfo") return known ? json(200, { sub: "fake", ...(byToken ?? fixtures().__userinfo__ ?? DEFAULT_USER) }) : json(401, { error: "invalid_token" });
      const fm = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
      if (fm) {
        if (!known) return json(401, { error: { code: 401 } });
        const fid = decodeURIComponent(fm[1]);
        const f = (fixtures().__files__ ?? {})[fid];
        return f ? json(200, { id: fid, ...f }) : json(404, { error: { code: 404, message: "File not found" } });
      }
      return json(404, { error: { code: 404 } });
    }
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

// Batch 23: a loopback SMTP sink (never relays). Several Node processes share NODE_OPTIONS: the first to bind wins.
const SMTP_PORT = Number(process.env.KANVAS_FAKE_SMTP_PORT ?? 0);
const SMTP_LOG = process.env.KANVAS_FAKE_SMTP_LOG;
if (FIXTURES && SMTP_PORT && SMTP_LOG) {
  const srv = createServer((sock) => {
    let buf = "";
    let inData = false;
    let msg = { from: "", to: [], data: "" };
    const say = (l) => sock.write(`${l}\r\n`);
    say("220 fake-smtp.local ESMTP");
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          msg.data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          appendFileSync(SMTP_LOG, JSON.stringify({ t: Date.now(), ...msg }) + "\n");
          msg = { from: "", to: [], data: "" };
          say("250 2.0.0 queued");
          continue;
        }
        const i = buf.indexOf("\r\n");
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") sock.write("250-fake-smtp.local\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n");
        else if (cmd === "AUTH") say("235 2.7.0 Authentication successful");
        else if (cmd === "MAIL") {
          msg.from = line.slice(10).trim();
          say("250 2.1.0 OK");
        } else if (cmd === "RCPT") {
          msg.to.push(line.slice(8).trim());
          say("250 2.1.5 OK");
        } else if (cmd === "DATA") {
          inData = true;
          say("354 End data with <CR><LF>.<CR><LF>");
        } else if (cmd === "QUIT") {
          say("221 2.0.0 Bye");
          sock.end();
        }
        else if (cmd === "RSET" || cmd === "NOOP") say("250 OK");
        else say("502 5.5.2 Command not recognized");
      }
    });
    sock.on("error", () => {});
  });
  srv.on("error", () => {});
  srv.listen(SMTP_PORT, "127.0.0.1");
  srv.unref();
}
