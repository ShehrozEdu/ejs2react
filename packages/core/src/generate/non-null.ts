// What a template's own JavaScript needs to pass strict TypeScript. Only
// types change (or a `+` JavaScript does by itself): the code runs exactly as
// before.
//
// - `xs.find(…).name`, `name[0].length`: EJS assumes there is something
//   there (and throws if not), so the TSX says so: `xs.find(…)!.name`.
// - `new Date() - new Date(x)`: a date in arithmetic becomes a number by
//   itself; TypeScript wants to see it: `+new Date() - +new Date(x)`.
// - `const cap = (s) => …`: a parameter nobody typed is `any`.
// - `const links = [{ text }, { text, badge }]`: objects that aren't alike, or
//   get others pushed next to them. TypeScript would fix the list's type to
//   exactly the first ones.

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
  const parsed = parsedNames(file);
  const inserts: { at: number; text: string }[] = [];
  const pushed = pushedTo(file);
  const visit = (node: ts.Node): void => {
    if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)) &&
      !node.questionDotToken &&
      mayFindNothing(node.expression)
    ) {
      inserts.push({ at: node.expression.getEnd(), text: "!" });
    }
    // let [first, ...rest] = text.split("-"): there's always a first
    if (
      ts.isVariableDeclaration(node) &&
      ts.isArrayBindingPattern(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ts.isPropertyAccessExpression(node.initializer.expression) &&
      node.initializer.expression.name.text === "split"
    ) {
      const [first] = node.name.elements;
      if (first && ts.isBindingElement(first) && !first.initializer)
        inserts.push({ at: first.getEnd(), text: ' = ""' });
    }
    // const byKey = {}: filled later, with keys from the data
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      !node.type &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer) &&
      node.initializer.properties.length === 0
    )
      inserts.push({ at: node.name.getEnd(), text: ": Record<string, any>" });
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      !node.type &&
      node.initializer &&
      isMixedList(node.initializer, pushed.has(node.name.text))
    )
      inserts.push({ at: node.name.getEnd(), text: ": any[]" });
    // `false ? a && a.b : c`: TypeScript doesn't narrow in code that never runs
    if (
      ts.isConditionalExpression(node) &&
      node.condition.kind === ts.SyntaxKind.FalseKeyword
    )
      inserts.push({ at: node.condition.getEnd(), text: " as boolean" });
    if (isDateInArithmetic(node))
      inserts.push({ at: node.getStart(file), text: "+" });
    if (isUntypedFunction(node, parsed))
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

/** Lists that get an object later: `links.push({ … })`. */
function pushedTo(file: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ["push", "unshift"].includes(n.expression.name.text) &&
      ts.isIdentifier(n.expression.expression) &&
      n.arguments.some(ts.isObjectLiteralExpression)
    )
      names.add(n.expression.expression.text);
    ts.forEachChild(n, visit);
  };
  visit(file);
  return names;
}

/** A list of object literals with different keys, or that gets more of them. */
function isMixedList(e: ts.Expression, grows: boolean): boolean {
  if (!ts.isArrayLiteralExpression(e) || e.elements.length === 0) return false;
  const keys = new Set<string>();
  for (const item of e.elements) {
    if (!ts.isObjectLiteralExpression(item)) return false;
    keys.add(
      item.properties
        .map((p) => p.name?.getText() ?? "...")
        .sort()
        .join(),
    );
  }
  return grows || keys.size > 1;
}

/** The `new Date(…)`s of `new Date() - new Date(x)`. */
function isDateInArithmetic(n: ts.Node): boolean {
  return (
    ts.isNewExpression(n) &&
    ts.isIdentifier(n.expression) &&
    n.expression.text === "Date" &&
    ts.isBinaryExpression(n.parent) &&
    [
      ts.SyntaxKind.MinusToken,
      ts.SyntaxKind.AsteriskToken,
      ts.SyntaxKind.SlashToken,
      ts.SyntaxKind.PercentToken,
    ].includes(n.parent.operatorToken.kind)
  );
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

/** `JSON.parse(x).filter(…).map`: what it starts with is `any`. */
function startsWithJsonParse(
  e: ts.Expression,
  parsed: ReadonlySet<string>,
): boolean {
  if (ts.isIdentifier(e)) return parsed.has(e.text);
  if (ts.isCallExpression(e))
    return isJsonParse(e) || startsWithJsonParse(e.expression, parsed);
  return (
    ts.isPropertyAccessExpression(e) &&
    startsWithJsonParse(e.expression, parsed)
  );
}

function isJsonParse(e: ts.Expression): boolean {
  return ts.isCallExpression(e) && e.expression.getText() === "JSON.parse";
}

/** `let xs = []; … xs = JSON.parse(s)`: names that hold such a value. */
function parsedNames(file: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      isJsonParse(n.initializer)
    )
      names.add(n.name.text);
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(n.left) &&
      isJsonParse(n.right)
    )
      names.add(n.left.text);
    ts.forEachChild(n, visit);
  };
  visit(file);
  return names;
}

type UntypedFunction =
  ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

/** A function no call or variable type tells the parameters of. */
function isUntypedFunction(
  n: ts.Node,
  parsed: ReadonlySet<string>,
): n is UntypedFunction {
  if (ts.isFunctionDeclaration(n)) return true;
  // JSON.parse(x).filter((p) => …): the list is `any`, so p has no type
  if (
    (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
    ts.isCallExpression(n.parent) &&
    n.parent.expression !== n &&
    startsWithJsonParse(n.parent.expression, parsed)
  )
    return true;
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
