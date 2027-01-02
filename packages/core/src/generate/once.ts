// `const id = 'box' + Math.random().toString(36)`: EJS runs that once per
// request. A component's body runs again whenever React draws it, and the id
// would change under the page's own scripts. In a state it's made once.

import ts from "typescript";

const RANDOM = /\bMath\.random\(/;
const GLOBALS = new Set(["Math", "Date", "String", "Number", "parseInt"]);

/** The statements, with random values that need nothing else in a state. */
export function randomOnce(statements: readonly string[]): string[] {
  return statements.map((code) => {
    if (!RANDOM.test(code)) return code;
    const file = ts.createSourceFile(
      "s.ts",
      code,
      ts.ScriptTarget.Latest,
      true,
    );
    return file.statements
      .map((s) => {
        const d =
          ts.isVariableStatement(s) &&
          s.declarationList.declarations.length === 1 &&
          (s.declarationList.flags & ts.NodeFlags.Const) !== 0
            ? s.declarationList.declarations[0]
            : undefined;
        return d?.initializer &&
          ts.isIdentifier(d.name) &&
          RANDOM.test(d.initializer.getText()) &&
          onlyGlobals(d.initializer)
          ? `const [${d.name.text}] = useState(() => ${d.initializer.getText()});`
          : s.getFullText();
      })
      .join("\n");
  });
}

function onlyGlobals(n: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(n)) return onlyGlobals(n.expression);
  if (ts.isIdentifier(n)) return GLOBALS.has(n.text);
  return (
    ts.forEachChild(n, (c) => (onlyGlobals(c) ? undefined : true)) !== true
  );
}
