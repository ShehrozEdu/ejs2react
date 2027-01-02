// MIGRATION_REPORT.html: one self-contained page that says what was
// converted, what was proven, what was moved untouched, and what needs a human.

import { serverFunctions } from "./answers";
import {
  formatDiff,
  type Issue,
  type Missed,
  type VerifyReport,
} from "@ejs2react/core";
import { resolveView, type AppScan, type ScannedRoute } from "./scan";
import type { DetectedLibrary } from "./libraries";
import { COMMANDS, type PackageManager } from "./package-manager";
import type { PageResult } from "./views";

export type ReportInput = {
  name: string;
  scan: AppScan;
  pages: readonly PageResult[];
  pageFiles: ReadonlyMap<string, string>;
  /** Pages that stay EJS although they converted: template → the draft. */
  drafts?: ReadonlyMap<string, string>;
  addedDependencies: readonly string[];
  removedDependencies: readonly string[];
  envNames: readonly string[];
  exists: (path: string) => boolean;
  verified: boolean;
  /** Page template → its task for the person's AI tool (`convert --handoff`). */
  tasks?: ReadonlyMap<string, string>;
  /** Front-end libraries the templates load (ADR-041). */
  libraries?: readonly DetectedLibrary[];
  /** The app's package manager (ADR-043); default npm. */
  packageManager?: PackageManager;
  /** A Next.js front end instead of Vite (ADR-045). */
  nextjs?: boolean;
};

/** A page's verdict, shared by the report and the CLI summary. */
export type PageVerdict =
  | "verified"
  | "different"
  | "unverified"
  | "failed"
  /** Converted, but it can't run in the React app yet (helpers, types). */
  | "kept";

export function pageVerdict(page: PageResult): PageVerdict {
  switch (page.status) {
    case "failed":
      return "failed";
    case "ai":
      return page.ai.report.verified ? "verified" : "different";
    case "converted": {
      const report = page.result.report;
      if (page.keep && page.keep.why !== "different") return "kept";
      if (!report) return "unverified";
      return report.verified ? "verified" : "different";
    }
    default: {
      const never: never = page;
      return never;
    }
  }
}

export function renderReport(input: ReportInput): string {
  const { scan } = input;
  const byTemplate = new Map(input.pages.map((p) => [p.template, p]));
  const counts = {
    verified: 0,
    different: 0,
    unverified: 0,
    failed: 0,
    kept: 0,
  };
  for (const p of input.pages) counts[pageVerdict(p)]++;
  const warnings = input.pages.flatMap((p) =>
    p.status === "converted" ? p.result.warnings : [],
  );

  const routeRow = (r: ScannedRoute): string => {
    const views = r.views.map((v) => {
      const file = resolveView(v, scan, input.exists);
      const page = file ? byTemplate.get(file) : undefined;
      const verdict = page ? pageVerdict(page) : "failed";
      return `<code>${esc(v)}</code> ${badge(verdict)}`;
    });
    const what = [
      ...views,
      r.dynamicView ? `<span class="warn">view chosen at runtime</span>` : "",
      r.redirects ? "redirects" : "",
      r.views.length === 0 && !r.redirects && !r.dynamicView
        ? `<span class="muted">no page (middleware or another response)</span>`
        : "",
    ].filter(Boolean);
    return `<tr><td><code>${r.method.toUpperCase()}</code></td><td><code>${esc(r.path ?? "(computed at runtime)")}</code></td><td>${what.join("<br>")}</td><td class="muted">${esc(r.file)}:${r.line}</td></tr>`;
  };

  const pageSection = (p: PageResult): string => {
    const verdict = pageVerdict(p);
    const taskFile = input.tasks?.get(p.template);
    const task = taskFile
      ? `<p class="warn">✎ A task for your AI tool: <a href="${esc(taskFile)}"><code>${esc(taskFile)}</code></a>. Its last step, <code>ejs2react verify --app</code>, proves the answer.</p>`
      : "";
    const head = `<h3><code>${esc(p.template)}</code> ${badge(verdict)}</h3>${task}`;
    const out = input.pageFiles.get(p.template) ?? "";
    if (p.status === "failed")
      return `${head}<p class="bad">Not converted: ${issueLine(p.issue)}</p><p>It stays an EJS page: the new app's server renders it as before, and links to it load it like any page, so the app works while you move to React one page at a time. Convert it${taskFile ? " with the task above" : " by hand, with a task from <code>convert --handoff</code>, or with <code>convert --ai</code>"}.</p>`;
    if (p.status === "ai") {
      const a = p.ai;
      return `${head}
<p class="warn">✎ ejs2react ${a.before === "failed" ? "couldn't convert this page" : "converted this page, but it rendered differently"}. The AI fixer (<code>${esc(a.model)}</code>) wrote <code>${esc(out)}</code> on try ${a.tries}, and it's proven like the others${a.dataFromAi ? ", <strong>with test data the AI wrote too</strong>: read it below, the proof only covers what it runs. The server sends this page only the fields that data has" : ""}. Review it as you would a colleague's code.</p>
<ul>${resultItems(a.report).join("")}</ul>
${
  a.dataFromAi
    ? `<details><summary>The AI's test data</summary><pre><code>${esc(
        JSON.stringify(
          a.datasets.map((d) => d.data),
          null,
          2,
        ),
      )}</code></pre></details>`
    : ""
}`;
    }
    const r = p.result;
    const functions = serverFunctions(p.template, r.props, scan.helpers);
    const names = (stuck: boolean) =>
      functions
        .filter((f) => (f.problem !== undefined) === stuck)
        .map((f) => `<code>${esc(f.path)}</code>`)
        .join(", ");
    const answered = p.keep ? "" : names(false);
    const draft = input.drafts?.get(p.template) ?? "";
    return `${head}
${p.keep ? `<p class="bad">It stays an EJS page: ${esc(p.keep.detail)}. The server renders it as before, so the app works. What ejs2react made of it is in <code>${esc(draft)}</code>, outside the app.</p>` : ""}
<p>→ <code>${esc(p.keep ? draft : out)}</code>${r.files.length > 1 ? ` with ${r.files.length - 1} partial component(s)` : ""}</p>
<ul>${(r.report ? resultItems(r.report) : []).join("")}</ul>
${p.keep ? "" : unprovenItems(r.unproven)}
${names(true) ? `<p class="warn">Functions the template calls that only exist on the server: ${names(true)}. The page stays EJS until they can be imported in the browser.</p>` : ""}
${answered ? `<p>Functions that stay on the server: ${answered}. For each request the server sends the page the answers it needs (<code>answers</code> in <code>views.json</code>), never the function.</p>` : ""}
${r.warnings.length ? `<details><summary>${r.warnings.length} warning(s)</summary><ul>${r.warnings.map((w) => `<li>${issueLine(w)}</li>`).join("")}</ul></details>` : ""}`;
  };

  const serverChanges = [
    `<li><code>${esc(scan.entry)}</code>: one line after the app is created, <code>require("./ejs2react/server.cjs")(${esc(scan.app)})</code>. It answers the converted pages' requests under <code>/api</code> with each page's data and serves the React build.</li>`,
    ...scan.externalExpress.map(
      (e) =>
        `<li><code>${esc(e.file)}</code>: an <code>express</code> import that pointed outside the project now says <code>"express"</code>.</li>`,
    ),
    input.addedDependencies.length
      ? `<li>Added to <code>apps/server/package.json</code> because the code uses them: ${input.addedDependencies.map((d) => `<code>${esc(d)}</code>`).join(", ")}. <strong>Pin their versions.</strong></li>`
      : "",
    input.removedDependencies.length
      ? `<li>Taken out of <code>apps/server/package.json</code>: ${input.removedDependencies.map((d) => `<code>${esc(d)}</code>`).join(", ")}. Your code doesn't use it, and the app's own scripts would run that copy instead of the one on your computer.</li>`
      : "",
    ...scan.helpers.map((h) =>
      h.package !== undefined
        ? `<li><code>${esc(h.name)}</code> (<code>${esc(h.file)}:${h.line}</code>, in <code>app.locals</code>) is the npm package <code>${esc(h.package)}</code>: <code>apps/web/src/helpers.ts</code> imports it, and it's in <code>apps/web/package.json</code>. Check that it works in a browser (most small libraries do).</li>`
        : h.serverNames.length === 0
          ? `<li><code>${esc(h.name)}</code> (<code>${esc(h.file)}:${h.line}</code>, in <code>app.locals</code>): copied unchanged into <code>apps/web/src/helpers.ts</code>, so the pages can call it in the browser. It stays on the server too.</li>`
          : `<li class="warn"><code>${esc(h.name)}</code> (<code>${esc(h.file)}:${h.line}</code>, in <code>app.locals</code>) uses ${h.serverNames.map((n) => `<code>${esc(n)}</code>`).join(", ")}, which the browser doesn't have, so it wasn't copied. It stays on the server, which sends the pages its answers where that's possible; other pages that call it stay EJS.</li>`,
    ),
    input.envNames.length
      ? `<li><code>.env.example</code> lists the variables the server reads: ${input.envNames.map((n) => `<code>${esc(n)}</code>`).join(", ")}. Values are never copied.</li>`
      : "",
  ].filter(Boolean);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Migration report: ${esc(input.name)}</title>
<style>
:root { --bg:#fff; --text:#1d1d1f; --muted:#6b6b70; --border:#e2e2de; --ok:#1f8a4c; --bad:#c2362f; --warn:#8a6d1f; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg:#151517; --text:#ececef; --muted:#9a9aa2; --border:#2e2e33; --ok:#4cc287; --bad:#ff7a70; --warn:#e0c060; } }
body { margin: 0 auto; max-width: 1000px; padding: 24px 16px; background: var(--bg); color: var(--text); font: 15px/1.55 system-ui, sans-serif; }
h1 { font-size: 24px; } h2 { margin-top: 36px; border-bottom: 1px solid var(--border); padding-bottom: 4px; } h3 { font-size: 16px; margin-bottom: 4px; }
code { font: 13px ui-monospace, Consolas, monospace; }
table { border-collapse: collapse; width: 100%; } td, th { text-align: left; vertical-align: top; padding: 6px 8px; border-bottom: 1px solid var(--border); }
.ok { color: var(--ok); } .bad { color: var(--bad); } .warn { color: var(--warn); } .muted { color: var(--muted); }
.badge { font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid currentColor; }
.cards { display: flex; flex-wrap: wrap; gap: 12px; } .card { border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; min-width: 140px; }
.card b { display: block; font-size: 22px; }
</style>
</head>
<body>
<h1>Migration report: ${esc(input.name)}</h1>
<p>${input.verified ? `<span class="ok">✔ Every converted page renders the same DOM as its template</span>, for the generated test data.` : `<span class="bad">✘ Not everything is verified yet</span>: see the pages below.`} This is proof by testing: pages match for the tested inputs. The server code was moved, not rewritten; review it as you would any change.</p>
<div class="cards">
<div class="card"><b>${input.pages.length}</b>pages</div>
<div class="card ok"><b>${counts.verified}</b>verified</div>
<div class="card bad"><b>${counts.different + counts.failed + counts.kept}</b>still EJS</div>
<div class="card"><b>${scan.routes.length}</b>routes found</div>
<div class="card warn"><b>${warnings.length}</b>warnings</div>
</div>

<h2>How the new app works</h2>
<p><code>apps/server</code> is your Express app with one added line. A converted page's requests to <code>/api/&lt;path&gt;</code> (they carry the header <code>X-Ejs2react: 1</code>, so your own <code>/api</code> routes answer as before) run your route for <code>/&lt;path&gt;</code>: <code>res.render(view, data)</code> answers JSON with only the fields the template reads, and <code>res.redirect()</code> answers <code>{ redirect }</code>. <code>apps/web</code> is a Vite + React app: in the app, each URL asks <code>/api</code> + that URL, then renders the converted component. A page load runs your route on the server: a converted view sends the React app with its data inside, and a view that wasn't converted (or isn't proven) is rendered with EJS as before, so the app works while you move it to React one page at a time. Sessions, middleware and error handlers keep working, because they're still your code.</p>
${input.nextjs ? `<p><strong>Next.js:</strong> <code>apps/web</code> is a Next.js app (App Router). Every page is rendered on the server: <code>src/proxy.ts</code> runs your route once (redirects and cookies go straight to the browser), and <code>src/app/[[...path]]/page.tsx</code> renders the converted component for its view. Form posts and <code>/api</code> go to the Express app as they are. The converted pages are in <code>src/views/</code>.</p>` : ""}
<p>Run it: <code>${COMMANDS[input.packageManager ?? "npm"].install}</code>, then <code>${COMMANDS[input.packageManager ?? "npm"].run("dev")}</code> (React on ${input.nextjs ? "Next.js, port " + String(scan.port + 1) : "Vite"}, API on port ${scan.port}). For production: <code>${COMMANDS[input.packageManager ?? "npm"].run("build")}</code>, then <code>${COMMANDS[input.packageManager ?? "npm"].run("start")}</code>.</p>

<h2>Routes</h2>
<table><tr><th>Method</th><th>Path</th><th>Renders</th><th>Source</th></tr>
${scan.routes.map(routeRow).join("\n")}
</table>

<h2>Pages</h2>
${input.pages.map(pageSection).join("\n")}

${librariesSection(input.libraries ?? [])}
<h2>Server changes (moved, please review)</h2>
<ul>${serverChanges.join("\n")}</ul>

${scan.issues.length ? `<h2>Scanner notes</h2><ul>${scan.issues.map((i) => `<li><code>${i.code}</code> ${esc(i.file ?? "")}${i.line ? `:${i.line}` : ""}: ${esc(i.message)}</li>`).join("")}</ul>` : ""}
</body>
</html>
`;
}

/** The parts of a converted page that no test data showed. */
function unprovenItems(parts: readonly Missed[]): string {
  if (parts.length === 0) return "";
  const places = [...new Set(parts.map(placeOf))];
  return `<details><summary class="warn">${places.length === 1 ? "1 part" : `${places.length} parts`} of this page no test data reached: look at ${places.length === 1 ? "it" : "them"} once in the new app</summary><ul>${places.map((x) => `<li><code>${esc(x)}</code></li>`).join("")}</ul></details>`;
}

const placeOf = (m: Missed): string =>
  m.line === undefined ? m.file : `${m.file}:${m.line}`;

/** Every place no test data reached, in the pages that are React now. */
export const unprovenPlaces = (pages: readonly PageResult[]): string[] => [
  ...new Set(
    pages.flatMap((p) =>
      p.status === "converted" && !p.keep ? p.result.unproven.map(placeOf) : [],
    ),
  ),
];

/** One <li> per dataset: same DOM, the differences, or why it was skipped. */
function resultItems(report: VerifyReport): string[] {
  return report.results.map((d) => {
    switch (d.status) {
      case "equal":
        return `<li class="ok">✔ ${esc(d.name)}: same DOM</li>`;
      case "different":
        return `<li class="bad">✘ ${esc(d.name)}: ${d.diffs.length} difference(s)<ul>${d.diffs
          .slice(0, 10)
          .map((x) => `<li><code>${esc(formatDiff(x))}</code></li>`)
          .join("")}</ul></li>`;
      case "react-failed":
        return `<li class="bad">✘ ${esc(d.name)}: ${esc(d.issue.message)}</li>`;
      case "old-page":
        return `<li class="muted">– ${esc(d.name)}: ${esc(d.issue.message)}</li>`;
      case "skipped":
        return `<li class="muted">– ${esc(d.name)}: skipped (the original template can't render this data: ${esc(firstLine(d.issue.message))})</li>`;
      default: {
        const never: never = d;
        return never;
      }
    }
  });
}

function badge(v: PageVerdict): string {
  const label = {
    verified: ["ok", "verified"],
    different: ["bad", "differs"],
    unverified: ["muted", "not verified"],
    failed: ["bad", "not converted"],
    kept: ["warn", "still EJS"],
  }[v];
  return `<span class="badge ${label[0]}">${label[1]}</span>`;
}

function issueLine(i: Issue): string {
  const where = [i.file, i.loc?.line].filter((x) => x !== undefined).join(":");
  return `<code>${i.code}</code> ${esc(where)} ${esc(i.message)}`;
}

function firstLine(s: string): string {
  return s.split("\n").filter(Boolean).at(-1) ?? s;
}

export function esc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const VITE_WEB_LINE =
  "- `apps/web/`: Vite + React. `src/pages/` holds the converted templates, `src/views.ts` maps each template to its component, and `src/ejs2react/runtime.tsx` fetches each page's data and handles links and forms.";
const NEXT_WEB_LINE =
  "- `apps/web/`: Next.js (App Router). `src/views/` holds the converted templates, `src/views.ts` maps each template to its component, `src/proxy.ts` runs your route for each page load (and sends form posts and /api to the server), and `src/app/[[...path]]/page.tsx` renders the page on the server.";

/** Next.js asks for the visitor, so Express sees one address for everyone. */
const NEXT_VISITORS = `
## Before it goes online

Visitors reach Next.js, and Next.js asks your Express server. Two things to set up:

- **Visitors' addresses.** To your server every request comes from Next.js: with a rate limit per address (\`express-rate-limit\`), one busy visitor would lock out all of them, and \`req.ip\` in a log says nothing. Next.js passes the address on in \`X-Forwarded-For\`, which your server only reads after \`app.set("trust proxy", …)\`. Anyone can send that header, so put a proxy that sets it itself (nginx, your host's) in front of Next.js.
- **The Express port.** Only Next.js has to reach it: keep it closed to the outside. On another machine, tell Next.js where it is with \`EJS2REACT_API=http://…\`.
`;

/** README.md of the converted app. */
export function renderReadme(
  name: string,
  scan: AppScan,
  pm: PackageManager = "npm",
  nextjs = false,
  node = "22.22",
  /** `build` runs the app's own build script first. */
  buildServer = false,
): string {
  const c = COMMANDS[pm];
  const web = nextjs
    ? `Next.js on http://localhost:${scan.port + 1}`
    : "React on http://localhost:5173";
  return `# ${name} (React)

Converted from Express + EJS by [ejs2react](https://github.com/ShehrozEdu/ejs2react).
**Read \`MIGRATION_REPORT.html\` first**: it lists every route and page, what was verified, and what needs a look.

## Run it

Needs Node.js ${node} or newer.

\`\`\`bash
${c.install}
${c.run("dev")}        # ${web}, the API on port ${scan.port}
\`\`\`

Production:

\`\`\`bash
${c.run("build")}      # ${buildServer ? "your app's own build script, then apps/web" : "builds apps/web"}
${c.run("start")}          # ${nextjs ? `${web}, with the Express server behind it on port ${scan.port}` : `Express serves the API and the React build on port ${scan.port}`}
\`\`\`

## What's where

- \`apps/server/\`: your Express app, unchanged except one line in \`${scan.entry}\` that adds \`ejs2react/server.cjs\`. A converted page's requests to \`/api/<path>\` (with the header \`X-Ejs2react: 1\`; your own \`/api\` routes answer as before) run your route for \`/<path>\`; \`res.render()\` answers JSON with the fields the template reads, \`res.redirect()\` answers \`{ redirect }\`.
${nextjs ? NEXT_WEB_LINE : VITE_WEB_LINE}
- In development, \`http://localhost:${scan.port}/<path>\` still shows the old EJS page, so you can compare both side by side.
${nextjs ? NEXT_VISITORS : ""}`;
}

/** What happens to each front-end library in the new app (ADR-041). */
function librariesSection(libraries: readonly DetectedLibrary[]): string {
  if (libraries.length === 0) return "";
  const row = (d: DetectedLibrary): string => {
    const where = d.tags.length
      ? d.tags
          .map(
            (t) =>
              `<code>${esc(t.url)}</code> <span class="muted">in ${esc(t.template)}</span>`,
          )
          .join("<br>")
      : `<span class="muted">package.json only</span>`;
    const what = {
      global: d.tags.some((t) => t.type === "script")
        ? `<span class="ok">Loaded once in <code>apps/web/index.html</code> (Next.js: the root layout)</span>: it works on whatever React renders.`
        : "Nothing to move: no script tag loads it.",
      "per-page": `<span class="ok">Runs with the page</span>: the page's own scripts load it and start it, once React has the page on screen. If the library changes elements React draws again later, use the React version.`,
      style: `<span class="ok">Kept</span>: the stylesheet loads as before.`,
    }[d.library.kind];
    return `<tr><td>${esc(d.library.name)}</td><td>${where}</td><td>${what}</td><td class="muted">${esc(d.library.react ?? "")}</td></tr>`;
  };
  return `<h2>Front-end libraries</h2>
<p>Libraries that work on the whole document were moved to <code>apps/web/index.html</code>, so they load once. A page's other scripts run when React has it on screen; links from such a page load the next one for real, like before.</p>
<table><tr><th>Library</th><th>Loaded by</th><th>In the new app</th><th>In React instead</th></tr>
${libraries.map(row).join("")}
</table>`;
}
