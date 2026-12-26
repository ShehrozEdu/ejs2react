// The browser half of a converted app, in a real browser: what it must not
// do with an answer from the server (ADR-052).
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "./browser-check";

const RUNTIME = join(
  import.meta.dirname,
  "../../runtime/web/src/ejs2react/runtime.tsx",
);
const json = (body: object, ours: boolean) => ({
  headers: {
    "Content-Type": "application/json",
    ...(ours ? { "X-Ejs2react": "1" } : {}),
  },
  body: JSON.stringify(body),
});
const start = { view: "start", data: {} };
const ANSWERS: Record<
  string,
  { headers: Record<string, string>; body: string }
> = {
  "/api/": json(start, true),
  "/api/js": json({ redirect: "javascript:window.hacked=1" }, true),
  // the app's own JSON, with a visitor's text in it
  "/api/own": json({ view: "raw", data: { html: "HACKED" } }, false),
  // someone's upload: the old app sent it as a file to save
  "/api/upload": {
    headers: {
      "Content-Type": "text/html",
      "Content-Disposition": 'attachment; filename="cv.html"',
    },
    body: "<img src=x onerror='window.hacked=1'>",
  },
  "/api//evil.example/x": json({ legacy: "a", html: "<p>x</p>" }, true),
};

let server: Server;
let base: string;
let browser: Browser | undefined;
let skipped = "";

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import { createRoot } from "react-dom/client";
import { Ejs2ReactApp } from ${JSON.stringify(RUNTIME)};
const VIEWS = {
  start: { component: () => <p>start</p>, props: {} },
  raw: { component: (p) => <p>{p.html}</p>, props: {} },
};
createRoot(document.getElementById("root")).render(<Ejs2ReactApp views={VIEWS} helpers={{}} />);`,
      loader: "tsx",
      resolveDir: dirname(RUNTIME),
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const script = bundle.outputFiles[0]?.text ?? "";
  server = createServer((req, res) => {
    const url = req.url ?? "/";
    const answer = ANSWERS[url];
    if (url === "/app.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(script);
    } else if (answer) {
      res.writeHead(200, answer.headers);
      res.end(answer.body);
    } else {
      res.setHeader("Content-Type", "text/html");
      res.end(
        url === "/own"
          ? "<p id=native>shown by the browser</p>"
          : '<div id="root"></div><script src="/app.js"></script>',
      );
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, resolve);
  });
  const address = server.address();
  base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
  const launched = await launchBrowser();
  if (launched.ok) browser = launched.value.browser;
  else skipped = launched.error;
}, 60_000);
afterAll(async () => {
  server.close();
  await browser?.close();
});

/** Open the app, click a link to `path`, and give it time to do its worst. */
async function visit(b: Browser, path: string): Promise<Page> {
  const page = await b.newPage();
  await page.goto(`${base}/`);
  await page.waitForSelector("text=start");
  await page.evaluate(`{
    const a = document.createElement("a");
    a.href = location.origin + ${JSON.stringify(path)};
    document.body.append(a);
    a.click();
  }`);
  await page.waitForTimeout(700);
  return page;
}

describe("the browser runtime", () => {
  it.for(["/js", "/upload"])(
    "%s: a javascript: redirect isn't run, an upload isn't shown",
    { timeout: 30_000 },
    async (path, ctx) => {
      if (!browser) {
        ctx.skip(`no browser: ${skipped}`);
        return;
      }
      const page = await visit(browser, path);
      expect(await page.evaluate("window.hacked")).toBeUndefined();
      expect(await page.locator("img").count()).toBe(0);
      await page.close();
    },
  );

  it("JSON of the app's own isn't rendered as a page: the browser loads it", async (ctx) => {
    if (!browser) {
      ctx.skip(`no browser: ${skipped}`);
      return;
    }
    const page = await visit(browser, "/own");
    expect(await page.content()).not.toContain("HACKED");
    expect(await page.locator("#native").count()).toBe(1);
    await page.close();
  }, 30_000);

  it("a path like //evil.example stays on this site", async (ctx) => {
    if (!browser) {
      ctx.skip(`no browser: ${skipped}`);
      return;
    }
    const page = await visit(browser, "//evil.example/x");
    expect(new URL(page.url()).origin).toBe(base);
    await page.close();
  }, 30_000);
});
