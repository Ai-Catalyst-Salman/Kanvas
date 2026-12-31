import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 21 (B21-STRICT-OWNER-RBAC-SHARING-PERMISSIONS): Canva-style owner /
 * editor / viewer roles from Drive metadata, fail-closed. Only the owner
 * manages sharing or deletes; editors edit and autosave; viewers never edit
 * or save in `/` and are sent to /view/<id>. Guards are in the service layer
 * (driveRuntime), not just hidden UI: a refused action sends no mutating request.
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { useEditor } from "@/store/editor";
import { DRIVE_FULL_SCOPE, DRIVE_READONLY_SCOPE, WORKSPACE_DOMAIN } from "@/lib/drive/config";
import { FILE_FIELDS } from "@/lib/drive/client";
import type { GoogleOAuth2 } from "@/lib/drive/auth";
import { ACCESS_FIELDS, OWNER_ONLY_MESSAGE, OWNER_ONLY_SHARE_NOTE, VIEW_ONLY_SAVE_MESSAGE, activeRoleOf, canDeleteListed, resolveFileAccessRole } from "@/lib/drive/rbac";
import { homeDesigns } from "@/lib/home";
import * as rt from "@/components/editor/drive/driveRuntime";
import { ShareButton } from "@/components/editor/SharePopover";
import { createDocument, createShape } from "@/lib/factory";
import { serializeDocument } from "@/lib/io";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const MIS = { displayName: "MIS", emailAddress: "mis@kahanievents.in" };
const OWNER = "salman.shaikh@kahanievents.in";

// ------------------------------------------------------------------ harness

let fake: ReturnType<typeof createFakeDrive>;
type Call = { method: string; url: string };
let calls: Call[];
let gate: Promise<void> | null;
/** Requests that touch one file (its metadata, content or permissions); background user-data (recents.json) is not part of it. */
const onFile = (id: string) => calls.filter((c) => c.url.includes(`/files/${id}`));
const mutating = (id?: string) => (id ? onFile(id) : calls).filter((c) => c.method !== "GET");

function installGis() {
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken() {
          const s = cfg.scope.split(" ");
          const tok = FAKE_TOKEN + (s.includes(DRIVE_FULL_SCOPE) ? "~rw" : s.includes(DRIVE_READONLY_SCOPE) ? "~ro" : "");
          setTimeout(() => cfg.callback({ access_token: tok, expires_in: 3599, scope: cfg.scope }), 0);
        },
      };
    },
    revoke(_t, done) {
      done?.();
    },
  };
  window.google = { accounts: { oauth2 } };
}
const flush = async (ms = 80) => {
  for (let i = 0; i < 10; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 10))));
};
let root: Root | null = null;
let host: HTMLDivElement;
function mount(el: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
}
const btn = (re: RegExp, scope: ParentNode = document.body) => [...scope.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
function design(title: string) {
  const d = createDocument();
  return serializeDocument({ ...d, title, pages: [{ ...d.pages[0], elements: [createShape("rect", 10, 10)] }] });
}
/** Sign in as `user`; `full` asks for the `drive` scope (needed to read / write files someone else owns). */
async function signInAs(full = false) {
  await rt.signIn(full ? { scopes: [DRIVE_FULL_SCOPE] } : {});
  expect(useDrive.getState().status, String(useDrive.getState().authError)).toBe("signedIn");
}
function sharedWithMe(role: "writer" | "reader", name = role === "writer" ? "Team deck (Can edit)" : "Team deck (Can view)") {
  return fake.addForeignFile({ name, owner: OWNER, content: design(name), shares: [{ email: MIS.emailAddress, role }, { email: "teammate@kahanievents.in", role: "reader" }] });
}

beforeEach(async () => {
  fake = createFakeDrive({ user: { ...MIS } });
  calls = [];
  gate = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ method: (init?.method ?? "GET").toUpperCase(), url });
      if (gate && /\/files\/[^/?]+\?/.test(url) && !/alt=media/.test(url)) await gate;
      return fake.fetch(url, init);
    }),
  );
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: WORKSPACE_DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
  await rt.signOut();
  useEditor.getState().newDocument();
  localStorage.clear();
  router.replace.mockClear();
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  await rt.signOut();
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  document.body.innerHTML = "";
});

// ------------------------------------------------------------------ 1. the role rule

describe("resolveFileAccessRole: owner / editor / viewer, fail-closed", () => {
  const me = "mis@kahanievents.in";
  it("owner via ownedByMe or a matching owners[] email (case-insensitive)", () => {
    expect(resolveFileAccessRole({ ownedByMe: true }, me)).toBe("owner");
    expect(resolveFileAccessRole({ ownedByMe: false, owners: [{ emailAddress: "MIS@KahaniEvents.in" }], capabilities: { canEdit: true } }, me)).toBe("owner");
  });
  it("editor: not the owner, canEdit === true", () => {
    expect(resolveFileAccessRole({ ownedByMe: false, owners: [{ emailAddress: OWNER }], capabilities: { canEdit: true, canShare: true } }, me)).toBe("editor");
  });
  it("viewer: not the owner, canEdit not true", () => {
    expect(resolveFileAccessRole({ ownedByMe: false, owners: [{ emailAddress: OWNER }], capabilities: { canEdit: false } }, me)).toBe("viewer");
    expect(resolveFileAccessRole({ ownedByMe: false, capabilities: { canEdit: "true" } }, me)).toBe("viewer");
  });
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "owner"],
    ["empty object", {}],
    ["ownedByMe as a string", { ownedByMe: "true" }],
    ["owners not an array", { owners: { emailAddress: me } }],
    ["owners with junk", { owners: [null, 7, { emailAddress: 1 }] }],
    ["capabilities missing", { ownedByMe: false, owners: [{ emailAddress: OWNER }] }],
  ])("missing / malformed metadata (%s) → viewer", (_n, meta) => {
    expect(resolveFileAccessRole(meta as never, me)).toBe("viewer");
  });
  it("an owners[] match needs a verified company session email", () => {
    const meta = { owners: [{ emailAddress: "x@gmail.com" }] };
    expect(resolveFileAccessRole(meta, "x@gmail.com")).toBe("viewer");
    expect(resolveFileAccessRole({ owners: [{ emailAddress: me }] }, null)).toBe("viewer");
    expect(resolveFileAccessRole({ owners: [{ emailAddress: me }] }, "")).toBe("viewer");
  });
  it("active role: local draft = owner; opening or unknown bound file = viewer", () => {
    expect(activeRoleOf({ fileId: null, access: null, opening: null })).toBe("owner");
    expect(activeRoleOf({ fileId: null, access: null, opening: "f1" })).toBe("viewer");
    expect(activeRoleOf({ fileId: "f1", access: null, opening: null })).toBe("viewer");
    expect(activeRoleOf({ fileId: "f1", access: { fileId: "f0", role: "owner" }, opening: null })).toBe("viewer");
    expect(activeRoleOf({ fileId: "f1", access: { fileId: "f1", role: "editor" }, opening: null })).toBe("editor");
  });
  it("every Drive file request asks for ownership and capabilities", () => {
    expect(FILE_FIELDS).toContain(ACCESS_FIELDS);
    expect(ACCESS_FIELDS).toBe("ownedByMe,owners(emailAddress,displayName),capabilities(canEdit,canCopy,canShare,canDelete)");
  });
});

// ------------------------------------------------------------------ 2. owner

describe("owner", () => {
  it("a new design is the owner's: saves, adds / removes a teammate, General access, then trash", async () => {
    await signInAs();
    expect(rt.activeFileRole()).toBe("owner"); // local draft
    useEditor.getState().addElement(createShape("rect", 1, 1));
    const id = await rt.ensureSavedForSharing();
    expect(useDrive.getState().access).toEqual({ fileId: id, role: "owner" });
    const p = await rt.addPerson(id, "teammate@kahanievents.in", "writer");
    await rt.setLinkAccess(id, true, await rt.listPermissions(id));
    expect((await rt.listPermissions(id)).some((x) => x.type === "anyone")).toBe(true);
    await rt.removePermission(id, p.id);
    expect((await rt.listPermissions(id)).some((x) => x.emailAddress === "teammate@kahanievents.in")).toBe(false);
    await rt.trashFile(id);
    expect(fake.files.get(id)!.trashed).toBe(true);
  });

  it("after a reload restored the binding (role unknown): one metadata GET, then the save goes through", async () => {
    await signInAs();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    const id = await rt.ensureSavedForSharing();
    useDrive.getState().set({ access: null });
    expect(rt.activeFileRole()).toBe("viewer");
    calls.length = 0;
    useEditor.getState().addElement(createShape("ellipse", 2, 2));
    expect(await rt.saveNow()).toBe(true);
    expect(calls[0]).toMatchObject({ method: "GET" });
    expect(calls[0].url).toContain(`/files/${id}?`);
    expect(mutating(id).length).toBeGreaterThan(0);
    expect(rt.activeFileRole()).toBe("owner");
  });
});

// ------------------------------------------------------------------ 3. editor

describe("editor (Can edit, not the owner)", () => {
  it("opens /?file=<id> as editor, edits and autosaves back to the shared file", async () => {
    const f = sharedWithMe("writer");
    await signInAs(true);
    expect(await rt.openDesign(f.id)).toBe("editor");
    expect(useDrive.getState()).toMatchObject({ fileId: f.id, access: { fileId: f.id, role: "editor" }, viewOnly: null });
    useEditor.getState().addElement(createShape("ellipse", 5, 5));
    expect(await rt.saveNow()).toBe(true);
    expect(mutating(f.id).some((c) => c.method === "PATCH")).toBe(true);
    expect(new TextDecoder().decode(fake.files.get(f.id)!.content)).toContain("ellipse");
  });

  it("can't add / remove people, change General access, trash or delete forever: refused with 0 requests", async () => {
    const f = sharedWithMe("writer");
    await signInAs(true);
    await rt.openDesign(f.id);
    const perms = await rt.listPermissions(f.id);
    calls.length = 0;
    const refused = { kind: "notOwner", message: OWNER_ONLY_MESSAGE };
    await expect(rt.addPerson(f.id, "new.person@kahanievents.in", "writer")).rejects.toMatchObject(refused);
    await expect(rt.removePermission(f.id, perms.find((p) => p.emailAddress === "teammate@kahanievents.in")!.id)).rejects.toMatchObject(refused);
    await expect(rt.setLinkAccess(f.id, true, perms)).rejects.toMatchObject(refused);
    await expect(rt.trashFile(f.id)).rejects.toMatchObject(refused);
    await expect(rt.deleteForever(f.id)).rejects.toMatchObject(refused);
    expect(onFile(f.id)).toEqual([]);
    expect(fake.files.get(f.id)!.trashed).toBe(false);
    expect(fake.files.get(f.id)!.permissions.length).toBe(3);
  });

  it("a non-owned file that isn't open (Home / Projects) can't be deleted: only a metadata GET, no write", async () => {
    const f = sharedWithMe("writer");
    await signInAs(true);
    calls.length = 0;
    await expect(rt.trashFile(f.id)).rejects.toMatchObject({ kind: "notOwner" });
    await expect(rt.deleteForever(f.id)).rejects.toMatchObject({ kind: "notOwner" });
    expect(onFile(f.id).map((c) => c.method)).toEqual(["GET", "GET"]);
    expect(mutating(f.id)).toEqual([]);
    expect(fake.files.has(f.id) && !fake.files.get(f.id)!.trashed).toBe(true);
  });
});

// ------------------------------------------------------------------ 4. viewer

describe("viewer (Can view, not the owner)", () => {
  it("/?file=<id> of a view-only design: not loaded, not bound, viewOnly set for the /view redirect, 0 writes", async () => {
    const f = sharedWithMe("reader");
    await signInAs(true);
    const before = useEditor.getState().doc;
    calls.length = 0;
    expect(await rt.openDesign(f.id)).toBe("viewer");
    expect(useDrive.getState()).toMatchObject({ viewOnly: f.id, opening: null });
    expect(useDrive.getState().fileId).not.toBe(f.id);
    expect(useEditor.getState().doc).toBe(before);
    expect(mutating(f.id)).toEqual([]);
  });

  it("the open design as viewer (bound, role known): saveNow sends nothing at all and says why", async () => {
    await signInAs();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    const id = await rt.ensureSavedForSharing();
    useDrive.getState().set({ access: { fileId: id, role: "viewer" } });
    useEditor.getState().addElement(createShape("ellipse", 2, 2));
    const designs = fake.byRole("design").length;
    calls.length = 0;
    expect(await rt.saveNow()).toBe(false);
    rt.scheduleSave(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(onFile(id)).toEqual([]);
    expect(fake.byRole("design").length).toBe(designs); // no copy made either
    expect(useDrive.getState().syncError).toBe(VIEW_ONLY_SAVE_MESSAGE);
  });
});

// ------------------------------------------------------------------ 5. fail-closed while loading

describe("fail-closed while /?file=<id> metadata loads", () => {
  it("role is viewer, autosave paused and sharing admin refused until Drive confirms editor", async () => {
    const f = sharedWithMe("writer");
    await signInAs(true);
    let release!: () => void;
    gate = new Promise<void>((r) => (release = r));
    const opening = rt.openDesign(f.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(useDrive.getState().opening).toBe(f.id);
    expect(rt.activeFileRole()).toBe("viewer");
    const n = onFile(f.id).length;
    expect(await rt.saveNow()).toBe(false);
    await expect(rt.setLinkAccess(f.id, true, [])).rejects.toMatchObject({ kind: "notOwner" });
    expect(onFile(f.id).length).toBe(n);
    gate = null;
    release();
    expect(await opening).toBe("editor");
    expect(useDrive.getState().opening).toBeNull();
    expect(rt.activeFileRole()).toBe("editor");
  });
});

// ------------------------------------------------------------------ 6. the Share popover

describe("Share popover by role", () => {
  async function openShare() {
    mount(createElement(ShareButton));
    await act(async () => btn(/^Share$/, host)!.click());
    await flush(500);
  }
  const removeButtons = () => [...document.querySelectorAll("button")].filter((b) => /^Remove /.test(b.getAttribute("aria-label") ?? ""));

  it("owner: Add people, Remove on non-owner rows only, editable General access, Copy view-only link", async () => {
    await signInAs();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    const id = await rt.ensureSavedForSharing();
    await rt.addPerson(id, "teammate@kahanievents.in", "reader");
    await openShare();
    expect(document.querySelector('input[aria-label="Add people by email"]')).toBeTruthy();
    expect(removeButtons().map((b) => b.getAttribute("aria-label"))).toEqual(["Remove teammate@kahanievents.in"]);
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="General access"]')?.disabled).toBe(false);
    expect(document.querySelector("[data-share-owner-only]")).toBeNull();
    expect(btn(/Copy view-only link/)).toBeTruthy();
  });

  it("editor: read-only people list and General access, owner-only note, 0 Remove / Add / role controls, Copy link still works", async () => {
    const f = sharedWithMe("writer");
    await signInAs(true);
    await rt.openDesign(f.id);
    await openShare();
    calls.length = 0;
    expect(removeButtons()).toEqual([]);
    expect(document.querySelector('input[aria-label="Add people by email"]')).toBeNull();
    expect(document.querySelector('select[aria-label="Permission for new people"]')).toBeNull();
    expect(document.querySelector('select[aria-label="General access"]')).toBeNull();
    expect(document.querySelector("[data-share-owner-only]")?.textContent).toBe(OWNER_ONLY_SHARE_NOTE);
    expect(document.querySelector("[data-share-access-readonly]")?.textContent).toContain("Restricted: only people added");
    const people = document.querySelector('[aria-label="People with access"]')!.textContent!;
    expect(people).toContain(OWNER);
    expect(people).toContain("teammate@kahanievents.in");
    expect(btn(/Copy view-only link/)).toBeTruthy();
    expect(mutating(f.id)).toEqual([]);
  });
});

// ------------------------------------------------------------------ 7. Home / Projects delete, redirect wiring

describe("delete only for owned files, and the /view redirect", () => {
  it("Home cards carry ownership; only owned ones can be deleted", () => {
    const h = homeDesigns({
      status: "signedIn",
      sync: "saved",
      driveFiles: [
        { id: "mine", name: "Mine", ownedByMe: true },
        { id: "theirs", name: "Theirs", ownedByMe: false },
        { id: "unknown", name: "Unknown" },
      ],
      driveError: null,
      local: { title: "x", updatedAt: "2026-12-27T00:00:00.000Z", width: 1920, height: 1080, hasContent: false },
      openFileId: "mine",
      query: "",
    });
    expect(h.cards.map((c) => [c.id, c.owned])).toEqual([["mine", true], ["theirs", false], ["unknown", false]]);
    expect([true, false, undefined, "true"].map((o) => canDeleteListed({ ownedByMe: o }))).toEqual([true, false, false, false]);
  });

  it("UI wiring: Home / Projects / File menu disable delete for non-owners; the editor replaces /?file=<id> with /view/<id> for viewers", () => {
    expect(src("components/home/HomeDashboard.tsx")).toMatch(/label: "Move to trash", run: [^\n]*disabled: local \|\| !signedIn \|\| !c\.owned,/); // Batch 34: the card ⋯ menu item
    expect(src("components/editor/panels/ProjectsPanel.tsx")).toMatch(/label: "Move to trash", disabled: !canDeleteListed\(f\)/);
    expect(src("components/editor/panels/ProjectsPanel.tsx")).toMatch(/disabled=\{!canDeleteListed\(f\)\}/);
    expect(src("components/editor/drive/DriveUI.tsx")).toMatch(/disabled: !fileId \|\| !isOwner/);
    expect(src("components/editor/Editor.tsx")).toMatch(/router\.replace\("\/view\/" \+ encodeURIComponent\(viewOnly\)\)/);
    expect(src("components/editor/Editor.tsx")).toMatch(/e\.kind === "notFound" \|\| e\.kind === "permission"\)\) useDrive\.getState\(\)\.set\(\{ viewOnly: openFile \}\)/);
    expect(src("components/editor/SharePopover.tsx")).toMatch(/const owner = useDrive\(\(s\) => activeRoleOf\(s\)\) === "owner";/);
  });
});
