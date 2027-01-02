// `ejs2react verify <template> <component>`: prove that a component someone
// else wrote (an AI tool, or a person) renders the same as the EJS template.
// The second half of handoff mode (ADR-033).

import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { shapeOfData, verifyComponent, type Shape } from "@ejs2react/core";
import { REACT_18 } from "@ejs2react/react18";
import { serverFunctions } from "../app/answers";
import { addView, forApp, untypedFields } from "../app/register";
import { withoutPageScripts, withPageScripts } from "../app/page-script";
import { sendPage } from "../app/sent";
import { loadConfig, type ResolvedConfig } from "../config";
import { typecheckFiles } from "../typecheck";
import { formatIssue, printVerification, readDatasets, type Io } from "./file";

export type VerifyOptions = {
  /** JSON file with sample data: one object, or an array of objects. */
  data?: string;
  /** Unset: from ejs2react.config.ts, then 19. */
  react?: ResolvedConfig["react"];
  typecheck: boolean;
  /**
   * Run in an app `convert` wrote: the component is one of its pages, so it's
   * compared without <html>/<body>, and added to the app once it verifies.
   */
  app?: boolean;
};

const MODULE = /\.(tsx|jsx|ts|js)$/;
const SKIP = new Set(["node_modules", ".git"]);

/** The parts of a converted app that `--app` reads and writes. */
const APP = {
  server: "apps/server",
  /** Vite apps keep pages in src/pages, Next.js apps in src/views (ADR-045). */
  pages: ["apps/web/src/pages", "apps/web/src/views"],
  viewsJson: "apps/server/ejs2react/views.json",
  views: ["apps/web/src/views.ts", "apps/web/src/views.js"],
  helpers: ["apps/web/src/helpers.ts", "apps/web/src/helpers.js"],
} as const;

/** Runs the command and returns the process exit code. */
export async function runVerify(
  template: string,
  component: string,
  options: VerifyOptions,
  io: Io,
): Promise<number> {
  const templatePath = resolve(io.cwd, template);
  const componentPath = resolve(io.cwd, component);
  for (const [label, path, shown] of [
    ["Template", templatePath, template],
    ["Component", componentPath, component],
  ] as const) {
    if (!existsSync(path) || !statSync(path).isFile()) {
      io.print(`✘ ${label} not found: ${shown}`);
      return 2;
    }
  }
  if (!MODULE.test(componentPath)) {
    io.print(`✘ The component must be a .tsx, .jsx, .ts or .js file.`);
    return 2;
  }
  const at = (p: string) => resolve(io.cwd, p);
  const pagesDir = APP.pages.find((p) => existsSync(at(p))) ?? APP.pages[0];
  if (options.app) {
    if (!existsSync(at(pagesDir)) || !existsSync(at(APP.viewsJson))) {
      io.print(
        `✘ --app runs in the folder \`ejs2react convert\` wrote: there's no ${pagesDir} or ${APP.viewsJson} here.`,
      );
      return 2;
    }
    if (!isInside(at(pagesDir), componentPath)) {
      io.print(`✘ With --app, the component is a page in ${pagesDir}/.`);
      return 2;
    }
    if (!isInside(at(APP.server), templatePath)) {
      io.print(`✘ With --app, the template is one in ${APP.server}/.`);
      return 2;
    }
  }

  const loaded = loadConfig(
    io.cwd,
    options.react ? { react: options.react } : {},
  );
  if (!loaded.ok) {
    io.print(`✘ ${loaded.error}`);
    return 2;
  }
  const datasets =
    options.data === undefined
      ? undefined
      : readDatasets(resolve(io.cwd, options.data), io);
  if (datasets === null) return 2;

  // The component may import other components next to it (its partials);
  // an app page, any module under pages/.
  const root = options.app ? at(pagesDir) : dirname(componentPath);
  const modules = readModules(root);
  const toCore = (p: string): string =>
    relative(io.cwd, p).split(sep).join("/");

  let typeErrors = 0;
  if (options.typecheck && /\.tsx?$/.test(componentPath)) {
    const errors = typecheckFiles([componentPath]);
    typeErrors = errors.length;
    if (errors.length === 0) io.print("✔ Type check passed (tsc, strict).");
    else {
      io.print(`✘ Type check: ${errors.length} error(s):`);
      for (const e of errors.slice(0, 20))
        io.print(
          `  ${formatIssue({ ...e, ...(e.file ? { file: relative(io.cwd, e.file) } : {}) })}`,
        );
    }
  }

  const checked = await verifyComponent({
    entry: toCore(templatePath),
    load: (path) => {
      const file = resolve(io.cwd, path);
      return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    },
    component: {
      entry: moduleKey(root, componentPath),
      modules,
    },
    ...(datasets ? { datasets } : {}),
    ...(loaded.value.config.react === 18 ? { react: REACT_18 } : {}),
    ...(options.app ? { shell: "fragment" as const, send: sendPage } : {}),
  });
  if (!checked.ok) {
    io.print(`✘ ${formatIssue(checked.error)}`);
    return 1;
  }
  const { report, inferred } = checked.value;
  printVerification(
    report,
    inferred ? "generated test data" : "your data",
    io,
    typeErrors,
  );
  if (!report.verified || typeErrors > 0) return 1;
  if (!options.app) return 0;
  if (pagesDir === "apps/web/src/views") {
    // Next.js: its own <script>s wait for React (ADR-054)
    const code = readFileSync(componentPath, "utf8");
    const path = `views/${moduleKey(root, componentPath)}.tsx`;
    if (withoutPageScripts(code) === code)
      writeFileSync(componentPath, withPageScripts(code, path));
  }
  return addToApp(
    io.cwd,
    {
      template: relative(at(APP.server), templatePath).split(sep).join("/"),
      module: moduleKey(root, componentPath),
      props: shapeOfData(checked.value.datasets.map((d) => d.data)),
    },
    io,
  );
}

/**
 * Put a proven page into the app (views file + the server's field list), if
 * it isn't there yet. Returns the exit code.
 */
function addToApp(
  cwd: string,
  page: { template: string; module: string; props: Shape },
  io: Io,
): number {
  const jsonPath = resolve(cwd, APP.viewsJson);
  let config: unknown;
  try {
    config = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    config = undefined;
  }
  if (!isRecord(config) || !isRecord(config.views)) {
    io.print(`✘ ${APP.viewsJson} isn't the file ejs2react wrote.`);
    return 1;
  }
  if (page.template in config.views) {
    io.print(`✔ ${page.template} is already a page of the app.`);
    return 0;
  }
  // Functions reach the page from helpers.ts, or as answers `convert` set up
  const helpers = APP.helpers
    .map((p) => resolve(cwd, p))
    .filter((p) => existsSync(p))
    .map((p) => readFileSync(p, "utf8"))
    .join("\n");
  const missing = serverFunctions(page.template, page.props, [])
    .map((f) => f.path)
    .filter((path) => !helpers.includes(JSON.stringify(path.split(".")[0])));
  if (missing.length > 0) {
    io.print(
      `✘ Not added: the page calls ${missing.map((m) => `${m}()`).join(", ")}, which the browser doesn't have. Add ${missing.length === 1 ? "it" : "them"} to apps/web/src/helpers.ts, or keep the page EJS.`,
    );
    return 1;
  }
  const viewsFile = APP.views.find((p) => existsSync(resolve(cwd, p)));
  const added = viewsFile
    ? addView(readFileSync(resolve(cwd, viewsFile), "utf8"), page)
    : undefined;
  if (!viewsFile || !added) {
    io.print(
      `✘ Couldn't add the page to ${viewsFile ?? APP.views[0]}: it doesn't look like the file ejs2react wrote. Add an import of ./pages/${page.module} and an entry for "${page.template}" by hand.`,
    );
    return 1;
  }
  config.views[page.template] = { props: page.props };
  writeFileSync(resolve(cwd, viewsFile), added.source);
  writeFileSync(jsonPath, `${JSON.stringify(config, forApp, 2)}\n`);
  io.print("");
  io.print(
    `✔ Added to the app: ${viewsFile} renders ${added.name} for ${page.template}, and the server sends it these fields: ${Object.keys(page.props).sort().join(", ") || "(none)"}.`,
  );
  const untyped = untypedFields(page.props);
  if (untyped.length > 0)
    io.print(
      `! No dataset gave ${untyped.join(", ")} a value, so the server can't tell what ${untyped.length === 1 ? "it holds" : "they hold"}. When that's an object with fields, the page is served as EJS. To get it in React, add data where it has a value and run this again.`,
    );
  return 0;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Every module under `root` (not tests or .d.ts), keyed like core expects. */
function readModules(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) visit(path);
      } else if (
        MODULE.test(entry.name) &&
        !/\.d\.ts$|\.(test|spec)\.[jt]sx?$/.test(entry.name)
      ) {
        out[moduleKey(root, path)] = withoutPageScripts(
          readFileSync(path, "utf8"),
        );
      }
    }
  };
  visit(root);
  return out;
}

/** "<root>/parts/Title.tsx" → "parts/Title" */
function moduleKey(root: string, path: string): string {
  return relative(root, path)
    .split(sep)
    .join("/")
    .slice(0, -extname(path).length);
}
