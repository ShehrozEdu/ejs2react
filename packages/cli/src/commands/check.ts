// `ejs2react check [dir]`: on a folder `convert` wrote, install, type-check
// and build it (3.9), then run the old and the new app side by side and
// compare every page in a real browser (3.10).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { buildApp, buildSteps } from "../app/build";
import {
  checkPages,
  formatProblem,
  launchBrowser,
  startNext,
  startServer,
  type PageCheck,
  type RunningServer,
} from "../app/browser-check";
import type { CheckConfig } from "../app/generate";
import { PACKAGE_MANAGERS } from "../app/package-manager";
import { esc } from "../app/report";
import { runtimeDir } from "../app/runtime";
import type { Io } from "./file";

export type CheckOptions = {
  /** Run npm install / typecheck / build first. */
  build: boolean;
  maxPages: number;
};

/** Where the check writes its report and screenshots (inside the app). */
export const CHECK_DIR = "ejs2react-check";

export async function runCheck(
  dir: string | undefined,
  options: CheckOptions,
  io: Io,
): Promise<number> {
  const root = resolve(io.cwd, dir ?? ".");
  const config = readConfig(join(root, "ejs2react.json"));
  if (!config) {
    io.print(
      `✘ No ejs2react.json in ${dir ?? "."}: run check on a folder that \`ejs2react convert\` wrote.`,
    );
    return 2;
  }

  // 1. Build (3.9)
  if (options.build) {
    const results = await buildApp(
      root,
      buildSteps(root, config.packageManager),
      (r) => {
        io.print(
          `${r.ok ? "✔" : "✘"} ${r.command} (${(r.ms / 1000).toFixed(1)}s)`,
        );
        if (!r.ok) io.print(lastLines(r.output, 30));
      },
    );
    if (results.some((r) => !r.ok)) return 1;
  }
  const next = config.web?.kind === "next";
  if (
    !existsSync(
      join(root, next ? "apps/web/.next/BUILD_ID" : "apps/web/dist/index.html"),
    )
  ) {
    io.print(
      "✘ apps/web isn't built yet. Run check without --no-build, or npm run build.",
    );
    return 1;
  }

  // 2. Browser + both apps
  const launched = await launchBrowser();
  if (!launched.ok) {
    io.print(`✘ ${launched.error}`);
    return 2;
  }
  const { browser, name: browserName } = launched.value;
  const servers: RunningServer[] = [];
  try {
    const cwd = join(root, config.server.dir);
    const hook = join(runtimeDir(), "check", "listen.cjs");
    const started = await Promise.all(
      (["original", "react"] as const).map((mode) =>
        startServer({ cwd, entry: config.server.entry, mode, hook }),
      ),
    );
    for (const s of started) if (s.ok) servers.push(s.value);
    const [original, server] = started;
    if (!original?.ok || !server?.ok) {
      for (const s of started) if (!s.ok) io.print(`✘ ${s.error}`);
      return 1;
    }
    // Next.js (ADR-045): the pages come from `next start`, which asks the
    // new Express server for their data
    let react = server;
    if (next) {
      const front = await startNext({
        cwd: join(root, "apps/web"),
        api: server.value.url,
      });
      if (!front.ok) {
        io.print(`✘ ${front.error}`);
        return 1;
      }
      servers.push(front.value);
      react = front;
    }

    // 3. Visit and compare
    io.print("");
    io.print(
      `Comparing pages in ${browserName} ${browser.version()} (old app: original, new app: ${next ? "Next.js" : "React build"}):`,
    );
    const checks = await checkPages(
      browser,
      {
        original: original.value.url,
        react: react.value.url,
        paths: config.paths,
        maxPages: options.maxPages,
      },
      (c) => {
        io.print(
          `  ${c.problems.length === 0 ? "✔" : "✘"} ${c.path}${c.ejs ? " (served as before)" : ""}`,
        );
        for (const line of c.problems.flatMap(formatProblem).slice(0, 5))
          io.print(`      ${line}`);
      },
    );

    // 4. Report
    const out = join(root, CHECK_DIR);
    writeReport(out, checks);
    const bad = checks.filter((c) => c.problems.length > 0).length;
    const ejs = checks.filter((c) => c.ejs).length;
    io.print("");
    io.print(
      bad === 0
        ? `✔ Browser check: all ${checks.length} pages look the same in the old and the new app.`
        : `✘ Browser check: ${bad} of ${checks.length} pages differ. Screenshots in ${relative(io.cwd, join(out, "index.html"))}`,
    );
    if (ejs > 0)
      io.print(
        `  ${ejs} of them ${ejs === 1 ? "is" : "are"} served as before, not by React: a view that isn't converted yet, or a response that isn't a page (a 404, res.send).`,
      );
    return bad === 0 ? 0 : 1;
  } finally {
    await Promise.all(servers.map((s) => s.stop()));
    await browser.close();
  }
}

function readConfig(file: string): CheckConfig | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof raw !== "object" || raw === null) return undefined;
    if (!("server" in raw) || !("paths" in raw)) return undefined;
    const { server, paths } = raw;
    const web =
      "web" in raw &&
      typeof raw.web === "object" &&
      raw.web !== null &&
      "kind" in raw.web &&
      raw.web.kind === "next" &&
      "port" in raw.web &&
      typeof raw.web.port === "number"
        ? { kind: "next" as const, port: raw.web.port }
        : undefined;
    const pm =
      "packageManager" in raw
        ? PACKAGE_MANAGERS.find((m) => m === raw.packageManager)
        : undefined;
    if (
      typeof server === "object" &&
      server !== null &&
      "dir" in server &&
      typeof server.dir === "string" &&
      "entry" in server &&
      typeof server.entry === "string" &&
      Array.isArray(paths) &&
      paths.every((p) => typeof p === "string")
    )
      return {
        server: { dir: server.dir, entry: server.entry },
        paths,
        ...(pm ? { packageManager: pm } : {}),
        ...(web ? { web } : {}),
      };
    return undefined;
  } catch {
    return undefined;
  }
}

function lastLines(text: string, n: number): string {
  return text.trimEnd().split(/\r?\n/).slice(-n).join("\n");
}

/** ejs2react-check/index.html, plus both screenshots of every page that differs. */
function writeReport(out: string, checks: readonly PageCheck[]): void {
  mkdirSync(out, { recursive: true });
  const rows = checks.map((c, i) => {
    const name = String(i + 1).padStart(2, "0");
    if (c.screenshots) {
      writeFileSync(join(out, `${name}-old.png`), c.screenshots.original);
      writeFileSync(join(out, `${name}-new.png`), c.screenshots.react);
    }
    const problems = c.problems
      .flatMap(formatProblem)
      .map((l) => `<li>${esc(l)}</li>`)
      .join("");
    return `<section>
<h2><span class="${c.problems.length ? "bad" : "ok"}">${c.problems.length ? "✘" : "✔"}</span> <code>${esc(c.path)}</code></h2>
${problems ? `<ul>${problems}</ul>` : ""}
${c.screenshots ? `<div class="shots"><figure><img src="${name}-old.png" alt="old"><figcaption>old (EJS)</figcaption></figure><figure><img src="${name}-new.png" alt="new"><figcaption>new (React)</figcaption></figure></div>` : ""}
</section>`;
  });
  writeFileSync(
    join(out, "index.html"),
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Browser check</title>
<style>
:root { --bg:#fff; --text:#1d1d1f; --border:#e2e2de; --ok:#1f8a4c; --bad:#c2362f; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg:#151517; --text:#ececef; --border:#2e2e33; --ok:#4cc287; --bad:#ff7a70; } }
body { margin: 0 auto; max-width: 1200px; padding: 24px 16px; background: var(--bg); color: var(--text); font: 15px/1.55 system-ui, sans-serif; }
h2 { font-size: 16px; } code { font: 13px ui-monospace, Consolas, monospace; }
.ok { color: var(--ok); } .bad { color: var(--bad); }
.shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
figure { margin: 0; } img { max-width: 100%; border: 1px solid var(--border); }
</style>
</head>
<body>
<h1>Browser check</h1>
<p>Each page was opened in the old app (EJS) and the new one (React build), and compared: content, title, stylesheets, the URL after redirects, and a screenshot.</p>
${rows.join("\n")}
</body>
</html>
`,
  );
}
