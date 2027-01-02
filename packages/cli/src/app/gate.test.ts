import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runConvert } from "../commands/convert";

const APP: Record<string, string> = {
  "package.json": JSON.stringify({ name: "gate", main: "app.js" }),
  "app.js": `const express = require("express");
const db = require("./db");
const app = express(); app.use(requireLogin);
function requireLogin(req, res, next) { next(); }
app.set("view engine", "ejs");
app.locals.countAll = () => db.count();
app.locals.canEdit = (what) => db.count() > 1 && what === "x";
app.locals.badge = (id) => db.badge(id);
app.locals.newest = () => db.newest();
app.locals.describe = require("describe-user");
app.get("/", (req, res) => res.render("good", { title: "x" }));
app.get("/count", (req, res) => res.render("count"));
app.get("/badge", (req, res) => res.render("badge", { user: { id: 1 } }));
app.get("/plus", (req, res) => res.render("plus", { user: { id: 1 } }));
app.get("/newest", (req, res) => res.render("newest"));
app.get("/bool", (req, res) => res.render("bool", { n: 1 }));
app.get("/who", (req, res) => res.render("who", { user: { name: "a", age: 3 } }));
app.get("/loose", (req, res) => res.render("loose", { list: [] }));
app.get("/types", (req, res) => res.render("types", { list: [] }));
for (const name of ["a", "b"]) app.get(pathOf(name), (req, res) => { res.render("looped", { n: 1 }); });
function pathOf(name) { return "/" + name; }
app.listen(3000);`,
  "db.js": "module.exports = { count: () => 1 };",
  "views/good.ejs": "<h1><%= title %></h1>",
  // helpers that need the server's database: their answers can be sent…
  "views/count.ejs":
    "<p><%= countAll() %></p><% if (canEdit('x')) { %><a href='/edit'>Edit</a><% } %>",
  // …also when data goes in: the browser gets a placeholder for it (ADR-070)…
  "views/badge.ejs": "<p><%= badge(user.id) %></p>",
  // …not when it would need data the page doesn't show…
  "views/plus.ejs": "<p><%= badge(user.id * 2) %></p>",
  // …or when the page calls a function of the answer
  "views/newest.ejs": "<p><%= newest()(2) %></p>",
  // EJS prints true/false, React prints nothing: not the same page
  "views/bool.ejs": "<p><%= [n > 0].at(0) %></p>",
  // the package may read any field of user, and the page only names one
  "views/who.ejs": "<p><%= user.name %> <%= describe(user) %></p>",
  // the same page, but the code isn't valid TypeScript
  "views/types.ejs":
    "<% const size = { of: 1, of: list.length }; %><p><%= size.of %></p>",
  // rendered by routes made in a loop, with a part nothing can reach
  "views/looped.ejs":
    "<p><%= n %></p>\n<% if (n > 5 && n < 3) { %><b>never</b><% } %>",
  // only its types are off: they're made looser
  "views/loose.ejs":
    "<% const size = list.length; %><p><%= size === 'none' ? 0 : size %></p>",
};

let dir: string;
let output: string;
const read = (p: string) => readFileSync(join(dir, "out", p), "utf8");
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-gate-"));
  for (const [path, content] of Object.entries(APP)) {
    mkdirSync(dirname(join(dir, "in", path)), { recursive: true });
    writeFileSync(join(dir, "in", path), content);
  }
  const lines: string[] = [];
  await runConvert(
    join(dir, "in"),
    { out: join(dir, "out"), verify: true, force: false },
    { cwd: dir, print: (l) => lines.push(l) },
  );
  output = lines.join("\n");
}, 60_000);
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the line added to the server", () => {
  it("leaves the code after express() on the same line alone", () => {
    const line = read("apps/server/app.js").split("\n");
    expect(line).toContain(" app.use(requireLogin);");
  });
});

describe("only good pages go into the React app (ADR-049)", () => {
  it("says why each other page stays EJS", () => {
    expect(output).toContain("✔ views/good.ejs → apps/web/src/pages/Good.tsx");
    expect(output).toMatch(
      /plus\.ejs\n[\s\S]*?badge\(\): it's given data the page doesn't show[\s\S]*?stays an EJS page/,
    );
    expect(output).toMatch(
      /newest\.ejs\n[\s\S]*?stays an EJS page.*it calls newest\(\), .*gives another function, which can't be sent/,
    );
    expect(output).toMatch(
      /bool\.ejs\n[\s\S]*?stays an EJS page.*isn't proven to render the same/,
    );
    expect(output).toMatch(
      /who\.ejs\n.*stays an EJS page.*it gives user to describe\(\)/,
    );
    expect(output).toMatch(/types\.ejs\n.*stays an EJS page.*type error/);
    expect(output).toContain("5 of 10 pages are React now");
  });

  it("a server-only function whose answers can be sent: React (ADR-062)", () => {
    expect(output).toContain(
      "✔ views/count.ejs → apps/web/src/pages/Count.tsx",
    );
    const config = JSON.parse(read("apps/server/ejs2react/views.json")) as {
      views: Record<string, { answers?: object }>;
    };
    expect(config.views["views/count.ejs"]?.answers).toEqual({
      countAll: { kind: "printable" },
      canEdit: { kind: "boolean", tested: true },
    });
    expect(config.views["views/good.ejs"]).not.toHaveProperty("answers");
    // the function itself stays on the server
    expect(read("apps/web/src/helpers.ts")).not.toContain("countAll");
  });

  it("data only a server function gets is sealed (ADR-070)", () => {
    const config = JSON.parse(read("apps/server/ejs2react/views.json")) as {
      views: Record<string, unknown>;
    };
    expect(config.views["views/badge.ejs"]).toMatchObject({
      props: { user: { type: { fields: { id: { type: { sealed: true } } } } } },
      answers: { badge: { sealedAt: [0] } },
    });
    expect(read("apps/web/src/views.ts")).not.toMatch(/"given"|"calls"|#\d/);
  });

  it("a page of a route it can't follow is there, and what no data reached is listed", () => {
    expect(output).toContain("✔ views/looped.ejs → ");
    expect(output).toContain("! 1 part of the pages wasn't reached");
    expect(read("MIGRATION_REPORT.html")).toContain(
      "<li><code>views/looped.ejs:2</code></li>",
    );
  });

  it("a page that's right but for its types goes in, and the report says so", () => {
    expect(read("apps/web/src/pages/Loose.tsx")).toContain(
      '(size as any) === "none"',
    );
    expect(read("MIGRATION_REPORT.html")).toContain("LOOSE_TYPE");
  });

  it("neither the React app nor the server knows them; the drafts are outside the app", () => {
    const views = read("apps/web/src/views.ts");
    expect(views).toContain("views/good.ejs");
    expect(views).not.toMatch(/(plus|newest|bool|who|types)\.ejs/);
    expect(
      Object.keys(
        (
          JSON.parse(read("apps/server/ejs2react/views.json")) as {
            views: object;
          }
        ).views,
      ).sort(),
    ).toEqual([
      "views/badge.ejs",
      "views/count.ejs",
      "views/good.ejs",
      "views/looped.ejs",
      "views/loose.ejs",
    ]);
    expect(read("ejs2react-drafts/Bool.tsx")).toContain("function Bool");
    expect(read("MIGRATION_REPORT.html")).toContain("It stays an EJS page");
  });
});
