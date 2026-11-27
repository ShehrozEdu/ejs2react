// The server half of app mode, run for real: an Express app with the
// ejs2react middleware added, called over HTTP.

import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const RUNTIME = join(
  import.meta.dirname,
  "../../runtime/server/ejs2react-server.cjs",
);

// Just enough of Express's types for these tests (express is plain JS here).
type Req = { params: Record<string, string>; url: string };
type Res = {
  render: (view: string, data?: object) => void;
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

/** A server project on disk: views (content unused), views.json, optional build. */
function project(options: { build?: boolean } = {}): {
  root: string;
  middleware: (app: App) => void;
} {
  const root = mkdtempSync(join(tmpdir(), "ejs2react-server-"));
  mkdirSync(join(root, "ejs2react"));
  mkdirSync(join(root, "views", "posts"), { recursive: true });
  writeFileSync(join(root, "views", "users.ejs"), "");
  writeFileSync(join(root, "views", "posts", "index.ejs"), "");
  writeFileSync(join(root, "views", "404.ejs"), "");
  cpSync(RUNTIME, join(root, "ejs2react", "server.cjs"));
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
        "views/404.ejs": {
          props: props({ url: { type: { kind: "string" }, optional: false } }),
        },
      },
    }),
  );
  if (options.build) {
    mkdirSync(join(root, "dist", "assets"), { recursive: true });
    writeFileSync(join(root, "dist", "index.html"), "<div id=root></div>");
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

const page = { headers: { Accept: "text/html" } };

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
    const res = await fetch(`${base}/api/login`, { method: "POST" });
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

  it("with a build: index.html for pages, files from dist, nothing outside it", async () => {
    const { root, middleware } = project({ build: true });
    const base = await start(exampleApp(root, middleware));
    expect(await (await fetch(`${base}/users/7`, page)).text()).toBe(
      "<div id=root></div>",
    );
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
    expect(await (await fetch(`${base}/old`, page)).text()).toBe("old page");
    // /api/users is just an unknown URL now: the app's own 404 handler
    expect((await fetch(`${base}/api/users`, page)).status).toBe(404);
  });
});
