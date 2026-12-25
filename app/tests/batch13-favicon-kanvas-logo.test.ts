import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Batch 13: Kanvas logo favicon / app icons. The source logo lives in
 * public/brand/; App Router metadata files (favicon.ico, icon.png,
 * apple-icon.png) are square, padded renders of it.
 */

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p));
const PNG_MAGIC = "89504e470d0a1a0a";

/** Width/height from the PNG IHDR chunk. */
function pngSize(b: Buffer) {
  expect(b.subarray(0, 8).toString("hex")).toBe(PNG_MAGIC);
  expect(b.subarray(12, 16).toString("latin1")).toBe("IHDR");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("Batch 13: Kanvas favicon and app icons", () => {
  it("source logo and icon files exist and are non-empty", () => {
    for (const p of ["public/brand/kanvas-logo.png", "app/favicon.ico", "app/icon.png", "app/apple-icon.png"]) {
      expect(existsSync(join(ROOT, p)), p).toBe(true);
      expect(statSync(join(ROOT, p)).size, p).toBeGreaterThan(0);
    }
    pngSize(read("public/brand/kanvas-logo.png"));
  });

  it("the routing directory holds no stray logo; no competing public favicon", () => {
    expect(readdirSync(join(ROOT, "app")).filter((n) => /kanvas-logo/i.test(n))).toEqual([]);
    expect(existsSync(join(ROOT, "public/favicon.ico"))).toBe(false);
    expect(existsSync(join(ROOT, "public/icon.png"))).toBe(false);
  });

  it("favicon.ico is a real multi-size ICO (16, 32, 48)", () => {
    const b = read("app/favicon.ico");
    expect(b.subarray(0, 4).toString("hex")).toBe("00000100");
    const count = b.readUInt16LE(4);
    expect(count).toBeGreaterThanOrEqual(3);
    const sizes = Array.from({ length: count }, (_, i) => b[6 + 16 * i] || 256);
    for (const s of [16, 32, 48]) expect(sizes).toContain(s);
    for (let i = 0; i < count; i++) {
      const e = 6 + 16 * i;
      expect(b[e]).toBe(b[e + 1]); // square frames
      const size = b.readUInt32LE(e + 8), off = b.readUInt32LE(e + 12);
      expect(off + size).toBeLessThanOrEqual(b.length); // frame inside file
      const frame = b.subarray(off, off + size);
      // PNG-encoded frames must be RGBA (colour type 6): Next.js's ICO decoder rejects RGB frames at build time.
      if (frame.subarray(0, 8).toString("hex") === PNG_MAGIC) expect(frame[25]).toBe(6);
    }
  });

  it("icon.png is 512×512 and apple-icon.png is 180×180", () => {
    expect(pngSize(read("app/icon.png"))).toEqual({ w: 512, h: 512 });
    expect(pngSize(read("app/apple-icon.png"))).toEqual({ w: 180, h: 180 });
  });

  it("no absolute local paths leak into the root layout or icon metadata", () => {
    const layout = read("app/layout.tsx").toString("utf8");
    expect(layout).not.toMatch(/[A-Z]:\\Users\\/i);
    expect(layout).not.toMatch(/\bicons\s*:/);
  });
});
