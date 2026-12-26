// Next.js: a page's own <script> becomes <PageScript> (ADR-054), which waits
// until React is ready. The proof runs on the page with plain <script>s, so
// this happens after it, and is undone before a page is proven again.

import { posix } from "node:path";
import ts from "typescript";

const NAME = "PageScript";
const FILE = "ejs2react/page-script";
const IMPORT = new RegExp(
  `^import \\{ ${NAME} \\} from "[^"]*${FILE}";\\n`,
  "m",
);

/** `path`: the page's file, relative to src/ ("views/users/Index.tsx"). */
export function withPageScripts(code: string, path: string): string {
  const source = ts.createSourceFile(
    path,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const names: ts.Node[] = [];
  const visit = (n: ts.Node): void => {
    if (
      (ts.isJsxOpeningElement(n) ||
        ts.isJsxClosingElement(n) ||
        ts.isJsxSelfClosingElement(n)) &&
      n.tagName.getText() === "script"
    )
      names.push(n.tagName);
    ts.forEachChild(n, visit);
  };
  visit(source);
  if (names.length === 0) return code;
  let out = code;
  // from the end, so the earlier positions stay right
  for (const n of names.sort((a, b) => b.getStart() - a.getStart()))
    out = out.slice(0, n.getStart()) + NAME + out.slice(n.end);
  const from = posix.relative(posix.dirname(path), FILE);
  const line = `import { ${NAME} } from "${from}";\n`;
  // after the file's own first comment, if it starts with one
  const at = source.statements[0]?.getStart() ?? 0;
  return out.slice(0, at) + line + out.slice(at);
}

/** The page as it was proven: plain <script>s. */
export function withoutPageScripts(code: string): string {
  return IMPORT.test(code)
    ? code
        .replace(IMPORT, "")
        .replace(new RegExp(`<(/?)${NAME}\\b`, "g"), "<$1script")
    : code;
}
