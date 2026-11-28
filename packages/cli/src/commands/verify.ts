// `ejs2react verify <template> <component>`: prove that a component someone
// else wrote (an AI tool, or a person) renders the same as the EJS template.
// The second half of handoff mode (ADR-033).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { verifyComponent } from "@ejs2react/core";
import { REACT_18 } from "@ejs2react/react18";
import { loadConfig, type ResolvedConfig } from "../config";
import { typecheckFiles } from "../typecheck";
import { formatIssue, printVerification, readDatasets, type Io } from "./file";

export type VerifyOptions = {
  /** JSON file with sample data: one object, or an array of objects. */
  data?: string;
  /** Unset: from ejs2react.config.ts, then 19. */
  react?: ResolvedConfig["react"];
  typecheck: boolean;
};

const MODULE = /\.(tsx|jsx|ts|js)$/;
const SKIP = new Set(["node_modules", ".git"]);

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

  // The component may import other components next to it (its partials).
  const root = dirname(componentPath);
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
  });
  if (!checked.ok) {
    io.print(`✘ ${formatIssue(checked.error)}`);
    return 1;
  }
  const { report, inferred } = checked.value;
  printVerification(report, inferred ? "generated test data" : "your data", io);
  return report.verified && typeErrors === 0 ? 0 : 1;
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
        out[moduleKey(root, path)] = readFileSync(path, "utf8");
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
