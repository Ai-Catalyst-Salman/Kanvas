// In-memory Google Drive v3 + Google Identity Services stand-ins for tests (Batch 5).
// Used by tests/batch5.test.ts (as a fetch) and scripts/smoke.mjs (as a Playwright route handler).
// Implements only what Easel calls: about, files list (q subset) / get / alt=media / create /
// multipart upload / patch (rename, trash, move) / copy / delete, and permissions.
// Never talks to Google.

export const FAKE_TOKEN = "fake-access-token";
export const FAKE_API_KEY = "AIzaFakeKeyForEaselSmokeTests0000";
export const FAKE_CLIENT_ID = "1234-easel-test.apps.googleusercontent.com";
const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

const enc = new TextEncoder();
const dec = new TextDecoder();
const toBytes = (b) => (b == null ? new Uint8Array(0) : typeof b === "string" ? enc.encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b));

function b64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

/** Split a Drive q expression on top-level " and " (outside quotes and braces). */
function splitAnd(q) {
  const out = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (quote) {
      cur += c;
      if (c === "\\") cur += q[++i] ?? "";
      else if (c === "'") quote = false;
      continue;
    }
    if (c === "'") quote = true;
    if (c === "{") depth++;
    if (c === "}") depth--;
    if (depth === 0 && q.startsWith(" and ", i)) {
      out.push(cur.trim());
      cur = "";
      i += 4;
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const unq = (s) => s.replace(/\\(.)/g, "$1");
const STR = "'((?:[^'\\\\]|\\\\.)*)'";

function compileClause(c, ctx) {
  let m;
  // Batch 25: "Shared with me" and "owned by me" (ctx knows the signed-in user's view of each file).
  if (c === "sharedWithMe = true") return (f) => ctx.sharedWithMe(f);
  if (c === "'me' in owners") return (f) => !f.foreign;
  if ((m = new RegExp(`^${STR} in parents$`).exec(c))) {
    const id = unq(m[1]);
    return (f) => (f.parents ?? []).includes(id);
  }
  if ((m = /^trashed = (true|false)$/.exec(c))) return (f) => !!f.trashed === (m[1] === "true");
  if ((m = new RegExp(`^mimeType (=|!=) ${STR}$`).exec(c))) {
    const v = unq(m[2]);
    return m[1] === "=" ? (f) => f.mimeType === v : (f) => f.mimeType !== v;
  }
  if ((m = new RegExp(`^name = ${STR}$`).exec(c))) {
    const v = unq(m[1]);
    return (f) => f.name === v;
  }
  if ((m = new RegExp(`^appProperties has \\{ key=${STR} and value=${STR} \\}$`).exec(c))) {
    const k = unq(m[1]);
    const v = unq(m[2]);
    return (f) => f.appProperties?.[k] === v;
  }
  throw Object.assign(new Error(`Unsupported q clause: ${c}`), { status: 400 });
}

/**
 * Batch 26: the magic bytes a real native file starts with. Google Drive itself accepts any bytes,
 * so this fake is stricter on purpose: a .pptx / .pdf / .png upload that was mangled (e.g. binary
 * turned into a UTF-8 string, or an empty export) fails the test instead of slipping through.
 */
export const NATIVE_MAGIC = {
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [0x50, 0x4b, 0x03, 0x04],
  "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

/** Parse multipart/related (JSON metadata part + content part), strictly framed as Drive v3 expects. */
function parseMultipart(contentType, bytes) {
  if (!/^multipart\/related\s*;/i.test(contentType ?? "")) throw bad("Expected multipart/related");
  const m = /boundary=([^;]+)/.exec(contentType ?? "");
  if (!m) throw Object.assign(new Error("Missing multipart boundary"), { status: 400 });
  const buf = Buffer.from(bytes);
  const delim = Buffer.from(`--${m[1]}`);
  // Batch 26: RFC 2046 framing: opens with the delimiter + CRLF, closes with CRLF + delimiter + "--".
  if (!buf.subarray(0, delim.length + 2).equals(Buffer.concat([delim, Buffer.from("\r\n")]))) throw bad("Multipart body must open with --boundary CRLF");
  const tail = buf.toString("latin1", Math.max(0, buf.length - delim.length - 6));
  if (!new RegExp(`\r\n--${m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}--(\r\n)?$`).test(tail)) throw bad("Multipart body must close with CRLF --boundary--");
  const parts = [];
  let start = buf.indexOf(delim);
  while (start !== -1) {
    const next = buf.indexOf(delim, start + delim.length);
    if (next === -1) break;
    let part = buf.subarray(start + delim.length, next);
    if (part[0] === 13 && part[1] === 10) part = part.subarray(2);
    if (part.at(-2) === 13 && part.at(-1) === 10) part = part.subarray(0, -2);
    const sep = part.indexOf("\r\n\r\n");
    const head = part.subarray(0, sep).toString("utf8");
    parts.push({ type: /content-type:\s*([^\r\n;]+)/i.exec(head)?.[1]?.trim() ?? "application/octet-stream", body: new Uint8Array(part.subarray(sep + 4)) });
    start = next;
  }
  if (parts.length < 2) throw Object.assign(new Error("Bad multipart body"), { status: 400 });
  if (!/^application\/json$/i.test(parts[0].type)) throw bad("First part must be the JSON metadata");
  const meta = JSON.parse(dec.decode(parts[0].body));
  // The native copy Kanvas keeps next to a design (Batch 26 companion) must be the real file.
  const magic = meta?.appProperties?.easel === "companion" || meta?.appProperties?.kanvasCompanion === "true" ? NATIVE_MAGIC[parts[1].type.toLowerCase()] : null;
  if (meta?.appProperties?.kanvasCompanion === "true" && !magic) throw bad(`A native copy must be .pptx, .pdf or .png, not ${parts[1].type}`);
  if (magic && !(parts[1].body.length >= magic.length && magic.every((x, i) => parts[1].body[i] === x))) throw bad(`Corrupt ${parts[1].type} upload (bad magic bytes)`);
  return { meta, type: parts[1].type, content: parts[1].body };
}

const FIELDS = ["id", "name", "mimeType", "parents", "trashed", "explicitlyTrashed", "createdTime", "modifiedTime", "appProperties", "description", "thumbnailLink", "size"];

export function createFakeDrive({ user = { displayName: "Test User", emailAddress: "test.user@kahanievents.in" }, tokens = [FAKE_TOKEN], apiKey = FAKE_API_KEY } = {}) {
  const files = new Map();
  const calls = [];
  const valid = new Set(tokens);
  let seq = 0;
  let clock = Date.parse("2026-12-01T10:00:00Z");
  let failures = [];
  let offline = false;
  /** Batch 17: what Google's userinfo endpoint answers (null = the verified Drive user); tests set a spoofed identity. */
  let userinfo = null;
  const now = () => new Date((clock += 1000)).toISOString();
  const newId = () => `f${(++seq).toString(36).padStart(4, "0")}FakeId`;

  function view(f, fields = "") {
    const o = {};
    for (const k of FIELDS) if (f[k] !== undefined) o[k] = f[k];
    o.size = String(f.content?.length ?? 0);
    const want = (k) => typeof fields === "string" && fields.includes(k);
    const role = roleOf(f);
    // Batch 21: ownership, like real Drive (owners = the owner permission; ownedByMe for the signed-in user).
    if (want("ownedByMe")) o.ownedByMe = role === "owner";
    if (want("owners")) o.owners = f.permissions.filter((p) => p.role === "owner").map((p) => ({ emailAddress: p.emailAddress, displayName: p.displayName }));
    // Batch 19 / 21: what the signed-in user may do (writers can share by default in Drive; only the owner deletes).
    if (want("capabilities")) {
      o.capabilities = { canEdit: role === "owner" || role === "writer", canCopy: true };
      if (want("canShare")) o.capabilities.canShare = role === "owner" || role === "writer";
      if (want("canDelete")) o.capabilities.canDelete = role === "owner";
    }
    return o;
  }

  /**
   * Batch 19: files owned by someone else (`foreign`). Like real Drive, a `drive.file` token can't see them at all;
   * a token with `drive.readonly` (`~ro`) or `drive` (`~rw`) sees them when they are shared with the user (or with
   * anyone), and only `~rw` + a writer role can change them.
   */
  const roleOf = (f) => (!f.foreign ? "owner" : f.permissions.find((p) => p.type === "user" && p.emailAddress?.toLowerCase() === user.emailAddress.toLowerCase())?.role ?? (f.permissions.some((p) => p.type === "anyone") ? "reader" : null));
  const levelOf = (t) => (!t ? "key" : t.endsWith("~rw") ? "rw" : t.endsWith("~ro") ? "ro" : "file");

  function thumbFor(f, hints) {
    const img = hints?.thumbnail?.image;
    if (img) {
      const std = img.replace(/-/g, "+").replace(/_/g, "/");
      return `data:${hints.thumbnail.mimeType ?? "image/png"};base64,${std.padEnd(Math.ceil(std.length / 4) * 4, "=")}`;
    }
    if (/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(f.mimeType) && f.content?.length < 400_000) return `data:${f.mimeType};base64,${b64(f.content)}`;
    return f.thumbnailLink;
  }

  function create(meta, content, contentType) {
    const t = now();
    const f = {
      id: newId(),
      name: meta.name ?? "Untitled",
      mimeType: meta.mimeType ?? contentType ?? "application/octet-stream",
      parents: meta.parents?.length ? [...meta.parents] : ["root"],
      trashed: false,
      explicitlyTrashed: false,
      createdTime: t,
      modifiedTime: t,
      appProperties: meta.appProperties ? { ...meta.appProperties } : undefined,
      description: typeof meta.description === "string" ? meta.description : undefined,
      content: content ?? new Uint8Array(0),
      permissions: [{ id: "owner", type: "user", role: "owner", emailAddress: user.emailAddress, displayName: user.displayName }],
    };
    f.thumbnailLink = thumbFor(f, meta.contentHints);
    files.set(f.id, f);
    return f;
  }

  const descendants = (id) => [...files.values()].filter((f) => (f.parents ?? []).includes(id)).flatMap((f) => [f, ...descendants(f.id)]);

  function setTrashed(f, trashed) {
    f.trashed = trashed;
    f.explicitlyTrashed = trashed;
    f.modifiedTime = now();
    for (const d of descendants(f.id)) {
      if (trashed && !d.trashed) {
        d.trashed = true;
        d.explicitlyTrashed = false;
      } else if (!trashed && d.trashed && !d.explicitlyTrashed) d.trashed = false;
    }
  }

  const json = (status, body) => ({ status, headers: { "content-type": "application/json; charset=UTF-8" }, body: body === undefined ? "" : JSON.stringify(body) });
  const err = (status, message, reason = "") => json(status, { error: { code: status, message, errors: [{ reason, message }] } });

  function handle({ method, url, headers = {}, body }) {
    const u = new URL(url);
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams) });
    if (method === "OPTIONS") return { status: 204, headers: {}, body: "" };
    // Batch 17: OAuth userinfo (identity check after sign-in). Not counted against injected Drive failures.
    if (u.pathname === "/oauth2/v3/userinfo") {
      const t = /^Bearer (.+)$/.exec(h.authorization ?? "")?.[1];
      if (!t || !(valid.has(t) || valid.has(t.split("~")[0])) || u.search) return err(401, "Invalid Credentials", "authError");
      const email = user.emailAddress;
      return json(200, userinfo ?? { sub: "1000001", email, email_verified: true, hd: email.split("@")[1], name: user.displayName });
    }
    const fail = failures.shift();
    if (fail) return err(fail, `Injected ${fail}`, fail === 403 ? "insufficientFilePermissions" : "backendError");
    const auth = /^Bearer (.+)$/.exec(h.authorization ?? "")?.[1];
    const keyOnly = !auth && u.searchParams.get("key") === apiKey;
    if (auth && !valid.has(auth) && !valid.has(auth.split("~")[0])) return err(401, "Invalid Credentials", "authError");
    const level = levelOf(auth);
    if (!auth && !keyOnly) return err(401, "Login Required", "required");

    const path = u.pathname.replace(/^\/(upload\/)?drive\/v3/, "");
    const upload = u.pathname.startsWith("/upload/");
    const get = (id) => {
      const f = files.get(decodeURIComponent(id));
      if (!f) return null;
      // With only an API key, Drive serves just "anyone with the link" files.
      if (keyOnly && !f.permissions.some((p) => p.type === "anyone")) return null;
      if (f.foreign && (level === "file" || !roleOf(f))) return null;
      return f;
    };
    let m;
    try {
      if (keyOnly && !(method === "GET" && /^\/files\/[^/]+$/.test(path))) return err(401, "Login Required", "required");

      if (method === "GET" && path === "/about") return json(200, { user });

      if (method === "GET" && path === "/files") {
        const q = u.searchParams.get("q") ?? "";
        // Batch 25: someone else's file is in this user's Drive corpus only when shared with them by name.
        const direct = (f) => f.foreign && f.permissions.some((p) => p.type === "user" && p.role !== "owner" && p.emailAddress?.toLowerCase() === user.emailAddress.toLowerCase());
        const tests = q ? splitAnd(q).map((c) => compileClause(c, { sharedWithMe: direct })) : [];
        // Like real Drive: a drive.file token lists only files Kanvas created; drive.readonly / drive also lists shared ones.
        let list = [...files.values()].filter((f) => (!f.foreign || ((level === "ro" || level === "rw") && direct(f))) && tests.every((t) => t(f)));
        const order = u.searchParams.get("orderBy") ?? "";
        const [field, dir] = order.split(" ");
        if (field) list.sort((a, b) => String(a[field]).localeCompare(String(b[field])) * (dir === "desc" ? -1 : 1));
        const size = Number(u.searchParams.get("pageSize") ?? 100);
        const offset = Number(u.searchParams.get("pageToken") ?? 0);
        const page = list.slice(offset, offset + size);
        return json(200, { files: page.map((f) => view(f, u.searchParams.get("fields") ?? "")), nextPageToken: offset + size < list.length ? String(offset + size) : undefined });
      }

      if (method === "POST" && path === "/files") {
        if (upload) {
          const p = parseMultipart(h["content-type"], toBytes(body));
          return json(200, view(create({ ...p.meta, mimeType: p.meta.mimeType ?? p.type }, p.content, p.type), u.searchParams.get("fields") ?? ""));
        }
        return json(200, view(create(JSON.parse(dec.decode(toBytes(body)) || "{}")), u.searchParams.get("fields") ?? ""));
      }

      if ((m = /^\/files\/([^/]+)$/.exec(path))) {
        const f = get(m[1]);
        if (!f) return err(404, `File not found: ${m[1]}.`, "notFound");
        if (method === "GET") {
          if (u.searchParams.get("alt") === "media") return { status: 200, headers: { "content-type": f.mimeType }, body: f.content };
          return json(200, view(f, u.searchParams.get("fields") ?? ""));
        }
        if (f.foreign && (level !== "rw" || roleOf(f) !== "writer" || method === "DELETE")) return err(403, "The user does not have sufficient permissions for this file.", "insufficientFilePermissions");
        if (method === "DELETE") {
          for (const d of descendants(f.id)) files.delete(d.id);
          files.delete(f.id);
          return { status: 204, headers: {}, body: "" };
        }
        if (method === "PATCH") {
          let meta;
          if (upload) {
            const p = parseMultipart(h["content-type"], toBytes(body));
            meta = p.meta;
            f.content = p.content;
          } else meta = JSON.parse(dec.decode(toBytes(body)) || "{}");
          if (meta.name !== undefined) f.name = meta.name;
          if (typeof meta.description === "string") f.description = meta.description;
          if (meta.appProperties) f.appProperties = { ...f.appProperties, ...meta.appProperties };
          if (meta.trashed !== undefined && meta.trashed !== f.trashed) setTrashed(f, meta.trashed);
          const add = u.searchParams.get("addParents");
          const remove = u.searchParams.get("removeParents");
          if (remove) f.parents = f.parents.filter((p) => !remove.split(",").includes(p));
          if (add) f.parents = [...new Set([...f.parents, ...add.split(",")])];
          f.modifiedTime = now();
          f.thumbnailLink = thumbFor(f, meta.contentHints);
          return json(200, view(f, u.searchParams.get("fields") ?? ""));
        }
      }

      if (method === "POST" && (m = /^\/files\/([^/]+)\/copy$/.exec(path))) {
        const f = get(m[1]);
        if (!f) return err(404, "File not found.", "notFound");
        const meta = JSON.parse(dec.decode(toBytes(body)) || "{}");
        const c = create({ name: meta.name ?? `Copy of ${f.name}`, mimeType: f.mimeType, parents: meta.parents ?? f.parents, appProperties: meta.appProperties ?? f.appProperties }, f.content.slice(), f.mimeType);
        c.thumbnailLink = f.thumbnailLink;
        return json(200, view(c, u.searchParams.get("fields") ?? ""));
      }

      if ((m = /^\/files\/([^/]+)\/permissions(?:\/([^/]+))?$/.exec(path))) {
        const f = get(m[1]);
        if (!f) return err(404, "File not found.", "notFound");
        if (f.foreign && method !== "GET") return err(403, "The user does not have sufficient permissions for this file.", "insufficientFilePermissions");
        if (method === "GET" && !m[2]) return json(200, { permissions: f.permissions });
        if (method === "POST" && !m[2]) {
          const p = JSON.parse(dec.decode(toBytes(body)));
          if (!["user", "anyone"].includes(p.type) || !["reader", "writer", "commenter"].includes(p.role)) return err(400, "Bad permission", "invalid");
          if (p.type === "user" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.emailAddress ?? "")) return err(400, "Bad email", "invalid");
          const notified = u.searchParams.get("sendNotificationEmail") === "true";
          // Batch 25: Drive's own email text (emailMessage), recorded only when Drive would send it.
          const perm = { id: p.type === "anyone" ? "anyoneWithLink" : `perm-${++seq}`, type: p.type, role: p.role, emailAddress: p.emailAddress, notified, emailMessage: notified ? (u.searchParams.get("emailMessage") ?? undefined) : undefined };
          f.permissions = [...f.permissions.filter((x) => x.id !== perm.id), perm];
          return json(200, perm);
        }
        if (method === "DELETE" && m[2]) {
          const id = decodeURIComponent(m[2]);
          if (id === "owner") return err(403, "Cannot remove the owner", "cannotRemoveOwner");
          f.permissions = f.permissions.filter((p) => p.id !== id);
          return { status: 204, headers: {}, body: "" };
        }
      }
      return err(404, `No fake for ${method} ${u.pathname}`, "notFound");
    } catch (e) {
      return err(e.status ?? 500, e.message, "invalid");
    }
  }

  /** fetch()-compatible adapter (unit tests). */
  async function fakeFetch(input, init = {}) {
    if (offline) throw new TypeError("Failed to fetch");
    const url = typeof input === "string" ? input : input.url;
    let body = init.body;
    if (body instanceof Blob) body = new Uint8Array(await body.arrayBuffer());
    const r = handle({ method: init.method ?? "GET", url, headers: init.headers ?? {}, body });
    return new Response(r.status === 204 ? null : r.body, { status: r.status, headers: r.headers });
  }

  return {
    files,
    calls,
    user,
    handle,
    fetch: fakeFetch,
    /** Make the next requests fail with these statuses (e.g. [503, 503] or [401]). */
    failNext: (...statuses) => (failures = [...failures, ...statuses]),
    setOffline: (v) => (offline = v),
    /** Batch 17: override the userinfo answer (e.g. an unverified or other-domain identity); null restores it. */
    setUserInfo: (v) => (userinfo = v),
    revokeToken: (t) => valid.delete(t),
    /**
     * Batch 19: a design owned by `owner` and shared with `shares` ([{ email, role }]) and/or anyone with the link.
     * @param {{ name?: string, owner?: string, ownerName?: string, content: string | Uint8Array, shares?: { email: string, role: string }[], anyone?: boolean, mimeType?: string, appProperties?: Record<string, string> }} o
     */
    addForeignFile({ name = "Shared design", owner = "salman.shaikh@kahanievents.in", ownerName, content, shares = [], anyone = false, mimeType = "application/vnd.easel.design+json", appProperties }) {
      const f = create({ name, mimeType, parents: ["foreign-root"], appProperties: { easel: "design", ...appProperties } }, typeof content === "string" ? enc.encode(content) : content, mimeType);
      f.foreign = true;
      f.permissions = [
        { id: "owner", type: "user", role: "owner", emailAddress: owner, displayName: ownerName ?? owner },
        ...shares.map((x, i) => ({ id: `share-${i}`, type: "user", role: x.role, emailAddress: x.email })),
        ...(anyone ? [{ id: "anyoneWithLink", type: "anyone", role: "reader" }] : []),
      ];
      return f;
    },
    addToken: (t) => valid.add(t),
    /** Files of an Easel role (appProperties.easel). */
    byRole: (role) => [...files.values()].filter((f) => f.appProperties?.easel === role),
    text: (id) => dec.decode(files.get(id)?.content ?? new Uint8Array(0)),
    CORS: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS" },
  };
}

/**
 * Stand-in for https://accounts.google.com/gsi/client (token model only).
 * Behaviour is steered by `window.__FAKE_GIS__` = { token, deny, noScope, revoked: [] }.
 */
export const FAKE_GIS_SCRIPT = `(() => {
  const cfg = () => (window.__FAKE_GIS__ = window.__FAKE_GIS__ || { revoked: [], requests: 0 });
  window.google = window.google || {};
  window.google.accounts = window.google.accounts || {};
  window.google.accounts.oauth2 = {
    initTokenClient(o) {
      return {
        requestAccessToken(r) {
          const c = cfg();
          c.requests = (c.requests || 0) + 1;
          // Batch 17: the real popup needs the click's transient user activation, still live on this tick.
          c.activation = navigator.userActivation ? navigator.userActivation.isActive : null;
          if (c.probePopup) {
            const w = window.open("about:blank", "_blank", "popup,width=80,height=80");
            c.popupOpened = !!w;
            if (w) w.close();
          }
          c.lastPrompt = r && r.prompt;
          c.lastHd = o.hd;
          c.lastLoginHint = (r && r.login_hint) || o.login_hint;
          c.lastClientId = o.client_id;
          setTimeout(() => {
            if (c.deny) return o.error_callback && o.error_callback({ type: "popup_closed", message: "closed" });
            // Batch 18: what desktop Chrome reports when an extension / policy / blocker refuses the popup.
            if (c.popupBlocked) return o.error_callback && o.error_callback({ type: "popup_failed_to_open", message: "Failed to open popup window" });
            // Batch 19: the granted scope is the requested one (incremental scopes); with scopedTokens the token says
            // which Drive scope it carries (~ro drive.readonly, ~rw drive), so the fake Drive can enforce it.
            const want = (o.scope || ${JSON.stringify(DRIVE_FILE_SCOPE)}).split(" ");
            c.lastScope = o.scope;
            const lvl = want.includes("https://www.googleapis.com/auth/drive") ? "~rw" : want.includes("https://www.googleapis.com/auth/drive.readonly") ? "~ro" : "";
            const tok = (c.token || ${JSON.stringify(FAKE_TOKEN)}) + (c.scopedTokens ? lvl : "");
            o.callback({ access_token: tok, expires_in: c.expiresIn || 3599, scope: c.noScope ? "email" : want.join(" "), token_type: "Bearer" });
          }, 20);
        },
      };
    },
    hasGrantedAllScopes(r, ...s) { return s.every((x) => (r.scope || "").split(" ").includes(x)); },
    revoke(t, done) { cfg().revoked.push(t); done && done(); },
  };
})();`;
