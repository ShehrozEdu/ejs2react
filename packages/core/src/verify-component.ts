// "AI rewrites it, the tool proves it": check a component that someone else
// wrote (an AI tool, or a person) against the original EJS template. Used for
// the templates ejs2react can't convert itself, or didn't get right (ADR-033).

import { convertTemplate, type LoadTemplate } from "./convert";
import type { Issue } from "./issue";
import { tokenizeEjs } from "./parsers/ejs/tokenize";
import { parseIncludeCall } from "./parsers/include";
import { legacyInclude } from "./parsers/parse";
import { isHandlebars, partialNames } from "./parsers/hbs/parse";
import { normalizePath, resolveIncludePath, resolvePartialPath } from "./paths";
import { err, ok, type Result } from "./result";
import type { Dataset } from "./testdata/make";
import type { ComponentModules, ReactRuntime } from "./verify/render-react";
import type { TemplateFiles } from "./verify/render-ejs";
import { verify, type SendPage, type VerifyReport } from "./verify/verify";

export type VerifyComponentInput = {
  /** The page template, e.g. "views/list.ejs". */
  entry: string;
  load: LoadTemplate;
  /** The component to check: its module path, and every module it imports. */
  component: { entry: string; modules: ComponentModules };
  /**
   * Data to render both with. Default: generated from the props ejs2react
   * infers, which needs the template to convert (else NEEDS_DATA).
   */
  datasets?: readonly Dataset[];
  /** The React to render with (default: React 19). */
  react?: ReactRuntime;
  /**
   * "fragment": the component is a page inside an app, which renders what's
   * in <body> (the app owns <html>/<head>/<body> and their attributes).
   */
  shell?: "document" | "fragment";
  /** Prove it with what the app's server would send (ADR-052). */
  send?: SendPage | undefined;
};

export type ComponentCheck = {
  report: VerifyReport;
  datasets: readonly Dataset[];
  /** True when the datasets were generated, not given. */
  inferred: boolean;
  /** Every template rendered: the page and its partials. */
  templates: string[];
};

export async function verifyComponent(
  input: VerifyComponentInput,
): Promise<Result<ComponentCheck, Issue>> {
  const entry = normalizePath(input.entry);
  const files = collectTemplates(entry, input.load);
  if (!files.ok) return files;

  let datasets = input.datasets;
  if (datasets === undefined) {
    // The props come from ejs2react's own reading of the template (page and
    // partials), so the template has to convert; it doesn't have to verify.
    const inferred = await inferDatasets(entry, input.load);
    if (!inferred.ok) return inferred;
    datasets = inferred.value;
  }

  const report = verify({
    ejs: { entry, files: files.value },
    react: input.component,
    datasets,
    normalize: { ignoreShellAttributes: input.shell === "fragment" },
    send: input.send,
    ...(input.react ? { runtime: input.react } : {}),
  });
  return ok({
    report,
    datasets,
    inferred: input.datasets === undefined,
    templates: Object.keys(files.value),
  });
}

/**
 * The page and every partial it includes, transitively, by reading only the
 * include calls. The template doesn't have to convert: that's the point.
 */
export function collectTemplates(
  entry: string,
  load: LoadTemplate,
): Result<TemplateFiles, Issue> {
  const files: Record<string, string> = {};
  const queue: { path: string; from?: string }[] = [
    { path: normalizePath(entry) },
  ];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { path, from } = next;
    if (path in files) continue;
    const source = load(path);
    if (source === undefined) {
      return err({
        code: "INCLUDE_NOT_FOUND",
        message:
          from === undefined
            ? `Template not found: ${path}`
            : `An include points at ${path}, which doesn't exist.`,
        file: from ?? path,
      });
    }
    files[path] = source;
    if (isHandlebars(path)) {
      for (const name of partialNames(source)) {
        const target = resolvePartialPath(
          path,
          name,
          (p) => load(p) !== undefined,
        );
        if (target === undefined)
          return err({
            code: "INCLUDE_NOT_FOUND",
            message: `{{> ${name}}}: no partial named "${name}" next to ${path}, in a partials/ folder, or above them.`,
            file: path,
          });
        queue.push({ path: target, from: path });
      }
      continue;
    }
    const tokens = tokenizeEjs(source);
    if (!tokens.ok) return err({ ...tokens.error, file: path });
    for (const t of tokens.value.map(legacyInclude)) {
      const call = t.kind === "output" ? parseIncludeCall(t.code) : undefined;
      if (call)
        queue.push({ path: resolveIncludePath(path, call.path), from: path });
    }
  }
  return ok(files);
}

/** Test data from the props ejs2react infers, or NEEDS_DATA if it can't. */
async function inferDatasets(
  entry: string,
  load: LoadTemplate,
): Promise<Result<readonly Dataset[], Issue>> {
  const converted = await convertTemplate({ entry, load, verify: false });
  if (!converted.ok) {
    const e = converted.error;
    return err({
      code: "NEEDS_DATA",
      message: `ejs2react can't convert this template (${e.code}: ${e.message}), so it can't make test data for it. Pass sample data that runs every branch (--data).`,
      ...(e.loc ? { loc: e.loc } : {}),
      file: e.file ?? entry,
    });
  }
  return ok(converted.value.datasets);
}
