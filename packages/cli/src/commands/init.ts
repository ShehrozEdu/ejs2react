// 3.8: `ejs2react init [dir]`: scan the app, ask setup questions 1–3 and 8
// with the recommended answer preselected, and save ejs2react.config.ts.
// (Questions 4–7 and 9 are planned, not built: PLAN.md §1.)

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { scanApp } from "../app/scan";
import { detectLibraries, type LibraryId } from "../app/libraries";
import {
  detectPackageManager,
  PACKAGE_MANAGERS,
  type PackageManager,
} from "../app/package-manager";
import { isCode } from "../app/typescript";
import { findTemplates } from "../app/views";
import {
  BUILT_OUTPUTS,
  CONFIG_FILES,
  renderConfigFile,
  type Ejs2ReactConfig,
  type ResolvedConfig,
} from "../config";
import type { Io } from "./file";

export type Choice<T> = {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
};

/** The prompts init needs; tests pass canned answers. `undefined`: cancelled. */
export type Prompter = {
  intro: (title: string) => void;
  select: <T>(q: {
    message: string;
    options: Choice<T>[];
    initialValue: T;
  }) => Promise<T | undefined>;
  /** A typed answer; `validate` returns a message for a bad one. */
  text: (q: {
    message: string;
    placeholder?: string;
    initialValue?: string;
    validate?: (value: string) => string | undefined;
  }) => Promise<string | undefined>;
  note: (message: string) => void;
  outro: (message: string) => void;
};

export type InitOptions = {
  /** Take every recommended answer without asking. */
  yes: boolean;
  /** Replace an existing config file. */
  force: boolean;
};

export async function runInit(
  dir: string | undefined,
  options: InitOptions,
  io: Io,
  prompter: Prompter,
): Promise<number> {
  const root = resolve(io.cwd, dir ?? ".");
  if (!existsSync(root)) {
    io.print(`✘ Not a folder: ${dir ?? "."}`);
    return 2;
  }
  const existing = CONFIG_FILES.find((f) => existsSync(join(root, f)));
  if (existing && !options.force) {
    io.print(
      `✘ ${existing} already exists. Edit it, or add --force to start over.`,
    );
    return 2;
  }

  // 1. Scan first, so the questions can say what was found
  const files = readJsAndTemplates(root);
  const scanned = scanApp(new Map([...files].filter(([p]) => !isTemplate(p))));
  const found = scanned.ok
    ? `Express app in ${scanned.value.entry}: ${scanned.value.routes.length} routes, ${findTemplates(files.keys(), scanned.value).length} templates`
    : "no Express app found (fine for `ejs2react file`)";

  // 2. Questions 1–3
  const answers: ResolvedConfig = {
    output: "react-express",
    react: 19,
    language: "typescript",
    out: "ejs2react-app",
    verify: true,
    styling: "keep",
    bootstrapJs: "keep",
    jqueryPlugins: "keep",
    rawHtml: "trust",
    ai: "off",
  };
  // Question 7 only when a template prints raw HTML (<%- x %>, {{{x}}}); an
  // include isn't raw output
  const printsRawHtml = [...files].some(
    ([p, s]) =>
      isTemplate(p) &&
      (/<%-(?!\s*include\b)/.test(s) || /\{\{\{|\{\{~?&/.test(s)),
  );
  // Questions 5 and 6 are only asked when the app uses those libraries
  const libraries = detectLibraries(
    new Map([...files].filter(([p]) => isTemplate(p))),
    packageDeps(root),
  );
  const uses = (ids: readonly LibraryId[]) =>
    libraries.some((d) => ids.includes(d.id));
  const asked = { bootstrapJs: false, jqueryPlugins: false, rawHtml: false };
  if (!options.yes) {
    prompter.intro(`ejs2react init: ${found}`);
    const output = await prompter.select<ResolvedConfig["output"]>({
      message: "1. What should the app become?",
      initialValue: "react-express",
      options: (
        [
          {
            value: "react-express",
            label: "React + Express API",
            hint: scanned.ok ? "recommended: Express routes found" : "",
          },
          {
            value: "nextjs",
            label: "Next.js (App Router)",
            hint: "server-rendered pages, React 19, TypeScript",
          },
          { value: "react", label: "React only", hint: "planned" },
        ] satisfies Choice<ResolvedConfig["output"]>[]
      ).map((o) => ({ ...o, disabled: !BUILT_OUTPUTS.has(o.value) })),
    });
    if (output === undefined) return cancelled(io);
    const react = await prompter.select<ResolvedConfig["react"]>({
      message: "2. Which React version?",
      initialValue: 19,
      options: [
        { value: 19, label: "React 19", hint: "recommended" },
        { value: 18, label: "React 18", hint: "react-router 7 in the app" },
      ],
    });
    if (react === undefined) return cancelled(io);
    const language = await prompter.select<ResolvedConfig["language"]>({
      message: "3. Which language for the components?",
      initialValue: "typescript",
      options: [
        {
          value: "typescript",
          label: "TypeScript (.tsx)",
          hint: "recommended: typed props",
        },
        {
          value: "javascript",
          label: "JavaScript (.jsx)",
          hint: "the same code, without types",
        },
      ],
    });
    if (language === undefined) return cancelled(io);
    Object.assign(answers, { output, react, language });

    // Questions 4–6: only "keep" is built; the rest are shown as planned
    const styling = await prompter.select<ResolvedConfig["styling"]>({
      message: "4. The app's CSS?",
      initialValue: "keep",
      options: [
        {
          value: "keep",
          label: "Keep it as it is",
          hint: "recommended: the same stylesheets",
        },
        {
          value: "modernize",
          label: "Modernize it",
          hint: "planned",
          disabled: true,
        },
      ],
    });
    if (styling === undefined) return cancelled(io);
    answers.styling = styling;
    if (uses(["bootstrapJs"])) {
      const bootstrapJs = await prompter.select<ResolvedConfig["bootstrapJs"]>({
        message: "5. Bootstrap's JavaScript (found in your templates)?",
        initialValue: "keep",
        options: [
          {
            value: "keep",
            label: "Keep the bundle",
            hint: "recommended: loaded once in index.html, data-bs-* keeps working",
          },
          {
            value: "react-bootstrap",
            label: "Use react-bootstrap",
            hint: "planned",
            disabled: true,
          },
        ],
      });
      if (bootstrapJs === undefined) return cancelled(io);
      answers.bootstrapJs = bootstrapJs;
      asked.bootstrapJs = true;
    }
    if (uses(["jquery", "select2", "dataTables", "chartJs", "htmx"])) {
      const jqueryPlugins = await prompter.select<
        ResolvedConfig["jqueryPlugins"]
      >({
        message: "6. jQuery and page plugins (found in your templates)?",
        initialValue: "keep",
        options: [
          {
            value: "keep",
            label: "Keep them as legacy",
            hint: "recommended: jQuery loads once; plugins are listed in the report",
          },
          {
            value: "replace",
            label: "Replace the known ones",
            hint: "planned",
            disabled: true,
          },
        ],
      });
      if (jqueryPlugins === undefined) return cancelled(io);
      answers.jqueryPlugins = jqueryPlugins;
      asked.jqueryPlugins = true;
    }

    if (printsRawHtml) {
      const rawHtml = await prompter.select<ResolvedConfig["rawHtml"]>({
        message:
          "7. Raw HTML output (<%- x %> / {{{x}}}, found in your templates)?",
        initialValue: "sanitize",
        options: [
          {
            value: "sanitize",
            label: "Sanitize it with DOMPurify",
            hint: "recommended: removes scripts and event handlers in it",
          },
          {
            value: "trust",
            label: "Trust it (dangerouslySetInnerHTML)",
            hint: "the same HTML as before, as is",
          },
          {
            value: "todo",
            label: "Trust it, and leave a TODO in the code",
            hint: "decide page by page later",
          },
        ],
      });
      if (rawHtml === undefined) return cancelled(io);
      answers.rawHtml = rawHtml;
      asked.rawHtml = true;
    }

    // Question 8 (ADR-038)
    const ai = await askAi(prompter);
    if (ai === undefined) return cancelled(io);
    Object.assign(answers, ai);

    // Question 9 (ADR-043): what the lockfile says, preselected
    const detected = detectPackageManager((f) => existsSync(join(root, f)));
    const recommended: PackageManager =
      detected === undefined || detected === "bun" ? "npm" : detected;
    const pm = await prompter.select<PackageManager | "bun">({
      message: `9. Package manager for the new app${detected ? ` (${detected} found from the lockfile)` : ""}?`,
      initialValue: recommended,
      options: [
        ...PACKAGE_MANAGERS.map((m) => ({
          value: m,
          label: m,
          ...(m === recommended ? { hint: "recommended" } : {}),
        })),
        { value: "bun", label: "bun", hint: "planned", disabled: true },
      ],
    });
    if (pm === undefined) return cancelled(io);
    if (pm !== "bun") answers.packageManager = pm;
  }

  // 3. Save the answers, even when they're the defaults, so the file shows
  // what was chosen. Never a key: that stays in EJS2REACT_AI_KEY.
  const config: Ejs2ReactConfig = {
    output: answers.output,
    react: answers.react,
    language: answers.language,
    styling: answers.styling,
    ...(asked.bootstrapJs ? { bootstrapJs: answers.bootstrapJs } : {}),
    ...(asked.jqueryPlugins ? { jqueryPlugins: answers.jqueryPlugins } : {}),
    ...(asked.rawHtml ? { rawHtml: answers.rawHtml } : {}),
    ...(answers.packageManager
      ? { packageManager: answers.packageManager }
      : {}),
    ai: answers.ai,
    ...(answers.aiModel !== undefined ? { aiModel: answers.aiModel } : {}),
    ...(answers.aiBaseUrl !== undefined
      ? { aiBaseUrl: answers.aiBaseUrl }
      : {}),
  };
  const target = join(root, "ejs2react.config.ts");
  writeFileSync(target, renderConfigFile(config));
  const message = `Saved ${relative(io.cwd, target) || "ejs2react.config.ts"}. Next: ejs2react convert${dir ? ` ${dir}` : ""}`;
  if (options.yes) io.print(`✔ ${message}`);
  else prompter.outro(message);
  return 0;
}

type AiAnswers = Pick<ResolvedConfig, "ai" | "aiModel" | "aiBaseUrl">;

/** Question 8, and the model (and API) when a model is picked. */
async function askAi(prompter: Prompter): Promise<AiAnswers | undefined> {
  const ai = await prompter.select<ResolvedConfig["ai"]>({
    message:
      "8. Pages ejs2react can't convert or prove: what should happen to them?",
    initialValue: "off",
    options: [
      {
        value: "off",
        label: "Nothing: list them in the report",
        hint: "recommended to start",
      },
      {
        value: "handoff",
        label: "Write a task for my own AI tool",
        hint: "ejs2react-fixes.md; `verify` proves its answer",
      },
      {
        value: "ollama",
        label: "Ask a local model (ollama)",
        hint: "nothing leaves your machine",
      },
      {
        value: "openai",
        label: "Ask an OpenAI-compatible API",
        hint: "OpenAI, Groq, OpenRouter…; key in EJS2REACT_AI_KEY",
      },
    ],
  });
  if (ai === undefined) return undefined;
  if (ai === "off" || ai === "handoff") return { ai };

  const aiModel = await prompter.text({
    message: "Which model?",
    placeholder: ai === "ollama" ? "one from `ollama list`" : "its model id",
    validate: (v) => (v.trim() ? undefined : "A model name is needed."),
  });
  if (aiModel === undefined) return undefined;
  if (ai === "ollama") return { ai, aiModel: aiModel.trim() };

  const aiBaseUrl = await prompter.text({
    message: "The API's base URL?",
    initialValue: "https://api.openai.com/v1",
    validate: (v) => (URL.canParse(v.trim()) ? undefined : "That isn't a URL."),
  });
  if (aiBaseUrl === undefined) return undefined;
  prompter.note(
    "Put the API key in the EJS2REACT_AI_KEY environment variable. It's never saved in the config file.",
  );
  return { ai, aiModel: aiModel.trim(), aiBaseUrl: aiBaseUrl.trim() };
}

function cancelled(io: Io): number {
  io.print("Cancelled; nothing was saved.");
  return 1;
}

/** package.json's dependency names, for the library registry. */
function packageDeps(root: string): string[] {
  try {
    const raw: unknown = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
    if (typeof raw !== "object" || raw === null) return [];
    const keys = (v: unknown) =>
      typeof v === "object" && v !== null ? Object.keys(v) : [];
    return [
      ...("dependencies" in raw ? keys(raw.dependencies) : []),
      ...("devDependencies" in raw ? keys(raw.devDependencies) : []),
    ];
  } catch {
    return [];
  }
}

const isTemplate = (path: string) => /\.(ejs|hbs|handlebars|html?)$/.test(path);

/** Server code and templates (the scan needs nothing else). */
function readJsAndTemplates(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (folder: string) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const full = join(folder, e.name);
      if (e.isDirectory()) walk(full);
      else if (
        isCode(e.name) ||
        isTemplate(e.name) ||
        full === join(root, "tsconfig.json")
      )
        files.set(
          relative(root, full).split(sep).join("/"),
          readFileSync(full, "utf8"),
        );
    }
  };
  walk(root);
  return files;
}
