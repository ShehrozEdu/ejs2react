import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkPages,
  compareNavigation,
  compareSnapshots,
  formatProblem,
  launchBrowser,
  pagePath,
  startServer,
  volatileParts,
  type PageSnapshot,
} from "./browser-check";

const HOOK = join(import.meta.dirname, "../../runtime/check/listen.cjs");

const snap = (over: Partial<PageSnapshot> = {}): PageSnapshot => ({
  url: "/users",
  title: "Users",
  stylesheets: ["/style.css"],
  html: "<h1>Users</h1><p>Email: a@b.c</p>",
  ...over,
});

describe("compareSnapshots", () => {
  it("same page: no problems", () => {
    expect(compareSnapshots(snap(), snap())).toEqual([]);
  });

  it("ignores what React moves or adds: <title>/<link> in the content, split text, scripts", () => {
    const react = snap({
      html: '<title>Users</title><link rel="stylesheet" href="/style.css"><h1>Users</h1><p>Email: <!-- -->a@b.c</p><script src="/x.js"></script>',
    });
    expect(compareSnapshots(snap(), react)).toEqual([]);
  });

  it("reports url, title, stylesheets and content", () => {
    const problems = compareSnapshots(
      snap(),
      snap({
        url: "/login",
        title: "Login",
        stylesheets: [],
        html: "<h1>Users</h1><p>Email: </p>",
      }),
    );
    expect(problems.flatMap(formatProblem)).toEqual([
      "ends at /login, the old page at /users",
      'title "Login", was "Users"',
      "stylesheets [], were [/style.css]",
      'p > text(): text "Email: a@b.c" became "Email:"',
    ]);
  });
});

describe("<html> and <body> attributes", () => {
  const app = snap({ shell: { "html lang": "en", "body class": "app" } });
  it("reports one that's lost, changed or left over", () => {
    expect(
      compareSnapshots(
        app,
        snap({ shell: { "html lang": "en", "body id": "x" } }),
      ).flatMap(formatProblem),
    ).toEqual([
      '<body> attribute class: missing, was "app"',
      '<body> attribute id: "x", was not there',
    ]);
  });
  it("index.html's own lang isn't a difference; a token on <body> neither", () => {
    expect(
      compareSnapshots(snap(), snap({ shell: { "html lang": "en" } })),
    ).toEqual([]);
    const token = (t: string) => snap({ shell: { "body data-csrf": t } });
    expect(
      compareSnapshots(
        token("a"),
        token("c"),
        volatileParts(token("a"), token("b")),
      ),
    ).toEqual([]);
  });
});

describe("volatileParts", () => {
  it("what changes between two loads of the old page isn't compared", () => {
    const token = (t: string, time: string) =>
      snap({
        html: `<form><input type="hidden" name="_csrf" value="${t}"><input name="q"></form><p>${time}</p><h1>Users</h1>`,
      });
    const volatile = volatileParts(token("a1", "10:00"), token("b2", "10:01"));
    expect([...volatile]).toEqual([
      "form > input[1] attr value",
      "p > text() text",
    ]);
    // the new app has its own token and time: fine; a changed heading isn't
    const react = snap({
      html: '<form><input type="hidden" name="_csrf" value="c3"><input name="q"></form><p>10:02</p><h1>People</h1>',
    });
    expect(
      compareSnapshots(token("a1", "10:00"), react, volatile).flatMap(
        formatProblem,
      ),
    ).toEqual(['h1 > text(): text "Users" became "People"']);
  });
});

describe("compareNavigation", () => {
  it("the page reached in-app must match its page load", () => {
    const load = snap({ html: '<input type="checkbox" name="done">' });
    expect(compareNavigation(load, load)).toEqual([]);
    const stale = snap({ html: '<input type="checkbox" name="done" checked>' });
    expect(compareNavigation(stale, load).flatMap(formatProblem)).toEqual([
      'after an in-app link: input: attribute checked (absent) became ""',
    ]);
    expect(
      compareNavigation(snap({ url: "/login" }), snap()).flatMap(formatProblem),
    ).toEqual(["after an in-app link: ends at /login, a page load at /users"]);
  });
});

describe("formatProblem: screenshots", () => {
  it("says why when the old page was drawn in quirks mode", () => {
    expect(
      formatProblem({ kind: "pixels", different: 10, total: 1000 }),
    ).toEqual(["screenshot: 10 pixels differ (1.00%)"]);
    const [line] = formatProblem({
      kind: "pixels",
      different: 10,
      total: 1000,
      quirks: true,
    });
    expect(line).toContain("(1.00%). The old page has no <!DOCTYPE html>");
    expect(line).toContain("quirks mode");
  });
});

describe("pagePath", () => {
  const base = "http://localhost:4000";
  it("keeps same-origin pages, drops files, other sites and #hash", () => {
    expect(pagePath("http://localhost:4000/user/1?x=2#top", base)).toBe(
      "/user/1?x=2",
    );
    expect(pagePath("/style.css", base)).toBeUndefined();
    expect(pagePath("https://example.com/", base)).toBeUndefined();
    expect(pagePath("http://localhost:5000/", base)).toBeUndefined();
  });
});

describe("startServer", () => {
  const app = (code: string) => {
    const dir = mkdtempSync(join(tmpdir(), "ejs2react-listen-"));
    writeFileSync(join(dir, "server.js"), code);
    return dir;
  };

  it("runs the app on a free port of ours, in the mode asked for", async () => {
    const dir = app(
      `require("node:http").createServer((req, res) => res.end(String(process.env.EJS2REACT_MODE))).listen(3999);`,
    );
    for (const [mode, answer] of [
      ["original", "original"],
      ["react", "undefined"],
    ] as const) {
      const started = await startServer({
        cwd: dir,
        entry: "server.js",
        mode,
        hook: HOOK,
      });
      if (!started.ok) throw new Error(started.error);
      try {
        expect(started.value.url).not.toContain(":3999");
        expect(await (await fetch(started.value.url)).text()).toBe(answer);
      } finally {
        await started.value.stop();
      }
    }
  });

  it("reports an app that stops, with what it printed", async () => {
    const dir = app(`console.error("no database"); process.exit(4);`);
    const started = await startServer({
      cwd: dir,
      entry: "server.js",
      mode: "original",
      hook: HOOK,
    });
    expect(started.ok).toBe(false);
    if (!started.ok) {
      expect(started.error).toContain("exit code 4");
      expect(started.error).toContain("no database");
    }
  });
});

// A real browser against two tiny servers: an "old" app that sends HTML, and
// a "new" one that renders into #root with a script, like the React build.
describe("checkPages (real browser)", () => {
  const links = '<a href="/b">next</a> <a href="/file.pdf">pdf</a>';
  const oldPages: Record<string, string> = {
    // option 2 selected by attribute (EJS)…
    "/": `<h1>Hi</h1>${links}<select><option>1</option><option selected>2</option></select>`,
    "/b": "<h1>Bye!</h1>",
  };
  const newPages: Record<string, string> = {
    // …and by the DOM property (React): the same to a person
    "/": `<h1>Hi</h1>${links}<select><option>1</option><option>2</option></select>`,
    "/b": "<h1>Bye</h1>",
  };
  const servers: Server[] = [];
  let browser: Browser | undefined;
  let skipped = "";

  const serve = (handler: (path: string) => string): Promise<string> =>
    new Promise((resolve) => {
      const server = createServer((req, res) => {
        res.setHeader("Content-Type", "text/html");
        res.end(handler(new URL(req.url ?? "/", "http://x").pathname));
      });
      servers.push(server);
      server.listen(0, () => {
        const a = server.address();
        resolve(`http://localhost:${typeof a === "object" && a ? a.port : 0}`);
      });
    });

  // Starting Chrome on a cold CI runner can take over Vitest's 10s hook limit
  beforeAll(async () => {
    const launched = await launchBrowser();
    if (launched.ok) browser = launched.value.browser;
    else skipped = launched.error;
  }, 60_000);
  afterAll(async () => {
    for (const s of servers) s.close();
    await browser?.close();
  });

  it("finds pages by their links and reports the one that differs", async (ctx) => {
    if (!browser) {
      ctx.skip(`no browser: ${skipped}`);
      return;
    }
    const original = await serve(
      (path) =>
        `<!doctype html><html><head><title>Shop</title></head><body>${oldPages[path] ?? ""}</body></html>`,
    );
    // Like the React runtime it takes links in-app (and gets them wrong on
    // purpose: a page reached in-app keeps a leftover <i>)
    const react = await serve(
      () => `<!doctype html><html><head><title>Shop</title></head><body><div id="root"></div>
<script>const pages = ${JSON.stringify(newPages)};
const render = (extra) => setTimeout(() => {
  document.getElementById("root").innerHTML = (pages[location.pathname] || "") + extra;
  const select = document.querySelector("select");
  if (select) select.value = "2";
  if (location.pathname === "/b") console.error("boom");
}, 30);
render("");
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (!a || a.pathname.includes(".")) return;
  e.preventDefault();
  history.pushState(null, "", a.pathname);
  render("<i>left over</i>");
});</script></body></html>`,
    );
    const checks = await checkPages(browser, {
      original,
      react,
      paths: ["/"],
      maxPages: 10,
    });
    expect(checks.map((c) => c.path)).toEqual(["/", "/b"]);
    expect(checks[0]?.problems).toEqual([]);
    const lines = checks[1]?.problems.flatMap(formatProblem) ?? [];
    expect(lines[0]).toBe("browser error: boom"); // first: it explains the rest
    expect(lines[1]).toBe('h1 > text(): text "Bye!" became "Bye"');
    expect(lines[2]).toBe("after an in-app link: i: extra <i>");
    expect(lines[3]).toMatch(/^screenshot: \d+ pixels differ/);
    expect(checks[1]?.screenshots?.original.subarray(1, 4).toString()).toBe(
      "PNG",
    );
  }, 60_000);

  it("same colors written differently and a visitor's own token are fine; another color isn't", async (ctx) => {
    if (!browser) {
      ctx.skip(`no browser: ${skipped}`);
      return;
    }
    // one token per visitor (a cookie), the same on every load
    let visitors = 0;
    const app = async (render: (token: string, path: string) => string) =>
      new Promise<string>((resolve) => {
        const server = createServer((req, res) => {
          let token = /v=(\d+)/.exec(req.headers.cookie ?? "")?.[1];
          if (token === undefined) {
            token = String(++visitors);
            res.setHeader("Set-Cookie", `v=${token}; Path=/`);
          }
          const { pathname } = new URL(req.url ?? "/", "http://x");
          if (pathname.endsWith(".csv")) {
            res.setHeader("Content-Type", "text/csv");
            res.setHeader("Content-Disposition", "attachment");
            res.end(render("", pathname));
            return;
          }
          res.setHeader("Content-Type", "text/html");
          res.end(
            `<!doctype html><html><head><title>x</title></head>${render(token, pathname)}</html>`,
          );
        });
        servers.push(server);
        server.listen(0, () => {
          const a = server.address();
          resolve(
            `http://localhost:${typeof a === "object" && a ? a.port : 0}`,
          );
        });
      });
    const original = await app((token, path) =>
      path.endsWith(".csv")
        ? "a,b"
        : `<body class="app"><p style="color: #f00; WIDTH:10px">x</p><input type="hidden" value="${token}"></body>`,
    );
    const react = await app((token, path) =>
      path === "/same.csv"
        ? "a,b"
        : path === "/other.csv"
          ? "a"
          : `<body class="${path === "/b" ? "" : "app"}"><div id="root" style="display: contents"><p style="color: rgb(${path === "/b" ? "0, 0, 255" : "255, 0, 0"}); width: 10px;">x</p><input type="hidden" value="${token}"></div></body>`,
    );
    const checks = await checkPages(browser, {
      original,
      react,
      paths: ["/", "/b", "/same.csv", "/other.csv"],
      maxPages: 4,
    });
    expect(checks[0]?.problems).toEqual([]);
    const lines = checks[1]?.problems.flatMap(formatProblem) ?? [];
    expect(lines[0]).toBe('<body> attribute class: "", was "app"');
    expect(lines[1]).toContain("attribute style");
    // a file to save isn't a page: the same file, or a problem
    expect(checks[2]).toEqual({ path: "/same.csv", problems: [], ejs: true });
    expect(checks[3]?.problems).toHaveLength(1);
  }, 60_000);

  it("a page the new app still serves as EJS (no #root) is compared whole, and marked", async (ctx) => {
    if (!browser) {
      ctx.skip(`no browser: ${skipped}`);
      return;
    }
    const page = () =>
      `<!doctype html><html><head><title>Shop</title></head><body><h1>Old</h1><p>same</p></body></html>`;
    const checks = await checkPages(browser, {
      original: await serve(page),
      react: await serve(page),
      paths: ["/"],
      maxPages: 1,
    });
    expect(checks).toEqual([{ path: "/", problems: [], ejs: true }]);
  }, 60_000);
});
