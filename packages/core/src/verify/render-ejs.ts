// Render the ORIGINAL template with the real EJS engine. Templates come in as
// a path → source map, and a custom `includer` serves partials from it, so
// no file system is needed (works in the browser too).

import ejs from "ejs";
import type { Issue } from "../issue";
import { err, ok, type Result } from "../result";
import { dirname, normalizePath, resolveIncludePath } from "../paths";

/** Template sources by path, e.g. { "views/index.ejs": "…" }. */
export type TemplateFiles = Readonly<Record<string, string>>;

export function renderEjs(
  entry: string,
  files: TemplateFiles,
  data: Record<string, unknown>,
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
  try {
    const html = ejs.render(source, data, {
      filename: entryPath,
      // EJS gives the includer the path as written (our "/key"), plus its own
      // guess at the full path, which we ignore.
      includer: (path) => {
        const key = resolveIncludePath("", path); // adds .ejs when it's missing
        const template = byPath.get(key);
        if (template === undefined) {
          throw new Error(`Included file not found: ${key}`);
        }
        return { filename: key, template };
      },
    });
    return ok(html);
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
const COMPUTED_INCLUDE = /\binclude\(\s*(?=(['"])[^'"]*\1\s*\+|`[^`]*\$\{)/g;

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
