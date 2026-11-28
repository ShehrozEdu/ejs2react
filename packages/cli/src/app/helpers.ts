// 3.3: helper functions in `app.locals` (formatDate, money…). Templates call
// them, but a function can't travel as JSON, so a converted page would crash.
// Helpers that only use what a browser also has are copied, as they are, into
// the React app; the others are listed in the report with the names they need.

import { childNodes, walkJs, type AnyNode, type ParsedFile } from "./js";

export type AppHelper = {
  name: string;
  /** The function's source text (an expression or a declaration). */
  source: string;
  file: string;
  line: number;
  /** Names it uses that the browser wouldn't have. Empty: it can move. */
  serverNames: string[];
};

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

/**
 * `app.locals.name = function…`, `= (x) => …`, or `= name` where `name` is a
 * function declared at the top of the same file. `appName` is the variable
 * the app is in (`app`).
 */
export function findHelpers(file: ParsedFile, appName: string): AppHelper[] {
  const topLevel = new Map<string, FunctionNode>();
  for (const s of file.program.body) {
    if (s.type === "FunctionDeclaration") topLevel.set(s.id.name, s);
    if (s.type === "VariableDeclaration")
      for (const d of s.declarations)
        if (d.id.type === "Identifier" && d.init && isFunction(d.init))
          topLevel.set(d.id.name, d.init);
  }

  const helpers: AppHelper[] = [];
  walkJs(file.program, (n) => {
    if (n.type !== "AssignmentExpression" || n.operator !== "=") return;
    const name = localsKey(n.left, appName);
    if (name === undefined) return;
    const fn = isFunction(n.right)
      ? n.right
      : n.right.type === "Identifier"
        ? topLevel.get(n.right.name)
        : undefined;
    if (!fn) return;
    helpers.push({
      name,
      source: file.source.slice(fn.start, fn.end),
      file: file.path,
      line: n.loc?.start.line ?? 0,
      serverNames: freeNames(fn).filter((x) => !BROWSER_GLOBALS.has(x)),
    });
  });
  return helpers;
}

/** `app.locals.name` or `app.locals["name"]` → "name". */
function localsKey(n: AnyNode, appName: string): string | undefined {
  if (n.type !== "MemberExpression") return undefined;
  const locals = n.object;
  if (
    locals.type !== "MemberExpression" ||
    locals.computed ||
    locals.property.type !== "Identifier" ||
    locals.property.name !== "locals" ||
    locals.object.type !== "Identifier" ||
    locals.object.name !== appName
  )
    return undefined;
  if (!n.computed && n.property.type === "Identifier") return n.property.name;
  if (n.property.type === "Literal" && typeof n.property.value === "string")
    return n.property.value;
  return undefined;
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
  const entries = movable.map(
    (h) =>
      `  // ${h.file}:${h.line}\n  ${JSON.stringify(h.name)}: ${h.source.replaceAll("\n", "\n  ")},`,
  );
  return `// @ts-nocheck
// These functions are copied unchanged from the server's JavaScript
// (app.locals), so they have no types. They only use what a browser also
// has; ejs2react checked that before copying them.

/** app.locals helpers, passed to every page like Express passed them. */
export const HELPERS: Record<string, unknown> = {
${entries.join("\n")}
};
`;
}
