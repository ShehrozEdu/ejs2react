import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { layoutNames, layoutOf } from "./layouts";
import { resolveView, scanApp, type AppScan } from "./scan";

const FIXTURES = join(import.meta.dirname, "../../../../fixtures/express");

/** Every .js file of a fixture app, keyed by project path. */
function load(app: string): Map<string, string> {
  const root = join(FIXTURES, app);
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".js"))
        files.set(
          relative(root, full).replaceAll("\\", "/"),
          readFileSync(full, "utf8"),
        );
    }
  };
  walk(root);
  return files;
}

function scan(app: string): AppScan {
  const r = scanApp(load(app));
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

/** "GET /users → users" lines, easy to compare. */
const routes = (s: AppScan): string[] =>
  s.routes.map(
    (r) =>
      `${r.method.toUpperCase()} ${r.path ?? "?"}${r.views.length ? ` → ${r.views.join(", ")}` : ""}${r.redirects ? " (redirects)" : ""}`,
  );

describe("scanApp on the Express examples", () => {
  it("route-separation: handlers in other modules, Express 5 paths", () => {
    const s = scan("route-separation");
    expect(s.entry).toBe("index.js");
    expect(s.app).toBe("app");
    expect(s.moduleType).toBe("commonjs");
    expect(s.viewsDirs).toEqual(["views"]);
    expect(s.viewExtension).toBe("ejs");
    expect(s.staticDirs).toEqual([{ mount: "/", dir: "public" }]);
    expect(s.port).toBe(3000);
    expect(routes(s)).toEqual([
      "GET / → index",
      "GET /users → users",
      "ALL /user/:id{/:op}",
      "GET /user/:id → users/view",
      "GET /user/:id/view → users/view",
      "GET /user/:id/edit → users/edit",
      "PUT /user/:id/edit (redirects)",
      "GET /posts → posts",
    ]);
    // `require('../..')` is Express's own repo: flagged and rewritable
    expect(s.externalExpress.map((e) => e.file)).toEqual(["index.js"]);
    expect(s.issues.map((i) => i.code)).toEqual(["EXPRESS_OUTSIDE_PROJECT"]);
  });

  it("inserts right after the statement that creates the app", () => {
    const files = load("route-separation");
    const s = scan("route-separation");
    const source = files.get(s.entry) ?? "";
    expect(source.slice(0, s.insertAt)).toMatch(/var app = express\(\);$/);
  });

  it("ejs: .html templates through app.engine", () => {
    const s = scan("ejs");
    expect(s.viewExtension).toBe("html");
    expect(s.templateExtensions.sort()).toEqual(["html"]);
    expect(routes(s)).toEqual(["GET / → users"]);
    expect(s.staticDirs).toEqual([{ mount: "/", dir: "public" }]);
  });

  it("auth: redirects, middleware, sessions", () => {
    expect(routes(scan("auth"))).toEqual([
      "GET / (redirects)",
      "GET /restricted (redirects)",
      "GET /logout (redirects)",
      "GET /login → login",
      "POST /login (redirects)",
    ]);
  });

  it("error-pages: 404 and error handlers that render", () => {
    expect(routes(scan("error-pages"))).toEqual([
      "GET / → index.ejs",
      "GET /404",
      "GET /403",
      "GET /500",
      "USE / → 404",
      "USE / → 500",
    ]);
  });

  it("view-locals: middleware chains", () => {
    expect(routes(scan("view-locals"))).toEqual([
      "GET / → index",
      "GET /middleware → index",
      "GET /middleware-locals → index",
    ]);
  });
});

describe("scanApp on small apps", () => {
  const app = (files: Record<string, string>) => {
    const r = scanApp(new Map(Object.entries(files)));
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };

  it("routers mounted with a prefix, ES modules, PORT from env", () => {
    const s = app({
      "server.mjs": `import express from "express";
import path from "node:path";
import users from "./routes/users.mjs";
const app = express();
app.set("views", path.join(import.meta.dirname ?? ".", "templates"));
app.use("/users", users);
const PORT = process.env.PORT || 4000;
app.listen(PORT);`,
      "routes/users.mjs": `import { Router } from "express";
const router = Router();
router.get("/", (req, res) => res.render("users/list", { users: [] }));
router.route("/:id").get((req, res) => res.render("users/show")).post((req, res) => res.redirect("/users"));
export default router;`,
    });
    expect(s.moduleType).toBe("module");
    expect(s.port).toBe(4000);
    expect(routes(s)).toEqual([
      "GET /users → users/list",
      "GET /users/:id → users/show",
      "POST /users/:id (redirects)",
    ]);
    // import.meta.dirname isn't understood: reported, default kept
    expect(s.viewsDirs).toEqual(["views"]);
    expect(s.issues.map((i) => i.code)).toEqual(["DYNAMIC_SETTING"]);
  });

  it("express-generator layout: require'd routers, module.exports = router", () => {
    const s = app({
      "app.js": `var express = require('express');
var path = require('path');
var indexRouter = require('./routes/index');
var app = express();
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');
app.use(express.static(path.join(__dirname, 'public')));
app.use('/', indexRouter);
app.use('/admin', require('./routes/admin'));
module.exports = app;`,
      "routes/index.js": `var express = require('express');
var router = express.Router();
router.get('/', function(req, res, next) { res.render('index', { title: 'Express' }); });
module.exports = router;`,
      "routes/admin.js": `const router = require('express').Router();
router.get('/stats', (req, res) => { res.render(req.query.v ? 'a' : 'b') });
module.exports = router;`,
    });
    expect(routes(s)).toEqual(["GET / → index", "GET /admin/stats"]);
    expect(s.routes[1]?.dynamicView).toBe(true);
    expect(s.issues.map((i) => i.code)).toEqual(["DYNAMIC_VIEW"]);
  });

  it("no express() at all", () => {
    const r = scanApp(new Map([["index.js", "console.log(1)"]]));
    expect(r.ok ? "" : r.error.code).toBe("NO_EXPRESS_APP");
  });
});

describe("resolveView", () => {
  const has = (app: string) => (p: string) =>
    existsSync(join(FIXTURES, app, p));

  it("finds name.ext, then name/index.ext, like Express", () => {
    const s = scan("route-separation");
    expect(resolveView("users", s, has("route-separation"))).toBe(
      "views/users/index.ejs",
    );
    expect(resolveView("users/view", s, has("route-separation"))).toBe(
      "views/users/view.ejs",
    );
    expect(resolveView("index", s, has("route-separation"))).toBe(
      "views/index.ejs",
    );
    expect(resolveView("nope", s, has("route-separation"))).toBeUndefined();
  });

  it("keeps an explicit extension", () => {
    const s = scan("error-pages");
    expect(resolveView("index.ejs", s, has("error-pages"))).toBe(
      "views/index.ejs",
    );
    const e = scan("ejs");
    expect(resolveView("users", e, has("ejs"))).toBe("views/users.html");
  });
});

it("route files that a folder loader mounts at startup", () => {
  const router = (path: string) =>
    `const { Router } = require("express"); module.exports = { router: () => { const r = Router(); r.get("${path}", (req, res) => res.render("x")); return r; } };`;
  const r = scanApp(
    new Map([
      [
        "app.js",
        `const express = require("express"); const app = express(); require("./lib/load")(app); app.listen(3000);`,
      ],
      [
        "lib/load.js",
        `const fs = require("fs"), path = require("path");
module.exports = (app) => { const dir = path.join(__dirname, "../modules"); for (const f of fs.readdirSync(dir)) app.use(require(path.join(dir, f)).router()); };`,
      ],
      ["modules/a.js", router("/a")],
      ["modules/deep/b.js", router("/b")],
      ["other/unused.js", router("/unused")],
    ]),
  );
  if (!r.ok) throw new Error(r.error.message);
  expect(routes(r.value)).toEqual(["GET /a → x", "GET /b → x"]);
  expect(r.value.issues).toMatchObject([
    { code: "ROUTES_FROM_FOLDER", file: "lib/load.js" },
  ]);
});

describe("ways to write an app", () => {
  const scanFiles = (files: Record<string, string>): AppScan => {
    const r = scanApp(new Map(Object.entries(files)));
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };
  const get = `app.get("/x", (req, res) => res.render("x"));`;

  it('require("express")(), and an app a caller may bring', () => {
    expect(
      routes(
        scanFiles({ "app.js": `const app = require("express")(); ${get}` }),
      ),
    ).toEqual(["GET /x → x"]);
    expect(
      routes(
        scanFiles({
          "app.js": `const express = require("express"); function make(o) { const app = o.app || express(); ${get} return app; }`,
        }),
      ),
    ).toEqual(["GET /x → x"]);
  });

  it("the app handed to a function in another file, with a router of its own", () => {
    const s = scanFiles({
      "app.ts": `import express from "express"; import { setup } from "./setup"; const app = express(); setup(app, 1);`,
      "setup.ts": `import express from "express"; export function setup(server: any, n: number): void { const router = express.Router(); router.get("/y", (req, res) => { res.render("y"); }); server.use("/a", router); }`,
    });
    expect(routes(s)).toEqual(["GET /a/y → y"]);
  });
});

describe("express-ejs-layouts (ADR-067)", () => {
  it("reads the layouts: the default, one per res.render, none", () => {
    const r = scanApp(
      new Map([
        [
          "app.js",
          `const app = require("express")(); app.use(require("express-ejs-layouts"));
app.set("layout", "layouts/main"); app.set("layout extractScripts", true);
app.get("/", (req, res) => res.render("home", { title: "x" }));
app.get("/p", (req, res) => res.render("plain", { layout: "layouts/plain" }));
app.get("/n", (req, res) => res.render("bare", { layout: false }));
app.get("/d", (req, res) => res.render("dynamic", { layout: req.query.l }));`,
        ],
      ]),
    );
    if (!r.ok || !r.value.layouts) throw new Error("no layouts");
    const { layouts } = r.value;
    expect(layouts.takes).toEqual(["script"]);
    expect(
      ["home", "plain", "bare", "dynamic", "other"].map((v) =>
        layoutOf([v], layouts),
      ),
    ).toEqual(["layouts/main", "layouts/plain", false, null, "layouts/main"]);
    expect(layoutNames(layouts)).toEqual(
      new Set(["layouts/main", "layouts/plain"]),
    );
    expect(scan("route-separation").layouts).toBeUndefined();
  });
});
