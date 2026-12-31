// Pieces of JS source, as text: conditions and template literals. The parser
// needs them for an if inside a tag, the generator for attributes.

import { parseExpressionAt, type Expression } from "acorn";
import { decodeHTMLAttribute } from "entities";
import type { AttrPart } from "./types";

/**
 * Parts → a JS template literal: [text "btn ", expr size] → `btn ${size ?? ""}`.
 * EJS prints "" for undefined and null; a template literal would print
 * "undefined", hence `?? ""`.
 */
export function templateLiteral(parts: readonly AttrPart[]): string {
  const body = parts
    .map((p) =>
      p.kind === "text"
        ? escapeTemplate(decodeHTMLAttribute(p.value))
        : `\${${orEmpty(p.code)}}`,
    )
    .join("");
  return `\`${body}\``;
}

/**
 * `x ?? ""`, with parentheses unless x is a path or a simple call. Left as
 * `x` when its syntax can't be nullish (`a ? 'b' : ''`, `n + 1`, `'x'`):
 * TypeScript rejects a `??` it can see is dead (TS2869).
 */
export function orEmpty(code: string): string {
  const c = code.trim();
  let node: Expression;
  try {
    node = parseExpressionAt(c, 0, { ecmaVersion: "latest" });
  } catch {
    return `(${c}) ?? ""`;
  }
  if (neverNullish(node)) return c;
  return /^[\w$.]+(\([^()]*\))?$/.test(c) ? `${c} ?? ""` : `(${c}) ?? ""`;
}

/** TypeScript's syntactic "never nullish" (the cases TS2869 flags). */
function neverNullish(e: Expression): boolean {
  switch (e.type) {
    case "Literal":
      return e.value !== null;
    case "TemplateLiteral":
    case "ArrayExpression":
    case "ObjectExpression":
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "ClassExpression":
    case "UnaryExpression":
    case "UpdateExpression":
    case "BinaryExpression":
      return true;
    case "LogicalExpression": // x ?? 5
      return e.operator === "??" && neverNullish(e.right);
    case "ConditionalExpression":
      return neverNullish(e.consequent) && neverNullish(e.alternate);
    case "ParenthesizedExpression":
      return neverNullish(e.expression);
    default:
      return false;
  }
}

export function escapeTemplate(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

/** A condition, in parentheses when `c ? …` around it would read it wrong. */
export function asTest(code: string): string {
  return /^(Conditional|Assignment|ArrowFunction)Expression$/.test(typeOf(code))
    ? `(${code})`
    : code;
}

/** ["a"] → "a"; ["!(a)", "b"] → "!(a) && (b)" */
export function allOf(conditions: readonly string[]): string {
  const [first = "true", ...rest] = conditions;
  if (rest.length === 0) return first;
  const left =
    typeOf(first) === "LogicalExpression" ? `(${first})` : asTest(first);
  return [left, ...rest.map((c) => `(${c})`)].join(" && ");
}

function typeOf(code: string): string {
  try {
    return parseExpressionAt(code, 0, { ecmaVersion: "latest" }).type;
  } catch {
    return "";
  }
}
