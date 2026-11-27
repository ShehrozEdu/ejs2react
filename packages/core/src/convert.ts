// Level 1, end to end: one page template (plus every partial it includes)
// → React components → verified against the original with the same data.

import { parseExpressionAt } from "acorn";
import {
  componentName,
  generateComponent,
  type GeneratedComponent,
} from "./generate/component";
import type { IncludeTarget } from "./generate/jsx";
import { inferProps } from "./infer/infer";
import { combineShapes, type Shape } from "./infer/types";
import type { Node } from "./ir/types";
import { walk } from "./ir/walk";
import type { Issue } from "./issue";
import { err, ok, type Result } from "./result";
import { parseTemplate } from "./parsers/parse";
import {
  dirname,
  joinPath,
  normalizePath,
  relativePath,
  resolveIncludePath,
} from "./paths";
import { makeDatasets, type Dataset } from "./testdata/make";
import { verify, type VerifyReport } from "./verify/verify";

/** Reads a template by "/"-separated path; `undefined` if it doesn't exist. */
export type LoadTemplate = (path: string) => string | undefined;

export type ConvertInput = {
  /** Path of the page template, e.g. "views/index.ejs". */
  entry: string;
  load: LoadTemplate;
  /** Data to verify with. Default: generated from the inferred props. */
  datasets?: readonly Dataset[];
  /** Set to false to skip rendering and diffing. */
  verify?: boolean;
};

export type ConvertedFile = {
  /** The template it came from, e.g. "views/partials/header.ejs". */
  template: string;
  /** Output module path without extension, relative to the page's folder. */
  module: string;
  component: GeneratedComponent;
};

export type ConvertResult = {
  /** The page first, then partials in the order they were found. */
  files: ConvertedFile[];
  warnings: Issue[];
  /** The props the whole page needs (page + partials), used for test data. */
  props: Shape;
  datasets: readonly Dataset[];
  report: VerifyReport | undefined;
};

type Parsed = {
  path: string;
  nodes: Node[];
  includes: Map<string, string>; /* include path → template path */
};

export async function convertTemplate(
  input: ConvertInput,
): Promise<Result<ConvertResult, Issue>> {
  const entry = normalizePath(input.entry);
  const root = dirname(entry);

  // 1. Parse the page and, transitively, every partial it includes.
  const parsed = new Map<string, Parsed>();
  const sources: Record<string, string> = {};
  const queue = [entry];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (parsed.has(path)) continue;
    const source = input.load(path);
    if (source === undefined) {
      return err({
        code: "INCLUDE_NOT_FOUND",
        message: `Template not found: ${path}`,
        file: path,
      });
    }
    sources[path] = source;
    const nodes = parseTemplate(source);
    if (!nodes.ok) return err({ ...nodes.error, file: path });

    const includes = new Map<string, string>();
    let missing: Issue | undefined;
    walk(nodes.value, (n) => {
      if (n.kind !== "include" || includes.has(n.path)) return;
      const target = resolveIncludePath(path, n.path);
      if (input.load(target) === undefined) {
        missing ??= {
          code: "INCLUDE_NOT_FOUND",
          message: `include("${n.path}") → ${target} doesn't exist.`,
          loc: n.loc,
          file: path,
        };
        return;
      }
      includes.set(n.path, target);
      queue.push(target);
    });
    if (missing) return err(missing);
    parsed.set(path, { path, nodes: nodes.value, includes });
  }

  // 2. Each template's props: its own, plus what its partials need from the
  //    shared data (minus keys the include call passes explicitly).
  const propsMemo = new Map<string, Shape>();
  const propsOf = (path: string, visiting: Set<string>): Shape => {
    const memo = propsMemo.get(path);
    if (memo) return memo;
    const file = parsed.get(path);
    if (!file || visiting.has(path)) return {}; // recursive partials: already counted
    visiting.add(path);
    let shape = inferProps(file.nodes, {
      includeShape: (includePath) => {
        const target = file.includes.get(includePath);
        return target ? propsOf(target, visiting) : undefined;
      },
    });
    walk(file.nodes, (n) => {
      if (n.kind !== "include") return;
      const target = file.includes.get(n.path);
      if (!target) return;
      const passed = argKeys(n.args);
      const child = Object.fromEntries(
        Object.entries(propsOf(target, visiting)).filter(
          ([k]) => !passed.has(k),
        ),
      );
      shape = combineShapes(shape, child);
    });
    visiting.delete(path);
    propsMemo.set(path, shape);
    return shape;
  };

  // 3. Generate one component per template.
  const moduleOf = (template: string): string => {
    const rel = relativePath(root, template).replace(/\.ejs$/, "");
    const dir = dirname(rel);
    return joinPath(dir, componentName(rel));
  };
  const files: ConvertedFile[] = [];
  const warnings: Issue[] = [];
  for (const file of parsed.values()) {
    const self = moduleOf(file.path);
    const usedNames = new Set<string>([componentName(file.path)]);
    const targets = new Map<string, IncludeTarget>();
    for (const [includePath, template] of file.includes) {
      const module = moduleOf(template);
      let name = componentName(template);
      for (let i = 2; usedNames.has(name) && module !== self; i++)
        name = `${componentName(template)}${i}`;
      usedNames.add(name);
      const rel = relativePath(dirname(self), module);
      targets.set(includePath, {
        name,
        importPath: rel.startsWith(".") ? rel : `./${rel}`,
      });
    }
    const generated = await generateComponent(file.nodes, {
      name: componentName(file.path),
      props: propsOf(file.path, new Set()),
      resolveInclude: (p) =>
        targets.get(p) ?? {
          name: componentName(p),
          importPath: `./${componentName(p)}`,
        },
    });
    if (!generated.ok) return err({ ...generated.error, file: file.path });
    warnings.push(
      ...generated.value.warnings.map((w) => ({ ...w, file: file.path })),
    );
    files.push({
      template: file.path,
      module: self,
      component: generated.value,
    });
  }

  // 4. Verify: same data through the old EJS and the new React.
  const props = propsOf(entry, new Set());
  const datasets = input.datasets ?? makeDatasets(props);
  const report =
    input.verify === false
      ? undefined
      : verify({
          ejs: { entry, files: sources },
          react: {
            entry: moduleOf(entry),
            modules: Object.fromEntries(
              files.map((f) => [f.module, f.component.code]),
            ),
          },
          datasets,
        });

  return ok({ files, warnings, props, datasets, report });
}

/** Keys of an object literal passed to include(): `{ title: "x", user }` → title, user */
function argKeys(args: string | undefined): Set<string> {
  const keys = new Set<string>();
  if (!args) return keys;
  try {
    const e = parseExpressionAt(args, 0, { ecmaVersion: "latest" });
    if (e.type !== "ObjectExpression") return keys;
    for (const p of e.properties) {
      if (p.type === "Property" && !p.computed && p.key.type === "Identifier")
        keys.add(p.key.name);
    }
  } catch {
    // not an object literal: nothing is known to be passed
  }
  return keys;
}
