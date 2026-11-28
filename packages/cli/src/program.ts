import * as clack from "@clack/prompts";
import { Command, Option } from "commander";
import { runCheck } from "./commands/check";
import { runConvert } from "./commands/convert";
import { runFile, type AiOptions, type Io } from "./commands/file";
import { runInit, type Prompter } from "./commands/init";
import { runVerify } from "./commands/verify";
import { AI_FIXERS, type ResolvedConfig } from "./config";
import { CLI_VERSION } from "./version";

/** The real prompts (clack). `init --yes` and tests don't use them. */
const terminalPrompter: Prompter = {
  intro: (title) => {
    clack.intro(title);
  },
  select: async ({ message, options, initialValue }) => {
    const answer = await clack.select({
      message,
      initialValue,
      // clack's option type depends on the value type; ours always has a label
      options: options as clack.Option<typeof initialValue>[],
    });
    return clack.isCancel(answer) ? undefined : answer;
  },
  text: async ({ message, placeholder, initialValue, validate }) => {
    const answer = await clack.text({
      message,
      ...(placeholder !== undefined ? { placeholder } : {}),
      ...(initialValue !== undefined ? { initialValue } : {}),
      ...(validate ? { validate: (v) => validate(v ?? "") } : {}),
    });
    return clack.isCancel(answer) ? undefined : answer;
  },
  note: (message) => {
    clack.note(message);
  },
  outro: (message) => {
    clack.outro(message);
  },
};

/** Settings flags shared by `file` and `convert` (they override the config). */
const languageOption = () =>
  new Option("--language <language>", "component language").choices([
    "typescript",
    "javascript",
  ]);
const reactOption = () =>
  new Option("--react <version>", "React version").choices(["19", "18"]);

/**
 * Only flags the person actually typed count: a flag's default must not
 * override ejs2react.config.ts.
 */
function typed<K extends string>(
  cmd: Command,
  names: readonly K[],
): Partial<Record<K, unknown>> {
  const out: Partial<Record<K, unknown>> = {};
  for (const name of names)
    if (cmd.getOptionValueSource(name) === "cli") {
      const value: unknown = cmd.getOptionValue(name);
      out[name] = value;
    }
  return out;
}

/** The AI fixer's flags, shared by `file` and `convert` (ADR-035, ADR-038). */
type AiFlags = { ai?: string; model?: string; baseUrl?: string };
const aiOption = () =>
  new Option(
    "--ai <fixer>",
    "for pages ejs2react can't convert or verify: ask ollama or an openai-compatible API (each answer is verified, at most 3 tries; key in EJS2REACT_AI_KEY), write a handoff task, or off. Default: ejs2react.config.ts, then off",
  ).choices(AI_FIXERS);
const MODEL_HELP =
  "the --ai model (or aiModel in the config, EJS2REACT_AI_MODEL)";
const BASE_URL_HELP =
  "an OpenAI-compatible API (Groq, OpenRouter…; or aiBaseUrl, EJS2REACT_AI_BASE_URL). Default: ollama's or OpenAI's";

/** The AI flags as settings; unset ones come from the config file. */
function aiOptions(opts: AiFlags): AiOptions {
  const ai = AI_FIXERS.find((f) => f === opts.ai);
  return {
    ...(ai ? { ai } : {}),
    ...(opts.model !== undefined ? { aiModel: opts.model } : {}),
    ...(opts.baseUrl !== undefined ? { aiBaseUrl: opts.baseUrl } : {}),
  };
}

const asLanguage = (v: unknown): ResolvedConfig["language"] | undefined =>
  v === "typescript" || v === "javascript" ? v : undefined;
const asReact = (v: unknown): ResolvedConfig["react"] | undefined =>
  v === "19" ? 19 : v === "18" ? 18 : undefined;

/**
 * Builds the `ejs2react` command-line program.
 * A function (not a module-level object) so each test gets a fresh program.
 * `io` lets tests capture output; by default it prints to the console.
 */
export function createProgram(
  io: Io = {
    cwd: process.cwd(),
    print: (line) => {
      console.log(line);
    },
  },
  prompter: Prompter = terminalPrompter,
): Command {
  const program = new Command();

  program
    .name("ejs2react")
    .description(
      "Migrate Express + EJS apps to React, and prove the converted pages render the same.",
    )
    .version(CLI_VERSION, "-v, --version", "print the version")
    .helpOption("-h, --help", "show help")
    .action(() => {
      program.help();
    });

  program
    .command("init")
    .description(
      "scan the app, ask the setup questions, and save ejs2react.config.ts",
    )
    .argument("[dir]", "the app's folder", ".")
    .option("-y, --yes", "take the recommended answers without asking")
    .option("--force", "replace an existing config file")
    .action(async (dir: string, opts: { yes?: boolean; force?: boolean }) => {
      const yes = opts.yes ?? false;
      if (!yes && prompter === terminalPrompter && !process.stdin.isTTY) {
        io.print(
          "✘ init asks questions, but this isn't an interactive terminal. Add --yes for the recommended answers.",
        );
        process.exitCode = 2;
        return;
      }
      process.exitCode = await runInit(
        dir,
        { yes, force: opts.force ?? false },
        io,
        prompter,
      );
    });

  program
    .command("file")
    .description(
      "convert one EJS template (and its partials) to React, then verify it",
    )
    .argument("<template>", "path to the .ejs page")
    .option(
      "-d, --data <json>",
      "sample data: a JSON object, or an array of objects (default: generated)",
    )
    .option("-o, --out <dir>", "where to write the components", "ejs2react-out")
    .option("--no-verify", "skip rendering and comparing old vs new")
    .option("--no-typecheck", "skip type-checking the generated code")
    .option(
      "--handoff",
      "if it can't convert or verify, write ejs2react-fixes.md: a task for your own AI tool (check its answer with `verify`)",
    )
    .addOption(aiOption())
    .option("--model <name>", MODEL_HELP)
    .option("--base-url <url>", BASE_URL_HELP)
    .option(
      "--layout <file>",
      "Handlebars: the layout the page goes into as {{{body}}} (e.g. views/layout.hbs)",
    )
    .addOption(languageOption())
    .addOption(reactOption())
    .action(
      async (
        template: string,
        opts: {
          data?: string;
          out: string;
          typecheck: boolean;
          handoff?: boolean;
          layout?: string;
          ai?: string;
          model?: string;
          baseUrl?: string;
        },
        cmd: Command,
      ) => {
        const flags = typed(cmd, ["verify", "language", "react"]);
        const language = asLanguage(flags.language);
        const react = asReact(flags.react);
        process.exitCode = await runFile(
          template,
          {
            ...(opts.data !== undefined ? { data: opts.data } : {}),
            out: opts.out,
            typecheck: opts.typecheck,
            handoff: opts.handoff ?? false,
            ...(opts.layout !== undefined ? { layout: opts.layout } : {}),
            ...aiOptions(opts),
            ...(typeof flags.verify === "boolean"
              ? { verify: flags.verify }
              : {}),
            ...(language ? { language } : {}),
            ...(react ? { react } : {}),
          },
          io,
        );
      },
    );

  program
    .command("verify")
    .description(
      "prove that a component you (or your AI tool) wrote renders the same as an EJS template",
    )
    .argument("<template>", "path to the .ejs page")
    .argument("<component>", "the component file (.tsx/.jsx)")
    .option(
      "-d, --data <json>",
      "sample data: a JSON object, or an array of objects (default: generated, if ejs2react can read the template)",
    )
    .option("--no-typecheck", "skip type-checking the component")
    .option(
      "--app",
      "in an app `convert` wrote: the component is a page (compared without <html>/<body>), added to the app once it verifies",
    )
    .addOption(reactOption())
    .action(
      async (
        template: string,
        component: string,
        opts: { data?: string; typecheck: boolean; app?: boolean },
        cmd: Command,
      ) => {
        const react = asReact(typed(cmd, ["react"]).react);
        process.exitCode = await runVerify(
          template,
          component,
          {
            ...(opts.data !== undefined ? { data: opts.data } : {}),
            typecheck: opts.typecheck,
            app: opts.app ?? false,
            ...(react ? { react } : {}),
          },
          io,
        );
      },
    );

  program
    .command("convert")
    .description(
      "convert a whole Express + EJS app to React + an Express API, verify every page, and write MIGRATION_REPORT.html",
    )
    .argument("[dir]", "the app's folder", ".")
    .option(
      "-o, --out <path>",
      "a folder, or a path ending in .zip (default: ejs2react-app)",
    )
    .option("--no-verify", "skip rendering and comparing old vs new")
    .option("--force", "write into an output folder that isn't empty")
    .option(
      "--check",
      "then install, type-check and build the new app, and compare every page with the old one in a browser",
    )
    .option(
      "--handoff",
      "write ejs2react-fixes.md: a task for your own AI tool per page that isn't verified (check each answer with `verify --app`)",
    )
    .addOption(aiOption())
    .option("--model <name>", MODEL_HELP)
    .option("--base-url <url>", BASE_URL_HELP)
    .addOption(languageOption())
    .addOption(reactOption())
    .action(
      async (
        dir: string,
        opts: {
          out?: string;
          force?: boolean;
          check?: boolean;
          handoff?: boolean;
        } & AiFlags,
        cmd: Command,
      ) => {
        const flags = typed(cmd, ["verify", "language", "react"]);
        const language = asLanguage(flags.language);
        const react = asReact(flags.react);
        process.exitCode = await runConvert(
          dir,
          {
            ...(opts.out !== undefined ? { out: opts.out } : {}),
            ...(typeof flags.verify === "boolean"
              ? { verify: flags.verify }
              : {}),
            ...(language ? { language } : {}),
            ...(react ? { react } : {}),
            force: opts.force ?? false,
            check: opts.check ?? false,
            handoff: opts.handoff ?? false,
            ...aiOptions(opts),
          },
          io,
        );
      },
    );

  program
    .command("check")
    .description(
      "on an app `convert` wrote: install, type-check and build it, then compare every page of the old and the new app in a browser",
    )
    .argument("[dir]", "the converted app's folder", ".")
    .option("--no-build", "skip npm install, typecheck and build")
    .option("--max-pages <n>", "how many pages to visit at most", "30")
    .action(async (dir: string, opts: { build: boolean; maxPages: string }) => {
      const maxPages = Number(opts.maxPages);
      if (!Number.isInteger(maxPages) || maxPages < 1) {
        io.print("✘ --max-pages needs a whole number of 1 or more.");
        process.exitCode = 2;
        return;
      }
      process.exitCode = await runCheck(
        dir,
        { build: opts.build, maxPages },
        io,
      );
    });

  return program;
}
