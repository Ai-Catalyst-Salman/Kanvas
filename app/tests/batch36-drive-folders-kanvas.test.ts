/**
 * Batch 36: the personal Drive folders are `My Drive > Kanvas` and `Kanvas > .kanvas`.
 * Folders made before Batch 36 ("Easel Designs" / ".easel") are renamed once, in place, and
 * stay in use (same ids) when Drive refuses the rename.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createFakeDrive, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { DriveClient } from "@/lib/drive/client";
import { DriveRepo, MY_DRIVE } from "@/lib/drive/repo";
import { FOLDER_MIME, LEGACY_DRIVE_FOLDER_NAME, LEGACY_META_FOLDER_NAME, ROOT_FOLDER_NAME, SOURCE_FOLDER_NAME, SYSTEM_FOLDER_NAME } from "@/lib/drive/config";
import { useEditor } from "@/store/editor";

let fake: ReturnType<typeof createFakeDrive>;
let log: { method: string; path: string; body: string }[];
/** Status every metadata PATCH answers with (0 = work normally). */
let patchStatus: number;

const client = () =>
  new DriveClient({
    token: () => FAKE_TOKEN,
    sleep: async () => {},
    fetch: (async (input: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      log.push({ method, path: new URL(input).pathname, body: typeof init.body === "string" ? init.body : "" });
      if (method === "PATCH" && patchStatus) return new Response(JSON.stringify({ error: { code: patchStatus, message: "refused", errors: [{ reason: "refused" }] } }), { status: patchStatus });
      return fake.fetch(input, init);
    }) as typeof fetch,
  });
const repo = () => new DriveRepo(client());
const folders = () => [...fake.files.values()].filter((f) => f.mimeType === FOLDER_MIME);
const folderNames = () => folders().map((f) => f.name).sort();
const sent = (method: string) => log.filter((c) => c.method === method);

/** Folders exactly as Kanvas made them before Batch 36 (or unmarked, when `marked` is false). */
async function seed(rootName: string, metaName: string, marked = true) {
  const c = client();
  const root = await c.createFolder(rootName, MY_DRIVE, marked ? { easel: "root" } : {});
  const meta = await c.createFolder(metaName, root.id, marked ? { easel: "system" } : {});
  log = [];
  return { root: root.id, meta: meta.id };
}

beforeEach(() => {
  fake = createFakeDrive();
  log = [];
  patchStatus = 0;
  localStorage.clear();
  useEditor.getState().newDocument();
});

describe("Batch 36: Kanvas / .kanvas Drive folders", () => {
  it("names: Kanvas and .kanvas; the legacy names exist for lookup only", () => {
    expect([ROOT_FOLDER_NAME, SYSTEM_FOLDER_NAME, SOURCE_FOLDER_NAME]).toEqual(["Kanvas", ".kanvas", ".kanvas"]);
    expect([LEGACY_DRIVE_FOLDER_NAME, LEGACY_META_FOLDER_NAME]).toEqual(["Easel Designs", ".easel"]);
  });

  it("brand-new user: My Drive > Kanvas > { .kanvas, Uploads }, never a legacy name, ids cached", async () => {
    const r = repo();
    const root = await r.ensureRoot();
    const meta = await r.ensureSystem();
    const uploads = await r.ensureUploads();
    expect(fake.files.get(root)).toMatchObject({ name: "Kanvas", parents: [MY_DRIVE] });
    expect(fake.files.get(meta)).toMatchObject({ name: ".kanvas", parents: [root] });
    expect(fake.files.get(uploads)).toMatchObject({ name: "Uploads", parents: [root] });
    // A design saved in a sub-folder gets a .kanvas there too.
    const sub = await r.createFolder("Clients", root);
    await r.saveDesign(useEditor.getState().doc, { parentId: sub.id });
    expect(folderNames()).toEqual([".kanvas", ".kanvas", "Clients", "Kanvas", "Uploads"]);
    expect(sent("POST").some((c) => /Easel Designs|"\.easel"/.test(c.body))).toBe(false);
    const n = log.length;
    await r.ensureRoot();
    await r.ensureSystem();
    expect(log).toHaveLength(n);
  });

  it("returning user with Kanvas + .kanvas: reused directly, no rename, nothing created", async () => {
    const s = await seed("Kanvas", ".kanvas");
    const r = repo();
    expect(await r.ensureRoot()).toBe(s.root);
    expect(await r.ensureSystem()).toBe(s.meta);
    expect(sent("PATCH")).toHaveLength(0);
    expect(sent("POST")).toHaveLength(0);
  });

  it.each([true, false])("legacy user (appProperties marker: %s): both folders renamed once in place, same ids", async (marked) => {
    const s = await seed("Easel Designs", ".easel", marked);
    const r = repo();
    expect(await r.ensureRoot()).toBe(s.root);
    expect(await r.ensureSystem()).toBe(s.meta);
    expect(folderNames()).toEqual([".kanvas", "Kanvas"]);
    expect(sent("PATCH").map((c) => [c.path.split("/").pop(), JSON.parse(c.body)])).toEqual([
      [s.root, { name: "Kanvas" }],
      [s.meta, { name: ".kanvas" }],
    ]);
    expect(sent("POST")).toHaveLength(0);
    // Next session: found under the new names, no second rename.
    log = [];
    const next = repo();
    expect([await next.ensureRoot(), await next.ensureSystem()]).toEqual([s.root, s.meta]);
    expect(sent("PATCH")).toHaveLength(0);
  });

  it.each([403, 500])("rename refused with %i: the legacy folders stay in use, settings still read", async (status) => {
    const s = await seed("Easel Designs", ".easel");
    await repo().client.createFile({ name: "brand-kits.json", parents: [s.meta], appProperties: { easel: "settings" } }, '{"kits":1}', "application/json");
    log = [];
    patchStatus = status;
    const r = repo();
    expect(await r.ensureRoot()).toBe(s.root);
    expect(await r.ensureSystem()).toBe(s.meta);
    expect(await r.readSettings("brand")).toBe('{"kits":1}');
    expect(sent("PATCH").length).toBeGreaterThan(0);
    expect(sent("POST")).toHaveLength(0);
    expect(folderNames()).toEqual([".easel", "Easel Designs"]);
  });

  it("a sub-folder's legacy .easel is renamed in place and its designs stay listed", async () => {
    const r0 = repo();
    const sub = await r0.createFolder("Clients", await r0.ensureRoot());
    const d = await r0.saveDesign(useEditor.getState().doc, { parentId: sub.id });
    const src = fake.files.get(d.id)!.parents![0];
    fake.files.get(src)!.name = ".easel";
    const r = repo();
    expect((await r.listFolder(sub.id)).designs.map((f) => f.id)).toEqual([d.id]);
    expect(await r.ensureSourceFolder(sub.id)).toBe(src);
    expect(fake.files.get(src)!.name).toBe(".kanvas");
  });

  it("no data loss: an unrelated 'Kanvas' folder never hides the real legacy one; a user-renamed root is kept", async () => {
    await client().createFolder("Kanvas", MY_DRIVE, {});
    const s = await seed("Easel Designs", ".easel");
    expect(await repo().ensureRoot()).toBe(s.root);
    fake.files.get(s.root)!.name = "My designs";
    log = [];
    expect(await repo().ensureRoot()).toBe(s.root);
    expect(fake.files.get(s.root)!.name).toBe("My designs");
    expect(sent("PATCH")).toHaveLength(0);
  });

  it("a teammate's shared Kanvas folder never wins over the user's own, and is never renamed", async () => {
    const theirs = fake.addForeignFile({ name: "Kanvas", content: "", mimeType: FOLDER_MIME, shares: [{ email: fake.user.emailAddress, role: "writer" }], appProperties: { easel: "root" } });
    const s = await seed("Easel Designs", ".easel");
    expect(await repo().ensureRoot()).toBe(s.root);
    expect(sent("PATCH").map((c) => c.path.split("/").pop())).toEqual([s.root]);
    expect(fake.files.get(theirs.id)!.name).toBe("Kanvas");
  });
});
