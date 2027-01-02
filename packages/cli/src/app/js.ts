// Small helpers for reading server JavaScript with acorn: parse either module
// system, walk any node, and read the few expression shapes the scanner needs
// (string literals, `path.join(__dirname, "views")`, `require("./x")`).

import { parse, type AnyNode, type Program } from "acorn";
import { posix } from "node:path";
import {
  eraseTypes,
  fromAlias,
  isTypeScript,
  type Aliases,
} from "./typescript";

export type { AnyNode, Program };

/** CommonJS (`require`) or ES modules (`import`). */
export type ModuleType = "commonjs" | "module";

export type ParsedFile = {
  path: string;
  /** Without its types, for TypeScript: positions are the original file's. */
  source: string;
  program: Program;
  moduleType: ModuleType;
};

/** Parse a server file; `undefined` when it isn't valid JavaScript or TypeScript. */
export function parseJs(path: string, text: string): ParsedFile | undefined {
  const source = isTypeScript(path) ? eraseTypes(path, text) : text;
  for (const sourceType of ["module", "script"] as const) {
    try {
      const program = parse(source, {
        ecmaVersion: "latest",
        sourceType,
        locations: true,
        allowHashBang: true,
        allowReturnOutsideFunction: sourceType === "script",
      });
      const usesImport = program.body.some(
        (s) =>
          s.type === "ImportDeclaration" ||
          s.type === "ExportNamedDeclaration" ||
          s.type === "ExportDefaultDeclaration",
      );
      return {
        path,
        source,
        program,
        moduleType: usesImport ? "module" : "commonjs",
      };
    } catch {
      // `with`, octal literals… are only allowed in sloppy scripts: try that
    }
  }
  return undefined;
}

/** Visit every node, parents first. Return `false` to skip a node's children. */
export function walkJs(
  node: AnyNode,
  visit: (n: AnyNode, parents: readonly AnyNode[]) => boolean | undefined,
  parents: AnyNode[] = [],
): void {
  if (visit(node, parents) === false) return;
  parents.push(node);
  for (const child of childNodes(node)) walkJs(child, visit, parents);
  parents.pop();
}

export function childNodes(n: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  for (const [key, value] of Object.entries(n)) {
    if (key === "loc") continue;
    if (Array.isArray(value)) {
      for (const v of value as unknown[]) if (isNode(v)) out.push(v);
    } else if (isNode(value)) out.push(value);
  }
  return out;
}

function isNode(v: unknown): v is AnyNode {
  return (
    typeof v === "object" &&
    v !== null &&
    "type" in v &&
    typeof v.type === "string"
  );
}

/** `"x"`, `'x'` or a template literal without `${}` → its text. */
export function stringValue(n: AnyNode | null | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral" && n.expressions.length === 0)
    return n.quasis[0]?.value.cooked ?? undefined;
  return undefined;
}

/** `require("./x")` → "./x" */
export function requiredPath(
  n: AnyNode | null | undefined,
): string | undefined {
  if (
    n?.type === "CallExpression" &&
    n.callee.type === "Identifier" &&
    n.callee.name === "require" &&
    n.arguments.length === 1
  ) {
    return stringValue(n.arguments[0]);
  }
  return undefined;
}

/**
 * A folder path the app computes from its own file location, relative to
 * the project root ("" is the root). Understands string literals (relative
 * to the root, like Express does with the working directory),
 * `path.join(__dirname, "a", "b")`, `path.resolve(…)`, `__dirname + "/a"` and
 * `` `${__dirname}/a` ``. `undefined` when it's computed at runtime.
 */
export function folderPath(
  n: AnyNode | null | undefined,
  file: string,
): string | undefined {
  const parts = pathParts(n, file);
  if (parts === undefined) return undefined;
  const joined = posix.normalize(posix.join(...parts));
  return joined === "." ? "" : joined.replace(/\/$/, "");
}

function pathParts(
  n: AnyNode | null | undefined,
  file: string,
): string[] | undefined {
  if (!n) return undefined;
  const here = posix.dirname(file);
  if (n.type === "Identifier" && n.name === "__dirname") return [here];
  const text = stringValue(n);
  if (text !== undefined) return [text.replace(/^\.\//, "")];
  if (
    n.type === "CallExpression" &&
    n.callee.type === "MemberExpression" &&
    n.callee.property.type === "Identifier" &&
    (n.callee.property.name === "join" || n.callee.property.name === "resolve")
  ) {
    const parts: string[] = [];
    for (const a of n.arguments) {
      if (a.type === "SpreadElement") return undefined;
      // process.cwd() is the project root when the app is started from it
      if (isProcessCwd(a)) {
        parts.push(".");
        continue;
      }
      const p = pathParts(a, file);
      if (p === undefined) return undefined;
      parts.push(...p);
    }
    return parts;
  }
  if (n.type === "BinaryExpression" && n.operator === "+") {
    const left = pathParts(n.left, file);
    const right = stringValue(n.right);
    if (left === undefined || right === undefined) return undefined;
    return [...left, right];
  }
  if (n.type === "TemplateLiteral" && n.expressions.length === 1) {
    const [first] = n.expressions;
    const before = n.quasis[0]?.value.cooked ?? "";
    const after = n.quasis[1]?.value.cooked ?? "";
    if (before !== "" || first?.type !== "Identifier") return undefined;
    if (first.name !== "__dirname") return undefined;
    return [here, after];
  }
  return undefined;
}

function isProcessCwd(n: AnyNode): boolean {
  return (
    n.type === "CallExpression" &&
    n.callee.type === "MemberExpression" &&
    n.callee.object.type === "Identifier" &&
    n.callee.object.name === "process" &&
    n.callee.property.type === "Identifier" &&
    n.callee.property.name === "cwd"
  );
}

/**
 * Resolve `./user` from `routes/index.js` the way Node would, within
 * `files`. In TypeScript, "./user.js" can be user.ts, and "@/user" an alias.
 */
export function resolveModule(
  from: string,
  spec: string,
  exists: (path: string) => boolean,
  aliases: Aliases = [],
): string | undefined {
  const bases = spec.startsWith(".")
    ? [posix.normalize(posix.join(posix.dirname(from), spec))]
    : fromAlias(spec, aliases); // none: a package, not project code
  for (const base of bases) {
    const found = [
      base,
      `${base}.js`,
      `${base}.cjs`,
      `${base}.mjs`,
      `${base}.ts`,
      `${base}.cts`,
      `${base}.mts`,
      base.replace(/\.([cm]?)js$/, ".$1ts"),
      `${base}/index.js`,
      `${base}/index.ts`,
    ].find(exists);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** True when a relative require points outside the project folder. */
export function leavesProject(from: string, spec: string): boolean {
  if (!spec.startsWith(".")) return false;
  return posix
    .normalize(posix.join(posix.dirname(from), spec))
    .startsWith("..");
}
