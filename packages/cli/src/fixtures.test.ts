// Every fixture in fixtures/ converts and verifies (or fails with the issue we
// expect), and its generated .tsx is kept as a file snapshot for review.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  convertTemplate,
  formatDiff,
  type IssueCode,
  type VerifyReport,
} from "@ejs2react/core";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../../fixtures");

type Fixture = { dir: string; entry: string; expectError?: IssueCode };

const FIXTURES: Fixture[] = [
  { dir: "own/blog", entry: "views/index.ejs" },
  { dir: "own/blog", entry: "views/post.ejs" },
  { dir: "own/forms", entry: "views/signup.ejs" },
  { dir: "own/orders", entry: "views/orders.ejs" },
  { dir: "own/dashboard", entry: "views/dashboard.ejs" },
  // Header opens <body>, footer closes it: JSX can't express that (by design).
  {
    dir: "own/split-layout",
    entry: "views/page.ejs",
    expectError: "UNBALANCED_HTML",
  },
];

function explain(report: VerifyReport | undefined): string {
  return (report?.results ?? [])
    .map((r) => {
      if (r.status === "different")
        return `${r.name}: ${r.diffs.map(formatDiff).join("; ")}`;
      if (r.status === "react-failed" || r.status === "skipped")
        return `${r.name}: ${r.issue.message}`;
      return `${r.name}: ok`;
    })
    .join("\n");
}

describe.each(FIXTURES)(
  "fixture $dir/$entry",
  ({ dir, entry, expectError }) => {
    const base = join(ROOT, dir);
    const load = (path: string): string | undefined => {
      const file = join(base, path);
      return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    };

    it(
      expectError ? `fails with ${expectError}` : "converts and verifies",
      async () => {
        const result = await convertTemplate({ entry, load });
        if (expectError) {
          expect(result.ok ? "converted" : result.error.code).toBe(expectError);
          return;
        }
        if (!result.ok)
          throw new Error(`${result.error.code}: ${result.error.message}`);
        expect(
          result.value.report?.verified,
          explain(result.value.report),
        ).toBe(true);
        for (const f of result.value.files) {
          await expect(f.component.code).toMatchFileSnapshot(
            join(base, "expected", `${f.module}.tsx`),
          );
        }
      },
    );
  },
);
