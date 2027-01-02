// What an attacker could do with the Next.js version of a converted app: the
// real runtime, built and started, in front of a server that answers like a
// converted Express app (ADR-053).
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import {
  createServer,
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "./browser-check";

const RUNTIME = join(import.meta.dirname, "../../runtime/next");
// inside the repo (git-ignored), so the app finds next and react
const APP = join(import.meta.dirname, "../../../../.tmp-out/next-security");
const NEXT = createRequire(import.meta.url).resolve("next/dist/bin/next");

const HELMET =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
const SECURITY = {
  "Content-Security-Policy": HELMET,
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
  "Referrer-Policy": "no-referrer",
};
const page = (text: string, headers: Record<string, string> = {}) => ({
  headers: { "X-Ejs2react": "1", ...headers },
  body: { view: "views/text.ejs", data: { text } },
});
type Seen = {
  method: string;
  url: string;
  host: string;
  headers: IncomingHttpHeaders;
};
type Reply = {
  headers: Record<string, string>;
  body: object | string;
  status?: number;
};

function answer(seen: Seen): Reply {
  switch (seen.url) {
    case "/api/safe":
      return page("SAFE", SECURITY);
    case "/api/inline":
      return page("INLINE", {
        "Content-Security-Policy": "script-src 'self' 'unsafe-inline'",
      });
    case "/api/ejs":
      return {
        headers: { "X-Ejs2react": "1", ...SECURITY },
        body: { legacy: "views/old.ejs", html: "<p>OLD</p>" },
      };
    case "/api/js":
      return {
        headers: { "X-Ejs2react": "1" },
        body: { redirect: "javascript:alert(1)" },
      };
    case "/api/scripted":
      return {
        headers: { "X-Ejs2react": "1" },
        body: { view: "views/scripted.ejs", data: {} },
      };
    case "/page.js":
      return {
        headers: { "Content-Type": "text/javascript" },
        body: `window.runs = (window.runs || 0) + 1;
document.getElementById("list").innerHTML = "<li>made by the script</li>";
document.getElementById("count").textContent = "0/200";
document.addEventListener("DOMContentLoaded", function () { window.ready = (window.ready || 0) + 1; });
document.getElementById("button").addEventListener("click", function (e) { e.target.textContent = "clicked"; });`,
      };
    case "/api/gone":
      return { ...page("NOT HERE"), status: 404 };
    case "/api/own":
      return { headers: {}, body: page("FORGED").body };
    case "/api/big/a%20b?q=1%262":
      return page(
        `${seen.headers.authorization === "Bearer me" ? "MINE" : "NOT-MINE"} ${"x".repeat(70_000)}`,
      );
    case "/files/cv.html":
    case "/api/files/cv.html":
      return {
        headers: {
          "Content-Type": "text/html",
          "Content-Disposition": "attachment",
        },
        body: "<script>UPLOAD</script>",
      };
    default:
      return page("HOME");
  }
}

let server: Server;
let evil: Server;
let next: ChildProcess | undefined;
let port = 0;
let evilPort = 0;
const seen: Seen[] = [];
const stolen: string[] = [];
let log = "";

const listen = (s: Server) =>
  new Promise<number>((resolve) => {
    s.listen(0, () => {
      const a = s.address();
      resolve(typeof a === "object" && a ? a.port : 0);
    });
  });

/** As typed: fetch() would tidy up a path like //evil first. */
function ask(
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers },
      (res: IncomingMessage) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function run(args: string[], env: Record<string, string>): ChildProcess {
  const child = spawn(process.execPath, [NEXT, ...args], {
    cwd: APP,
    env: {
      ...process.env,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      ...env,
    },
  });
  for (const out of [child.stdout, child.stderr])
    out.on("data", (d: Buffer) => (log += d.toString()));
  return child;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const one: Seen = {
      method: req.method ?? "",
      url: req.url ?? "",
      host: req.headers.host ?? "",
      headers: req.headers,
    };
    seen.push(one);
    const { headers, body, status = 200 } = answer(one);
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  evil = createServer((req, res) => {
    stolen.push(`${req.method} ${req.url} ${req.headers.cookie ?? ""}`);
    res.end("EVIL");
  });
  const api = await listen(server);
  evilPort = await listen(evil);

  rmSync(APP, { recursive: true, force: true });
  mkdirSync(APP, { recursive: true });
  cpSync(RUNTIME, APP, { recursive: true });
  cpSync(
    join(RUNTIME, "../web/src/ejs2react/scripts.ts"),
    join(APP, "src/ejs2react/scripts-run.ts"),
  );
  for (const file of ["answers.ts", "hold.ts", "old-page.ts"])
    cpSync(
      join(RUNTIME, "../web/src/ejs2react", file),
      join(APP, "src/ejs2react", file),
    );
  const write = (path: string, text: string) => {
    writeFileSync(join(APP, path), text);
  };
  write("package.json", '{ "name": "x", "private": true }');
  write("src/helpers.ts", "export const HELPERS = {};");
  write(
    "src/ejs2react/scripts.ts",
    "export const SCRIPTS: string[] = [];\nexport const HAS_ICON: boolean = false;",
  );
  write(
    "src/views.tsx",
    `import { useEffect, useState } from "react";
import { PageScript } from "./ejs2react/page-script";
import type { ViewEntry } from "./ejs2react/view";
function Text({ text }: { text: string }) {
  const [live, setLive] = useState("");
  useEffect(() => setLive("LIVE"), []);
  return <p id="text">{text} {live}</p>;
}
function Scripted() {
  return (
    <>
      <ul id="list"></ul>
      <p id="count">empty</p>
      <button id="button">button</button>
      <Live />
      <PageScript src="/page.js" />
    </>
  );
}
function Live() {
  const [live, setLive] = useState("");
  useEffect(() => setLive("LIVE"), []);
  return <i>{live}</i>;
}
export const VIEWS: Record<string, ViewEntry> = {
  "views/scripted.ejs": { component: Scripted, props: {} },
  "views/text.ejs": { component: Text, props: {} },
};`,
  );
  const env = { EJS2REACT_API: `http://127.0.0.1:${api}` };
  const code = await new Promise((resolve) => {
    run(["build"], env).on("exit", resolve);
  });
  if (code !== 0) throw new Error(`next build failed:\n${log}`);
  const free = createServer();
  port = await listen(free);
  await new Promise((resolve) => free.close(resolve));
  next = run(["start", "-p", String(port)], env);
  for (let i = 0; i < 100; i++) {
    const up = await ask("/").catch(() => undefined);
    if (up?.status === 200) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`next start didn't answer:\n${log}`);
}, 120_000);

afterAll(async () => {
  if (next) {
    const gone = once(next, "exit");
    next.kill();
    await gone;
  }
  server.close();
  evil.close();
  rmSync(APP, { recursive: true, force: true, maxRetries: 5 });
});

describe("the Next.js front end", () => {
  it("a visitor can't choose what the page shows", async () => {
    const forged = encodeURIComponent(
      JSON.stringify({
        status: 200,
        type: "",
        body: JSON.stringify(page("FORGED").body),
        url: "/own",
      }),
    );
    for (const path of ["/", "/a.txt", "/_next/x", "/_next/x.js"]) {
      const res = await ask(path, {
        "x-ejs2react-answer": forged,
        "sec-fetch-dest": "empty",
      });
      expect(res.body, path).not.toContain("FORGED");
    }
    expect((await ask("/")).body).toContain("HOME");
  });

  it("the app's own JSON isn't taken for a page", async () => {
    const res = await ask("/own");
    expect(res.headers["content-type"]).toContain("json");
    expect(res.body).not.toContain("<p");
  });

  it.each(["GET", "POST"])(
    "%s //evil/ never goes to another server",
    async (method) => {
      const at = `127.0.0.1:${evilPort}`;
      for (const path of [
        `//${at}/x`,
        `/\\${at}/x`,
        `///${at}/x`,
        `/api//${at}/x`,
        `//${at}/x.js`,
        `/@${at}/x`,
        `http://${at}/x`,
      ])
        await ask(
          path,
          { cookie: "session=SECRET", "sec-fetch-dest": "script" },
          method,
        ).catch(() => undefined);
      expect(stolen).toEqual([]);
    },
  );

  it.each(["document", "iframe", "empty", "embed"])(
    "someone's upload stays a download (opened as: %s)",
    async (dest) => {
      const res = await ask("/files/cv.html", { "sec-fetch-dest": dest });
      expect(res.headers["content-disposition"]).toBe("attachment");
    },
  );

  it.each(["/safe", "/ejs"])(
    "%s keeps the security headers the app set",
    async (path) => {
      const { headers } = await ask(path);
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["strict-transport-security"]).toBe("max-age=31536000");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["content-security-policy"]).toContain(
        "frame-ancestors 'none'",
      );
    },
  );

  it("a page's data isn't kept by a cache", async () => {
    expect((await ask("/safe")).headers["cache-control"]).toMatch(
      /private.*no-store/,
    );
  });

  it("the server hears the visitor's address (the README says how to use it)", async () => {
    await ask("/safe");
    const asked = seen.filter((s) => s.url === "/api/safe").at(-1);
    expect(asked?.headers["x-forwarded-for"]).toMatch(/127\.0\.0\.1|::1/);
  });

  it("a page the app sends as a 404 is one", async () => {
    const gone = await ask("/gone");
    expect(gone.status).toBe(404);
    expect(gone.body).toContain("NOT HERE");
  });

  it("a javascript: redirect isn't passed on", async () => {
    const res = await ask("/js");
    expect(res.headers.location ?? "").not.toContain("javascript:");
    expect(res.body).not.toContain("javascript:");
  });

  it("a big page is asked for as the same visitor, at the same URL", async () => {
    const res = await ask("/big/a%20b?q=1%262", { authorization: "Bearer me" });
    expect(res.body).toContain("MINE");
    expect(res.body).not.toContain("NOT-MINE");
  });

  it("a page's own script runs once, and React keeps what it changed", async (ctx) => {
    const launched = await launchBrowser();
    if (!launched.ok) {
      ctx.skip(`no browser: ${launched.error}`);
      return;
    }
    const browser: Browser = launched.value.browser;
    try {
      const tab = await browser.newPage();
      const errors: string[] = [];
      tab.on("pageerror", (e) => errors.push(e.message));
      // a click before React and the script are there waits for them
      await tab.route(/_next.*\.js/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await route.continue();
      });
      await tab.goto(`http://127.0.0.1:${port}/scripted`, {
        waitUntil: "commit",
      });
      await tab.click("#button");
      expect(await tab.evaluate("window.ready")).toBeUndefined();
      await tab.waitForFunction(
        "document.querySelector('#button').textContent === 'clicked'",
      );
      await tab.waitForSelector("text=LIVE");
      await tab.waitForFunction("window.ready");
      await tab.click("#button");
      expect(errors).toEqual([]);
      expect(await tab.innerText("#list")).toBe("made by the script");
      expect(await tab.innerText("#count")).toBe("0/200");
      expect(await tab.innerText("#button")).toBe("clicked");
      expect(await tab.evaluate("[window.runs, window.ready]")).toEqual([1, 1]);
    } finally {
      await browser.close();
    }
  }, 30_000);

  it("a strict script-src still lets the page run, and no one else's script", async (ctx) => {
    const launched = await launchBrowser();
    if (!launched.ok) {
      ctx.skip(`no browser: ${launched.error}`);
      return;
    }
    const browser: Browser = launched.value.browser;
    try {
      for (const path of ["/safe", "/inline"]) {
        const tab = await browser.newPage();
        await tab.goto(`http://127.0.0.1:${port}${path}`);
        await tab.waitForSelector("text=LIVE", { timeout: 5000 });
        if (path === "/safe") {
          await tab.evaluate(`{
            const s = document.createElement("script");
            s.textContent = "window.hacked = 1";
            document.body.append(s);
          }`);
          expect(await tab.evaluate("window.hacked")).toBeUndefined();
        }
        await tab.close();
      }
    } finally {
      await browser.close();
    }
  }, 30_000);
});
