// What `<%= x %>` prints when x isn't text (ADR-056).

import { parse, parseExpressionAt, type AnyNode } from "acorn";
import type { Node } from "../ir/types";
import { walk } from "../ir/walk";

const COMPARISONS = new Set("== != === !== < <= > >= in instanceof".split(" "));
/** Methods that answer true or false, or a list. */
const NOT_TEXT = new Set(
  "includes startsWith endsWith some every has test isArray map filter split concat flat flatMap reverse sort toSorted toReversed".split(
    " ",
  ),
);

/**
 * What a template's own variables hold: `const on = a === b` → on: `a === b`.
 * Two of one name (in two loops) both count: a String() too many does no harm.
 */
export type Inits = ReadonlyMap<string, readonly AnyNode[]>;

export function initsOf(nodes: readonly Node[]): Inits {
  const found = new Map<string, AnyNode[]>();
  const add = (name: string, value: AnyNode): void => {
    const before = found.get(name);
    if (before) before.push(value);
    else found.set(name, [value]);
  };
  walk(nodes, (n) => {
    if (n.kind !== "code") return;
    try {
      const { body } = parse(n.code, { ecmaVersion: "latest" });
      for (const s of body) {
        if (s.type === "FunctionDeclaration") add(s.id.name, s);
        if (s.type === "VariableDeclaration")
          for (const d of s.declarations)
            if (d.id.type === "Identifier" && d.init) add(d.id.name, d.init);
        if (
          s.type === "ExpressionStatement" &&
          s.expression.type === "AssignmentExpression" &&
          s.expression.operator === "=" &&
          s.expression.left.type === "Identifier"
        )
          add(s.expression.left.name, s.expression.right);
      }
    } catch {
      // half a statement: it isn't a variable then
    }
  });
  return found;
}

const INDEX = /^(i|j|n|idx|index|\w+(Index|Idx))$/;
const MATH = new Set(["-", "*", "/", "%", "+"]);

/** `rows[i]`, `rows[0]`, `rows[rows.length - 1]`: one of a list. */
function isIndex(key: AnyNode): boolean {
  if (key.type === "Literal") return true;
  if (key.type === "Identifier") return INDEX.test(key.name);
  return (
    key.type === "BinaryExpression" &&
    MATH.has(key.operator) &&
    [key.left, key.right].some(
      (side) =>
        isIndex(side) &&
        !(side.type === "Literal" && typeof side.value === "string"),
    )
  );
}

const LISTS = /^(Object\.(keys|values|entries)|Array\.(from|of))$/;

const calleeOf = (n: AnyNode): string =>
  n.type === "MemberExpression" &&
  n.object.type === "Identifier" &&
  n.property.type === "Identifier"
    ? `${n.object.name}.${n.property.name}`
    : "";

/** What a function of the template gives back. */
function answersOf(fn: AnyNode): AnyNode[] {
  if (
    fn.type !== "ArrowFunctionExpression" &&
    fn.type !== "FunctionExpression" &&
    fn.type !== "FunctionDeclaration"
  )
    return [];
  if (fn.body.type !== "BlockStatement") return [fn.body];
  const found: AnyNode[] = [];
  const look = (x: unknown): void => {
    if (Array.isArray(x)) {
      x.forEach(look);
      return;
    }
    if (typeof x !== "object" || x === null) return;
    const { type } = x as { type?: unknown };
    if (typeof type === "string" && /Function/.test(type)) return;
    const n = x as AnyNode;
    if (n.type === "ReturnStatement" && n.argument) found.push(n.argument);
    Object.values(x).forEach(look);
  };
  look(fn.body);
  return found;
}

/**
 * Can the value be true, false or a list? "always": a boolean, never null.
 * A plain `x` answers "no": its type says it's text or a number.
 */
function notText(
  n: AnyNode,
  inits: Inits,
  /** Variables we're already looking into: `x = x || y`. */
  seen: readonly string[] = [],
): "always" | "maybe" | "no" {
  const ask = (e: AnyNode): "always" | "maybe" | "no" =>
    notText(e, inits, seen);
  switch (n.type) {
    case "Identifier": {
      if (seen.includes(n.name)) return "no";
      const all = (inits.get(n.name) ?? []).map((e) =>
        notText(e, inits, [...seen, n.name]),
      );
      if (all.length > 0 && all.every((a) => a === "always")) return "always";
      return all.every((a) => a === "no") ? "no" : "maybe";
    }
    case "MemberExpression": {
      // `item[field]`: any of its fields, so a list or a boolean too
      if (!n.computed) {
        const { object, property } = n;
        if (object.type !== "Identifier") return "no";
        // `state.ok`, of the template's own `const state = { ok: a > 2 }`
        const values = (inits.get(object.name) ?? []).flatMap((t) =>
          t.type === "ObjectExpression"
            ? t.properties.flatMap((p) =>
                p.type === "Property" &&
                p.key.type === "Identifier" &&
                property.type === "Identifier" &&
                p.key.name === property.name
                  ? [p.value]
                  : [],
              )
            : [],
        );
        return values.every((v) => ask(v) === "no") ? "no" : "maybe";
      }
      if (isIndex(n.property)) return "no";
      const tables =
        n.object.type === "Identifier" ? inits.get(n.object.name) : [n.object];
      return tables?.every(
        (t) =>
          t.type === "ObjectExpression" &&
          t.properties.every(
            (p) => p.type === "Property" && ask(p.value) === "no",
          ),
      )
        ? "no"
        : "maybe";
    }
    case "Literal":
      return typeof n.value === "boolean" ? "always" : "no";
    case "ArrayExpression":
      return "always";
    case "UnaryExpression":
      return n.operator === "!" ? "always" : "no";
    case "BinaryExpression":
      return COMPARISONS.has(n.operator) ? "always" : "no";
    case "CallExpression": {
      const own =
        n.callee.type === "Identifier" && !seen.includes(n.callee.name)
          ? inits.get(n.callee.name)
          : undefined;
      if (own) {
        const inside = [...seen, (n.callee as { name: string }).name];
        const all = own
          .flatMap(answersOf)
          .map((e) => notText(e, inits, inside));
        return all.every((a) => a === "no") ? "no" : "maybe";
      }
      if (LISTS.test(calleeOf(n.callee))) return "always";
      return n.callee.type === "MemberExpression" &&
        n.callee.property.type === "Identifier" &&
        NOT_TEXT.has(n.callee.property.name)
        ? "maybe"
        : "no";
    }
    case "ChainExpression":
      return ask(n.expression);
    case "LogicalExpression":
      // `a && b` is a itself when a is false. `list.length && b` is a number
      if (n.operator === "&&" && !isLength(n.left)) return "maybe";
      return ask(n.left) === "no" && ask(n.right) === "no" ? "no" : "maybe";
    case "ConditionalExpression":
      return ask(n.consequent) === "no" && ask(n.alternate) === "no"
        ? "no"
        : "maybe";
    default:
      return "no";
  }
}

const isLength = (n: AnyNode): boolean =>
  n.type === "MemberExpression" &&
  n.property.type === "Identifier" &&
  n.property.name === "length";

/**
 * `<%= x %>` as a JSX child or a whole attribute. EJS prints `false` as "false" and a list with
 * commas; React prints nothing, and the items without them.
 */
export function printed(code: string, inits: Inits): string {
  let tree: AnyNode;
  try {
    tree = parseExpressionAt(code, 0, { ecmaVersion: "latest" });
  } catch {
    return code;
  }
  const kind = notText(tree, inits);
  if (kind === "no") return code;
  return kind === "always" || hasFallback(tree)
    ? `String(${code})`
    : `String((${code}) ?? "")`;
}

/** `x || "none"` is never null. */
const hasFallback = (n: AnyNode): boolean =>
  n.type === "LogicalExpression" &&
  n.operator !== "&&" &&
  n.right.type === "Literal" &&
  n.right.value !== null;
