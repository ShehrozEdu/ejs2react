// 3.8: `ejs2react init [dir]`: scan the app, ask setup questions 1–3 and 8
// with the recommended answer preselected, and save ejs2react.config.ts.
// (Questions 4–7 and 9 are planned, not built: PLAN.md §1.)

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { scanApp } from "../app/scan";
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
  const scanned = scanApp(
    new Map([...files].filter(([p]) => /\.(c|m)?js$/.test(p))),
  );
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
    ai: "off",
  };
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
          { value: "nextjs", label: "Next.js (App Router)", hint: "planned" },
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

    // Questions 4–7 are planned (PLAN.md §1); 8 is built (ADR-038).
    const ai = await askAi(prompter);
    if (ai === undefined) return cancelled(io);
    Object.assign(answers, ai);
  }

  // 3. Save the answers, even when they're the defaults, so the file shows
  // what was chosen. Never a key: that stays in EJS2REACT_AI_KEY.
  const config: Ejs2ReactConfig = {
    output: answers.output,
    react: answers.react,
    language: answers.language,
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

/** Server JS and templates (the scan needs nothing else). */
function readJsAndTemplates(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (folder: string) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const full = join(folder, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.((c|m)?js|ejs|html?)$/.test(e.name))
        files.set(
          relative(root, full).split(sep).join("/"),
          readFileSync(full, "utf8"),
        );
    }
  };
  walk(root);
  return files;
}
