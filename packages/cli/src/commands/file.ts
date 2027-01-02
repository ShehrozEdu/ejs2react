// `ejs2react file <template>`: convert one page (and its partials), write the
// .tsx files, type-check them, and verify them against the original.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import {
  collectTemplates,
  componentName,
  convertTemplate,
  datasetsFromJson,
  formatDiff,
  printedFields,
  type AiProvider,
  type Dataset,
  type Issue,
  type LoadTemplate,
  type VerifyReport,
} from "@ejs2react/core";
import { REACT_18 } from "@ejs2react/react18";
import { providerFromConfig } from "../ai/client";
import { MAX_TRIES, runAiFix } from "../ai/run";
import { loadConfig, stripBom, type ResolvedConfig } from "../config";
import {
  failingDatasets,
  HANDOFF_FILE,
  renderHandoff,
  verifyCommand,
  type Fix,
} from "../handoff";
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
  /** On failure, write ejs2react-fixes.md for the person's own AI tool. */
  handoff?: boolean;
  /** A Handlebars layout the page goes into as {{{body}}} (ADR-044). */
  layout?: string;
} & AiOptions;

/** The AI fixer's settings, shared by `file` and `convert` (ADR-035, ADR-038). */
export type AiOptions = {
  /** --ai / --model / --base-url: over ejs2react.config.ts's ai, aiModel, aiBaseUrl. */
  ai?: ResolvedConfig["ai"];
  aiModel?: string;
  aiBaseUrl?: string;
  /** A model client to use instead of the settings (tests pass a fake). */
  provider?: AiProvider;
};

/** The AI settings flags, for loadConfig. */
export function aiFlags(o: AiOptions): Partial<ResolvedConfig> {
  return {
    ...(o.ai !== undefined ? { ai: o.ai } : {}),
    ...(o.aiModel !== undefined ? { aiModel: o.aiModel } : {}),
    ...(o.aiBaseUrl !== undefined ? { aiBaseUrl: o.aiBaseUrl } : {}),
  };
}

/**
 * The model to ask, from the settings: undefined when there's none; null
 * after a settings error (already printed).
 */
export function aiProvider(
  options: AiOptions,
  config: ResolvedConfig,
  io: Io,
): AiProvider | undefined | null {
  if (options.provider) return options.provider;
  const made = providerFromConfig(config, process.env);
  if (made.ok) return made.value;
  io.print(`✘ ${made.error}`);
  return null;
}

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
  const javascript = config.language === "javascript";
  const ai = aiProvider(options, config, io);
  if (ai === null) return 2;
  const handoff = options.handoff === true || config.ai === "handoff";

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

  // a folder's templates, for partials chosen by name
  const list = (dir: string): string[] => {
    const folder = resolve(io.cwd, dir);
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => /\.(ejs|html?)$/.test(name))
      .map((name) => (dir === "" ? name : `${dir}/${name}`));
  };

  const result = await convertTemplate({
    entry,
    load,
    list,
    verify: config.verify,
    rawHtml: config.rawHtml,
    ...(options.layout !== undefined
      ? { layout: toCore(resolve(io.cwd, options.layout)) }
      : {}),
    ...(config.react === 18 ? { react: REACT_18 } : {}),
    ...(datasets ? { datasets } : {}),
  });
  const outDir = resolve(io.cwd, options.out);
  const ext = javascript ? "jsx" : "tsx";
  const fix = (more: Omit<Fix, "template" | "react" | "language">): Fix => ({
    template: entry,
    react: config.react,
    language: config.language,
    ...more,
  });
  const givenData =
    options.data === undefined
      ? undefined
      : { path: toCore(resolve(io.cwd, options.data)), given: true };

  /**
   * ejs2react couldn't do it: the built-in AI fixer (--ai), then the task for
   * the person's AI tool (--handoff, or when the built-in fixer gave up).
   */
  const finish = async (
    task: Fix,
    known: readonly Dataset[] | undefined,
  ): Promise<number> => {
    if (ai) {
      const fixed = await aiFix(task, ai, {
        load,
        datasets: known,
        typecheck: options.typecheck && !javascript,
        cwd: io.cwd,
        io,
      });
      if (fixed) return 0;
    } else if (!handoff) {
      io.print("");
      io.print(HANDOFF_TIP);
      return 1;
    }
    handOff(task, io);
    return 1;
  };

  if (!result.ok) {
    io.print(`✘ Could not convert ${entry}`);
    io.print(`  ${formatIssue(result.error)}`);
    if (!handoff && !ai) {
      io.print("");
      io.print(HANDOFF_TIP);
      return 1;
    }
    const sources = collectTemplates(entry, load);
    if (!sources.ok) {
      io.print(`– No ${HANDOFF_FILE}: ${formatIssue(sources.error)}`);
      return 1;
    }
    const name = componentName(entry);
    return finish(
      fix({
        problems: [formatIssue(result.error)],
        sources: sources.value,
        component: toCore(resolve(outDir, `${name}.${ext}`)),
        // Nothing to infer props from: the AI writes the test data too.
        data: givenData ?? {
          path: toCore(resolve(outDir, `${name}.data.json`)),
          given: false,
        },
      }),
      datasets,
    );
  }
  const { files, warnings, report } = result.value;

  // Write the components (JavaScript: the same code, types stripped).
  const written: string[] = [];
  const contents: string[] = [];
  for (const f of files) {
    const target = resolve(outDir, `${f.module}.${ext}`);
    mkdirSync(dirname(target), { recursive: true });
    const code = javascript
      ? await toJavaScript(f.component.code, `${f.module}.tsx`)
      : f.component.code;
    writeFileSync(target, code);
    written.push(target);
    contents.push(code);
    io.print(`✔ ${f.template} → ${relative(io.cwd, target)}`);
  }

  if (warnings.length > 0) {
    io.print("");
    io.print(`Warnings (${warnings.length}):`);
    for (const w of warnings) io.print(`  ${formatIssue(w)}`);
  }

  let typeErrorCount = 0;
  if (options.typecheck && !javascript) {
    const typeErrors = typecheckFiles(written);
    typeErrorCount = typeErrors.length;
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
    return typeErrorCount > 0 ? 1 : 0;
  }

  printVerification(
    report,
    datasets ? "your data" : "generated test data",
    io,
    typeErrorCount,
  );
  if (report.verified && !datasets)
    printAssumed(printedFields(result.value.props), io);
  // same DOM: done, unless the code doesn't type-check (exit 1 so scripts see it)
  if (report.verified) return typeErrorCount > 0 ? 1 : 0;

  const [page] = written;
  const sources = collectTemplates(entry, load);
  if (page === undefined || !sources.ok) {
    io.print("");
    io.print(HANDOFF_TIP);
    return 1;
  }
  return finish(
    fix({
      problems: [
        "Its component renders differently from the template (see below).",
      ],
      sources: sources.value,
      component: toCore(page),
      generated: contents[0] ?? "",
      failing: failingDatasets(report, result.value.datasets),
      // Without --data, `verify` infers the same test data again.
      ...(givenData ? { data: givenData } : {}),
    }),
    // The datasets that failed, ejs2react's or the person's: the AI's answer
    // must pass the same ones.
    result.value.datasets,
  );
}

const HANDOFF_TIP = `Tip: add --handoff to write ${HANDOFF_FILE}, a task for your own AI tool (\`ejs2react verify\` then proves its answer), or --ai to ask a model yourself.`;

/**
 * The built-in fixer: send the task, prove each answer, at most 3 tries.
 * Writes the component (and the AI's data) only once it's proven.
 */
async function aiFix(
  task: Fix,
  ai: AiProvider,
  ctx: {
    load: LoadTemplate;
    datasets: readonly Dataset[] | undefined;
    typecheck: boolean;
    cwd: string;
    io: Io;
  },
): Promise<boolean> {
  const { io } = ctx;
  const target = resolve(ctx.cwd, task.component);
  io.print("");
  // The type check's scratch file goes next to the target (and is removed).
  const fixed = await runAiFix(task, ai, {
    load: ctx.load,
    datasets: ctx.datasets,
    typecheckDir: ctx.typecheck ? dirname(target) : undefined,
    io,
  });
  if (!fixed) return false;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${fixed.code}\n`);
  io.print(
    `✔ Verified: ${task.component}, written by the AI fixer (try ${fixed.tries} of ${MAX_TRIES}), renders the same as ${task.template}${ctx.typecheck ? " and type-checks" : ""}.`,
  );
  if (fixed.data && task.data && !task.data.given) {
    const dataFile = resolve(ctx.cwd, task.data.path);
    writeFileSync(
      dataFile,
      `${JSON.stringify(
        fixed.data.map((d) => d.data),
        null,
        2,
      )}\n`,
    );
    io.print(
      `! The test data is the AI's too (${task.data.path}). Read it: the proof only covers what that data runs.`,
    );
  }
  return true;
}

function handOff(fix: Fix, io: Io): void {
  writeFileSync(resolve(io.cwd, HANDOFF_FILE), renderHandoff(fix));
  io.print("");
  io.print(
    `✎ Wrote ${HANDOFF_FILE}: a task for your own AI tool. When it has written ${fix.component}, prove it with:`,
  );
  io.print(`  ${verifyCommand(fix)}`);
}

/**
 * The per-dataset results, React's warnings, and the verdict. Type errors in
 * the generated code (printed before) turn a same-DOM result into "not done".
 */
/** The proof used text for these: say so, a boolean would look different. */
function printAssumed(fields: readonly string[], io: Io): void {
  if (fields.length === 0) return;
  const more = fields.length - MAX_ASSUMED;
  const names = fields.slice(0, MAX_ASSUMED).join(", ");
  io.print(
    `  Taken to be text or numbers, because the template only prints them: ${names}${more > 0 ? ` and ${String(more)} more` : ""}.`,
  );
  io.print(
    "  React shows a boolean, a list or a date differently. If one of them can be that, prove it with --data.",
  );
}
const MAX_ASSUMED = 8;

export function printVerification(
  report: VerifyReport,
  source: string,
  io: Io,
  typeErrors = 0,
): void {
  io.print("");
  io.print(`Verification (${source}):`);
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
      case "old-page":
        io.print(`  – ${r.name}: ${r.issue.message}`);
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
    !report.verified
      ? "✘ Not verified. See the differences above."
      : typeErrors > 0
        ? `✘ Not done: the DOM is the same, but the code has ${String(typeErrors)} type error(s) (above).`
        : "✔ Verified: the React output matches the original template's output for every dataset that rendered.",
  );
}

/** `views/a.ejs:3:5  UNBALANCED_HTML  <div> (line 3) …` */
export function formatIssue(issue: Issue): string {
  const where = [issue.file, issue.loc?.line, issue.loc?.column]
    .filter((x) => x !== undefined)
    .join(":");
  return `${where ? `${where}  ` : ""}${issue.code}  ${issue.message}`;
}

/** `null` means the file was bad and an error was printed. */
export function readDatasets(path: string, io: Io): Dataset[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(readFileSync(path, "utf8")));
  } catch (e: unknown) {
    io.print(
      `✘ Can't read --data ${path}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
  const datasets = datasetsFromJson(parsed);
  if (!datasets) {
    io.print("✘ --data must be a JSON object, or an array of objects.");
    return null;
  }
  return datasets;
}
