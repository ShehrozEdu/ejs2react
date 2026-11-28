// `ejs2react convert [dir]`: the whole app. Scan the Express code, convert
// and verify every view, and write a React + Express project (folder or .zip)
// with MIGRATION_REPORT.html.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { TextDecoder, TextEncoder } from "node:util";
import { collectTemplates, formatDiff } from "@ejs2react/core";
import { generateApp } from "../app/generate";
import { pageModule } from "../app/register";
import {
  helperProps,
  pageVerdict,
  renderReadme,
  renderReport,
} from "../app/report";
import { loadRuntime } from "../app/runtime";
import { scanApp, type AppScan } from "../app/scan";
import { convertViews, findTemplates, type PageResult } from "../app/views";
import {
  failingDatasets,
  HANDOFF_FILE,
  renderHandoff,
  renderHandoffIndex,
  type PageTask,
} from "../handoff";
import { zipFiles } from "../app/zip";
import { REACT_18 } from "@ejs2react/react18";
import { loadConfig, type ResolvedConfig } from "../config";
import { appToJavaScript } from "../javascript";
import { runCheck } from "./check";
import { unsupported } from "./settings";
import { formatIssue, type Io } from "./file";

export type ConvertOptions = {
  // Flags; unset ones come from the app's ejs2react.config.ts, then defaults.
  /** A folder, or a path ending in .zip. */
  out?: string;
  verify?: boolean;
  language?: ResolvedConfig["language"];
  react?: ResolvedConfig["react"];
  output?: ResolvedConfig["output"];
  /** Write into a folder that isn't empty. */
  force: boolean;
  /** Then build the new app and compare it with the old one in a browser. */
  check?: boolean;
  /** Write a task for the person's AI tool per page that isn't verified (ADR-034). */
  handoff?: boolean;
};

/** Where the original project sits inside the converted one. */
const SERVER = "apps/server/";

/** Folders and files that never leave the user's machine. */
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const isSecret = (name: string) =>
  name === ".env" ||
  (name.startsWith(".env.") && !/\.(example|sample)$/.test(name));

export async function runConvert(
  dir: string | undefined,
  options: ConvertOptions,
  io: Io,
): Promise<number> {
  const root = resolve(io.cwd, dir ?? ".");
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    io.print(`✘ Not a folder: ${dir ?? "."}`);
    return 2;
  }
  const loaded = loadConfig(root, {
    ...(options.out !== undefined ? { out: options.out } : {}),
    ...(options.verify !== undefined ? { verify: options.verify } : {}),
    ...(options.language ? { language: options.language } : {}),
    ...(options.react ? { react: options.react } : {}),
    ...(options.output ? { output: options.output } : {}),
  });
  if (!loaded.ok) {
    io.print(`✘ ${loaded.error}`);
    return 2;
  }
  const config = loaded.value.config;
  const notYet = unsupported(config);
  if (notYet) {
    io.print(`✘ ${notYet}`);
    return 2;
  }
  if (loaded.value.file) io.print(`Settings from ${loaded.value.file}`);
  const out = resolve(io.cwd, config.out);
  const asZip = out.toLowerCase().endsWith(".zip");
  if (asZip && options.check) {
    io.print(
      "✘ --check builds and runs the new app, so it needs a folder: use --out <folder> instead of a .zip.",
    );
    return 2;
  }
  if (
    !asZip &&
    existsSync(out) &&
    readdirSync(out).length > 0 &&
    !options.force
  ) {
    io.print(
      `✘ ${config.out} already exists and isn't empty. Pick another --out, or add --force to write over it.`,
    );
    return 2;
  }

  // 1. Read the project (never node_modules, .git, .env, or the output itself)
  const files = readProject(root, out);
  const decoder = new TextDecoder();
  const texts = new Map<string, string>();
  for (const [path, bytes] of files)
    if (/\.(c|m)?js$|\.ejs$|\.html?$/.test(path))
      texts.set(path, decoder.decode(bytes));
  const pkg = readPackage(files.get("package.json"), decoder);
  const name = pkg.name ?? basename(root);

  // 2. Scan the server code
  const scanned = scanApp(
    new Map([...texts].filter(([p]) => /\.(c|m)?js$/.test(p))),
    pkg.main,
  );
  if (!scanned.ok) {
    io.print(`✘ ${scanned.error.message}`);
    return 1;
  }
  const scan = scanned.value;
  io.print(
    `✔ Express app in ${scan.entry}: ${scan.routes.length} routes, views in ${scan.viewsDirs.map((d) => d || ".").join(", ")}`,
  );

  // 3. Convert (and verify) every template
  const templates = new Map(
    findTemplates(texts.keys(), scan).map((p) => [p, texts.get(p) ?? ""]),
  );
  const { pages } = await convertViews(templates, scan, {
    verify: config.verify,
    ...(config.react === 18 ? { react: REACT_18 } : {}),
  });

  // 4. Generate the new project
  const app = generateApp({
    name,
    files,
    scan,
    pages,
    runtime: loadRuntime(),
    react: config.react,
  });
  if (config.language === "javascript")
    await appToJavaScript(app.files, app.pageFiles);
  const verified =
    config.verify && pages.every((p) => pageVerdict(p) === "verified");

  // 4b. Handoff: one task per page ejs2react couldn't convert or prove
  const tasks: PageTask[] = [];
  const taskFiles = new Map<string, string>(); // page template → its task
  if (options.handoff) {
    for (const page of pages) {
      const task = pageTask(page, {
        scan,
        templates,
        pageFiles: app.pageFiles,
        files: app.files,
        config,
      });
      if (!task) continue;
      tasks.push(task);
      taskFiles.set(page.template, task.file);
      app.files.set(task.file, renderHandoff(task.fix));
    }
    if (tasks.length > 0)
      app.files.set(HANDOFF_FILE, renderHandoffIndex(tasks));
  }

  app.files.set(
    "MIGRATION_REPORT.html",
    renderReport({
      name,
      scan,
      pages,
      pageFiles: app.pageFiles,
      addedDependencies: app.addedDependencies,
      envNames: app.envNames,
      exists: (p) => files.has(p),
      verified,
      tasks: taskFiles,
    }),
  );
  app.files.set("README.md", renderReadme(name, scan));

  // 5. Write it
  const encoder = new TextEncoder();
  const entries = [...app.files].map(
    ([path, content]): [string, Uint8Array] => [
      path,
      typeof content === "string" ? encoder.encode(content) : content,
    ],
  );
  if (asZip) {
    const folder = basename(out).replace(/\.zip$/i, "");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(
      out,
      zipFiles(entries.map(([p, d]) => [`${folder}/${p}`, d])),
    );
  } else {
    for (const [path, data] of entries) {
      const target = join(out, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
  }

  // 6. Summary
  io.print("");
  io.print(`Pages (${pages.length}):`);
  for (const p of pages) {
    const verdict = pageVerdict(p);
    const mark =
      verdict === "verified" ? "✔" : verdict === "unverified" ? "–" : "✘";
    const target = app.pageFiles.get(p.template);
    io.print(`  ${mark} ${p.template}${target ? ` → ${target}` : ""}`);
    if (p.status === "failed") io.print(`      ${formatIssue(p.issue)}`);
    else {
      for (const r of p.result.report?.results ?? []) {
        if (r.status === "different")
          for (const d of r.diffs.slice(0, 3))
            io.print(`      ${r.name}: ${formatDiff(d)}`);
        if (r.status === "react-failed")
          io.print(`      ${r.name}: ${r.issue.message}`);
      }
      const helpers = helperProps(p.result.props, scan.helpers);
      if (helpers.length)
        io.print(
          `      ! helper functions to import by hand: ${helpers.join(", ")}`,
        );
    }
  }
  const warnings = pages.reduce(
    (n, p) => n + (p.status === "converted" ? p.result.warnings.length : 0),
    0,
  );
  io.print("");
  io.print(
    `${asZip ? "Wrote" : "Wrote the app to"} ${relative(io.cwd, out) || "."}${warnings ? ` (${warnings} warnings in MIGRATION_REPORT.html)` : ""}`,
  );
  io.print(
    verified
      ? "✔ Verified: every page renders the same DOM as its EJS template."
      : config.verify
        ? "✘ Not every page is verified. See above and MIGRATION_REPORT.html."
        : "– Verification skipped (--no-verify).",
  );
  const needWork = pages.filter((p) =>
    ["failed", "different"].includes(pageVerdict(p)),
  ).length;
  if (tasks.length > 0)
    io.print(
      `✎ Wrote ${HANDOFF_FILE} with ${tasks.length} task(s) for your own AI tool (one per page, in ejs2react-fixes/). Each ends with the \`ejs2react verify --app\` command that proves its answer.`,
    );
  else if (needWork > 0 && !options.handoff)
    io.print(
      `Tip: add --handoff to write a task for your own AI tool per page that isn't verified; \`ejs2react verify --app\` then proves its answer.`,
    );
  const failed = pages.some((p) => p.status === "failed");
  const code = !config.verify ? (failed ? 1 : 0) : verified ? 0 : 1;

  if (options.check) {
    io.print("");
    const checked = await runCheck(out, { build: true, maxPages: 30 }, io);
    return Math.max(code, checked);
  }

  io.print("");
  io.print("Next:");
  io.print(
    `  cd ${relative(io.cwd, asZip ? dirname(out) : out) || "."}${asZip ? ` && unzip ${basename(out)}` : ""}`,
  );
  io.print("  npm install && npm run dev");
  if (!asZip)
    io.print(
      "  (or: ejs2react check, to build it and compare every page with the old app in a browser)",
    );
  return code;
}

/**
 * The task for a page that didn't convert, or converted but renders
 * differently. Paths are relative to the converted app, where it's run.
 */
function pageTask(
  page: PageResult,
  ctx: {
    scan: AppScan;
    templates: ReadonlyMap<string, string>;
    pageFiles: ReadonlyMap<string, string>;
    files: ReadonlyMap<string, string | Uint8Array>;
    config: ResolvedConfig;
  },
): PageTask | undefined {
  const verdict = pageVerdict(page);
  if (verdict !== "failed" && verdict !== "different") return undefined;
  const template = SERVER + page.template;
  const sources = collectTemplates(template, (p) =>
    p.startsWith(SERVER)
      ? ctx.templates.get(p.slice(SERVER.length))
      : undefined,
  );
  if (!sources.ok) return undefined;
  const module = pageModule(page.template, page.root, ctx.scan.viewsDirs);
  const slug = module.replaceAll("/", "-");
  const base = {
    template,
    sources: sources.value,
    react: ctx.config.react,
    language: ctx.config.language,
    app: true,
  };
  const file = `ejs2react-fixes/${slug}.md`;

  if (page.status === "failed") {
    const ext = ctx.config.language === "javascript" ? "jsx" : "tsx";
    return {
      file,
      fix: {
        ...base,
        problems: [
          formatIssue({
            ...page.issue,
            file: SERVER + (page.issue.file ?? page.template),
          }),
        ],
        component: `apps/web/src/pages/${module}.${ext}`,
        // Nothing to infer props from: the AI writes the test data too.
        data: { path: `ejs2react-fixes/${slug}.data.json`, given: false },
      },
    };
  }
  const component = ctx.pageFiles.get(page.template);
  const code = component ? ctx.files.get(component) : undefined;
  const report = page.result.report;
  if (!component || typeof code !== "string" || !report) return undefined;
  return {
    file,
    fix: {
      ...base,
      problems: [
        "Its component renders differently from the template (see below).",
      ],
      component,
      generated: code,
      failing: failingDatasets(report, page.result.datasets),
    },
  };
}

/** All project files as bytes, keyed by "/"-separated relative path. */
function readProject(root: string, out: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (full === out || full.startsWith(out + sep)) continue;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(full);
      } else if (e.isFile() && !isSecret(e.name)) {
        files.set(
          relative(root, full).split(sep).join("/"),
          readFileSync(full),
        );
      }
    }
  };
  walk(root);
  return files;
}

function readPackage(
  bytes: Uint8Array | undefined,
  decoder: TextDecoder,
): { name?: string; main?: string } {
  if (!bytes) return {};
  try {
    const raw: unknown = JSON.parse(decoder.decode(bytes));
    if (typeof raw !== "object" || raw === null) return {};
    const result: { name?: string; main?: string } = {};
    if ("name" in raw && typeof raw.name === "string") result.name = raw.name;
    if ("main" in raw && typeof raw.main === "string")
      result.main = raw.main.replace(/^\.\//, "");
    return result;
  } catch {
    return {};
  }
}
