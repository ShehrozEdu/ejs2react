// 3.3: helper functions in `app.locals` (formatDate, money…). Templates call
// them, but a function can't travel as JSON, so a converted page would crash.
// Helpers that only use what a browser also has are copied, as they are, into
// the React app; the others are listed in the report with the names they need.
// What a helper uses from its own file (a constant, another function) is
// copied with it. The helper may live in another file:
// `Object.assign(app.locals, require("./lib/helpers"))`.
// A helper that is a whole npm package (`app.locals.pluralize =
// require("pluralize")`) is imported in the React app from the same package.

import { builtinModules } from "node:module";
import { childNodes, walkJs, type AnyNode, type ParsedFile } from "./js";

export type AppHelper = {
  name: string;
  /** The function's source text (an expression or a declaration). */
  source: string;
  file: string;
  line: number;
  /** Names it uses that the browser wouldn't have. Empty: it can move. */
  serverNames: string[];
  /** Declarations of its file that it uses (constants, functions), in order. */
  uses?: string[];
  /** Set when the helper is an npm package's export: the import specifier. */
  package?: string;
};

/** "lodash/fp" → "lodash", "@scope/x/y" → "@scope/x". */
export function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return (
    specifier.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1)
  ).join("/");
}

/** A specifier npm installs (not "./file", not a Node module like "fs"). */
function isNpmPackage(specifier: string): boolean {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return false;
  if (specifier.startsWith("node:")) return false;
  return !builtinModules.includes(packageName(specifier));
}

/** `require("x")` → "x". */
function requiredSpecifier(n: AnyNode): string | undefined {
  if (
    n.type !== "CallExpression" ||
    n.callee.type !== "Identifier" ||
    n.callee.name !== "require" ||
    n.arguments.length !== 1
  )
    return undefined;
  const [arg] = n.arguments;
  return arg?.type === "Literal" && typeof arg.value === "string"
    ? arg.value
    : undefined;
}

/** Globals that exist in every browser and mean the same there. */
const BROWSER_GLOBALS = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Date",
  "Error",
  "Infinity",
  "Intl",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "Promise",
  "RangeError",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "TypeError",
  "URL",
  "URLSearchParams",
  "WeakMap",
  "WeakSet",
  "arguments",
  "console",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "undefined",
]);

type FunctionNode = Extract<
  AnyNode,
  {
    type:
      "FunctionExpression" | "ArrowFunctionExpression" | "FunctionDeclaration";
  }
>;

const isFunction = (n: AnyNode): n is FunctionNode =>
  n.type === "FunctionExpression" ||
  n.type === "ArrowFunctionExpression" ||
  n.type === "FunctionDeclaration";

/** Other server files, to follow `require("./lib/helpers")`. */
export type ProjectFiles = {
  /** The file `spec` means, required from `from`; undefined for packages. */
  resolve: (from: string, spec: string) => string | undefined;
  get: (path: string) => ParsedFile | undefined;
};

/** What a name in a file, or an export of it, stands for. */
export type Found =
  /** A text, a list, a sum…: constants.ts reads those. */
  | { kind: "value"; node: AnyNode; file: ParsedFile }
  | { kind: "function"; fn: FunctionNode; file: ParsedFile }
  | { kind: "package"; specifier: string }
  | { kind: "file"; path: string }
  /** `{ t, fmtDate: (d) => … }` */
  | { kind: "object"; node: ObjectNode; file: ParsedFile }
  | undefined;

type ObjectNode = Extract<AnyNode, { type: "ObjectExpression" }>;

/** How many files a helper is followed through (a re-exports b re-exports c). */
const MAX_HOPS = 5;

/**
 * The functions put on `app.locals`:
 * - `app.locals.name = function…`, `= (x) => …`, `= name`, `= require("pkg")`,
 *   `= helpers.name`
 * - `Object.assign(app.locals, helpers)`, where helpers is an object literal
 *   or what a project file exports
 *
 * `appName` is the variable the app is in (`app`).
 */
export function findHelpers(
  file: ParsedFile,
  appName: string,
  project: ProjectFiles = { resolve: () => undefined, get: () => undefined },
): AppHelper[] {
  const lookup = new Lookup(project);
  const helpers = new Map<string, AppHelper>();
  const add = (name: string, found: Found, line: number): void => {
    if (found?.kind === "package" && isNpmPackage(found.specifier))
      helpers.set(name, {
        name,
        source: name,
        file: file.path,
        line,
        serverNames: [],
        package: found.specifier,
      });
    if (found?.kind === "function")
      helpers.set(name, describeHelper(name, found.fn, found.file, line, file));
    // app.locals.helpers = { money: … }: "helpers.money". Only when all of it
    // is functions: anything else in it has to come from the server.
    if (found?.kind === "object" || found?.kind === "file") {
      const members = [...lookup.membersOf(found, 0)];
      if (members.every(([, m]) => m?.kind === "function"))
        for (const [key, m] of members)
          if (!name.includes(".")) add(`${name}.${key}`, m, line);
    }
  };

  walkJs(file.program, (n) => {
    const line = n.loc?.start.line ?? 0;
    if (n.type === "AssignmentExpression" && n.operator === "=") {
      const name = localsKey(n.left, appName);
      if (name !== undefined) add(name, lookup.value(n.right, file), line);
      return undefined;
    }
    const sources = assignedToLocals(n, appName);
    for (const source of sources ?? [])
      for (const [name, found] of lookup.members(source, file))
        add(name, found, line);
    return undefined;
  });
  return [...helpers.values()];
}

function describeHelper(
  name: string,
  fn: FunctionNode,
  home: ParsedFile,
  line: number,
  app: ParsedFile,
): AppHelper {
  const needs = dependencies(fn, home);
  return {
    name,
    source: home.source.slice(fn.start, fn.end),
    file: home.path,
    line: home === app ? line : (fn.loc?.start.line ?? 0),
    serverNames: needs.serverNames,
    ...(needs.uses.length > 0 ? { uses: needs.uses } : {}),
  };
}

/** `Object.assign(app.locals, a, b)` → [a, b] */
export function assignedToLocals(
  n: AnyNode,
  appName: string,
): AnyNode[] | undefined {
  if (
    n.type !== "CallExpression" ||
    n.callee.type !== "MemberExpression" ||
    n.callee.object.type !== "Identifier" ||
    n.callee.object.name !== "Object" ||
    n.callee.property.type !== "Identifier" ||
    n.callee.property.name !== "assign"
  )
    return undefined;
  const [target, ...sources] = n.arguments;
  return target && isLocals(target, appName)
    ? sources.filter((s) => s.type !== "SpreadElement")
    : undefined;
}

/** Follows names through a file's declarations, requires and exports. */
export class Lookup {
  constructor(private readonly project: ProjectFiles) {}

  /** What an expression in `file` is, as far as helpers go. */
  value(n: AnyNode, file: ParsedFile, hops = 0): Found {
    if (hops > MAX_HOPS) return undefined;
    if (isFunction(n)) return { kind: "function", fn: n, file };
    if (n.type === "ObjectExpression") return { kind: "object", node: n, file };
    const specifier = requiredSpecifier(n);
    if (specifier !== undefined) return this.module(specifier, file, hops);
    if (n.type === "Identifier") return this.name(n.name, file, hops);
    if (
      n.type === "MemberExpression" &&
      !n.computed &&
      n.property.type === "Identifier" &&
      n.object.type !== "Super"
    ) {
      const key = n.property.name;
      return this.membersOf(this.value(n.object, file, hops + 1), hops + 1).get(
        key,
      );
    }
    return { kind: "value", node: n, file };
  }

  /** The named values in an expression that is an object (or a module). */
  members(n: AnyNode, file: ParsedFile): Map<string, Found> {
    return this.membersOf(this.value(n, file), 0);
  }

  membersOf(found: Found, hops: number): Map<string, Found> {
    const out = new Map<string, Found>();
    if (hops > MAX_HOPS) return out;
    if (found?.kind === "object") {
      for (const p of found.node.properties) {
        if (p.type === "SpreadElement") {
          const inner = this.value(p.argument, found.file, hops + 1);
          for (const [k, v] of this.membersOf(inner, hops + 1)) out.set(k, v);
          continue;
        }
        const key = propertyName(p);
        if (key !== undefined)
          out.set(key, this.value(p.value, found.file, hops + 1));
      }
    }
    if (found?.kind === "file") {
      const file = this.project.get(found.path);
      if (!file) return out;
      for (const [name, node] of exportsOf(file)) {
        const value = this.value(node, file, hops + 1);
        if (name !== "") out.set(name, value);
        // module.exports = { … } or = require("./all"): what's in it
        else
          for (const [k, v] of this.membersOf(value, hops + 1)) out.set(k, v);
      }
    }
    return out;
  }

  private module(specifier: string, from: ParsedFile, hops: number): Found {
    const path = this.project.resolve(from.path, specifier);
    if (path === undefined)
      return specifier.startsWith(".")
        ? undefined
        : { kind: "package", specifier };
    // module.exports = function …: the module is the function
    const file = this.project.get(path);
    const whole = file ? exportsOf(file).get("") : undefined;
    if (file && whole) {
      const value = this.value(whole, file, hops + 1);
      if (value?.kind === "function") return value;
    }
    return { kind: "file", path };
  }

  /** A name declared at the top of the file. */
  private name(name: string, file: ParsedFile, hops: number): Found {
    for (const s of topLevel(file)) {
      if (s.type === "FunctionDeclaration" && s.id?.name === name)
        return { kind: "function", fn: s, file };
      if (s.type === "VariableDeclaration")
        for (const d of s.declarations) {
          if (!d.init) continue;
          if (d.id.type === "Identifier" && d.id.name === name)
            return this.value(d.init, file, hops + 1);
          // const { fmtDate } = require("./lib/helpers")
          if (d.id.type === "ObjectPattern")
            for (const p of d.id.properties)
              if (
                p.type === "Property" &&
                p.value.type === "Identifier" &&
                p.value.name === name
              )
                return this.membersOf(
                  this.value(d.init, file, hops + 1),
                  hops + 1,
                ).get(propertyName(p) ?? "");
        }
      if (s.type === "ImportDeclaration" && typeof s.source.value === "string")
        for (const spec of s.specifiers) {
          if (spec.local.name !== name) continue;
          const found = this.module(s.source.value, file, hops);
          if (spec.type === "ImportNamespaceSpecifier") return found;
          if (spec.type === "ImportDefaultSpecifier") {
            if (found?.kind !== "file") return found;
            const target = this.project.get(found.path);
            const node = target ? exportsOf(target).get("default") : undefined;
            return target && node ? this.value(node, target, hops + 1) : found;
          }
          const key =
            spec.imported.type === "Identifier" ? spec.imported.name : "";
          return this.membersOf(found, hops + 1).get(key);
        }
    }
    return undefined;
  }
}

type TopLevel = AnyNode;

/** A file's top statements, with `export const x` as `const x`. */
function topLevel(file: ParsedFile): TopLevel[] {
  return file.program.body.map((s) =>
    s.type === "ExportNamedDeclaration" && s.declaration ? s.declaration : s,
  );
}

function propertyName(
  p: Extract<AnyNode, { type: "Property" }>,
): string | undefined {
  if (p.computed) return undefined;
  if (p.key.type === "Identifier") return p.key.name;
  return p.key.type === "Literal" && typeof p.key.value === "string"
    ? p.key.value
    : undefined;
}

/** What a file exports: name → expression ("" is `module.exports` itself). */
function exportsOf(file: ParsedFile): Map<string, AnyNode> {
  const out = new Map<string, AnyNode>();
  for (const s of file.program.body) {
    if (
      s.type === "ExpressionStatement" &&
      s.expression.type === "AssignmentExpression"
    ) {
      let value: AnyNode = s.expression.right;
      while (value.type === "AssignmentExpression") value = value.right;
      const name = exportName(s.expression.left);
      if (name !== undefined) out.set(name, value);
    }
    if (s.type === "ExportDefaultDeclaration")
      out.set("default", s.declaration);
    if (s.type === "ExportNamedDeclaration") {
      const d = s.declaration;
      if (d?.type === "FunctionDeclaration") out.set(d.id.name, d);
      if (d?.type === "VariableDeclaration")
        for (const v of d.declarations)
          if (v.id.type === "Identifier" && v.init) out.set(v.id.name, v.init);
      if (!s.source)
        for (const spec of s.specifiers)
          if (spec.exported.type === "Identifier")
            out.set(spec.exported.name, spec.local);
    }
  }
  return out;
}

/** `module.exports` → "" (also TypeScript's `export = x`), `exports.x` / `module.exports.x` → "x". */
function exportName(n: AnyNode): string | undefined {
  if (n.type === "Identifier" && n.name === "exports") return "";
  if (
    n.type !== "MemberExpression" ||
    n.computed ||
    n.property.type !== "Identifier"
  )
    return undefined;
  const isModule = n.object.type === "Identifier" && n.object.name === "module";
  if (isModule) return n.property.name === "exports" ? "" : undefined;
  if (n.object.type === "Identifier" && n.object.name === "exports")
    return n.property.name;
  return exportName(n.object) === "" ? n.property.name : undefined;
}

/** A constant that mentions one of these is never copied to the browser. */
const SECRET_NAME = /secret|passw|token|private|credential|api_?key|salt/i;
/** Text that is a key, whatever it's called: Stripe, AWS, GitHub, OpenAI, PEM. */
const SECRET_VALUE =
  /\b[sr]k_(live|test)_\w{10,}|\bsk-[\w-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_\w{30,}|-----BEGIN [A-Z ]*PRIVATE KEY/;

/** `typeof source.search === "function"` */
const ASKS_FOR_FUNCTION = /typeof [\w$.?]+\.([\w$]+)\s*[!=]==?\s*["']function/g;

/**
 * What a function uses that the browser doesn't have, following the constants
 * and functions of its own file. Only `const`s and functions are followed:
 * a `let` may change on the server.
 */
function dependencies(
  fn: AnyNode,
  file: ParsedFile,
): { serverNames: string[]; uses: string[] } {
  const text = (n: AnyNode) => file.source.slice(n.start, n.end);
  const declared = new Map<string, AnyNode>();
  for (const s of topLevel(file)) {
    if (s.type === "FunctionDeclaration" && s.id) declared.set(s.id.name, s);
    if (s.type === "VariableDeclaration" && s.kind === "const")
      for (const d of s.declarations)
        if (d.id.type === "Identifier" && d.init && movable(d))
          declared.set(d.id.name, d);
  }
  /** Not a require, not read from the server's environment, not a secret. */
  function movable(d: AnyNode): boolean {
    return (
      !SECRET_NAME.test(text(d)) &&
      !freeNames(d).some((x) =>
        ["require", "process", "__dirname", "__filename"].includes(x),
      )
    );
  }
  const server = new Set<string>();
  const used = new Set<AnyNode>();
  const visit = (n: AnyNode): void => {
    // everything in the React app can be read by anyone who opens it
    if (SECRET_VALUE.test(text(n))) server.add("a secret key");
    // data with functions in it: those don't go to the browser (ADR-078)
    for (const [, name] of text(n).matchAll(ASKS_FOR_FUNCTION))
      server.add(`${name}()`);
    for (const name of freeNames(n)) {
      if (BROWSER_GLOBALS.has(name)) continue;
      const d = declared.get(name);
      if (!d) server.add(name);
      else if (d !== fn && !used.has(d)) {
        used.add(d);
        visit(d);
      }
    }
  };
  visit(fn);
  return {
    serverNames: [...server].sort(),
    uses: [...used]
      .sort((x, y) => x.start - y.start)
      .map((d) =>
        d.type === "VariableDeclarator" ? `const ${text(d)};` : text(d),
      ),
  };
}

/** `app.locals.name` or `app.locals["name"]` → "name". */
export function localsKey(n: AnyNode, appName: string): string | undefined {
  if (n.type !== "MemberExpression") return undefined;
  if (n.object.type === "Super" || !isLocals(n.object, appName))
    return undefined;
  if (!n.computed && n.property.type === "Identifier") return n.property.name;
  if (n.property.type === "Literal" && typeof n.property.value === "string")
    return n.property.value;
  return undefined;
}

/** `app.locals` */
function isLocals(n: AnyNode, appName: string): boolean {
  return (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.property.type === "Identifier" &&
    n.property.name === "locals" &&
    n.object.type === "Identifier" &&
    n.object.name === appName
  );
}

/**
 * Names a function uses but doesn't declare, sorted. Scopes are simplified:
 * a name declared anywhere inside counts as declared everywhere inside. That
 * can only miss a free name in odd code (shadowing), never invent one.
 */
export function freeNames(fn: AnyNode): string[] {
  const declared = new Set<string>();
  const used = new Set<string>();

  const declare = (pattern: AnyNode | null | undefined): void => {
    if (!pattern) return;
    switch (pattern.type) {
      case "Identifier":
        declared.add(pattern.name);
        return;
      case "ObjectPattern":
        for (const p of pattern.properties) {
          if (p.type === "RestElement") declare(p.argument);
          else {
            if (p.computed) visit(p.key);
            declare(p.value);
          }
        }
        return;
      case "ArrayPattern":
        for (const e of pattern.elements) declare(e);
        return;
      case "RestElement":
        declare(pattern.argument);
        return;
      case "AssignmentPattern":
        declare(pattern.left);
        visit(pattern.right);
        return;
      default:
        visit(pattern); // a member expression as an assignment target
    }
  };

  const visit = (n: AnyNode): void => {
    switch (n.type) {
      case "Identifier":
        used.add(n.name);
        return;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        if (n.id) declared.add(n.id.name);
        for (const p of n.params) declare(p);
        visit(n.body);
        return;
      case "VariableDeclarator":
        declare(n.id);
        if (n.init) visit(n.init);
        return;
      case "ClassDeclaration":
      case "ClassExpression":
        if (n.id) declared.add(n.id.name);
        if (n.superClass) visit(n.superClass);
        visit(n.body);
        return;
      case "CatchClause":
        declare(n.param);
        visit(n.body);
        return;
      case "MemberExpression":
        visit(n.object);
        if (n.computed) visit(n.property);
        return;
      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition":
        if (n.computed) visit(n.key);
        if (n.value) visit(n.value);
        return;
      case "LabeledStatement":
        visit(n.body);
        return;
      case "BreakStatement":
      case "ContinueStatement":
        return;
      default:
        for (const child of childNodes(n)) visit(child);
    }
  };

  visit(fn);
  return [...used].filter((x) => !declared.has(x)).sort();
}

/**
 * apps/web/src/helpers.ts: the helpers that can move, copied as they are.
 * Always written (an empty table when there are none): main.tsx imports it.
 */
export function renderHelpersModule(helpers: readonly AppHelper[]): string {
  const movable = helpers.filter((h) => h.serverNames.length === 0);
  const imports: string[] = [];
  const entry = (h: AppHelper, name: string): string => {
    let value = h.source.replaceAll("\n", "\n  ");
    if (h.package !== undefined) {
      // a default import is what `require()` gives for a CommonJS package
      value = `helper${imports.length}`;
      imports.push(`import ${value} from ${JSON.stringify(h.package)};`);
    } else if (h.uses) {
      // its own scope: two files may both have a constant called FORMAT
      const own = [...h.uses, `return ${h.source};`].join("\n");
      value = `(() => {\n${own}\n})()`.replaceAll("\n", "\n  ");
    }
    return `  // ${h.file}:${h.line}\n  ${JSON.stringify(name)}: ${value},`;
  };
  // "helpers.money": in the object `helpers`, like on the server
  const groups = new Map<string, string[]>();
  const entries: string[] = [];
  for (const h of movable) {
    const [group = "", own] = h.name.split(".");
    if (own === undefined) entries.push(entry(h, h.name));
    else groups.set(group, [...(groups.get(group) ?? []), entry(h, own)]);
  }
  for (const [group, members] of groups)
    entries.push(`  ${JSON.stringify(group)}: {\n${members.join("\n")}\n  },`);
  return `// @ts-nocheck
// These functions are copied unchanged from the server's JavaScript
// (app.locals), so they have no types. They only use what a browser also
// has; ejs2react checked that before copying them. Helpers that were npm
// packages on the server are imported from the same packages.
${imports.length ? `\n${imports.join("\n")}\n` : ""}
/** app.locals helpers, passed to every page like Express passed them. */
export const HELPERS: Record<string, unknown> = {
${entries.join("\n")}
};
`;
}
