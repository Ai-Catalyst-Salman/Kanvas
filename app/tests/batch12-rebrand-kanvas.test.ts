import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { DESIGN_MIME, ROOT_FOLDER_NAME, SYSTEM_FOLDER_NAME } from "@/lib/drive/config";
import { SCHEMA_VERSION } from "@/lib/schema";
import { accountStatus } from "@/lib/home";
import { creditLine } from "@/lib/stock";

/**
 * Batch 12: display-name rebrand Easel -> Kanvas. Only user-facing strings
 * changed; the Drive MIME type, `.easel` system folder, `Easel Designs`
 * folder, storage keys, globals and identifiers stay as they were.
 */

const ROOT = join(__dirname, "..");
const SCAN_DIRS = ["app", "components", "lib"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(tsx?|css)$/.test(n) ? [p] : [];
  });
}

/** String literals / JSX text containing "Easel" as a word, after removing frozen compatibility names. */
function strayBrand(src: string): string[] {
  const noComments = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  return noComments
    .split("\n")
    .map((l) => l.replace(/Easel Designs/g, "").replace(/Easel Preview/g, "").replace(/__EASEL_[A-Z_]+__/g, "").replace(/EaselRole/g, ""))
    .filter((l) => /\bEasel\b/.test(l) || /\bEASEL\b/.test(l.replace(/"EASEL"/g, "")));
}

// Frozen by the batch brief (not edited): user-visible messages still left for a follow-up decision.
const FROZEN_FILES = new Set(["lib/drive/auth.ts", "lib/security.ts", "lib/securityHeaders.ts"]);

describe("Batch 12 rebrand: Kanvas display name", () => {
  it("metadata titles say Kanvas", () => {
    const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
    expect(src("app/layout.tsx")).toContain('title: "Kanvas: presentation & poster editor"');
    expect(src("app/login/page.tsx")).toContain('title: "Sign in · Kanvas"');
    expect(src("app/login/page.tsx")).toContain("Sign in to Kanvas with your Google Workspace account");
    for (const p of ["app/view/page.tsx", "app/view/[fileId]/page.tsx"]) expect(src(p)).toContain('title: "View design · Kanvas"');
  });

  it("no stray Easel brand strings in app/, components/, lib/ (outside comments and frozen names)", () => {
    const hits: string[] = [];
    for (const d of SCAN_DIRS) {
      for (const f of files(join(ROOT, d))) {
        const rel = relative(ROOT, f).replace(/\\/g, "/");
        if (FROZEN_FILES.has(rel)) continue;
        for (const l of strayBrand(readFileSync(f, "utf8"))) hits.push(`${rel}: ${l.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("user-facing helpers use Kanvas", () => {
    expect(creditLine({ provider: "curated", title: "", creator: "", license: "" })).toBe("Kanvas curated");
    expect(accountStatus("signedIn", "error").text).toBe("Not saved to Drive · Kanvas will retry");
  });

  it("compatibility invariants are unchanged", () => {
    expect(DESIGN_MIME).toBe("application/vnd.easel.design+json");
    expect(SYSTEM_FOLDER_NAME).toBe(".kanvas");
    expect(ROOT_FOLDER_NAME).toBe("Kanvas");
    // Batch 36: the Drive folders are Kanvas / .kanvas too (legacy names are only looked up and renamed).
    expect(accountStatus("signedIn", "saved").text).toBe("Kanvas Drive ready");
    expect(SCHEMA_VERSION).toBe(1);
  });
});
