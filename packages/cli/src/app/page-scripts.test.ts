// A converted page's own <script>s, in a real browser (ADR-054): they run
// once, in the browser's order, and never on the next page.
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

// Every script says its name; the order is the test
const FILES: Record<string, string> = {
  "/sync.js": `log("sync"); const first = 1;`,
  "/late.js": `log("defer " + !!document.getElementById("end"));`,
  "/slow.js": `log("slow");`,
  "/ready.js": `
log(document.readyState);
document.addEventListener("DOMContentLoaded", function () { log("ready " + document.readyState); });
window.addEventListener("load", { handleEvent: function () { log("load " + document.readyState); } });
window.onload = function () { log("onload"); };
document.addEventListener("click", function () { log("click"); });
var b = document.getElementById("button");
b.addEventListener("click", function () { b.textContent = "clicked"; });`,
  "/broken.js": `document.addEventListener("DOMContentLoaded", function () { throw new Error("mine"); });`,
  "/index-lib.js": `log("lib");`,
  // Like Tailwind's CDN script: it lists the classes, makes the CSS a moment
  // later (from one shared list), and a change to the page replaces that list
  "/tailwind.js": `
var seen = new Set(), made = new Set(), list = [], style, config = {};
window.tailwind = { get config() { return config; }, set config(c) { config = c; build(true); } };
async function build(all) {
  if (all) { seen.clear(); made.clear(); }
  var found = [];
  document.querySelectorAll("[class]").forEach(function (e) { if (!seen.has(e.className)) found.push(e.className); });
  if (!all && found.length === 0 && style) return;
  found.forEach(function (c) { seen.add(c); });
  list = found;
  await new Promise(function (done) { setTimeout(done, 50); });
  list.forEach(function (c) { made.add(c); });
  if (!style) { style = document.createElement("style"); document.head.append(style); }
  style.textContent = "/* " + (config.name || "") + ": " + [...made].join(" ") + " */ .box { color: rgb(1, 2, 3); }";
}
new MutationObserver(function () { build(false); }).observe(document.documentElement, { childList: true, subtree: true });`,
};

const APP = `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Ejs2ReactApp } from ${JSON.stringify(RUNTIME)};
const inline = (code) => <script dangerouslySetInnerHTML={{ __html: code }} />;
const Scripted = ({ n }) => <>
  <h1>scripted {n}</h1>
  <script src="/late.js" defer />
  <script src="/index-lib.js" />
  <script src="/slow.js" />
  <script src="/sync.js" />
  {inline("log('inline ' + first)")}
  <p id="year">© {inline("document.write('<b>20' + '26</b>')")}</p>
  <script src="/broken.js" />
  <script src="/ready.js" />
  <script type="application/json" dangerouslySetInnerHTML={{ __html: '{"a":1}' }} />
  <div id="raw" dangerouslySetInnerHTML={{ __html: "<script>log('RAW')</script>" }} />
  <button id="button">button</button>
  <a href="/plain">plain</a><a href="/scripted?2" id="again">again</a><a href="#end">hash</a>
  <form method="post" action="/save"><button id="save">save</button></form>
  <i id="end" />
</>;
const Plain = ({ n }) => <><h1>plain {n}</h1><a href="/scripted">scripted</a><a href="/plain?2" id="p2">p2</a></>;
const Styled = () => <>
  <link rel="stylesheet" href="/page.css" />
  <style dangerouslySetInnerHTML={{ __html: ".box { color: rgb(8, 8, 8); font-weight: 700; }" }} />
  <script src="/tailwind.js" />
  {inline("tailwind.config = { name: 'mine' }")}
  {inline("document.documentElement.className = 'late'; log('css ' + getComputedStyle(document.querySelector('.box')).marginLeft)")}
  <h1 className="box">styled</h1>
  <style id="later" dangerouslySetInnerHTML={{ __html: ".x {}" }} />
</>;
const Login = () => <>
  <h1>login</h1>
  <form action="/plain"><input name="password" /><select><option>en</option><option>de</option></select><button id="send">send</button></form>
  <script src="/held.js" />
  {inline("document.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); log('sent ' + e.target.password.value); }); for (const type of ['input', 'change']) document.addEventListener(type, (e) => log(type + ' ' + e.target.value))")}
</>;
const VIEWS = { login: { component: Login, props: {} }, styled: { component: Styled, props: {} }, scripted: { component: Scripted, props: {} }, plain: { component: Plain, props: {} } };
createRoot(document.getElementById("root")).render(<StrictMode><Ejs2ReactApp views={VIEWS} helpers={{}} /></StrictMode>);`;

let server: Server;
let base: string;
let browser: Browser | undefined;
let skipped = "";
/** Sends /held.js: it's kept back until a test calls this. */
let sendHeld: (() => void) | undefined;
const posts: string[] = [];

beforeAll(async () => {
  const bundle = await build({
    stdin: { contents: APP, loader: "tsx", resolveDir: dirname(RUNTIME) },
    bundle: true,
    write: false,
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
  });
  const script = bundle.outputFiles[0]?.text ?? "";
  // the pages, like the converted server: /api, or the app with its data in it
  const page = (url: string) => ({
    view: /scripted|save/.test(url)
      ? "scripted"
      : /styled|login/.test(url)
        ? url.slice(1)
        : "plain",
    data: { n: url },
  });
  server = createServer((req, res) => {
    const url = req.url ?? "/";
    const file = url === "/app.js" ? script : FILES[url];
    if (file !== undefined) {
      res.setHeader("Content-Type", "text/javascript");
      setTimeout(() => res.end(file), url === "/slow.js" ? 150 : 0);
    } else if (url === "/held.js") {
      res.setHeader("Content-Type", "text/javascript");
      sendHeld = () => res.end('log("held")');
    } else if (url === "/page.css") {
      res.setHeader("Content-Type", "text/css");
      setTimeout(
        () =>
          res.end(
            ".box { color: rgb(9, 9, 9); margin-left: 7px; transition: margin-left 9s; }",
          ),
        100,
      );
    } else if (url.startsWith("/api/") && req.headers["x-ejs2react"] === "1") {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("X-Ejs2react", "1");
      res.end(JSON.stringify(page(url.slice(4))));
    } else {
      if (req.method === "POST") posts.push(url);
      res.setHeader("Content-Type", "text/html");
      res.end(`<!doctype html><html><head><script>
window.log = function (x) { (window.logged = window.logged || []).push(x); };
window.doc = Math.random();</script><script src="/index-lib.js"></script>
<script id="ejs2react-page" type="application/json">${JSON.stringify({ url, ...page(url) })}</script></head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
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

const ORDER = [
  "lib", // index.html's, not run again
  "slow",
  "sync",
  "inline 1",
  "loading",
  "defer true",
  "ready interactive",
  "load complete",
  "onload",
];
const logged = (p: Page) => p.evaluate("window.logged");
const doc = (p: Page) => p.evaluate("window.doc");
const settled = (p: Page) =>
  p.waitForFunction("(window.logged || []).includes('onload')");

describe("a page's own scripts", () => {
  let page: Page;
  const open = async (path: string, skip: (why: string) => void) => {
    if (!browser) {
      skip(`no browser: ${skipped}`);
      return;
    }
    page = await browser.newPage();
    await page.goto(base + path);
    await page.waitForSelector("h1");
  };

  it("a page load: once, in the browser's order; ready and load still fire", async (ctx) => {
    await open("/scripted", ctx.skip);
    await settled(page);
    expect(await logged(page)).toEqual(ORDER);
    expect(await page.innerText("#year")).toBe("© 2026");
    await page.click("#button");
    expect(await page.innerText("#button")).toBe("clicked");
    await page.close();
  });

  it("a link to it from a page without scripts: the same, without a page load", async (ctx) => {
    await open("/plain", ctx.skip);
    const before = await doc(page);
    await page.click("#p2");
    await page.waitForSelector("text=plain /plain?2");
    await page.click("text=scripted");
    await settled(page);
    expect(await doc(page)).toBe(before);
    expect(await logged(page)).toEqual(ORDER);
    await page.close();
  });

  it("a link away is a real page load: no listener is left behind", async (ctx) => {
    await open("/scripted", ctx.skip);
    await settled(page);
    const before = await doc(page);
    await page.click("#again");
    await page.waitForSelector("text=scripted /scripted?2");
    await settled(page);
    expect(await doc(page)).not.toBe(before);
    await page.click("text=plain");
    await page.waitForSelector("text=plain /plain");
    await page.click("h1");
    expect(await logged(page)).toEqual(["lib"]);
    await page.close();
  });

  it("back to a page of the same document loads it for real; a #part doesn't", async (ctx) => {
    await open("/plain", ctx.skip);
    await page.click("text=scripted");
    await settled(page);
    const before = await doc(page);
    await page.click("#button");
    await page.click("text=hash");
    await page.waitForTimeout(200);
    expect(await doc(page)).toBe(before);
    expect(await page.innerText("#button")).toBe("clicked"); // not drawn again
    await page.evaluate("history.pushState({ mine: 1 }, '', '/mine')");
    await page.goBack();
    await page.waitForTimeout(200);
    expect(await doc(page)).toBe(before);
    await page.goBack();
    await page.goBack();
    await page.waitForSelector("text=plain /plain");
    expect(await doc(page)).not.toBe(before);
    expect(await logged(page)).toEqual(["lib"]);
    await page.close();
  });

  it("stylesheets are in <head>, before a script's own; Tailwind sees every class", async (ctx) => {
    await open("/styled", ctx.skip);
    await page.waitForFunction(
      "[...document.head.querySelectorAll('style')].some((s) => /mine:.*late/.test(s.textContent))",
    );
    // the script waited for the stylesheet, like in a browser
    expect(await logged(page)).toEqual(["lib", "css 7px"]);
    expect(
      await page.evaluate(
        `[...document.styleSheets].map((s) => s.href ? new URL(s.href).pathname : s.ownerNode.parentElement.tagName + " " + s.ownerNode.textContent)`,
      ),
    ).toEqual([
      "/page.css",
      "HEAD .box { color: rgb(8, 8, 8); font-weight: 700; }",
      "HEAD /* mine: box late */ .box { color: rgb(1, 2, 3); }",
      "DIV .x {}", // it was in the page, and stays there
    ]);
    expect(
      await page.evaluate(
        "getComputedStyle(document.querySelector('.box')).color",
      ),
    ).toBe("rgb(1, 2, 3)");
    await page.close();
  });

  it("a click before the scripts have run waits for them (a password in the URL)", async (ctx) => {
    await open("/login", ctx.skip);
    await page.fill("input", "secret");
    await page.press("input", "Enter");
    await page.press("select", "ArrowDown"); // a language is chosen
    await page.click("#send");
    await page.click("#send");
    expect(await logged(page)).toEqual(["lib"]);
    await expect.poll(() => sendHeld).toBeDefined();
    sendHeld?.();
    await page.waitForFunction("window.logged.length > 5");
    await page.waitForTimeout(100);
    // the scripts also hear what was typed and chosen, before the button
    expect(await logged(page)).toEqual([
      "lib",
      "held",
      "input secret",
      "input de",
      "change secret",
      "change de",
      "sent secret",
    ]);
    expect(page.url()).toBe(`${base}/login`);
    await page.close();
  });

  it("clicks wait from the moment the page is there, before it's drawn", async (ctx) => {
    if (!browser) {
      ctx.skip(`no browser: ${skipped}`);
      return;
    }
    page = await browser.newPage();
    // told right after React put the page in, before the browser draws it
    await page.addInitScript(`new MutationObserver((_, me) => {
      if (!document.querySelector("#send")) return;
      me.disconnect();
      window.waiting = typeof window.ejs2reactReady;
    }).observe(document, { childList: true, subtree: true })`);
    await page.goto(`${base}/login`);
    await page.waitForSelector("h1");
    expect(await page.evaluate("window.waiting")).toBe("function");
    await page.close();
  });

  it("a form is posted for real, and its answer's scripts run", async (ctx) => {
    await open("/scripted", ctx.skip);
    await settled(page);
    await page.click("#save");
    await page.waitForSelector("text=scripted /save");
    await settled(page);
    expect(posts).toEqual(["/save"]);
    expect(await logged(page)).toEqual(ORDER);
    await page.close();
  });
});
