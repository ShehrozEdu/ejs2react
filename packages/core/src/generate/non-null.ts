// `xs.find(…).name` in a template: EJS assumes find found something (and
// throws if it didn't). Strict TypeScript says the result may be undefined,
// so the generated TSX says what the template assumes: `xs.find(…)!.name`.
// Same behavior at runtime: a missing item still throws.

import ts from "typescript";

const FINDERS = new Set(["find", "findLast"]);

/** Insert `!` after every `.find(…)` that is read from directly. */
export function assertFound(source: string): string {
  const file = ts.createSourceFile(
    "component.tsx",
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TSX,
  );
  const at: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)) &&
      !node.questionDotToken &&
      isFindCall(node.expression)
    ) {
      at.push(node.expression.getEnd());
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  // from the end, so earlier positions stay valid
  let out = source;
  for (const pos of at.sort((a, b) => b - a))
    out = `${out.slice(0, pos)}!${out.slice(pos)}`;
  return out;
}

function isFindCall(e: ts.Expression): boolean {
  return (
    ts.isCallExpression(e) &&
    ts.isPropertyAccessExpression(e.expression) &&
    FINDERS.has(e.expression.name.text)
  );
}
