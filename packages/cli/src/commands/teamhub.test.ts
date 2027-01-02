// TeamHub (fixtures/apps/teamhub, our own app): made to be hard to convert.
// Some of its pages can't become React. What must hold: the pages that do are
// proven and type-check, the others stay EJS, and no user data leaks.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Shape } from "@ejs2react/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { untypedFields } from "../app/register";
import { typecheckFiles } from "../typecheck";
import { runConvert } from "./convert";

const APP = join(import.meta.dirname, "../../../../fixtures/apps/teamhub");

let dir: string;
let output: string;
let code: number;
const read = (p: string) => readFileSync(join(dir, "app", p), "utf8");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-teamhub-"));
  const lines: string[] = [];
  code = await runConvert(
    APP,
    { out: join(dir, "app"), verify: true, force: false },
    { cwd: dir, print: (l) => lines.push(l) },
  );
  output = lines.join("\n");
}, 60_000);
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const REACT = [
  "auth/login",
  "dashboard", // a partial chosen by name: include('widgets/' + widget.type)
  "errors/404",
  "errors/error",
  "projects/index",
  "projects/print",
  "projects/show",
  "reports/timesheet",
  "reports/workload", // a function that writes HTML
  "search",
  "tasks/show", // comments in comments: a partial that includes itself
  "team/index", // Object.entries(byRole)
  "team/profile",
];
const STAYS_EJS = [
  "feed", // XML
  "projects/calendar", // </tr><tr> inside an if
  "projects/form", // <%= x && 'checked' %> writes "false" into the tag
  "reports/budget", // while
];

describe("TeamHub, the whole app", () => {
  it("13 pages are React, proven; 4 stay EJS, each with a reason", () => {
    const pages = (mark: string) =>
      [
        ...output.matchAll(new RegExp(`^  ${mark} views/(\\S+)\\.ejs`, "gm")),
      ].map((m) => m[1]);
    expect(pages("✔"), output).toEqual(REACT);
    expect(pages("✘"), output).toEqual(STAYS_EJS);
    expect(output).toContain("13 of 17 pages are React now");
    expect(code).toBe(1);
  });

  it("the React app only has the proven pages, so it builds", () => {
    const views = read("apps/web/src/views.ts");
    for (const p of REACT) expect(views).toContain(`"views/${p}.ejs"`);
    for (const p of STAYS_EJS) expect(views).not.toContain(`"views/${p}.ejs"`);
  });

  it("views.ts type-checks: its data matches the runtime's types", () => {
    const file = join(dir, "app", "apps/web/src/views.ts");
    const errors = typecheckFiles([file]).filter((e) =>
      e.file?.endsWith("/src/views.ts"),
    );
    expect(errors).toEqual([]);
  });

  it("the server knows the type of everything it sends: no password goes along", () => {
    const { views } = JSON.parse(read("apps/server/ejs2react/views.json")) as {
      views: Record<string, { props: Shape }>;
    };
    const untyped = Object.entries(views).flatMap(([view, { props }]) =>
      untypedFields(props).map((field) => `${view}: ${field}`),
    );
    // only compared (s === show), so text; the server won't send an object there.
    // Of the list only its length is read: an item goes as null
    expect(untyped).toEqual([
      "views/projects/index.ejs: show",
      "views/reports/workload.ejs: rows[].open[]",
    ]);
    expect(JSON.stringify(views)).not.toMatch(/password/);
  });

  it("isOverdue(task) reads task.due in lib/helpers.js: the server sends it", () => {
    // the template never says task.due, so "late" was missing on the dashboard
    const { views } = JSON.parse(read("apps/server/ejs2react/views.json")) as {
      views: Record<string, unknown>;
    };
    expect(JSON.stringify(views["views/dashboard.ejs"])).toContain('"due"');
  });

  it("the page sets its <body class> on the document", () => {
    expect(read("apps/web/src/pages/Dashboard.tsx")).toContain(
      'class: `app ${isAdmin ? "is-admin" : ""}`',
    );
  });

  it("no icon: the browser doesn't ask for /favicon.ico after each link", () => {
    // that request used up the "Please sign in first" message
    expect(read("apps/web/index.html")).toContain(
      '<link rel="icon" href="data:," />',
    );
  });

  it("the layout's script is kept, and runs with the page (ADR-054)", () => {
    expect(read("apps/web/src/pages/Dashboard.tsx")).toContain(
      '<script src="/js/app.js" defer',
    );
    expect(read("MIGRATION_REPORT.html")).not.toContain("LEGACY_SCRIPT");
  });

  it("helpers from lib/helpers.js moved with the constants they use", () => {
    const helpers = read("apps/web/src/helpers.ts");
    expect(helpers).toContain('"fmtDate": (() => {');
    expect(helpers).toContain('const MONTHS = ["Jan"');
    expect(existsSync(join(dir, "app", "ejs2react-drafts"))).toBe(false);
  });
});
