#!/usr/bin/env node
/**
 * Batch 33: mint KANVAS_DRIVE_REFRESH_TOKEN for the Universal `Kanvas` Shared Drive in ~30 seconds, on your own
 * machine, with no Service Account key (works under the `iam.managed.disableServiceAccountKeyCreation` org policy).
 *
 *   node scripts/mint-team-drive-token.mjs --client-id <id>.apps.googleusercontent.com --client-secret <secret>
 *   (or set KANVAS_DRIVE_OAUTH_CLIENT_ID / KANVAS_DRIVE_OAUTH_CLIENT_SECRET, or GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)
 *
 * 1. Starts a one-shot callback server on http://127.0.0.1:3889 (loopback only).
 * 2. Prints Google's consent URL (scope https://www.googleapis.com/auth/drive, access_type=offline, prompt=consent,
 *    PKCE S256 + a random state). Open it, sign in as the Manager of `Shared drives → Kanvas`, allow.
 * 3. Swaps the code for a refresh token and prints the exact Vercel env variables to set, then exits
 *    (after one callback, or after 120 s). Nothing is written to disk; nothing leaves this machine except the
 *    calls to Google's own OAuth endpoints.
 *
 * The OAuth client must list http://127.0.0.1:3889/oauth2callback as an authorized redirect URI (Web client), or be a
 * "Desktop app" client (any loopback port is allowed). Zero dependencies: node:http, node:crypto, fetch.
 */
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/drive";
const TIMEOUT_MS = 120_000;

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
}
const first = (...v) => v.map((x) => (x ?? "").trim()).find(Boolean) ?? "";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("Usage: node scripts/mint-team-drive-token.mjs --client-id <id> --client-secret <secret> [--port 3889] [--login-hint you@kahanievents.in]");
  process.exit(0);
}

const clientId = first(arg("client-id"), process.env.KANVAS_DRIVE_OAUTH_CLIENT_ID, process.env.GOOGLE_CLIENT_ID, process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
const clientSecret = first(arg("client-secret"), process.env.KANVAS_DRIVE_OAUTH_CLIENT_SECRET, process.env.GOOGLE_CLIENT_SECRET);
const port = Number(first(arg("port"), "3889"));
const loginHint = first(arg("login-hint"));
// Test hook: the token endpoint may be replaced only by a loopback URL (the script's own tests); never another host.
const tokenUrlArg = first(arg("token-url"));
const TOKEN_URL = /^http:\/\/127\.0\.0\.1:\d{2,5}\//.test(tokenUrlArg) ? tokenUrlArg : DEFAULT_TOKEN_URL;

if (!/^[0-9A-Za-z][0-9A-Za-z._-]{4,150}\.apps\.googleusercontent\.com$/.test(clientId) || clientSecret.length < 8 || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error("Need a Google OAuth client id (…apps.googleusercontent.com) and its client secret:\n  node scripts/mint-team-drive-token.mjs --client-id <id> --client-secret <secret>");
  process.exit(2);
}

const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
const state = randomBytes(24).toString("base64url");
const verifier = randomBytes(48).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const consent = `${AUTH_URL}?${new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirectUri,
  response_type: "code",
  scope: SCOPE,
  access_type: "offline",
  prompt: "consent",
  include_granted_scopes: "true",
  state,
  code_challenge: challenge,
  code_challenge_method: "S256",
  ...(loginHint ? { login_hint: loginHint } : {}),
})}`;

const page = (title, body) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="font:16px system-ui;margin:3rem;max-width:40rem"><h1>${title}</h1><p>${body}</p></body></html>`;

let done = false;
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", redirectUri);
  if (url.pathname !== "/oauth2callback" || done) {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }
  done = true;
  const finish = (code, title, body) => {
    res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page(title, body));
    server.close();
    clearTimeout(timer);
  };
  if (url.searchParams.get("state") !== state) {
    finish(400, "State mismatch", "This answer did not come from the consent link this script printed. Run it again.");
    console.error("\n✗ State mismatch: ignored. Run the script again.");
    process.exitCode = 1;
    return;
  }
  const error = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  if (error || !code) {
    finish(400, "Not authorized", "Google did not grant access. You can close this tab and run the script again.");
    console.error(`\n✗ Google answered: ${String(error ?? "no code").replace(/[^\w.-]/g, "").slice(0, 40)}`);
    process.exitCode = 1;
    return;
  }
  try {
    const r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code_verifier: verifier }).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || typeof j.refresh_token !== "string") {
      finish(502, "No refresh token", "Google did not return a refresh token. See the terminal.");
      console.error(
        `\n✗ No refresh token (HTTP ${r.status}${j && typeof j.error === "string" ? `, ${j.error.replace(/[^\w.-]/g, "").slice(0, 40)}` : ""}).` +
          "\n  Check the client id / secret and that the redirect URI is allowed. If you approved this client before," +
          "\n  remove Kanvas from https://myaccount.google.com/permissions and run again (prompt=consent is already set).",
      );
      process.exitCode = 1;
      return;
    }
    if (typeof j.scope === "string" && !j.scope.split(" ").includes(SCOPE)) console.warn("\n! The grant does not include the full Drive scope; the team library will not work with it.");
    finish(200, "Kanvas Drive connected", "Done. Go back to the terminal for the value to paste into Vercel. You can close this tab.");
    console.log(
      [
        "",
        "✓ Refresh token minted. Set these in Vercel → Project → Settings → Environment Variables (Production), then redeploy:",
        "",
        `  KANVAS_DRIVE_REFRESH_TOKEN        = ${j.refresh_token}`,
        `  KANVAS_DRIVE_OAUTH_CLIENT_ID      = ${clientId}`,
        "  KANVAS_DRIVE_OAUTH_CLIENT_SECRET  = (the client secret you passed to this script)",
        "  KANVAS_DRIVE_ROOT_FOLDER_ID       = (the id of Shared drives → Kanvas, from its URL: drive.google.com/drive/folders/<id>)",
        "  KANVAS_TEAM_ADMIN_EMAILS          = (comma-separated @kahanievents.in admins for /admin)",
        "",
        "Never prefix any of these with NEXT_PUBLIC_, never commit them, and clear this terminal when done.",
        "",
      ].join("\n"),
    );
  } catch {
    finish(502, "Exchange failed", "The code could not be exchanged. See the terminal.");
    console.error("\n✗ Couldn't reach Google's token endpoint. Check the connection and run the script again.");
    process.exitCode = 1;
  }
});

const timer = setTimeout(() => {
  console.error("\n✗ Timed out after 120 s without a callback. Run the script again.");
  process.exitCode = 1;
  server.close();
}, TIMEOUT_MS);

server.on("error", (e) => {
  console.error(`\n✗ Can't listen on 127.0.0.1:${port} (${e.code ?? "error"}). Free the port or pass --port <n>.`);
  process.exit(1);
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    [
      "Kanvas · mint a Universal Drive refresh token",
      "",
      "1. Open this link in a browser where you are signed in as the Manager of Shared drives → Kanvas:",
      "",
      `   ${consent}`,
      "",
      `2. Allow access. Google sends you back to ${redirectUri} (this script, 120 s window).`,
      "3. Copy the printed KANVAS_DRIVE_REFRESH_TOKEN into Vercel.",
      "",
    ].join("\n"),
  );
});
