// Render the GENERATED components: transpile each TSX module in memory
// (ts.transpileModule, browser-safe), run it with a tiny CommonJS loader,
// and call renderToStaticMarkup.

import { asProps } from "../generate/own-props";
import { ANOTHER, drawsAtRandom, withRandom } from "./random";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { Issue } from "../issue";
import { err, ok, type Result } from "../result";
import { joinPath, dirname, normalizePath } from "../paths";

/** TSX sources by module path without extension, e.g. { "partials/Header": "…" }. */
export type ComponentModules = Readonly<Record<string, string>>;

export type ReactRender = {
  html: string;
  /** The same without what raw HTML holds: only React's own elements. */
  outline: string;
  /** console.error output from React */ warnings: string[];
};

type ModuleRecord = { exports: Record<string, unknown> };

/**
 * The React a component is rendered with. React 19 by default; the CLI
 * passes React 18 from @ejs2react/react18 (ADR-030). Loosely typed: core
 * has only React 19's types, and the generated code reaches React only
 * through `require` below.
 */
export type ReactRuntime = {
  /** e.g. "19.3.1" */
  version: string;
  /** What `require("react")` returns inside the generated code. */
  React: unknown;
  /** What `require("react/jsx-runtime")` returns. */
  jsxRuntime: unknown;
  createElement: (type: unknown, props: unknown) => unknown;
  renderToStaticMarkup: (element: never) => string;
};

export const REACT_19: ReactRuntime = {
  version: React.version,
  React,
  jsxRuntime,
  createElement: React.createElement as ReactRuntime["createElement"],
  renderToStaticMarkup:
    renderToStaticMarkup as ReactRuntime["renderToStaticMarkup"],
};

/** "18.3.1" → "18"; the emitter for that major version. */
export function majorOf(runtime: ReactRuntime): string {
  return runtime.version.split(".")[0] ?? "";
}

const COMPILER_OPTIONS: ts.CompilerOptions = {
  jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  esModuleInterop: true,
};

/**
 * Names the component can't see while it's proven. A browser doesn't have
 * them either, and the AI fixer's answers run here: a model (or a page's text
 * that fools it) must not get at the files or the keys on this machine.
 */
const HIDDEN = [
  "process",
  "global",
  "globalThis",
  "Buffer",
  "fetch",
  "WebSocket",
  "XMLHttpRequest",
  "Function",
  "setImmediate",
];

/**
 * Run `body` while no text can become code: `f.constructor("return process")`
 * would get around HIDDEN. Rendering is synchronous, so nothing else runs.
 */
function withoutEval<T>(body: () => T): T {
  const prototypes = [
    Object.getPrototypeOf(function () {}),
    Object.getPrototypeOf(async function () {}),
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function* () {}),
  ] as object[];
  const before = prototypes.map((p) =>
    Object.getOwnPropertyDescriptor(p, "constructor"),
  );
  for (const p of prototypes)
    Object.defineProperty(p, "constructor", {
      value: undefined,
      configurable: true,
    });
  try {
    return body();
  } finally {
    prototypes.forEach((p, i) => {
      const d = before[i];
      if (d) Object.defineProperty(p, "constructor", d);
    });
  }
}

/** `eval` and `import()` can't be hidden by name: refuse them. */
function refuseEval(source: ts.SourceFile): void {
  const visit = (n: ts.Node): void => {
    if (
      (ts.isIdentifier(n) && n.text === "eval") ||
      (n.kind === ts.SyntaxKind.ImportKeyword &&
        ts.isCallExpression(n.parent)) ||
      (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword)
    )
      throw new Error(
        `the component uses ${n.getText(source)}, which isn't allowed while it's proven`,
      );
    ts.forEachChild(n, visit);
  };
  visit(source);
}

type Compiled = (
  require: (spec: string) => unknown,
  module: ModuleRecord,
  exports: Record<string, unknown>,
) => void;

/**
 * A page is rendered with some forty sets of data, and shares its header and
 * layout with every other page: each module is compiled once. By its source,
 * so one with the same path and other code is another one.
 */
const COMPILED = new Map<string, Compiled>();
const MOST_COMPILED = 1000;

function compile(path: string, source: string): Compiled {
  const known = COMPILED.get(source);
  if (known) return known;
  refuseEval(
    ts.createSourceFile(
      `${path}.tsx`,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
  );
  const js = ts.transpileModule(source, {
    compilerOptions: COMPILER_OPTIONS,
    fileName: `${path}.tsx`,
  }).outputText;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs code we just generated and transpiled ourselves, the whole point of the verifier
  const compiled = new Function(
    "require",
    "module",
    "exports",
    ...HIDDEN,
    // strict: a plain call's `this` isn't the global object
    `"use strict";\n${js}`,
  ) as Compiled;
  if (COMPILED.size >= MOST_COMPILED)
    for (const oldest of COMPILED.keys()) {
      COMPILED.delete(oldest);
      break;
    }
  COMPILED.set(source, compiled);
  return compiled;
}

/** The JSX functions, leaving out raw HTML when asked. */
function withOutline(jsxRuntime: unknown, on: () => boolean): unknown {
  if (typeof jsxRuntime !== "object" || jsxRuntime === null) return jsxRuntime;
  const wrap =
    (make: (...args: unknown[]) => unknown) =>
    (type: unknown, props: object, ...rest: unknown[]) =>
      on() &&
      typeof type === "string" &&
      type !== "script" &&
      type !== "style" &&
      "dangerouslySetInnerHTML" in props
        ? make(type, { ...props, dangerouslySetInnerHTML: undefined }, ...rest)
        : make(type, props, ...rest);
  return Object.fromEntries(
    Object.entries(jsxRuntime).map(([name, value]: [string, unknown]) => [
      name,
      typeof value === "function"
        ? wrap(value as Parameters<typeof wrap>[0])
        : value,
    ]),
  );
}

export function renderReact(
  entry: string,
  modules: ComponentModules,
  props: Record<string, unknown>,
  runtime: ReactRuntime = REACT_19,
): Result<ReactRender, Issue> {
  const sources = new Map(
    Object.entries(modules).map(([p, s]) => [normalizePath(p), s]),
  );
  const cache = new Map<string, ModuleRecord>();
  let outlining = false;
  const jsxRuntime = withOutline(runtime.jsxRuntime, () => outlining);

  const load = (path: string): ModuleRecord => {
    const cached = cache.get(path);
    if (cached) return cached;
    const source = sources.get(path);
    if (source === undefined)
      throw new Error(`Generated module not found: ${path}`);
    const record: ModuleRecord = { exports: {} };
    cache.set(path, record);
    const require = (spec: string): unknown => {
      if (spec === "react") return runtime.React;
      if (spec === "react/jsx-runtime") return jsxRuntime;
      // Sanitizing isn't part of the proof (ADR-042): it only removes what's
      // dangerous, which the test data doesn't hold, and it needs a DOM
      if (spec === "dompurify")
        return {
          __esModule: true, // so `import DOMPurify from` gets `default`
          default: { sanitize: (html: unknown) => String(html) },
        };
      if (spec.startsWith("."))
        return load(
          joinPath(dirname(path), spec.replace(/\.(tsx|jsx|ts|js)$/, "")),
        ).exports;
      throw new Error(`Generated code imports an unknown module: ${spec}`);
    };
    const run = compile(path, source);
    withoutEval(() => {
      run(require, record, record.exports);
    });
    return record;
  };

  const warnings: string[] = [];
  const originalError = console.error;
  try {
    const component = load(normalizePath(entry)).exports.default;
    if (typeof component !== "function")
      throw new Error(`${entry} has no default export component`);
    // React reports problems (missing keys, bad nesting) through console.error.
    console.error = (...args: unknown[]) => {
      const text = args.map(String).join(" ");
      // React 18 says a layout effect does nothing on a server. That's right,
      // and fine: the page's <body> attributes are set in the browser.
      if (text.includes("useLayoutEffect does nothing on the server")) return;
      warnings.push(text);
    };
    const draw = (): string =>
      withoutEval(() =>
        runtime.renderToStaticMarkup(
          runtime.createElement(component, asProps(props)) as never,
        ),
      );
    const html = draw();
    // React may draw a page again with the same props (always, in development)
    const second = Object.values(modules).some(drawsAtRandom)
      ? withRandom(ANOTHER, draw)
      : draw();
    if (second !== html)
      throw new Error(
        Object.values(modules).some(drawsAtRandom)
          ? "it shows a random value, another one each time. So it can't be proven the same as the old page. Make the value in the route, and give it to the page."
          : "drawn a second time with the same props, it shows something else. It probably changes its props (a sort, a push): change a copy.",
      );
    outlining = true;
    return ok({ html, outline: draw(), warnings });
  } catch (e: unknown) {
    return err({
      code: "REACT_RENDER_FAILED",
      message: `The generated component failed to render: ${e instanceof Error ? e.message : String(e)}`,
    });
  } finally {
    console.error = originalError;
  }
}
