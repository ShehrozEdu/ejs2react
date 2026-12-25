// The marketplace (fixtures/apps/marketplace, our own app): every page must
// convert, type-check (strict) and verify on its own, and `convert` must see
// the same pages. Phase 5 in docs/PLAN.md came out of this app.
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runConvert } from "./convert";
import { runFile } from "./file";

const APP = join(import.meta.dirname, "../../../../fixtures/apps/marketplace");

const PAGES = [
  "views/index.ejs",
  "views/products/list.ejs",
  "views/products/detail.ejs",
  "views/cart.ejs",
  "views/contact.ejs",
  "views/categories.ejs",
  "views/account/login.ejs",
  "views/account/index.ejs",
  "views/errors/404.ejs",
  "views/errors/500.ejs",
];

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-marketplace-"));
  cpSync(APP, dir, { recursive: true });
});

async function file(page: string) {
  const lines: string[] = [];
  const code = await runFile(
    page,
    { out: join(dir, "out", page), verify: true, typecheck: true },
    { cwd: dir, print: (l) => lines.push(l) },
  );
  return { code, output: lines.join("\n") };
}

describe("marketplace, page by page", () => {
  for (const page of PAGES) {
    it(
      `${page}: converts, type-checks, verifies`,
      { timeout: 60_000 },
      async () => {
        const { code, output } = await file(page);
        expect(output, output).toContain("✔ Type check passed");
        expect(output, output).toContain("✔ Verified");
        expect(code).toBe(0);
      },
    );
  }

  it(
    "account/orders.ejs: a switch around HTML is refused, never guessed",
    { timeout: 60_000 },
    async () => {
      const { code, output } = await file("views/account/orders.ejs");
      expect(output).toContain("UNSUPPORTED_BLOCK");
      expect(output).toContain("switch");
      expect(code).toBe(1);
    },
  );
});

describe("marketplace, the whole app", () => {
  it(
    "lists the 11 pages, not the partials, and only orders isn't verified",
    { timeout: 120_000 },
    async () => {
      const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
      const lines: string[] = [];
      await runConvert(
        dir,
        { out, verify: true, force: false },
        { cwd: dir, print: (l) => lines.push(l) },
      );
      const text = lines.join("\n");
      expect(text, text).toContain("Pages (11):");
      expect(text).not.toMatch(/✘ views\/partials\//);
      const failed = lines.filter((l) => /^\s+✘ views\//.test(l));
      expect(failed, text).toEqual(["  ✘ views/account/orders.ejs"]);
    },
  );
});
