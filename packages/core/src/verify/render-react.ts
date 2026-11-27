// Render the GENERATED components: transpile each TSX module in memory
// (ts.transpileModule, browser-safe), run it with a tiny CommonJS loader,
// and call renderToStaticMarkup.

import { createElement, type ComponentType } from "react";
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
  /** console.error output from React */ warnings: string[];
};

type ModuleRecord = { exports: Record<string, unknown> };

const COMPILER_OPTIONS: ts.CompilerOptions = {
  jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  esModuleInterop: true,
};

export function renderReact(
  entry: string,
  modules: ComponentModules,
  props: Record<string, unknown>,
): Result<ReactRender, Issue> {
  const sources = new Map(
    Object.entries(modules).map(([p, s]) => [normalizePath(p), s]),
  );
  const cache = new Map<string, ModuleRecord>();

  const load = (path: string): ModuleRecord => {
    const cached = cache.get(path);
    if (cached) return cached;
    const source = sources.get(path);
    if (source === undefined)
      throw new Error(`Generated module not found: ${path}`);
    const js = ts.transpileModule(source, {
      compilerOptions: COMPILER_OPTIONS,
      fileName: `${path}.tsx`,
    }).outputText;
    const record: ModuleRecord = { exports: {} };
    cache.set(path, record);
    const require = (spec: string): unknown => {
      if (spec === "react") return React;
      if (spec === "react/jsx-runtime") return jsxRuntime;
      if (spec.startsWith("."))
        return load(
          joinPath(dirname(path), spec.replace(/\.(tsx|jsx|ts|js)$/, "")),
        ).exports;
      throw new Error(`Generated code imports an unknown module: ${spec}`);
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs code we just generated and transpiled ourselves, the whole point of the verifier
    const run = new Function("require", "module", "exports", js) as (
      require: (spec: string) => unknown,
      module: ModuleRecord,
      exports: Record<string, unknown>,
    ) => void;
    run(require, record, record.exports);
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
      warnings.push(args.map(String).join(" "));
    };
    const html = renderToStaticMarkup(
      createElement(component as ComponentType<Record<string, unknown>>, props),
    );
    return ok({ html, warnings });
  } catch (e: unknown) {
    return err({
      code: "REACT_RENDER_FAILED",
      message: `The generated component failed to render: ${e instanceof Error ? e.message : String(e)}`,
    });
  } finally {
    console.error = originalError;
  }
}
