// Templates that change their data: `posts.reverse()`, `user.name = "x"`
// (ADR-057). EJS draws a page once. React may draw it again with the same
// props, and a second reverse() would turn the list back.

import ts from "typescript";

const CHANGING = new Set(
  "reverse sort push pop shift unshift splice fill copyWithin".split(" "),
);
/** Calls that answer a new list, so changing it changes nothing else. */
const NEW_LIST = new Set(
  "filter map slice concat split flat flatMap toSorted toReversed toSpliced keys values entries from".split(
    " ",
  ),
);

/** Does the component's code change something it may have got as a prop? */
export function changesItsData(
  statements: readonly string[],
  jsx: string,
): boolean {
  const file = ts.createSourceFile(
    "code.tsx",
    `function f() { ${statements.join("\n")}\nreturn (${jsx}); }`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const own = new Set<string>(); // names that hold something made here

  /** Made in the component itself, not (part of) a prop. */
  const isNew = (e: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(e)) return isNew(e.expression);
    if (ts.isIdentifier(e)) return own.has(e.text);
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const { name, expression } = e.expression;
      return (
        NEW_LIST.has(name.text) ||
        (CHANGING.has(name.text) && isNew(expression))
      );
    }
    return (
      ts.isArrayLiteralExpression(e) ||
      ts.isObjectLiteralExpression(e) ||
      ts.isNewExpression(e)
    );
  };
  const isField = (
    e: ts.Expression,
  ): e is ts.PropertyAccessExpression | ts.ElementAccessExpression =>
    ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e);

  let found = false;
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      isNew(n.initializer)
    )
      own.add(n.name.text);
    const target =
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      CHANGING.has(n.expression.name.text)
        ? n.expression.expression
        : changedField(n);
    if (target && !isNew(target)) found = true;
    ts.forEachChild(n, visit);
  };
  /** The object whose field `x.y = 1`, `x.y++` or `delete x.y` changes. */
  const changedField = (n: ts.Node): ts.Expression | undefined => {
    const field = ts.isBinaryExpression(n)
      ? n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        ? n.left
        : undefined
      : ts.isDeleteExpression(n)
        ? n.expression
        : (ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) &&
            (n.operator === ts.SyntaxKind.PlusPlusToken ||
              n.operator === ts.SyntaxKind.MinusMinusToken)
          ? n.operand
          : undefined;
    return field && isField(field) ? field.expression : undefined;
  };
  visit(file);
  return found;
}

export const OWN_COPY_SOURCE = `/**
 * This page changes its data (a sort, a push). React may draw it again with the
 * same props, so it works on its own copy (added by ejs2react).
 */
function ownCopy<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  const list = Array.isArray(value);
  if (!list && Object.getPrototypeOf(value) !== Object.prototype) return value;
  const copy: object = list
    ? value.map((v: unknown) => ownCopy(v))
    : Object.fromEntries(
        Object.entries(value).map(([key, v]) => [key, ownCopy(v)]),
      );
  // its number, for functions that only exist on the server
  for (const id of Object.getOwnPropertySymbols(value))
    Object.defineProperty(copy, id, { value: Reflect.get(value, id) });
  return copy as T;
}
`;
