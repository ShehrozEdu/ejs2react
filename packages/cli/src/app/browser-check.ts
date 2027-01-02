// 3.10: the browser check. The converted server runs twice: once as the old
// app (EJS2REACT_MODE=original, its EJS pages) and once as the new one (the
// React build). A real browser visits the same paths on both, in the same
// order, and compares what a person would see: the page content (the DOM,
// through the same normalizer as `verify`), the title, the stylesheets, the
// URL after redirects, and a screenshot.
//
// The browser code is plain JS in strings: this package's TypeScript has no
// DOM types (it runs in Node), so what comes back is `unknown` and narrowed.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";
import {
  diffTrees,
  err,
  formatDiff,
  normalizeHtml,
  ok,
  type DomDiff,
  type NormNode,
  type Result,
} from "@ejs2react/core";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { isTypeScript } from "./typescript";

// ── comparing (pure) ─────────────────────────────────────────────────────────

/** One page as the browser shows it. */
export type PageSnapshot = {
  /** pathname + search after redirects. */
  url: string;
  title: string;
  /** Applied stylesheets in order: paths, or "<style> …" for inline ones. */
  stylesheets: string[];
  /** Attributes of <html> and <body>: "body class" → "app". */
  shell?: Record<string, string>;
  /** The page content: <body> of the old page, #root of the new one. */
  html: string;
};

export type CheckProblem =
  | { kind: "url"; expected: string; actual: string }
  | { kind: "title"; expected: string; actual: string }
  | {
      kind: "shell";
      name: string;
      expected: string | undefined;
      actual: string | undefined;
    }
  | { kind: "stylesheets"; expected: string[]; actual: string[] }
  | { kind: "dom"; diffs: DomDiff[] }
  | {
      kind: "pixels";
      different: number;
      total: number;
      /** The old page was drawn in quirks mode (no doctype), the new one not. */
      quirks?: boolean;
    }
  | { kind: "error"; message: string }
  /** Reached through an in-app link, the new page differs from its page load. */
  | { kind: "navigation"; url: string; loadUrl: string; diffs: DomDiff[] };

/**
 * Not compared as content: <title> and stylesheets are compared on their own
 * (React 19 moves them into <head>), and scripts are flagged at conversion
 * (LEGACY_SCRIPT).
 */
const NOT_CONTENT = new Set([
  // Next.js adds this to every page for screen readers (ADR-045)
  "next-route-announcer",
  "title",
  "meta",
  "link",
  "style",
  "base",
  "script",
  "noscript",
]);

export function contentTree(html: string): NormNode[] {
  return normalizeHtml(html, false, { dropTags: NOT_CONTENT }).filter(
    (n) => !isEmptyHidden(n),
  );
}

/**
 * An empty `<div hidden>` at the top: Next.js puts one on every page for its
 * metadata (ADR-045). It shows nothing and isn't the page's content.
 */
function isEmptyHidden(n: NormNode): boolean {
  return (
    n.type === "element" &&
    n.attrs.some(([name]) => name === "hidden") &&
    n.children.every((c) => c.type === "text" && c.value.trim() === "")
  );
}

/** Where a DOM difference is: "path attr name" or "path text". */
function diffKey(d: DomDiff): string | undefined {
  switch (d.kind) {
    case "attr":
      return `${d.path} attr ${d.name}`;
    case "text":
      return `${d.path} text`;
    case "missing":
    case "extra":
      return undefined;
    default: {
      const never: never = d;
      return never;
    }
  }
}

/**
 * What changes between two visitors' loads of the same old page: a CSRF
 * token, a nonce, the time. Those parts can't match the new app either, so they're
 * not compared. ("title" stands for the title.)
 */
export function volatileParts(
  first: PageSnapshot,
  second: PageSnapshot,
): Set<string> {
  const parts = new Set<string>();
  if (first.title !== second.title) parts.add("title");
  for (const { name } of shellDiffs(first, second)) parts.add(name);
  for (const d of diffTrees(
    contentTree(first.html),
    contentTree(second.html),
  )) {
    const key = diffKey(d);
    if (key !== undefined) parts.add(key);
  }
  return parts;
}

/**
 * <html> and <body> attributes that differ. One only the new page has counts
 * on <body>; on <html> it doesn't (index.html has a `lang` for every page).
 */
function shellDiffs(
  original: PageSnapshot,
  react: PageSnapshot,
): Extract<CheckProblem, { kind: "shell" }>[] {
  const a = original.shell ?? {};
  const b = react.shell ?? {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((name) => name in a || name.startsWith("body "))
    .filter((name) => a[name] !== b[name])
    .map((name) => ({
      kind: "shell",
      name,
      expected: a[name],
      actual: b[name],
    }));
}

/** Everything that differs between the old page and the new one. */
export function compareSnapshots(
  original: PageSnapshot,
  react: PageSnapshot,
  volatile: ReadonlySet<string> = new Set(),
): CheckProblem[] {
  const problems: CheckProblem[] = [];
  if (original.url !== react.url)
    problems.push({ kind: "url", expected: original.url, actual: react.url });
  if (!volatile.has("title") && original.title.trim() !== react.title.trim())
    problems.push({
      kind: "title",
      expected: original.title,
      actual: react.title,
    });
  if (original.stylesheets.join("\n") !== react.stylesheets.join("\n"))
    problems.push({
      kind: "stylesheets",
      expected: original.stylesheets,
      actual: react.stylesheets,
    });
  problems.push(
    ...shellDiffs(original, react).filter((p) => !volatile.has(p.name)),
  );
  const diffs = diffTrees(
    contentTree(original.html),
    contentTree(react.html),
  ).filter((d) => {
    const key = diffKey(d);
    return key === undefined || !volatile.has(key);
  });
  if (diffs.length > 0) problems.push({ kind: "dom", diffs });
  return problems;
}

/**
 * The new app reached through an in-app link vs. the same page loaded
 * directly. They must match: React reuses elements between pages, and an
 * <input> it reuses keeps what it showed before (defaultChecked/defaultValue
 * only apply to new inputs).
 */
export function compareNavigation(
  viaLink: PageSnapshot,
  load: PageSnapshot,
  volatile: ReadonlySet<string> = new Set(),
): CheckProblem[] {
  const diffs = diffTrees(
    contentTree(load.html),
    contentTree(viaLink.html),
  ).filter((d) => {
    const key = diffKey(d);
    return key === undefined || !volatile.has(key);
  });
  return diffs.length > 0 || viaLink.url !== load.url
    ? [{ kind: "navigation", url: viaLink.url, loadUrl: load.url, diffs }]
    : [];
}

/**
 * Pixels that may differ before a page counts as different. The same browser
 * draws the same DOM identically, and each pixel already needs a clear color
 * change to count (PIXEL_DIFF_JS), so this stays tiny: "Save" vs "Submit" on
 * one button must be caught.
 */
export const PIXEL_TOLERANCE = 0;

/** Why a page with no doctype can't look the same in a React app. */
const QUIRKS =
  ". The old page has no <!DOCTYPE html>, so the browser draws it in quirks mode (other margins and sizes); the React app is in standards mode. Adding <!DOCTYPE html> to the template makes the old page draw like the new one.";

export function formatProblem(p: CheckProblem): string[] {
  switch (p.kind) {
    case "url":
      return [`ends at ${p.actual}, the old page at ${p.expected}`];
    case "title":
      return [`title "${p.actual}", was "${p.expected}"`];
    case "shell":
      return [
        `<${p.name.split(" ")[0] ?? ""}> attribute ${p.name.split(" ")[1] ?? ""}: ${p.actual === undefined ? "missing" : JSON.stringify(p.actual)}, was ${p.expected === undefined ? "not there" : JSON.stringify(p.expected)}`,
      ];
    case "stylesheets":
      return [
        `stylesheets [${p.actual.join(", ")}], were [${p.expected.join(", ")}]`,
      ];
    case "dom":
      return p.diffs.map(formatDiff);
    case "pixels":
      return [
        `screenshot: ${p.different} pixels differ (${((p.different / p.total) * 100).toFixed(2)}%)${p.quirks ? QUIRKS : ""}`,
      ];
    case "error":
      return [p.message];
    case "navigation":
      return [
        ...(p.url !== p.loadUrl
          ? [
              `after an in-app link: ends at ${p.url}, a page load at ${p.loadUrl}`,
            ]
          : []),
        ...p.diffs.map((d) => `after an in-app link: ${formatDiff(d)}`),
      ];
    default:
      return assertNever(p);
  }
}

function assertNever(x: never): never {
  throw new Error(`Unexpected: ${JSON.stringify(x)}`);
}

// ── servers ──────────────────────────────────────────────────────────────────

export type RunningServer = {
  url: string;
  /** Everything the server printed (for error messages). */
  output: () => string;
  stop: () => Promise<void>;
};

export type ServerMode = "original" | "react";

/** Start the converted server on a free port and wait until it answers. */
export async function startServer(o: {
  cwd: string;
  entry: string;
  mode: ServerMode;
  /** runtime/check/listen.cjs: makes the app listen on our port. */
  hook: string;
  timeoutMs?: number;
}): Promise<Result<RunningServer, string>> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env, EJS2REACT_PORT: `${port}` };
  if (o.mode === "original") env.EJS2REACT_MODE = "original";
  else delete env.EJS2REACT_MODE;
  const child = spawn(
    process.execPath,
    [
      "--require",
      o.hook,
      ...(isTypeScript(o.entry) ? ["--import", "tsx"] : []),
      o.entry,
    ],
    {
      cwd: o.cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const exited = once(child, "exit");

  const server: RunningServer = {
    url: `http://localhost:${port}`,
    output: () => output,
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await exited;
      }
    },
  };

  const deadline = Date.now() + (o.timeoutMs ?? 20_000);
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      return err(
        `The ${o.mode === "original" ? "old" : "new"} app stopped (exit code ${child.exitCode}):\n${output.trim()}`,
      );
    try {
      await fetch(server.url, { redirect: "manual" });
      return ok(server);
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  await server.stop();
  return err(
    `The ${o.mode === "original" ? "old" : "new"} app didn't answer on port ${port} within ${Math.round((o.timeoutMs ?? 20_000) / 1000)}s. It printed:\n${output.trim()}`,
  );
}

/**
 * A Next.js front end (ADR-045): `next start` in its folder, asking `api`
 * (the new Express server) for page data. Waits until it answers.
 */
export async function startNext(o: {
  cwd: string;
  api: string;
  timeoutMs?: number;
}): Promise<Result<RunningServer, string>> {
  const port = await freePort();
  let bin: string;
  try {
    bin = createRequire(join(o.cwd, "package.json")).resolve(
      "next/dist/bin/next",
    );
  } catch {
    return err(`Next.js isn't installed in ${o.cwd}: run the install first.`);
  }
  const child = spawn(process.execPath, [bin, "start", "-p", `${port}`], {
    cwd: o.cwd,
    env: { ...process.env, EJS2REACT_API: o.api },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const exited = once(child, "exit");
  const server: RunningServer = {
    url: `http://localhost:${port}`,
    output: () => output,
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await exited;
      }
    },
  };
  const deadline = Date.now() + (o.timeoutMs ?? 60_000);
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      return err(
        `Next.js stopped (exit code ${child.exitCode}):\n${output.trim()}`,
      );
    try {
      await fetch(server.url, { redirect: "manual" });
      return ok(server);
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  await server.stop();
  return err(
    `Next.js didn't answer on port ${port}. It printed:\n${output.trim()}`,
  );
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, () => {
      const address = s.address();
      const port = typeof address === "object" && address ? address.port : 0;
      s.close(() => {
        resolve(port);
      });
    });
  });
}

// ── the browser ──────────────────────────────────────────────────────────────

/** An installed Chrome or Edge first (no download), then Playwright's own. */
export async function launchBrowser(): Promise<
  Result<{ browser: Browser; name: string }, string>
> {
  const { chromium } = await import("playwright-core");
  const channels = [
    ["chrome", "Chrome"],
    ["msedge", "Edge"],
    [undefined, "Chromium"],
  ] as const;
  for (const [channel, name] of channels) {
    try {
      const browser = await chromium.launch(
        channel === undefined ? {} : { channel },
      );
      return ok({ browser, name });
    } catch {
      // not installed: try the next one
    }
  }
  return err(
    "No browser found for the check. Install Google Chrome or Microsoft Edge, or run: npx playwright install chromium",
  );
}

export type PageCheck = {
  path: string;
  problems: CheckProblem[];
  /** PNGs of both sides, kept when the page differs. */
  screenshots?: { original: Buffer; react: Buffer };
  /** The new app served this page as EJS: not converted yet (ADR-039). */
  ejs?: boolean;
};

export type CheckPagesOptions = {
  /** Base URLs of the two servers. */
  original: string;
  react: string;
  /** Where to start; links found on the old pages are followed too. */
  paths: readonly string[];
  maxPages: number;
};

const VIEWPORT = { width: 1280, height: 800 };

/**
 * Visit every path on both apps. Each side keeps one browser context, so
 * cookies carry from page to page like for a person clicking through; both
 * visit the same paths in the same order.
 */
export async function checkPages(
  browser: Browser,
  o: CheckPagesOptions,
  onPage: (check: PageCheck) => void = () => undefined,
): Promise<PageCheck[]> {
  const contexts: BrowserContext[] = [];
  const open = async () => {
    const context = await browser.newContext({ viewport: VIEWPORT });
    contexts.push(context);
    return context.newPage();
  };
  try {
    // navPage: the new app again, but going from page to page in-app
    // otherPage: the old app for another visitor (its own cookies)
    const [oldPage, otherPage, newPage, navPage, diffPage] = await Promise.all([
      open(),
      open(),
      open(),
      open(),
      open(),
    ]);
    // Errors each side logs. React reports a crashed render with
    // console.error, not as an uncaught error, so both are collected; the
    // new side's errors that the old side doesn't have are problems.
    const oldErrors: string[] = [];
    const newErrors: string[] = [];
    const listen = (page: Page, into: string[]) => {
      page.on("pageerror", (e) => into.push(e.message));
      page.on("console", (m) => {
        // a browser asks for the icon when it likes: not the page's error
        if (m.type() === "error" && !/\/favicon\.ico$/.test(m.location().url))
          into.push(m.text());
      });
    };
    listen(oldPage, oldErrors);
    listen(newPage, newErrors);
    listen(navPage, newErrors);

    const queue = [...new Set(o.paths)].slice(0, o.maxPages);
    const seen = new Set(queue);
    const checks: PageCheck[] = [];
    for (let i = 0; i < queue.length; i++) {
      const path = queue[i] ?? "/";
      oldErrors.length = 0;
      newErrors.length = 0;
      let check: PageCheck;
      try {
        const before = await snapshot(oldPage, o.original + path, "body");
        for (const link of before.links) {
          if (queue.length >= o.maxPages) break;
          const next = pagePath(link, o.original);
          if (next !== undefined && !seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
        // the old page for another visitor, who saw the same pages: what
        // differs between those two (a session's CSRF token) isn't compared
        const again = await snapshot(otherPage, o.original + path, "body");
        const volatile = volatileParts(before.page, again.page);
        // the new app from the previous page, through its own link handling
        let viaLink: PageSnapshot | undefined;
        if (i === 0) await load(navPage, o.react + path, "#root");
        else viaLink = await followLink(navPage, path);
        const after = await snapshot(newPage, o.react + path, "#root");
        const known = new Set(oldErrors);
        const problems: CheckProblem[] = [
          ...[...new Set(newErrors)]
            .filter((m) => !known.has(m))
            .map((m): CheckProblem => ({
              kind: "error",
              message: `browser error: ${firstLines(m, 3, 300)}`,
            })),
          ...compareSnapshots(before.page, after.page, volatile),
          ...(viaLink ? compareNavigation(viaLink, after.page, volatile) : []),
        ];
        const pixels = await pixelDiff(
          diffPage,
          before.screenshot,
          after.screenshot,
        );
        // a page that draws differently by itself (a clock) may differ by
        // as many pixels as it does from itself
        const self = await pixelDiff(
          diffPage,
          before.screenshot,
          again.screenshot,
        );
        if (pixels.different > Math.max(PIXEL_TOLERANCE, self.different))
          problems.push({
            kind: "pixels",
            ...pixels,
            ...(before.quirks && !after.quirks ? { quirks: true } : {}),
          });
        check = {
          path,
          problems,
          ...(after.ejs ? { ejs: true } : {}),
          ...(problems.length > 0
            ? {
                screenshots: {
                  original: before.screenshot,
                  react: after.screenshot,
                },
              }
            : {}),
        };
      } catch (e: unknown) {
        const same = isDownload(e)
          ? await sameFile(oldPage, newPage, o, path)
          : undefined;
        check = {
          path,
          ...(same ? { ejs: true } : {}),
          problems: same
            ? []
            : [
                {
                  kind: "error",
                  message: e instanceof Error ? e.message : String(e),
                },
              ],
        };
      }
      checks.push(check);
      onPage(check);
    }
    return checks;
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
}

/** The path answers with a file to save, not a page (a CSV export). */
function isDownload(e: unknown): boolean {
  return e instanceof Error && e.message.includes("Download is starting");
}

/** Do both apps send the same file? (Asked with each side's cookies.) */
async function sameFile(
  oldPage: Page,
  newPage: Page,
  o: CheckPagesOptions,
  path: string,
): Promise<boolean> {
  const [a, b] = await Promise.all([
    oldPage.request.get(o.original + path),
    newPage.request.get(o.react + path),
  ]);
  return (
    a.status() === b.status() &&
    a.headers()["content-type"] === b.headers()["content-type"] &&
    (await a.body()).equals(await b.body())
  );
}

function firstLines(text: string, lines: number, chars: number): string {
  const short = text.split("\n").slice(0, lines).join(" | ");
  return short.length > chars ? `${short.slice(0, chars)}…` : short;
}

/** Same-origin page links as "/path?query"; files and other sites: undefined. */
export function pagePath(href: string, base: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return undefined;
  }
  if (url.origin !== new URL(base).origin) return undefined;
  if (/\.[a-z0-9]{1,8}$/i.test(url.pathname)) return undefined;
  return url.pathname + url.search;
}

// Runs in the page. `selector` picks the content root.
// What's shown, not how it was set: React sets `selected`/`checked` as DOM
// properties, EJS as attributes. Copy the live state into the attributes
// (on both sides) before reading the HTML; nothing visible changes.
// The same for focus: React doesn't write `autofocus`, it calls .focus() on
// mount. So `autofocus` isn't compared; which element has focus is.
// In the new app, a page that's still EJS (ADR-039) has no #root: its body is
// the content, as on the old page.
const SNAPSHOT_JS = `(selector) => {
  const root = document.querySelector(selector) || (selector === "#root" ? document.body : null);
  if (root) {
    for (const o of root.querySelectorAll("option")) o.toggleAttribute("selected", o.selected);
    for (const i of root.querySelectorAll("input[type=checkbox], input[type=radio]"))
      i.toggleAttribute("checked", i.checked);
    // React sets each style property, so the browser writes the attribute its
    // way (#fff as rgb(255, 255, 255)): have it write both sides'
    for (const e of root.querySelectorAll("[style]")) {
      const css = e.style.cssText;
      if (css) e.setAttribute("style", css); else e.removeAttribute("style");
    }
    for (const e of root.querySelectorAll("[autofocus]")) e.removeAttribute("autofocus");
    const focused = document.activeElement;
    if (focused && focused !== document.body && root.contains(focused))
      focused.setAttribute("data-ejs2react-focused", "");
  }
  const stylesheets = [...document.styleSheets].map((s) => {
    if (s.href) { const u = new URL(s.href); return u.pathname + u.search; }
    const text = (s.ownerNode && s.ownerNode.textContent) || "";
    return "<style> " + text.replace(/\\s+/g, " ").trim().slice(0, 60);
  });
  const shell = {};
  for (const e of [document.documentElement, document.body])
    for (const a of e.attributes)
      shell[e.localName + " " + a.name] =
        a.name === "class" ? a.value.trim().split(/\\s+/).join(" ")
        : a.name === "style" ? e.style.cssText
        : a.value;
  return {
    shell,
    url: location.pathname + location.search,
    title: document.title,
    stylesheets,
    html: root ? root.innerHTML : "",
    links: [...document.querySelectorAll("a[href]")].map((a) => a.href),
  };
}`;

/** Load `url` fully and wait until its content is there. */
async function load(
  page: Page,
  url: string,
  selector: "body" | "#root",
): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  if (selector === "#root") {
    // the React app renders after it fetched /api: wait for content (an empty
    // page simply times out and is compared as empty)
    await page
      // (a page that's still EJS has no #root: it's there as soon as it loads)
      .waitForFunction(
        "!document.getElementById('root') || document.getElementById('root').childNodes.length > 0",
        undefined,
        { timeout: 10_000 },
      )
      .catch(() => undefined);
  }
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => undefined);
}

async function read(
  page: Page,
  selector: "body" | "#root",
): Promise<PageSnapshot & { links: string[] }> {
  await page.evaluate("document.fonts.ready.then(() => true)");
  const raw: unknown = await page.evaluate(
    `(${SNAPSHOT_JS})(${JSON.stringify(selector)})`,
  );
  if (!isSnapshot(raw))
    throw new Error(
      `Couldn't read the page at ${page.url()} from the browser.`,
    );
  return raw;
}

async function snapshot(
  page: Page,
  url: string,
  selector: "body" | "#root",
): Promise<{
  page: PageSnapshot;
  links: string[];
  screenshot: Buffer;
  /** Drawn in quirks mode: the page has no doctype. */
  quirks: boolean;
  /** No React app on it: the new app sent this page as EJS. */
  ejs: boolean;
}> {
  await load(page, url, selector);
  const { links, ...rest } = await read(page, selector);
  const quirks = (await page.evaluate("document.compatMode")) === "BackCompat";
  // not rendered by React: no #root and not a Next.js page, or HTML the app
  // shows as it came (a view that isn't converted, a response that isn't one)
  const ejs =
    (await page.evaluate(
      "(!document.getElementById('root') && !self.__next_f) || !!document.querySelector('[data-ejs2react-served]')",
    )) === true;
  // React renders `Email: {email}` as two text nodes, and Chrome can place a
  // few glyphs a sub-pixel apart across that split: invisible, but not the
  // same pixels. Merge neighboring text nodes on both sides before the
  // screenshot (the DOM was already read; the next visit reloads the page).
  // React still holds those nodes, so this page is never navigated in-app.
  // Server-rendered React (Next.js) puts an empty comment between the two
  // texts: remove empty comments first, or normalize() can't merge them.
  await page.evaluate(`(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    const empty = [];
    for (let c = walker.nextNode(); c; c = walker.nextNode())
      if (c.data.trim() === "") empty.push(c);
    for (const c of empty) c.remove();
    document.body.normalize();
  })()`);
  const screenshot = await page.screenshot({ fullPage: true });
  return { page: rest, links, screenshot, quirks, ejs };
}

/**
 * Go to `path` in the new app the way a click on a link does: a link is
 * added outside #root and clicked, and the runtime's own link handling
 * (react-router) takes it. Then wait until its /api requests are done.
 */
async function followLink(page: Page, path: string): Promise<PageSnapshot> {
  let inFlight = 0;
  let last = Date.now();
  const started = () => {
    inFlight++;
    last = Date.now();
  };
  const ended = () => {
    inFlight = Math.max(0, inFlight - 1);
    last = Date.now();
  };
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  try {
    await page.evaluate(
      `((path) => {
        const a = document.createElement("a");
        a.href = path;
        document.body.append(a);
        a.click();
        a.remove();
      })(${JSON.stringify(path)})`,
    );
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && (inFlight > 0 || Date.now() - last < 300))
      await new Promise((r) => setTimeout(r, 50));
  } finally {
    page.off("request", started);
    page.off("requestfinished", ended);
    page.off("requestfailed", ended);
  }
  // let React commit what the last answer rendered
  await page.evaluate(
    "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
  );
  const { url, title, stylesheets, shell, html } = await read(page, "#root");
  return { url, title, stylesheets, html, ...(shell ? { shell } : {}) };
}

function isSnapshot(v: unknown): v is PageSnapshot & { links: string[] } {
  if (typeof v !== "object" || v === null) return false;
  const strings = (x: unknown) =>
    Array.isArray(x) && x.every((s) => typeof s === "string");
  return (
    "url" in v &&
    typeof v.url === "string" &&
    "title" in v &&
    typeof v.title === "string" &&
    "html" in v &&
    typeof v.html === "string" &&
    "stylesheets" in v &&
    strings(v.stylesheets) &&
    "links" in v &&
    strings(v.links)
  );
}

// Runs in a blank page: draws both PNGs on canvases and counts the pixels
// that differ clearly (anything outside the smaller image counts too).
const PIXEL_DIFF_JS = `async ([a, b]) => {
  const load = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("screenshot didn't load"));
    img.src = "data:image/png;base64," + src;
  });
  const [x, y] = await Promise.all([load(a), load(b)]);
  const width = Math.max(x.width, y.width), height = Math.max(x.height, y.height);
  const pixels = (img) => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext("2d");
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, width, height).data;
  };
  const p = pixels(x), q = pixels(y);
  let different = 0;
  for (let i = 0; i < p.length; i += 4) {
    if (Math.abs(p[i] - q[i]) > 24 || Math.abs(p[i + 1] - q[i + 1]) > 24 ||
        Math.abs(p[i + 2] - q[i + 2]) > 24 || Math.abs(p[i + 3] - q[i + 3]) > 24)
      different++;
  }
  return { different, total: width * height };
}`;

async function pixelDiff(
  page: Page,
  a: Buffer,
  b: Buffer,
): Promise<{ different: number; total: number }> {
  if (a.equals(b)) return { different: 0, total: 1 }; // byte-identical PNGs
  const raw: unknown = await page.evaluate(
    `(${PIXEL_DIFF_JS})(${JSON.stringify([a.toString("base64"), b.toString("base64")])})`,
  );
  if (
    typeof raw === "object" &&
    raw !== null &&
    "different" in raw &&
    typeof raw.different === "number" &&
    "total" in raw &&
    typeof raw.total === "number" &&
    raw.total > 0
  )
    return { different: raw.different, total: raw.total };
  throw new Error("Couldn't compare the screenshots.");
}
