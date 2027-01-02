// Render the ORIGINAL template with the real EJS engine. Templates come in as
// a path → source map, and a custom `includer` serves partials from it, so
// no file system is needed (works in the browser too).

import { parseExpressionAt, type Expression } from "acorn";
import ejs from "ejs";
import type { Issue } from "../issue";
import {
  contentFor,
  layoutLocals,
  layoutName,
  layoutPath,
  type Frame,
} from "../parsers/layout";
import { err, ok, type Result } from "../result";
import { dirname, normalizePath, resolveIncludePath } from "../paths";

/** Template sources by path, e.g. { "views/index.ejs": "…" }. */
export type TemplateFiles = Readonly<Record<string, string>>;

export function renderEjs(
  entry: string,
  files: TemplateFiles,
  data: Record<string, unknown>,
  /** The layout express-ejs-layouts puts the page in. */
  around?: Frame,
  /** Rendered many times: a name to keep the compiled templates under. */
  keep?: { name: string; included: (path: string) => void },
): Result<string, Issue> {
  // Each template, with its include paths rewritten to root-absolute keys.
  const byPath = new Map(
    Object.entries(files).map(([p, s]) => [
      normalizePath(p),
      rewriteIncludes(s, normalizePath(p)),
    ]),
  );
  const entryPath = normalizePath(entry);
  const source = byPath.get(entryPath);
  if (source === undefined) {
    return err({
      code: "EJS_RENDER_FAILED",
      message: `Template not found: ${entry}`,
    });
  }
  let layout: string | undefined;
  const run = (
    path: string,
    template: string,
    data: Record<string, unknown>,
  ): string =>
    ejs.render(template, data, {
      filename: `${keep?.name ?? ""}${path}`,
      ...(keep ? { cache: true } : {}),
      // EJS gives the includer the path as written (our "/key"), plus its own
      // guess at the full path, which we ignore.
      includer: (included) => {
        const key = resolveIncludePath("", included); // adds .ejs when it's missing
        const template = byPath.get(key);
        // A name made of two parts that the test data put together: EJS would
        // throw, and such a page is never sent. Here it's nothing on both sides.
        if (template === undefined && included.startsWith(COMPUTED))
          return { filename: key, template: "" };
        if (template === undefined) {
          throw new Error(`Included file not found: ${key}`);
        }
        keep?.included(key);
        return { filename: `${keep?.name ?? ""}${key}`, template };
      },
    });
  // ejs-mate: the page calls layout('name'), and is the layout's `body`
  const own =
    layoutName(source) === undefined
      ? data
      : { ...data, layout: (name: string) => void (layout = name) };
  try {
    if (around && layoutName(source) === undefined) {
      const template = byPath.get(normalizePath(around.path));
      if (template === undefined)
        throw new Error(`Layout not found: ${around.path}`);
      const html = run(entryPath, source, { ...data, contentFor });
      const locals = { ...data, ...layoutLocals(html, around.takes) };
      return ok(run(normalizePath(around.path), template, locals));
    }
    const html = run(entryPath, source, own);
    if (layout === undefined) return ok(html);
    const frame = layoutPath(entryPath, layout, (p) => byPath.has(p));
    const template = frame === undefined ? undefined : byPath.get(frame);
    if (frame === undefined || template === undefined)
      throw new Error(`Layout not found: ${layout}`);
    return ok(run(frame, template, { ...own, body: html }));
  } catch (e: unknown) {
    return err({
      code: "EJS_RENDER_FAILED",
      message: `The original template failed to render: ${e instanceof Error ? e.message : String(e)}`,
    });
  }
}

/** `include("x"` or `include('x'` with a literal path. */
const INCLUDE_CALL = /\binclude\(\s*(['"`])([^'"`$]+)\1(?!\s*\+)/g;
const INCLUDE = /\binclude\(/g;
/** How a computed path starts once it's rewritten. */
const COMPUTED = "/./";

/**
 * `include('partials/x')` inside views/a.ejs → `include('/views/partials/x.ejs')`.
 * EJS only tells the includer the *child's* path (and only when it exists on
 * disk), never the parent's. Absolute keys make includes resolve the same
 * way everywhere: on disk, in tests and in the browser.
 */
function rewriteIncludes(source: string, from: string): string {
  const folder = JSON.stringify(`${COMPUTED}${dirname(from)}/`);
  const out = source.replace(
    INCLUDE_CALL,
    (_, quote: string, path: string) =>
      `include(${quote}/${resolveIncludePath(from, path)}${quote}`,
  );
  let done = "";
  let end = 0;
  for (const { index, 0: call } of out.matchAll(INCLUDE)) {
    const start = index + call.length;
    const inTag = out.lastIndexOf("<%", index) > out.lastIndexOf("%>", index);
    const path = start < end || !inTag ? undefined : pathAt(out, start);
    if (!path) continue;
    done += `${out.slice(end, start)}${folder} + (${out.slice(start, path.end)})`;
    end = path.end;
  }
  return done + out.slice(end);
}

/** `'widgets/' + type`, `on ? 'a' : 'b'`, `name`: a path, but not a fixed one. */
function pathAt(source: string, start: number): Expression | undefined {
  try {
    const e = parseExpressionAt(source, start, { ecmaVersion: "latest" });
    const path = e.type === "SequenceExpression" ? e.expressions[0] : e;
    return !path ||
      (path.type === "Literal" && typeof path.value === "string") ||
      path.type === "ObjectExpression"
      ? undefined
      : path;
  } catch {
    return undefined; // prose: "include(s) tax"
  }
}
