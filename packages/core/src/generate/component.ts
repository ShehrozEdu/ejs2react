// The generate stage: IR → a formatted .tsx file with one React component.

import * as estree from "prettier/plugins/estree";
import * as typescript from "prettier/plugins/typescript";
import * as prettier from "prettier/standalone";
import ts from "typescript";
import type { ShellAttribute } from "../ir/document";
import type { Node } from "../ir/types";
import { inferProps } from "../infer/infer";
import { changesItsData, OWN_COPY_SOURCE } from "./changes";
import { printShape, type NamedTypes, type Shape } from "../infer/types";
import type { Issue } from "../issue";
import { err, ok, type Result } from "../result";
import {
  DOCUMENT_ATTRIBUTES_SOURCE,
  INLINE_HANDLERS_SOURCE,
  IMAGE_HANDLERS_SOURCE,
  printShellAttributes,
  STYLE_TO_OBJECT_SOURCE,
} from "./attributes";
import { componentName } from "./naming";
import { assignedNames } from "./order";
import { randomOnce } from "./once";
import { satisfyStrict } from "./non-null";

export { componentName };
import { propName } from "./own-props";
import {
  ESCAPE_HTML_SOURCE,
  JsxPrinter,
  type Helper,
  type IncludeTarget,
  type RawHtml,
} from "./jsx";

/** React versions we can emit (ADR-008, ADR-030). */
export type ReactVersion = "19" | "18";

/** Everything an emitter needs to write one component file. */
export type ComponentParts = {
  name: string;
  propsTypeName: string;
  propsType: string;
  /** Types the props refer to by name (trees): `type CommentItem = …`. */
  types: readonly string[];
  propNames: readonly string[];
  imports: readonly string[];
  helpers: readonly string[];
  statements: readonly string[];
  jsx: string;
  usesLocals: boolean;
  /** Props the template gives another value: `title = title || "Home"`. */
  changedNames: ReadonlySet<string>;
  /** The template changes its data: work on a copy (see changes.ts). */
  changesData: boolean;
};

/** Writes a component file for one React version. */
export type Emitter = (parts: ComponentParts) => string;

const react19: Emitter = (p) => {
  // (`key` is React's own: that one comes as `key_`)
  const taken = (name: string): string =>
    propName(name) === name ? name : `${propName(name)}: ${name}`;
  const take = (keyword: string, names: readonly string[]): string =>
    names.length > 0
      ? `${keyword} { ${names.map(taken).join(", ")} } = props;`
      : "";
  const renamed = p.propNames
    .filter((name) => propName(name) !== name)
    .map((name) => `${name}: props.${propName(name)}`);
  const locals =
    renamed.length > 0 ? `{ ...props, ${renamed.join(", ")} }` : "props";
  const isChanged = (name: string): boolean => p.changedNames.has(name);
  const destructure = [
    take(
      "const",
      p.propNames.filter((n) => !isChanged(n)),
    ),
    take("let", p.propNames.filter(isChanged)),
  ].join("\n");
  return [
    ...p.imports,
    "",
    ...p.helpers,
    "",
    ...p.types,
    `export type ${p.propsTypeName} = ${p.propsType};`,
    "",
    `export default function ${p.name}(props: ${p.propsTypeName}) {`,
    p.changesData ? "props = ownCopy(props);" : "",
    destructure,
    p.usesLocals ? `const locals = ${locals};` : "",
    ...p.statements,
    `return (${p.jsx});`,
    "}",
  ].join("\n");
};

/**
 * React 18 gets the same code: the components use nothing React 19-only (no
 * `ref` prop, no `use`, no actions), and EJS rendered <title>/<meta> in
 * place, which is what React 18 does. What differs is the renderer that
 * verifies them, and the app runtime (it sets document.title itself).
 */
const react18: Emitter = react19;

/** One emitter per React version. Adding to ReactVersion forces adding it here. */
export const EMITTERS: Record<ReactVersion, Emitter> = {
  "19": react19,
  "18": react18,
};

export type GenerateOptions = {
  /** Component name, e.g. from `componentName("views/user-list.ejs")`. */
  name: string;
  reactVersion?: ReactVersion;
  /** Where an included partial's component lives. Defaults to `./<Name>`. */
  resolveInclude?: (path: string) => IncludeTarget;
  /** Props to use instead of inferring them (e.g. merged with partials). */
  props?: Shape;
  /** Raw HTML output: trust, sanitize or todo (default trust, ADR-042). */
  rawHtml?: RawHtml;
  /** What the page sets on the document's <html> and <body> (ADR-051). */
  shell?: readonly ShellAttribute[];
};

export type GeneratedComponent = {
  name: string;
  /** The formatted .tsx source. */
  code: string;
  props: Shape;
  /** include path → component, for every partial this file renders. */
  includes: ReadonlyMap<string, IncludeTarget>;
  /** Converted, but worth a human look. */
  warnings: Issue[];
};

const HELPER_SOURCE: Record<Helper, string> = {
  styleToObject: STYLE_TO_OBJECT_SOURCE,
  escapeHtml: ESCAPE_HTML_SOURCE,
  inlineHandlers: INLINE_HANDLERS_SOURCE,
  imageHandlers: IMAGE_HANDLERS_SOURCE,
};

const HELPERS = Object.keys(HELPER_SOURCE) as Helper[];

export async function generateComponent(
  nodes: readonly Node[],
  options: GenerateOptions,
): Promise<Result<GeneratedComponent, Issue>> {
  const props = options.props ?? inferProps(nodes);
  const printer = new JsxPrinter(
    options.resolveInclude ?? defaultInclude,
    options.rawHtml,
  );
  // a helper of the app's own is called escapeHtml too: ours gets another name
  const written = JSON.stringify(nodes);
  const isTaken = (h: string): boolean =>
    Object.hasOwn(props, h) || new RegExp(`\\b${h}\\b`).test(written);
  const taken = HELPERS.filter(isTaken);
  printer.renamed = Object.fromEntries(taken.map((h) => [h, `${h}Here`]));
  const ownSource = (h: Helper): string =>
    taken.reduce(
      (code, name) =>
        code.replace(new RegExp(`\\b${name}\\b`, "g"), `${name}Here`),
      HELPER_SOURCE[h],
    );
  const body = printer.body(nodes);
  const { jsx } = body;
  const statements = randomOnce(body.statements);
  const once = statements.some((s, i) => s !== body.statements[i]);
  const shell = printShellAttributes(options.shell ?? []);
  if (shell) statements.push(shell);

  const imports: string[] = [];
  const fromReact = [
    ...(printer.usesFragment ? ["Fragment"] : []),
    ...(shell ? ["useLayoutEffect"] : []),
    ...(once ? ["useState"] : []),
  ];
  if (fromReact.length > 0)
    imports.push(`import { ${fromReact.join(", ")} } from "react";`);
  if (printer.usesSanitizer) imports.push('import DOMPurify from "dompurify";');
  for (const target of printer.includes.values()) {
    if (target.name === options.name) continue; // a partial that includes itself
    imports.push(
      `import ${target.name} from ${JSON.stringify(target.importPath)};`,
    );
  }

  const changesData = changesItsData(statements, jsx);
  const named: NamedTypes = new Map();
  const propsType = printShape(
    Object.fromEntries(
      Object.entries(props).map(([name, field]) => [propName(name), field]),
    ),
    "",
    named,
  );
  const source = EMITTERS[options.reactVersion ?? "19"]({
    name: options.name,
    propsTypeName: `${options.name}Props`,
    propsType,
    types: [...named].map(([name, type]) => `export type ${name} = ${type};\n`),
    // `const title = locals.title || "x"`: the page's own name wins
    propNames: Object.keys(props)
      .filter((name) => !declaredIn(statements).has(name))
      .sort(),
    imports,
    helpers: [
      ...[...printer.helpers].sort().map(ownSource),
      ...(shell ? [DOCUMENT_ATTRIBUTES_SOURCE] : []),
      ...(changesData ? [OWN_COPY_SOURCE] : []),
    ],
    statements,
    jsx,
    changesData,
    changedNames: assignedNames(nodes),
    usesLocals: usesLocals(nodes) || /\blocals\b/.test(shell),
  });

  try {
    const code = await prettier.format(satisfyStrict(source), {
      parser: "typescript",
      plugins: [estree, typescript],
    });
    return ok({
      name: options.name,
      code,
      props,
      includes: printer.includes,
      warnings: printer.warnings,
    });
  } catch (e: unknown) {
    return err({
      code: "GENERATE_FAILED",
      message: `The generated component isn't valid TSX (${e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e)}). This is a bug in ejs2react, or an expression it can't handle.\n\n${source}`,
    });
  }
}

/** The names the component's own statements declare. */
function declaredIn(statements: readonly string[]): Set<string> {
  const names = new Set<string>();
  const add = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else for (const e of name.elements) if (ts.isBindingElement(e)) add(e.name);
  };
  const file = ts.createSourceFile(
    "statements.ts",
    statements.join("\n"),
    ts.ScriptTarget.Latest,
  );
  for (const s of file.statements) {
    if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations) add(d.name);
    if (ts.isFunctionDeclaration(s) && s.name) names.add(s.name.text);
  }
  return names;
}

/** "partials/header" → `import Header from "./partials/Header"` */
function defaultInclude(path: string): IncludeTarget {
  const clean = path.replace(/\.ejs$/, "").replace(/^\.\//, "");
  const parts = clean.split("/");
  const name = componentName(clean);
  parts[parts.length - 1] = name;
  return { name, importPath: `./${parts.join("/")}` };
}

function usesLocals(nodes: readonly Node[]): boolean {
  return /\blocals\b/.test(JSON.stringify(nodes));
}
