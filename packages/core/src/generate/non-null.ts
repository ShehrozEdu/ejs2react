// What a template's own JavaScript needs to pass strict TypeScript. Only
// types change: the code runs exactly as before.
//
// - `xs.find(…).name`, `name[0].length`: EJS assumes there is something
//   there (and throws if not), so the TSX says so: `xs.find(…)!.name`.
// - `const cap = (s) => …`: a parameter nobody typed is `any`.

import ts from "typescript";

/** Methods that may find nothing. */
const FINDERS = new Set(["find", "findLast", "at", "pop", "shift", "match"]);

/** Add the `!`s and `: any`s strict TypeScript asks for. */
export function satisfyStrict(source: string): string {
  const file = ts.createSourceFile(
    "component.tsx",
    source,
    ts.ScriptTarget.Latest,
    true, // set each node's parent
    ts.ScriptKind.TSX,
  );
  const inserts: { at: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)) &&
      !node.questionDotToken &&
      mayFindNothing(node.expression)
    ) {
      inserts.push({ at: node.expression.getEnd(), text: "!" });
    }
    if (isUntypedFunction(node))
      for (const p of node.parameters) inserts.push(...typeAny(p, node, file));
    ts.forEachChild(node, visit);
  };
  visit(file);
  // from the end, so earlier positions stay valid
  let out = source;
  for (const { at, text } of inserts.sort((a, b) => b.at - a.at))
    out = `${out.slice(0, at)}${text}${out.slice(at)}`;
  return out;
}

/** `xs.find(…)`, `xs[0]`, and `(xs.find(…) || xs[0])`. */
function mayFindNothing(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e)) {
    const inner = e.expression;
    return (
      ts.isBinaryExpression(inner) &&
      (inner.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        inner.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) &&
      mayFindNothing(inner.right)
    );
  }
  return isFindCall(e) || isIndexed(e);
}

/** `name[0]`, `rows[i]` (not `user["name"]`, a field). */
function isIndexed(e: ts.Expression): boolean {
  return (
    ts.isElementAccessExpression(e) &&
    !e.questionDotToken &&
    !ts.isStringLiteral(e.argumentExpression)
  );
}

type UntypedFunction =
  ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

/** A function no call or variable type tells the parameters of. */
function isUntypedFunction(n: ts.Node): n is UntypedFunction {
  if (ts.isFunctionDeclaration(n)) return true;
  return (
    (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
    ts.isVariableDeclaration(n.parent) &&
    n.parent.type === undefined
  );
}

function typeAny(
  p: ts.ParameterDeclaration,
  fn: UntypedFunction,
  file: ts.SourceFile,
): { at: number; text: string }[] {
  if (p.type) return [];
  // `n = 5` is a number already; `vars = {}` and `xs = []` say too little
  if (
    p.initializer &&
    !ts.isObjectLiteralExpression(p.initializer) &&
    !ts.isArrayLiteralExpression(p.initializer) &&
    ts.isIdentifier(p.name)
  )
    return [];
  const type = p.dotDotDotToken ? ": any[]" : ": any";
  // `s => …` needs parentheses to take a type
  const bare =
    ts.isArrowFunction(fn) &&
    fn.parameters.length === 1 &&
    file.text.slice(fn.getStart(file), p.getStart(file)).indexOf("(") < 0;
  return bare
    ? [
        { at: p.getStart(file), text: "(" },
        { at: p.name.getEnd(), text: `${type})` },
      ]
    : [{ at: p.name.getEnd(), text: type }];
}

function isFindCall(e: ts.Expression): boolean {
  return (
    ts.isCallExpression(e) &&
    ts.isPropertyAccessExpression(e.expression) &&
    FINDERS.has(e.expression.name.text)
  );
}
