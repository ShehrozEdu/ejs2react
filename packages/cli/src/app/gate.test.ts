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
app.locals.describe = require("describe-user");
app.get("/", (req, res) => res.render("good", { title: "x" }));
app.get("/count", (req, res) => res.render("count"));
app.get("/bool", (req, res) => res.render("bool", { n: 1 }));
app.get("/who", (req, res) => res.render("who", { user: { name: "a", age: 3 } }));
app.get("/types", (req, res) => res.render("types", { list: [] }));
app.listen(3000);`,
  "db.js": "module.exports = { count: () => 1 };",
  "views/good.ejs": "<h1><%= title %></h1>",
  // a helper that needs the server's database
  "views/count.ejs": "<p><%= countAll() %></p>",
  // EJS prints true/false, React prints nothing: not the same page
  "views/bool.ejs": "<% const some = n > 0; %><p><%= some %></p>",
  // the package may read any field of user, and the page only names one
  "views/who.ejs": "<p><%= user.name %> <%= describe(user) %></p>",
  // the same page, but the code isn't valid TypeScript
  "views/types.ejs":
    "<% const box = {}; box.size = list.length; %><p><%= box.size %></p>",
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
      /count\.ejs\n.*stays an EJS page.*it calls countAll\(\), which only exists on the server/,
    );
    expect(output).toMatch(
      /bool\.ejs\n[\s\S]*?stays an EJS page.*isn't proven to render the same/,
    );
    expect(output).toMatch(
      /who\.ejs\n.*stays an EJS page.*it gives user to describe\(\)/,
    );
    expect(output).toMatch(/types\.ejs\n.*stays an EJS page.*type error/);
    expect(output).toContain("1 of 5 pages are React now");
  });

  it("neither the React app nor the server knows them; the drafts are outside the app", () => {
    const views = read("apps/web/src/views.ts");
    expect(views).toContain("views/good.ejs");
    expect(views).not.toMatch(/count|bool|who|types\.ejs/);
    expect(
      Object.keys(
        (
          JSON.parse(read("apps/server/ejs2react/views.json")) as {
            views: object;
          }
        ).views,
      ),
    ).toEqual(["views/good.ejs"]);
    expect(read("ejs2react-drafts/Bool.tsx")).toContain("function Bool");
    expect(read("MIGRATION_REPORT.html")).toContain("It stays an EJS page");
  });
});
