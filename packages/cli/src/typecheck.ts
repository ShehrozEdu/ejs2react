// Type-check generated TSX with the TypeScript compiler API (ts.createProgram).
// A second layer of proof next to the verifier: the code must also compile.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Issue } from "@ejs2react/core";
import ts from "typescript";

/**
 * Where @types/react lives (installed with the CLI), so the check works even
 * when the user's project has no React yet.
 */
function findReactTypes(): string | undefined {
  const require = createRequire(import.meta.url);
  for (const dir of require.resolve.paths("@types/react") ?? []) {
    const index = join(dir, "@types", "react", "index.d.ts");
    if (existsSync(index)) return dirname(index);
  }
  return undefined;
}

/**
 * Type-check code that isn't on disk yet (an AI's answer): tsc needs a real
 * file, so a hidden one in `dir`, removed after.
 */
export function typecheckCode(
  code: string,
  dir: string,
  name: string,
): Issue[] {
  const scratch = join(dir, `.ejs2react-check-${name}.tsx`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(scratch, code);
  try {
    return typecheckFiles([scratch]);
  } finally {
    rmSync(scratch, { force: true });
  }
}

/** A file inside a package installed with the CLI, or undefined. */
function findPackageFile(name: string, file: string): string | undefined {
  const require = createRequire(import.meta.url);
  for (const dir of require.resolve.paths(name) ?? []) {
    const path = join(dir, name, file);
    if (existsSync(path)) return path;
  }
  return undefined;
}

/** Read before, and still the same: React's and the DOM's types are large. */
const PARSED = new Map<string, { text: string; file: ts.SourceFile }>();

function hostOf(options: ts.CompilerOptions): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, ...rest) => {
    let text: string;
    try {
      text = readFileSync(name, "utf8");
    } catch {
      return undefined;
    }
    const known = PARSED.get(name);
    if (known?.text === text) return known.file;
    const file = read(name, ...rest);
    // only libraries: a project's own files change, and their folders go
    if (file && name.endsWith(".d.ts")) PARSED.set(name, { text, file });
    return file;
  };
  return host;
}

/**
 * Type-check .tsx files already written to disk. Returns one issue per error.
 * `only`: look for errors in these alone (the others are still read).
 */
export function typecheckFiles(
  paths: readonly string[],
  only?: readonly string[],
): Issue[] {
  const reactTypes = findReactTypes();
  const purifyTypes = findPackageFile("dompurify", "dist/purify.es.d.mts");
  if (!reactTypes) {
    return [
      {
        code: "TYPE_ERROR",
        message: "Skipped the type check: @types/react is not installed.",
      },
    ];
  }
  const options: ts.CompilerOptions = {
    strict: true,
    noUncheckedIndexedAccess: true, // like the generated app's tsconfig
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
    types: [],
    // Absolute paths, so "react" resolves to the CLI's copy of the types.
    paths: {
      react: [join(reactTypes, "index.d.ts")],
      "react/jsx-runtime": [join(reactTypes, "jsx-runtime.d.ts")],
      // pages that sanitize raw HTML import it (ADR-042)
      ...(purifyTypes ? { dompurify: [purifyTypes] } : {}),
    },
  };
  const program = ts.createProgram(paths, options, hostOf(options));
  const issues: Issue[] = [];
  const diagnostics = only
    ? only.flatMap((path) => [
        ...ts.getPreEmitDiagnostics(program, program.getSourceFile(path)),
      ])
    : ts.getPreEmitDiagnostics(program);
  for (const d of ts.sortAndDeduplicateDiagnostics(diagnostics)) {
    const message = ts.flattenDiagnosticMessageText(d.messageText, "\n");
    if (!d.file || d.start === undefined) {
      issues.push({ code: "TYPE_ERROR", message });
      continue;
    }
    const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
    issues.push({
      code: "TYPE_ERROR",
      message: `TS${d.code}: ${message}`,
      file: d.file.fileName,
      loc: {
        line: line + 1,
        column: character + 1,
        start: d.start,
        end: d.start + (d.length ?? 0),
      },
    });
  }
  return issues;
}
