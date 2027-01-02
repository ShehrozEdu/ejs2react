// Servers written in TypeScript (ADR-061). The scanner reads JavaScript, so
// types are replaced by spaces first: every position stays the same, which is
// how `convert` can still add its line to the original .ts file.

import { posix } from "node:path";
import ts from "typescript";
import { blankSourceFile } from "ts-blank-space";

/** Server code: .js, .cjs, .mjs, .ts, .cts, .mts (not .d.ts, which is only types). */
export const isCode = (path: string): boolean =>
  /\.[cm]?[jt]s$/.test(path) && !/\.d\.[cm]?ts$/.test(path);

export const isTypeScript = (path: string): boolean =>
  /\.[cm]?ts$/.test(path) && isCode(path);

/** The same code without its types, character for character in the same place. */
export function eraseTypes(path: string, source: string): string {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false);
  const edits: { start: number; end: number; text: string }[] = [];
  // What isn't only a type (an enum becomes code) is left as it is and
  // reported here. We only read the result, so it may be simplified.
  let out = blankSourceFile(file, (n) => {
    const start = n.getStart(file);
    const text = source.slice(start, n.end);
    if (ts.isImportEqualsDeclaration(n))
      // import x = require("x") → const  x = require("x")
      edits.push({ start, end: start + 6, text: "const " });
    else if (ts.isExportAssignment(n)) {
      // export = x → exports= x
      const head = /^export\s*=/.exec(text)?.[0] ?? "";
      if (head.length >= 8)
        edits.push({
          start,
          end: start + head.length,
          text: "exports".padEnd(head.length - 1) + "=",
        });
    } else edits.push({ start, end: n.end, text: text.replace(/\S/g, " ") });
  });
  for (const e of edits)
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** `paths` in tsconfig.json: "@/*" → ["src/*"]. */
export type Aliases = readonly { from: string; to: readonly string[] }[];

export function readAliases(tsconfig: string | undefined): Aliases {
  const options = compilerOptions(tsconfig);
  const { paths, baseUrl } = options;
  if (typeof paths !== "object" || paths === null) return [];
  const base = typeof baseUrl === "string" ? baseUrl : ".";
  return Object.entries(paths).map(([from, to]) => ({
    from,
    to: (Array.isArray(to) ? (to as unknown[]) : [])
      .filter((t) => typeof t === "string")
      .map((t) => posix.join(base, t)),
  }));
}

/** Where `tsc` writes the compiled server ("dist"), if tsconfig.json says so. */
export function readOutDir(tsconfig: string | undefined): string | undefined {
  const { outDir } = compilerOptions(tsconfig);
  if (typeof outDir !== "string") return undefined;
  const dir = posix.normalize(outDir).replace(/\/$/, "");
  return dir === "." || dir.startsWith("..") ? undefined : dir;
}

function compilerOptions(
  tsconfig: string | undefined,
): Record<string, unknown> {
  if (tsconfig === undefined) return {};
  // tsconfig.json may have comments: TypeScript's own reader
  const read = ts.parseConfigFileTextToJson("tsconfig.json", tsconfig) as {
    config?: { compilerOptions?: Record<string, unknown> };
  };
  return read.config?.compilerOptions ?? {};
}

/** "@/db/user" → ["src/db/user"]; [] when no alias fits. */
export function fromAlias(spec: string, aliases: Aliases): string[] {
  for (const { from, to } of aliases) {
    const [before = "", after] = from.split("*");
    if (after === undefined) {
      if (spec === from) return [...to];
      continue;
    }
    if (
      spec.length >= before.length + after.length &&
      spec.startsWith(before) &&
      spec.endsWith(after)
    ) {
      const rest = spec.slice(before.length, spec.length - after.length);
      return to.map((t) => t.replace("*", () => rest));
    }
  }
  return [];
}

/** Build tools that write many source files into one. */
const BUNDLER =
  /\b(rollup|rolldown|esbuild|webpack|tsup|tsdown|ncc|parcel|vite)\b/;

/**
 * Does this `build` script make files the running app needs, like a stylesheet?
 * `compiled`: the server is TypeScript, so steps that only compile it (or
 * check, or clean up) don't count: tsx runs the source.
 */
export function makesFiles(build: string | undefined, compiled = false) {
  if (build === undefined) return false;
  return build.split(/&&|;/).some((part) => {
    const step = part
      .trim()
      .replace(/^(?:npx|cross-env(?:\s+\w+=\S+)*)\s+/, "");
    if (/^(?:echo|exit|true|$)/.test(step)) return false;
    return !(
      compiled &&
      (/^(?:tsc|tsc-alias|rimraf|rm|del-cli|mkdir|shx)\b/.test(step) ||
        BUNDLER.test(step))
    );
  });
}

export type ServerScripts = {
  start: string;
  dev: string;
  /**
   * The app's own `build` is needed: `start` runs what it compiles, or it
   * makes other files too, like a stylesheet.
   */
  build: boolean;
  /** tsx runs it, and the project doesn't have tsx yet. */
  needsTsx: boolean;
  /** The project's own `start`, when it can't work here and was replaced. */
  replaced?: string;
};

/**
 * How to start a TypeScript server. Its own scripts stay when they work.
 * `node dist/app.js` works when dist/ mirrors the entry's folder ("src/app.ts"
 * → "dist/app.js"): the compiled file then finds ../ejs2react/server.cjs too.
 * A bundler puts our server.cjs inside its own file, where it can't find its
 * views.json: tsx runs the source instead.
 * `startFile`: the file that calls listen(), when that isn't the entry.
 */
export function serverScripts(
  entry: string,
  scripts: Readonly<Record<string, string>>,
  hasTsx: boolean,
  startFile = entry,
): ServerScripts {
  const { start, dev, build } = scripts;
  const compiled = /^(?:node|nodemon)\s(?:.*\s)?(\S+\.[cm]?js)\s*$/.exec(
    start ?? "",
  )?.[1];
  const depth = (p: string) => posix.normalize(p).split("/").length;
  const works =
    start !== undefined &&
    (compiled === undefined ||
      (build !== undefined &&
        !BUNDLER.test(build) &&
        depth(compiled) === depth(entry)));
  const own = `tsx ${startFile}`;
  // node … app.ts → node --watch … app.ts
  const watched =
    start !== undefined && /^node\s.*\.[cm]?ts\s*$/.test(start)
      ? start.replace(/^node/, "node --watch")
      : `tsx watch ${startFile}`;
  const result = {
    start: works ? start : own,
    dev: dev ?? watched,
    build:
      (works && /\bnode(?:mon)?\s(?:.*\s)?\S+\.[cm]?js\b/.test(start)) ||
      makesFiles(build, true),
    needsTsx: !hasTsx,
  };
  return works || start === undefined ? result : { ...result, replaced: start };
}
