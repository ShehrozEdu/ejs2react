// The server half of app mode, run for real: an Express app with the
// ejs2react middleware added, called over HTTP.

import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { get, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openPage } from "./open-page";

const RUNTIME = join(
  import.meta.dirname,
  "../../runtime/server/ejs2react-server.cjs",
);

// Just enough of Express's types for these tests (express is plain JS here).
type Req = { params: Record<string, string>; url: string };
type Res = {
  render: (
    view: string,
    data?: object,
    done?: (error: unknown, html: string) => void,
  ) => void;
  json: (body: unknown) => void;
  redirect: (url: string) => void;
  send: (body: string) => void;
  status: (code: number) => Res;
  format: (handlers: Record<string, () => void>) => void;
  locals: Record<string, unknown>;
};
type Handler = (req: Req, res: Res, next: () => void) => void;
type App = {
  use: (h: Handler) => void;
  get: (path: string, h: Handler) => void;
  post: (path: string, h: Handler) => void;
  set: (key: string, value: unknown) => void;
  locals: Record<string, unknown>;
  listen: (port: number, ready: () => void) => Server;
};

const require = createRequire(import.meta.url);
const express = require("express") as () => App;

const servers: Server[] = [];
afterAll(() => {
  for (const s of servers) s.close();
});

/** A server project on disk: views, views.json, optional build. */
function project(options: { build?: boolean } = {}): {
  root: string;
  middleware: (app: App) => void;
} {
  const root = mkdtempSync(join(tmpdir(), "ejs2react-server-"));
  mkdirSync(join(root, "ejs2react"));
  mkdirSync(join(root, "views", "posts"), { recursive: true });
  writeFileSync(
    join(root, "views", "users.ejs"),
    "<%= title %><%= site %><% for (const k in counts) { %><%= counts[k] %><% } %><% links.forEach(l => { %><%= typeof l === 'string' ? l : l.name %><% }) %><% users.forEach(u => { %><%= u.name %><%= u.joined.getFullYear() %><% }) %>",
  );
  writeFileSync(join(root, "views", "posts", "index.ejs"), "");
  writeFileSync(join(root, "views", "404.ejs"), "<%= url %>");
  writeFileSync(
    join(root, "views", "tree.ejs"),
    "<% const show = (n) => n.name + n.kids.map(show).join(''); %><%= show(root) %><%- JSON.stringify(chart) %>",
  );
  writeFileSync(
    join(root, "views", "untyped.ejs"),
    "<p><%= label %>: <%= Object.keys(groups).length %></p>",
  );
  // not in views.json: ejs2react couldn't convert it, so it stays EJS
  writeFileSync(
    join(root, "views", "legacy.ejs"),
    "<p>Still EJS, <%= name %> & <%= site %></p>",
  );
  cpSync(RUNTIME, join(root, "ejs2react", "server.cjs"));
  cpSync(
    RUNTIME.replace("-server.cjs", "-reads.cjs"),
    join(root, "ejs2react", "reads.cjs"),
  );
  const props = (fields: Record<string, unknown>) => fields;
  writeFileSync(
    join(root, "ejs2react", "views.json"),
    JSON.stringify({
      webDist: "dist",
      views: {
        "views/users.ejs": {
          props: props({
            title: { type: { kind: "printable" }, optional: false },
            site: { type: { kind: "string" }, optional: false },
            // counts[c.slug]: a lookup table, read by any key
            counts: {
              type: {
                kind: "object",
                fields: {},
                index: { kind: "printable" },
              },
              optional: false,
            },
            // a list of "text" or { name }
            links: {
              type: {
                kind: "array",
                of: {
                  kind: "object",
                  orString: true,
                  fields: {
                    name: { type: { kind: "printable" }, optional: false },
                  },
                },
              },
              optional: false,
            },
            users: {
              type: {
                kind: "array",
                of: {
                  kind: "object",
                  fields: {
                    name: { type: { kind: "printable" }, optional: false },
                    joined: { type: { kind: "date" }, optional: false },
                  },
                },
              },
              optional: false,
            },
          }),
        },
        "views/posts/index.ejs": { props: {} },
        // types ejs2react couldn't work out (TeamHub's password leak)
        "views/untyped.ejs": {
          props: props({
            groups: { type: { kind: "unknown" }, optional: false },
            label: { type: { kind: "printable" }, optional: false },
          }),
        },
        // a tree (a partial that includes itself), and data printed whole
        "views/tree.ejs": {
          props: props({
            root: {
              optional: false,
              type: {
                kind: "object",
                id: "Node",
                fields: {
                  name: { type: { kind: "printable" }, optional: false },
                  kids: {
                    type: { kind: "array", of: { kind: "self", id: "Node" } },
                    optional: false,
                  },
                },
              },
            },
            chart: { type: { kind: "unknown", whole: true }, optional: false },
          }),
        },
        "views/404.ejs": {
          props: props({ url: { type: { kind: "string" }, optional: false } }),
        },
      },
    }),
  );
  if (options.build) {
    mkdirSync(join(root, "dist", "assets"), { recursive: true });
    writeFileSync(
      join(root, "dist", "index.html"),
      "<html><head><title>x</title></head><body><div id=root></div></body></html>",
    );
    writeFileSync(join(root, "dist", "assets", "app.js"), "console.log(1)");
    writeFileSync(join(root, "secret.txt"), "do not serve");
  }
  const middleware = require(join(root, "ejs2react", "server.cjs")) as (
    app: App,
  ) => void;
  return { root, middleware };
}

async function start(app: App): Promise<string> {
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const address = server.address();
      resolve(
        `http://localhost:${typeof address === "object" && address ? address.port : 0}`,
      );
    });
    servers.push(server);
  });
}

function exampleApp(root: string, middleware: (app: App) => void): App {
  const app = express();
  middleware(app); // ← the one line ejs2react adds
  app.set("views", join(root, "views"));
  app.set("view engine", "ejs");
  app.locals.site = "Example";
  app.locals.settingsSecret = "never sent";
  app.get("/users", (_req, res) => {
    res.render("users", {
      title: "Users",
      counts: { books: 2, games: 1 },
      links: ["plain", { name: "Docs", secret: "x" }],
      users: [
        { name: "Ann", hash: "x1", joined: new Date(Date.UTC(2024, 0, 2)) },
      ],
    });
  });
  app.get("/posts", (_req, res) => {
    res.locals.extra = 1;
    res.render("posts");
  });
  app.post("/login", (_req, res) => {
    res.redirect("/users");
  });
  app.get("/legacy", (_req, res) => {
    res.render("legacy", { name: "<Ann>" });
  });
  app.post("/posts", (_req, res) => {
    res.status(422);
    res.render("posts");
  });
  app.post("/legacy", (_req, res) => {
    res.render("legacy", { name: "posted" });
  });
  app.get("/tricky", (_req, res) => {
    res.render("404", { url: "</script><script>alert(1)</script>" });
  });
  const people = [{ name: "Ann", password: "hunter2" }];
  app.get("/untyped/:case", (req, res) => {
    const cases: Record<string, object> = {
      object: { label: "Team", groups: { admin: people } },
      list: { label: "Team", groups: people },
      // printed, but really an object (a mistake in the template, or a model)
      printed: { label: people[0], groups: 1 },
      toJSON: { label: { toJSON: () => people[0] }, groups: 1 },
      // nothing hidden in these: sent as they are
      plain: { label: "Team", groups: ["a", 1, null] },
      id: { label: { toJSON: () => "64ab" }, groups: new Date(0) },
      // what JSON doesn't have
      big: { label: 5n, groups: 2n ** 70n },
      odd: { label: NaN, groups: new Date("x") },
      // can't be sent at all: the page is EJS, not an error
      broken: {
        label: "Team",
        groups: {
          toJSON: () => {
            throw new Error("no");
          },
        },
      },
    };
    res.render("untyped", cases[req.params.case ?? ""] ?? {});
  });
  app.get("/tree", (_req, res) => {
    const node = (name: string, kids: object[]) => ({ name, kids, hash: "x" });
    res.render("tree", {
      root: node("a", [node("b", [node("c", [node("d", [])])])]),
      chart: { any: { thing: 1 } },
    });
  });
  app.get("/old", (_req, res) => {
    res.send("old page");
  });
  app.use((req, res) => {
    res.status(404);
    res.format({
      html: () => {
        res.render("404", { url: req.url });
      },
      json: () => {
        res.send("{}");
      },
    });
  });
  return app;
}

const page = { headers: { Accept: "text/html", "X-Ejs2react": "1" } };

describe("ejs2react server runtime", () => {
  it("res.render answers the view and only the fields the template reads", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    const res = await fetch(`${base}/api/users`, page);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      view: "views/users.ejs",
      data: {
        title: "Users",
        site: "Example", // app.locals, like Express merges it
        counts: { books: 2, games: 1 }, // every key: the page reads any of them
        links: ["plain", { name: "Docs" }], // strings kept, objects picked
        users: [{ name: "Ann", joined: "2024-01-02T00:00:00.000Z" }], // no hash
      },
    });
  });

  it("finds views the way Express does (posts → posts/index.ejs)", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    const body = (await (await fetch(`${base}/api/posts`, page)).json()) as {
      view: string;
    };
    expect(body.view).toBe("views/posts/index.ejs");
  });

  it("res.redirect answers { redirect }", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    const res = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "X-Ejs2react": "1" },
    });
    expect(await res.json()).toEqual({ redirect: "/users" });
  });

  it("res.format picks the html branch; the status code is kept; req.url has no /api", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    const res = await fetch(`${base}/api/nope?x=1`, page);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      view: "views/404.ejs",
      data: { url: "/nope?x=1" },
    });
  });

  it("without a build, other URLs reach the original routes", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    expect(await (await fetch(`${base}/old`)).text()).toBe("old page");
  });

  it("a link to a page that's still EJS runs its route once", async () => {
    const { root, middleware } = project({ build: true });
    const app = express();
    middleware(app);
    app.set("views", join(root, "views"));
    app.set("view engine", "ejs");
    app.locals.site = "Example";
    app.get("/old", (_req, res) => {
      res.send("old page");
    });
    let runs = 0;
    app.get("/flash", (_req, res) => {
      runs++;
      res.status(203);
      res.render("legacy", { name: runs === 1 ? "Welcome!" : "nothing" });
    });
    app.get("/sent", (_req, res) => {
      runs++;
      res.send(`<p>run ${String(runs)}</p>`);
    });
    const base = await start(app);
    const open = (path: string, cookie: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const headers = {
          Accept: "text/html",
          "Sec-Fetch-Mode": "navigate",
          cookie,
        };
        get(base + path, { headers }, (res) => {
          let body = "";
          res.on("data", (c: Buffer) => (body += c.toString()));
          res.on("end", () => {
            resolve({ status: res.statusCode ?? 0, body });
          });
        }).on("error", reject);
      });
    const ask = async (path: string) =>
      (await fetch(`${base}/api${path}`, page)).headers
        .getSetCookie()
        .find((c) => c.startsWith("ejs2react-page="))
        ?.split(";")[0] ?? "";

    const id = await ask("/flash");
    const first = await open("/flash", id);
    expect(first).toMatchObject({ status: 203 });
    expect(first.body).toContain("Welcome!");
    expect(runs).toBe(1);
    // used once; and a guess, or none, gets the route
    expect((await open("/flash", id)).body).toContain("nothing");
    expect(
      (await open("/flash", "ejs2react-page=" + "0".repeat(32))).body,
    ).toContain("nothing");
    // only for its own address
    expect((await open("/old", await ask("/flash"))).body).toBe("old page");

    runs = 0;
    expect((await open("/sent", await ask("/sent"))).body).toBe("<p>run 1</p>");
  });

  it("a page that failed in the browser, and one in an <iframe>: the EJS page (ADR-081)", async () => {
    const { root, middleware } = project({ build: true });
    const base = await start(exampleApp(root, middleware));
    const isReact = async (r: ReturnType<typeof openPage>) =>
      (await (await r).text()).includes("ejs2react-page");
    const cookie = `ejs2react-old=${encodeURIComponent("/tree")}`;
    expect(await isReact(openPage(`${base}/tree`))).toBe(true);
    const old = await openPage(`${base}/tree?page=2`, "GET", { cookie });
    expect(await old.text()).not.toContain("ejs2react-page");
    // once, for that page only
    expect(old.cookies.join()).toMatch(/ejs2react-old=; Path=\/; Max-Age=0/);
    expect(
      await isReact(
        openPage(`${base}/tree`, "GET", { cookie: "ejs2react-old=%2Fother" }),
      ),
    ).toBe(true);
    expect(
      await isReact(
        openPage(`${base}/tree`, "GET", { "Sec-Fetch-Dest": "iframe" }),
      ),
    ).toBe(false);
  });

  it("with a build: a converted page is the React app with its data inside; files from dist, nothing outside it", async () => {
    const { root, middleware } = project({ build: true });
    const base = await start(exampleApp(root, middleware));
    const users = await openPage(`${base}/users`);
    expect(users.status).toBe(200);
    const html = await users.text();
    expect(html).toContain("<div id=root></div>");
    const inline =
      /<script id="ejs2react-page" type="application\/json">(.*?)<\/script><\/head>/.exec(
        html,
      )?.[1] ?? "";
    expect(JSON.parse(inline)).toEqual({
      url: "/users",
      status: 200,
      view: "views/users.ejs",
      data: {
        title: "Users",
        site: "Example",
        counts: { books: 2, games: 1 },
        links: ["plain", { name: "Docs" }],
        users: [{ name: "Ann", joined: "2024-01-02T00:00:00.000Z" }],
      },
    });
    // the app's own 404 handler renders a converted view: React, status 404
    const missing = await openPage(`${base}/users/7`);
    expect(missing.status).toBe(404);
    const body = await missing.text();
    expect(body).toContain('"view":"views/404.ejs"');
    // data can't end the <script> it sits in
    const tricky = await (await openPage(`${base}/tricky`)).text();
    expect(tricky).not.toContain("</script><script>alert");
    expect(tricky).toContain("\\u003c/script>\\u003cscript>alert(1)");
    expect(await (await fetch(`${base}/assets/app.js`)).text()).toBe(
      "console.log(1)",
    );
    const sneaky = await fetch(`${base}/..%2fsecret.txt`);
    expect(await sneaky.text()).not.toContain("do not serve");
    // the API still works next to the build
    const api = (await (await fetch(`${base}/api/posts`, page)).json()) as {
      view: string;
    };
    expect(api.view).toBe("views/posts/index.ejs");
  });

  it("a form posted by the browser itself gets the React app too; a script's fetch gets the EJS", async () => {
    const { root, middleware } = project({ build: true });
    const base = await start(exampleApp(root, middleware));
    const posted = await openPage(`${base}/posts`, "POST");
    expect(posted.status).toBe(422);
    expect(await posted.text()).toContain('{"url":"/posts","status":422');
    // Node's fetch says Sec-Fetch-Mode: cors, like a page's script
    const html = await (await fetch(`${base}/posts`, page)).text();
    expect(html).not.toContain("ejs2react-page");
  });

  it("page by page: a view that's still EJS is served as EJS; so are redirects and res.send", async () => {
    const { root, middleware } = project({ build: true });
    const base = await start(exampleApp(root, middleware));
    const legacy = await openPage(`${base}/legacy`);
    expect(await legacy.text()).toBe("<p>Still EJS, &lt;Ann&gt; & Example</p>");
    expect(await (await openPage(`${base}/old`)).text()).toBe("old page");
    const login = await fetch(`${base}/login`, {
      ...page,
      method: "GET",
      redirect: "manual",
    });
    expect(login.status).toBe(404); // GET /login isn't a route: the app's 404
  });

  it("/api for a view that's still EJS: { legacy, html }, for GET and for a form's POST", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    expect(await (await fetch(`${base}/api/legacy`, page)).json()).toEqual({
      legacy: "views/legacy.ejs",
      html: "<p>Still EJS, &lt;Ann&gt; & Example</p>",
    });
    const posted = await fetch(`${base}/api/legacy`, {
      method: "POST",
      headers: { "X-Ejs2react": "1" },
    });
    expect(await posted.json()).toMatchObject({
      html: "<p>Still EJS, posted & Example</p>",
    });
  });

  it("never sends an object whose fields it doesn't know: the page is served as EJS", async () => {
    const { root, middleware } = project({ build: true });
    const base = await start(exampleApp(root, middleware));
    for (const name of ["object", "printed", "toJSON"]) {
      const api = await (
        await fetch(`${base}/api/untyped/${name}`, page)
      ).text();
      expect(api).not.toMatch(/hunter2|password/);
      expect(JSON.parse(api)).toMatchObject({ legacy: "views/untyped.ejs" });
      const html = await (await openPage(`${base}/untyped/${name}`)).text();
      expect(html).not.toMatch(/hunter2|password/);
      expect(html).toMatch(/^<p>/); // the EJS page
    }
    // only counted by the page: how many there are, nothing in them
    expect(
      await (await fetch(`${base}/api/untyped/list`, page)).json(),
    ).toMatchObject({ data: { label: "Team", groups: [{}] } });
  });

  it("picks the same fields at every level of a tree; sends printed data whole", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    expect(await (await fetch(`${base}/api/tree`, page)).json()).toMatchObject({
      data: {
        root: {
          name: "a",
          kids: [
            {
              name: "b",
              kids: [{ name: "c", kids: [{ name: "d", kids: [] }] }],
            },
          ],
        },
        chart: { any: { thing: 1 } },
      },
    });
    const text = await (await fetch(`${base}/api/tree`, page)).text();
    expect(text).not.toContain("hash");
  });

  it("a value of unknown type with no object in it is sent", async () => {
    const { root, middleware } = project();
    const base = await start(exampleApp(root, middleware));
    const get = async (name: string): Promise<unknown> =>
      (await fetch(`${base}/api/untyped/${name}`, page)).json();
    expect(await get("plain")).toMatchObject({
      data: { label: "Team", groups: [null, null, null] }, // only counted
    });
    expect(await get("id")).toMatchObject({
      data: { label: "64ab", groups: "1970-01-01T00:00:00.000Z" },
    });
    expect(await get("big")).toMatchObject({
      data: {
        label: "5",
        groups: { "ejs2react:value": "1180591620717411303424n" },
      },
    });
    expect(await get("odd")).toMatchObject({
      data: {
        label: { "ejs2react:value": "NaN" },
        groups: { "ejs2react:value": "Invalid Date" },
      },
    });
    expect(await get("broken")).toEqual({
      legacy: "views/untyped.ejs",
      html: "<p>Team: 1</p>",
    });
  });

  it("EJS2REACT_MODE=original: the app runs as before (no /api, no build)", async () => {
    const { root, middleware } = project({ build: true });
    process.env.EJS2REACT_MODE = "original";
    let app: App;
    try {
      app = exampleApp(root, middleware);
    } finally {
      delete process.env.EJS2REACT_MODE;
    }
    const base = await start(app);
    expect(await (await openPage(`${base}/old`)).text()).toBe("old page");
    // /api/users is just an unknown URL now: the app's own 404 handler
    expect((await fetch(`${base}/api/users`, page)).status).toBe(404);
  });
});

describe("ejs-mate layouts (ADR-059)", () => {
  it("sends what the page and its layout read, and nothing else", async () => {
    const { root } = project();
    writeFileSync(
      join(root, "views", "layout.ejs"),
      "<body><%= site %><% if (user.admin) { %><%= user.salary %><% } %><%- body %></body>",
    );
    writeFileSync(
      join(root, "views", "users.ejs"),
      "<% layout('layout') -%><h1><%= title %></h1>",
    );
    const text = { type: { kind: "printable" }, optional: false };
    writeFileSync(
      join(root, "ejs2react", "views.json"),
      JSON.stringify({
        webDist: "dist",
        views: {
          "views/users.ejs": {
            props: {
              site: text,
              title: text,
              user: {
                type: {
                  kind: "object",
                  fields: {
                    admin: { type: { kind: "boolean" }, optional: false },
                    salary: text,
                  },
                },
                optional: false,
              },
            },
          },
        },
      }),
    );
    // views.json is read when the file is loaded: load it again
    const server = join(root, "ejs2react", "server.cjs");
    Reflect.deleteProperty(require.cache, require.resolve(server));
    const middleware = require(server) as (app: App) => void;
    const app = express();
    middleware(app);
    (app as unknown as { engine: (ext: string, e: unknown) => void }).engine(
      "ejs",
      require("ejs-mate"),
    );
    app.set("views", join(root, "views"));
    app.set("view engine", "ejs");
    app.locals.site = "Example";
    app.get("/users", (req, res) => {
      const user = {
        admin: req.url.includes("admin"),
        salary: 5000,
        hash: "x",
      };
      res.render("users", { title: "Users", user });
    });
    const url = await start(app);
    const ask = async (path: string): Promise<unknown> =>
      (await fetch(`${url}${path}`, page)).json();
    expect(await ask("/api/users")).toEqual({
      view: "views/users.ejs",
      data: { site: "Example", title: "Users", user: { admin: false } },
    });
    expect(await ask("/api/users?admin")).toMatchObject({
      data: { user: { admin: true, salary: 5000 } },
    });
    // without a build the page itself is still the old one, in its layout
    const old = await (await fetch(`${url}/users`)).text();
    expect(old).toBe("<body>Example<h1>Users</h1></body>");
  });
});

describe("express-ejs-layouts (ADR-067)", () => {
  const text = { type: { kind: "printable" }, optional: false };
  /** The middleware first, like in a converted app, then the package. */
  async function shop(build: boolean): Promise<string> {
    const { root } = project({ build });
    const view = (name: string, source: string) => {
      writeFileSync(join(root, "views", `${name}.ejs`), source);
    };
    view(
      "main",
      "<body><%= site %><%- body %><i><%- defineContent('side') %></i></body>",
    );
    view("plain", "<body>Plain <%- body %></body>");
    view("users", "<h1><%= title %></h1><%- contentFor('side') %><b>S</b>");
    writeFileSync(
      join(root, "ejs2react", "views.json"),
      JSON.stringify({
        webDist: "dist",
        views: {
          "views/users.ejs": {
            props: { site: text, title: text },
            frame: { path: "views/main.ejs" },
          },
        },
      }),
    );
    const server = join(root, "ejs2react", "server.cjs");
    Reflect.deleteProperty(require.cache, require.resolve(server));
    const app = express();
    (require(server) as (app: App) => void)(app);
    app.use(require("express-ejs-layouts") as Parameters<App["use"]>[0]);
    app.set("views", join(root, "views"));
    app.set("view engine", "ejs");
    app.set("layout", "main");
    app.locals.site = "Example";
    const data = { title: "Users", secret: "SECRET" };
    app.get("/users", (_req, res) => {
      res.render("users", data);
    });
    app.get("/plain", (_req, res) => {
      res.render("users", { ...data, layout: "plain" });
    });
    app.get("/none", (_req, res) => {
      res.render("legacy", { name: "Ann", layout: false });
    });
    app.get("/legacy", (_req, res) => {
      res.render("legacy", { name: "Ann" });
    });
    app.get("/mail", (_req, res) => {
      res.render("users", data, (_err, html) => {
        res.json({ mail: html });
      });
    });
    app.get("/later", (_req, res) => {
      res.render("users", data, (_err, html) => {
        res.send(html);
      });
    });
    return start(app);
  }
  const PAGE = "<body>Example<h1>Users</h1><i><b>S</b></i></body>";

  it("answers for the whole page, once; another layout, or none, is still EJS", async () => {
    const url = await shop(false);
    const ask = async (path: string): Promise<unknown> =>
      (await fetch(`${url}/api${path}`, page)).json();
    const users = {
      view: "views/users.ejs",
      data: { site: "Example", title: "Users" },
    };
    expect(await ask("/users")).toEqual(users);
    // the callback's HTML, sent as it is: the same page
    expect(await ask("/later")).toEqual(users);
    expect(await ask("/plain")).toMatchObject({
      html: "<body>Plain <h1>Users</h1></body>",
    });
    expect(await ask("/none")).toMatchObject({
      html: "<p>Still EJS, Ann & Example</p>",
    });
    expect(await ask("/legacy")).toMatchObject({
      html: "<body>Example<p>Still EJS, Ann & Example</p><i></i></body>",
    });
  });

  it("a callback gets the real HTML (an email), never the React app", async () => {
    for (const build of [false, true]) {
      const url = await shop(build);
      for (const path of ["/mail", "/api/mail"])
        expect(await (await fetch(url + path, page)).json()).toEqual({
          mail: PAGE,
        });
    }
  });

  it("with a build: the React app for its own layout, EJS for another", async () => {
    const url = await shop(true);
    const load = async (path: string) => (await openPage(url + path)).text();
    for (const path of ["/users", "/later"]) {
      const html = await load(path);
      expect(html).toContain('id="ejs2react-page"');
      expect(html).not.toContain("SECRET");
    }
    expect(await load("/plain")).toBe("<body>Plain <h1>Users</h1></body>");
  });
});
