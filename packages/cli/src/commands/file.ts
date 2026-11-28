// `ejs2react file <template>`: convert one page (and its partials), write the
// .tsx files, type-check them, and verify them against the original.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import {
  convertTemplate,
  formatDiff,
  type Dataset,
  type Issue,
} from "@ejs2react/core";
import { REACT_18 } from "@ejs2react/react18";
import { loadConfig, type ResolvedConfig } from "../config";
import { toJavaScript } from "../javascript";
import { typecheckFiles } from "../typecheck";
import { unsupported } from "./settings";

export type FileOptions = {
  /** JSON file with sample data: one object, or an array of objects. */
  data?: string;
  /** Output folder for the .tsx files. */
  out: string;
  /** Flags; unset ones come from ejs2react.config.ts, then the defaults. */
  verify?: boolean;
  language?: ResolvedConfig["language"];
  react?: ResolvedConfig["react"];
  typecheck: boolean;
};

export type Io = {
  cwd: string;
  print: (line: string) => void;
};

/** Runs the command and returns the process exit code. */
export async function runFile(
  template: string,
  options: FileOptions,
  io: Io,
): Promise<number> {
  const absolute = resolve(io.cwd, template);
  if (!existsSync(absolute)) {
    io.print(`✘ File not found: ${template}`);
    return 2;
  }

  const loaded = loadConfig(io.cwd, {
    ...(options.verify !== undefined ? { verify: options.verify } : {}),
    ...(options.language ? { language: options.language } : {}),
    ...(options.react ? { react: options.react } : {}),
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
  const javascript = config.language === "javascript";

  const datasets =
    options.data === undefined
      ? undefined
      : readDatasets(resolve(io.cwd, options.data), io);
  if (datasets === null) return 2;

  // Core works with "/"-separated paths relative to the working folder.
  const toCore = (p: string): string =>
    relative(io.cwd, p).split(sep).join("/");
  const entry = toCore(absolute);
  const load = (path: string): string | undefined => {
    const file = resolve(io.cwd, path);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };

  const result = await convertTemplate({
    entry,
    load,
    verify: config.verify,
    ...(config.react === 18 ? { react: REACT_18 } : {}),
    ...(datasets ? { datasets } : {}),
  });
  if (!result.ok) {
    io.print(`✘ Could not convert ${entry}`);
    io.print(`  ${formatIssue(result.error)}`);
    return 1;
  }
  const { files, warnings, report } = result.value;

  // Write the components (JavaScript: the same code, types stripped).
  const outDir = resolve(io.cwd, options.out);
  const written: string[] = [];
  for (const f of files) {
    const target = resolve(outDir, `${f.module}.${javascript ? "jsx" : "tsx"}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      javascript
        ? await toJavaScript(f.component.code, `${f.module}.tsx`)
        : f.component.code,
    );
    written.push(target);
    io.print(`✔ ${f.template} → ${relative(io.cwd, target)}`);
  }

  if (warnings.length > 0) {
    io.print("");
    io.print(`Warnings (${warnings.length}):`);
    for (const w of warnings) io.print(`  ${formatIssue(w)}`);
  }

  if (options.typecheck && !javascript) {
    const typeErrors = typecheckFiles(written);
    io.print("");
    if (typeErrors.length === 0) io.print("✔ Type check passed (tsc, strict).");
    else {
      io.print(
        `✘ Type check: ${typeErrors.length} error(s) in the generated code:`,
      );
      for (const e of typeErrors.slice(0, 20)) {
        io.print(
          `  ${formatIssue({ ...e, ...(e.file ? { file: relative(io.cwd, e.file) } : {}) })}`,
        );
      }
    }
  }

  if (!report) {
    io.print("");
    io.print("– Verification skipped (--no-verify).");
    return 0;
  }

  io.print("");
  io.print(`Verification (${datasets ? "your data" : "generated test data"}):`);
  for (const r of report.results) {
    switch (r.status) {
      case "equal":
        io.print(`  ✔ ${r.name}: same DOM`);
        break;
      case "different":
        io.print(`  ✘ ${r.name}: ${r.diffs.length} difference(s)`);
        for (const d of r.diffs.slice(0, 10))
          io.print(`      ${formatDiff(d)}`);
        break;
      case "react-failed":
        io.print(`  ✘ ${r.name}: ${r.issue.message}`);
        break;
      case "skipped":
        io.print(
          `  – ${r.name}: skipped, the original template can't render this data (${r.issue.message})`,
        );
        break;
      default: {
        const never: never = r;
        return never;
      }
    }
  }
  // Same HTML, but React complained (e.g. `selected` on <option>): worth fixing
  const reactWarnings = new Set(
    report.results.flatMap((r) =>
      r.status === "equal" || r.status === "different" ? r.reactWarnings : [],
    ),
  );
  if (reactWarnings.size > 0) {
    io.print("");
    io.print("React warned while rendering:");
    for (const w of reactWarnings) io.print(`  ! ${w}`);
  }
  io.print("");
  io.print(
    report.verified
      ? "✔ Verified: the React output matches the EJS output for every dataset that rendered."
      : "✘ Not verified. See the differences above.",
  );
  return report.verified ? 0 : 1;
}

/** `views/a.ejs:3:5  UNBALANCED_HTML  <div> (line 3) …` */
export function formatIssue(issue: Issue): string {
  const where = [issue.file, issue.loc?.line, issue.loc?.column]
    .filter((x) => x !== undefined)
    .join(":");
  return `${where ? `${where}  ` : ""}${issue.code}  ${issue.message}`;
}

/** `null` means the file was bad and an error was printed. */
function readDatasets(path: string, io: Io): Dataset[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e: unknown) {
    io.print(
      `✘ Can't read --data ${path}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
  const list = Array.isArray(parsed) ? (parsed as unknown[]) : [parsed];
  const datasets: Dataset[] = [];
  for (const [i, item] of list.entries()) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      io.print("✘ --data must be a JSON object, or an array of objects.");
      return null;
    }
    datasets.push({
      name: list.length === 1 ? "data" : `data[${i}]`,
      data: item as Record<string, unknown>,
    });
  }
  return datasets;
}
