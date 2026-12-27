// What `<%= x %>` prints when x isn't text (ADR-056).

import { parseExpressionAt, type AnyNode } from "acorn";

const COMPARISONS = new Set("== != === !== < <= > >= in instanceof".split(" "));
/** Methods that answer true or false, or a list. */
const NOT_TEXT = new Set(
  "includes startsWith endsWith some every has test isArray map filter split".split(
    " ",
  ),
);

/**
 * Can the value be true, false or a list? "always": a boolean, never null.
 * A plain `x` answers "no": its type says it's text or a number.
 */
function notText(n: AnyNode): "always" | "maybe" | "no" {
  switch (n.type) {
    case "Literal":
      return typeof n.value === "boolean" ? "always" : "no";
    case "ArrayExpression":
      return "always";
    case "UnaryExpression":
      return n.operator === "!" ? "always" : "no";
    case "BinaryExpression":
      return COMPARISONS.has(n.operator) ? "always" : "no";
    case "CallExpression":
      return n.callee.type === "MemberExpression" &&
        n.callee.property.type === "Identifier" &&
        NOT_TEXT.has(n.callee.property.name)
        ? "maybe"
        : "no";
    case "ChainExpression":
      return notText(n.expression);
    case "LogicalExpression":
      // `a && b` is a itself when a is false. `list.length && b` is a number
      if (n.operator === "&&" && !isLength(n.left)) return "maybe";
      return notText(n.left) === "no" && notText(n.right) === "no"
        ? "no"
        : "maybe";
    case "ConditionalExpression":
      return notText(n.consequent) === "no" && notText(n.alternate) === "no"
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
export function printed(code: string): string {
  let kind: ReturnType<typeof notText>;
  try {
    kind = notText(parseExpressionAt(code, 0, { ecmaVersion: "latest" }));
  } catch {
    return code;
  }
  if (kind === "no") return code;
  return kind === "always" ? `String(${code})` : `String((${code}) ?? "")`;
}
