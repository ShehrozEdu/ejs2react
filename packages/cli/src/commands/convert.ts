// `ejs2react convert [dir]`: the whole app. Scan the Express code, convert
// and verify every view, and write a React + Express project (folder or .zip)
// with MIGRATION_REPORT.html.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { TextDecoder, TextEncoder } from "node:util";
import {
  collectTemplates,
  formatDiff,
  shapeOfData,
  type AiProvider,
} from "@ejs2react/core";
import { runAiFix } from "../ai/run";
import { gatePages } from "../app/gate";
import { generateApp } from "../app/generate";
import { detectLibraries } from "../app/libraries";
import {
  COMMANDS,
  detectPackageManager,
  type PackageManager,
} from "../app/package-manager";
import { pageModule, untypedFields } from "../app/register";
import {
  pageVerdict,
  type PageVerdict,
  renderReadme,
  renderReport,
  unprovenPlaces,
} from "../app/report";
import { loadRuntime } from "../app/runtime";
import { scanApp, type AppScan } from "../app/scan";
import { convertViews, isTemplate, type PageResult } from "../app/views";
import {
  failingDatasets,
  HANDOFF_FILE,
  renderHandoff,
  renderHandoffIndex,
  type PageTask,
} from "../handoff";
import { isCode } from "../app/typescript";
import { zipFiles } from "../app/zip";
import { REACT_18 } from "@ejs2react/react18";
import { loadConfig, type ResolvedConfig } from "../config";
import { appToJavaScript, toJavaScript } from "../javascript";
import { runCheck } from "./check";
import { unsupported } from "./settings";
import {
  aiFlags,
  aiProvider,
  formatIssue,
  type AiOptions,
  type Io,
} from "./file";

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
} & AiOptions; // a model fixes each page that isn't verified (ADR-036)

/** Where the original project sits inside the converted one. */
const SERVER = "apps/server/";
/** A stylesheet bigger than this isn't read for its spaces. */
const MAX_CSS = 4_000_000;

/** Folders and files that never leave the user's machine. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".ssh",
  ".aws",
  ".gnupg",
]);
const isSecret = (name: string) =>
  name === ".env" ||
  name === ".envrc" ||
  name === ".netrc" ||
  (name.startsWith(".env.") && !/\.(example|sample)$/.test(name)) ||
  /\.(pem|key|p12|pfx|jks|keystore)$/i.test(name) ||
  /^id_(rsa|dsa|ecdsa|ed25519)$/.test(name);

/** A private key in any file (a service account's JSON), an npm login. */
function holdsSecret(name: string, bytes: Uint8Array): boolean {
  if (name !== ".npmrc" && !/\.(json|txt|crt|cer|conf|ya?ml)$/i.test(name))
    return false;
  const text = new TextDecoder().decode(bytes);
  return name === ".npmrc"
    ? /_auth|_password/i.test(text)
    : /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text);
}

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
    ...aiFlags(options),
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
  const ai = aiProvider(options, config, io);
  if (ai === null) return 2;
  const handoff = options.handoff === true || config.ai === "handoff";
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
  const { files, leftOut } = readProject(root, out);
  const decoder = new TextDecoder();
  const texts = new Map<string, string>();
  for (const [path, bytes] of files)
    // server code and templates (EJS, and Handlebars: ADR-040)
    if (
      isCode(path) ||
      path === "tsconfig.json" ||
      /\.(ejs|hbs|handlebars|html?)$/.test(path)
    )
      texts.set(path, decoder.decode(bytes));
  const pkg = readPackage(files.get("package.json"), decoder);
  const name = pkg.name ?? basename(root);

  // 2. Scan the server code
  const scanned = scanApp(
    new Map([...texts].filter(([p]) => isCode(p) || p === "tsconfig.json")),
    pkg.main,
  );
  if (!scanned.ok) {
    io.print(`✘ ${scanned.error.message}`);
    return 1;
  }
  const scan = scanned.value;
  if (leftOut.length > 0)
    io.print(
      `Left out, they look like secrets: ${leftOut.join(", ")}. If the server needs them, copy them to ${SERVER} yourself, and keep them out of git.`,
    );
  io.print(
    `✔ Express app in ${scan.entry}: ${scan.routes.length} routes, views in ${scan.viewsDirs.map((d) => d || ".").join(", ")}`,
  );

  // 3. Convert (and verify) every template
  const templates = new Map(
    [...texts].filter(([path]) => isTemplate(path, scan)),
  );
  const converted = await convertViews(templates, scan, {
    verify: config.verify,
    rawHtml: config.rawHtml,
    styles: [...files].flatMap(([path, bytes]) =>
      path.endsWith(".css") && bytes.length < MAX_CSS
        ? [decoder.decode(bytes)]
        : [],
    ),
    ...(config.react === 18 ? { react: REACT_18 } : {}),
  });
  // Only proven pages that type-check go into the React app (ADR-049)
  let pages = await gatePages(converted.pages, scan);

  // 3b. The built-in AI fixer: a model writes each page ejs2react couldn't,
  //     and only a proven answer replaces it (ADR-036).
  if (ai) {
    const scratch =
      config.language === "typescript"
        ? mkdtempSync(join(tmpdir(), "ejs2react-ai-"))
        : undefined;
    try {
      const fixed: PageResult[] = [];
      for (const page of pages)
        fixed.push(
          (await aiFixPage(page, ai, {
            scan,
            templates,
            config,
            typecheckDir: scratch,
            io,
          })) ?? page,
        );
      pages = fixed;
    } finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
    }
  }

  // Front-end libraries the templates load (ADR-041)
  const libraries = detectLibraries(templates, pkg.deps);
  // The package manager: the setting, else the project's lockfile (ADR-043)
  const detected = detectPackageManager(
    (f) => files.has(f),
    pkg.packageManager,
  );
  const pm: PackageManager =
    config.packageManager ??
    (detected === "bun" || !detected ? "npm" : detected);
  if (detected === "bun" && !config.packageManager)
    io.print(
      "! The project uses Bun, which ejs2react doesn't set up yet: the new app uses npm.",
    );

  // 4. Generate the new project
  const app = generateApp({
    libraries,
    packageManager: pm,
    output: config.output === "nextjs" ? "nextjs" : "react-express",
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

  // 4b. Handoff: one task per page ejs2react (and the AI fixer) couldn't
  //     convert or prove
  const tasks: PageTask[] = [];
  const taskFiles = new Map<string, string>(); // page template → its task
  if (handoff || ai) {
    for (const page of pages) {
      const task = await pageTask(page, { scan, templates, config });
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
      drafts: app.drafts,
      addedDependencies: app.addedDependencies,
      removedDependencies: app.removedDependencies,
      envNames: app.envNames,
      exists: (p) => files.has(p),
      verified,
      tasks: taskFiles,
      libraries,
      packageManager: pm,
      nextjs: config.output === "nextjs",
    }),
  );
  app.files.set(
    "README.md",
    renderReadme(
      name,
      scan,
      pm,
      config.output === "nextjs",
      app.node,
      app.buildServer,
    ),
  );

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
    if (p.status === "failed") {
      io.print(`      ${formatIssue(p.issue)}`);
      io.print("      → stays an EJS page in the new app until it's converted");
    } else if (p.status === "ai") {
      io.print(
        `      ✎ written by the AI fixer (try ${p.ai.tries}), proven${p.ai.dataFromAi ? " with the AI's own test data: read it in MIGRATION_REPORT.html" : ""}`,
      );
      const untyped = untypedFields(p.ai.props);
      if (untyped.length > 0)
        io.print(
          `      ! no test data gave ${untyped.join(", ")} a value: the server sends ${untyped.length === 1 ? "it" : "them"} whole`,
        );
    } else {
      const old = (p.result.report?.results ?? []).filter(
        (r) => r.status === "old-page",
      );
      if (old[0] && !p.keep)
        io.print(
          `      ! with some data (${old.length} of ${p.result.report?.results.length ?? 0} tests) the server serves its EJS page: ${reasonOf(old[0].issue.message)}`,
        );
      for (const r of p.result.report?.results ?? []) {
        if (r.status === "old-page" && p.keep)
          io.print(`      ${r.name}: ${r.issue.message}`);
        if (r.status === "different")
          for (const d of r.diffs.slice(0, 3))
            io.print(`      ${r.name}: ${formatDiff(d)}`);
        if (r.status === "react-failed")
          io.print(`      ${r.name}: ${r.issue.message}`);
        // a skip only matters when it's why the page isn't proven
        if (r.status === "skipped" && p.keep)
          io.print(
            `      ${r.name}: the template itself failed on the test data (${r.issue.message.split("\n").at(-1) ?? ""})`,
          );
      }
      if (p.keep)
        io.print(
          `      → stays an EJS page in the new app: ${p.keep.detail} (draft: ${app.drafts.get(p.template) ?? ""})`,
        );
    }
  }
  const unproven = unprovenPlaces(pages);
  if (unproven.length > 0) {
    io.print("");
    io.print(
      `! ${unproven.length === 1 ? "1 part of the pages wasn't" : `${unproven.length} parts of the pages weren't`} reached by any test data, so ${unproven.length === 1 ? "it isn't" : "they aren't"} proven: MIGRATION_REPORT.html lists ${unproven.length === 1 ? "it" : "them"}`,
    );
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
      ? "✔ Verified: every page renders the same DOM as its template."
      : config.verify
        ? `✘ ${app.pageFiles.size} of ${pages.length} pages are React now; the others stay EJS, so the app keeps working. See above and MIGRATION_REPORT.html.`
        : "– Verification skipped (--no-verify).",
  );
  const needWork = pages.filter((p) =>
    ["failed", "different", "kept"].includes(pageVerdict(p)),
  ).length;
  if (tasks.length > 0)
    io.print(
      `✎ Wrote ${HANDOFF_FILE} with ${tasks.length} task(s) for your own AI tool (one per page, in ejs2react-fixes/). Each ends with the \`ejs2react verify --app\` command that proves its answer.`,
    );
  else if (needWork > 0 && !handoff)
    io.print(
      `Tip: add --ai to let a model fix the pages that aren't verified, or --handoff to write a task for your own AI tool per page; \`ejs2react verify --app\` then proves its answer.`,
    );
  if (app.replacedStart !== undefined)
    io.print(
      `! The server's start script (${app.replacedStart}) runs compiled files that wouldn't find ejs2react's: ${SERVER} now starts ${scan.startFile} with tsx.`,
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
  io.print(`  ${COMMANDS[pm].install} && ${COMMANDS[pm].run("dev")}`);
  if (!asZip)
    io.print(
      "  (or: ejs2react check, to build it and compare every page with the old app in a browser)",
    );
  return code;
}

/**
 * A new component can fix it. Not when it calls a helper that only exists on
 * the server: any component would.
 */
const needsFix = (page: PageResult, verdict: PageVerdict): boolean =>
  page.status === "converted" && page.keep
    ? page.keep.why !== "helpers"
    : verdict === "failed" || verdict === "different";

/**
 * The task for a page that didn't convert, or converted but renders
 * differently. Paths are relative to the converted app, where it's run.
 */
async function pageTask(
  page: PageResult,
  ctx: {
    scan: AppScan;
    templates: ReadonlyMap<string, string>;
    config: ResolvedConfig;
  },
): Promise<PageTask | undefined> {
  if (page.status === "ai") return undefined; // already proven
  const verdict = pageVerdict(page);
  if (!needsFix(page, verdict)) return undefined;
  const template = SERVER + page.template;
  const sources = collectTemplates(template, serverLoader(ctx.templates));
  if (!sources.ok) return undefined;
  const module = pageModule(page.template, page.root, ctx.scan.viewsDirs);
  const slug = module.replaceAll("/", "-");
  const javascript = ctx.config.language === "javascript";
  const component = `apps/web/src/${ctx.config.output === "nextjs" ? "views" : "pages"}/${module}.${javascript ? "jsx" : "tsx"}`;
  const base = {
    template,
    sources: sources.value,
    react: ctx.config.react,
    language: ctx.config.language,
    app: true,
    component,
  };
  const file = `ejs2react-fixes/${slug}.md`;

  if (page.status === "failed") {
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
        // Nothing to infer props from: the AI writes the test data too.
        data: { path: `ejs2react-fixes/${slug}.data.json`, given: false },
      },
    };
  }
  const tsx = page.result.files[0]?.component.code;
  const report = page.result.report;
  if (tsx === undefined || !report) return undefined;
  return {
    file,
    fix: {
      ...base,
      problems: [
        page.keep?.why === "types"
          ? `It renders the same, but ${page.keep.detail}.`
          : "Its component renders differently from the template (see below).",
      ],
      // What the app has: the same code as JavaScript when that's the setting
      generated: javascript ? await toJavaScript(tsx, `${module}.tsx`) : tsx,
      failing: failingDatasets(report, page.result.datasets),
    },
  };
}

/** Reads "apps/server/<path>" from the original project's templates. */
const serverLoader =
  (templates: ReadonlyMap<string, string>) =>
  (path: string): string | undefined =>
    path.startsWith(SERVER)
      ? templates.get(path.slice(SERVER.length))
      : undefined;

/**
 * A page ejs2react couldn't convert or prove, fixed by the AI fixer: the
 * proven page, or undefined (the page stays as it was).
 */
async function aiFixPage(
  page: PageResult,
  ai: AiProvider,
  ctx: {
    scan: AppScan;
    templates: ReadonlyMap<string, string>;
    config: ResolvedConfig;
    typecheckDir: string | undefined;
    io: Io;
  },
): Promise<PageResult | undefined> {
  const verdict = pageVerdict(page);
  if (page.status === "ai" || !needsFix(page, verdict)) return undefined;
  const task = await pageTask(page, ctx);
  if (!task) return undefined;
  ctx.io.print("");
  // A page that converted is proven against the same data that failed.
  const known = page.status === "converted" ? page.result.datasets : undefined;
  const fixed = await runAiFix(task.fix, ai, {
    load: serverLoader(ctx.templates),
    datasets: known,
    typecheckDir: ctx.typecheckDir,
    io: ctx.io,
  });
  if (!fixed?.report) return undefined;
  const dataFromAi = known === undefined;
  const datasets = known ?? fixed.data ?? [];
  return {
    template: page.template,
    root: page.root,
    status: "ai",
    ai: {
      code: `${fixed.code}\n`,
      // ejs2react's own reading of the template when it had one; else what
      // the proving data holds (the server sends exactly those fields).
      props:
        page.status === "converted"
          ? page.result.props
          : shapeOfData(datasets.map((d) => d.data)),
      report: fixed.report,
      datasets,
      dataFromAi,
      tries: fixed.tries,
      model: ai.label,
      before: page.status === "failed" ? "failed" : "different",
    },
  };
}

/** All project files as bytes, keyed by "/"-separated relative path. */
function readProject(
  root: string,
  out: string,
): { files: Map<string, Uint8Array>; leftOut: string[] } {
  const leftOut: string[] = [];
  const files = new Map<string, Uint8Array>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (full === out || full.startsWith(out + sep)) continue;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(full);
      } else if (e.isFile()) {
        const path = relative(root, full).split(sep).join("/");
        const bytes = isSecret(e.name) ? undefined : readFileSync(full);
        if (bytes && !holdsSecret(e.name, bytes)) files.set(path, bytes);
        else leftOut.push(path);
      }
    }
  };
  walk(root);
  return { files, leftOut };
}

function readPackage(
  bytes: Uint8Array | undefined,
  decoder: TextDecoder,
): { name?: string; main?: string; deps: string[]; packageManager?: string } {
  if (!bytes) return { deps: [] };
  try {
    const raw: unknown = JSON.parse(decoder.decode(bytes));
    if (typeof raw !== "object" || raw === null) return { deps: [] };
    const result: {
      name?: string;
      main?: string;
      deps: string[];
      packageManager?: string;
    } = { deps: [] };
    if ("packageManager" in raw && typeof raw.packageManager === "string")
      result.packageManager = raw.packageManager;
    const add = (deps: unknown) => {
      if (typeof deps === "object" && deps !== null)
        result.deps.push(...Object.keys(deps));
    };
    if ("dependencies" in raw) add(raw.dependencies);
    if ("devDependencies" in raw) add(raw.devDependencies);
    if ("name" in raw && typeof raw.name === "string") result.name = raw.name;
    if ("main" in raw && typeof raw.main === "string")
      result.main = raw.main.replace(/^\.\//, "");
    return result;
  } catch {
    return { deps: [] };
  }
}

/** "The server serves the EJS page for this data: t(): why" → "t(): why" */
const reasonOf = (message: string): string =>
  message.slice(message.indexOf(": ") + 2);
