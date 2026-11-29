// 3.7: settings, layered: defaults → ejs2react.config.ts → command-line flags.
// The file is validated with zod, so a typo gets a clear message instead of
// being ignored.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import ts from "typescript";
import { z } from "zod";
import { PACKAGE_MANAGERS } from "./app/package-manager";

/** What can be built today; the others are planned (PLAN.md §1). */
export const OUTPUTS = ["react-express", "nextjs", "react"] as const;
export const BUILT_OUTPUTS: ReadonlySet<Output> = new Set([
  "react-express",
  "nextjs", // ADR-045
]);
export const AI_FIXERS = ["off", "handoff", "ollama", "openai"] as const;

export const ConfigSchema = z
  .object({
    /** Question 1: what the app becomes. */
    output: z.enum(OUTPUTS).default("react-express"),
    /** Question 2: the React version the components are written for. */
    react: z
      .union([z.literal(19), z.literal(18)], { error: "must be 19 or 18" })
      .default(19),
    /** Question 3: .tsx with types, or .jsx without. */
    language: z.enum(["typescript", "javascript"]).default("typescript"),
    /** `convert --out`. */
    out: z.string().min(1).default("ejs2react-app"),
    /** Render and compare old vs new while converting. */
    verify: z.boolean().default(true),
    /** Question 4: the app's CSS. "modernize" is planned (PLAN.md §1). */
    styling: z.enum(["keep", "modernize"]).default("keep"),
    /**
     * Question 5: Bootstrap's JavaScript. "keep": its bundle loads once in
     * index.html (ADR-041); "react-bootstrap" is planned.
     */
    bootstrapJs: z.enum(["keep", "react-bootstrap"]).default("keep"),
    /** Question 6: jQuery plugins. "keep": listed for a person; "replace" is planned. */
    jqueryPlugins: z.enum(["keep", "replace"]).default("keep"),
    /**
     * Question 7: raw output (`<%- x %>`, `{{{x}}}`). "trust" as is (the
     * default, as before), "sanitize" with DOMPurify, "todo" as is with a
     * TODO in the code (ADR-042).
     */
    rawHtml: z.enum(["trust", "sanitize", "todo"]).default("trust"),
    /**
     * Question 9: the converted app's package manager. Unset: the one the
     * project's lockfile shows, else npm (ADR-043).
     */
    packageManager: z.enum(PACKAGE_MANAGERS).optional(),
    /**
     * Question 8: pages ejs2react can't convert or prove. "handoff": a task
     * for your own AI tool; "ollama"/"openai": ask that model (ADR-035).
     */
    ai: z.enum(AI_FIXERS).default("off"),
    /** The model for "ollama"/"openai". */
    aiModel: z.string().min(1).optional(),
    /** An OpenAI-compatible API's URL (Groq, OpenRouter…). */
    aiBaseUrl: z.url().optional(),
  })
  .strict();

/** What a person writes in ejs2react.config.ts (everything optional). */
export type Ejs2ReactConfig = z.input<typeof ConfigSchema>;
/** After defaults: every setting has a value. */
export type ResolvedConfig = z.output<typeof ConfigSchema>;
export type Output = (typeof OUTPUTS)[number];

/**
 * For editors: `export default defineConfig({ … })` gets autocomplete and
 * type errors. At runtime it returns its argument unchanged.
 */
export function defineConfig(config: Ejs2ReactConfig): Ejs2ReactConfig {
  return config;
}

export const CONFIG_FILES = [
  "ejs2react.config.ts",
  "ejs2react.config.mts",
  "ejs2react.config.js",
  "ejs2react.config.mjs",
  "ejs2react.config.cjs",
  "ejs2react.config.json",
] as const;

export type LoadedConfig = {
  config: ResolvedConfig;
  /** The file it came from; undefined: only defaults. */
  file?: string;
};

/**
 * Find and read the config file in `dir`, then apply `flags` on top. Errors
 * (bad syntax, unknown keys, wrong values) come back as one readable message.
 */
export function loadConfig(
  dir: string,
  flags: Partial<ResolvedConfig> = {},
): { ok: true; value: LoadedConfig } | { ok: false; error: string } {
  const file = CONFIG_FILES.find((f) => existsSync(join(dir, f)));
  let raw: unknown = {};
  if (file) {
    try {
      raw = readConfigFile(join(dir, file));
    } catch (e: unknown) {
      return {
        ok: false,
        error: `${file} couldn't be loaded: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      error: `${file ?? "config"} has a problem:\n${parsed.error.issues
        .map((i) => `  - ${i.path.join(".") || "(file)"}: ${i.message}`)
        .join("\n")}`,
    };
  const config = { ...parsed.data, ...definedOnly(flags) };
  return { ok: true, value: file ? { config, file } : { config } };
}

/** `{ out: undefined }` must not wipe the file's `out`. */
function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/**
 * Run a config file and return its default export. TypeScript is stripped
 * with the compiler ejs2react ships with, and `import … from "ejs2react"`
 * gets the real `defineConfig`, so it works under `npx` too, when ejs2react
 * isn't installed in the project.
 */
function readConfigFile(path: string): unknown {
  const source = stripBom(readFileSync(path, "utf8"));
  if (path.endsWith(".json")) return JSON.parse(source) as unknown;
  const js = ts.transpileModule(source, {
    // as .ts: TypeScript keeps .mjs/.mts as ES modules whatever `module` says,
    // and `new Function` below needs CommonJS
    fileName: "ejs2react.config.ts",
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const realRequire = createRequire(path);
  const fakeRequire = (id: string): unknown =>
    id === "ejs2react" ? { defineConfig } : realRequire(id);
  const module = { exports: {} as Record<string, unknown> };
  // Running the user's own config file, the way every JS tool does.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const run = new Function("require", "module", "exports", js) as (
    require: (id: string) => unknown,
    module: { exports: Record<string, unknown> },
    exports: Record<string, unknown>,
  ) => void;
  run(fakeRequire, module, module.exports);
  const exported = module.exports;
  return "default" in exported ? exported.default : exported;
}

/**
 * Text without a leading byte-order mark. Windows PowerShell 5.1 writes one
 * with `Set-Content -Encoding utf8`, and JSON.parse rejects it.
 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The text `init` writes. */
export function renderConfigFile(config: Ejs2ReactConfig): string {
  const lines = Object.entries(config).map(
    ([k, v]) => `  ${k}: ${JSON.stringify(v)},`,
  );
  return `import { defineConfig } from "ejs2react";

// Settings for \`ejs2react convert\` and \`ejs2react file\`. Flags on the
// command line win over this file. Docs: https://github.com/ShehrozEdu/ejs2react
export default defineConfig({
${lines.join("\n")}
});
`;
}
