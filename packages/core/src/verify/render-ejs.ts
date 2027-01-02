// Render the ORIGINAL template with the real EJS engine. Templates come in as
// a path → source map, and a custom `includer` serves partials from it, so
// no file system is needed (works in the browser too).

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
      filename: path,
      // EJS gives the includer the path as written (our "/key"), plus its own
      // guess at the full path, which we ignore.
      includer: (included) => {
        const key = resolveIncludePath("", included); // adds .ejs when it's missing
        const template = byPath.get(key);
        if (template === undefined) {
          throw new Error(`Included file not found: ${key}`);
        }
        return { filename: key, template };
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
/** `include('widgets/' + type` or `` include(`widgets/${type}` ``: a computed path. */
const COMPUTED_INCLUDE =
  /\binclude\(\s*(?=(['"])[^'"]*\1\s*\+|`[^`]*\$\{|[A-Za-z_$][\w$.]*\s*[,)])/g;

/**
 * `include('partials/x')` inside views/a.ejs → `include('/views/partials/x.ejs')`.
 * EJS only tells the includer the *child's* path (and only when it exists on
 * disk), never the parent's. Absolute keys make includes resolve the same
 * way everywhere: on disk, in tests and in the browser.
 */
function rewriteIncludes(source: string, from: string): string {
  const folder = JSON.stringify(`/${dirname(from)}/`);
  return source
    .replace(
      INCLUDE_CALL,
      (_, quote: string, path: string) =>
        `include(${quote}/${resolveIncludePath(from, path)}${quote}`,
    )
    .replace(COMPUTED_INCLUDE, `include(${folder} + `);
}
