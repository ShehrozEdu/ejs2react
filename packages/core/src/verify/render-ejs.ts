// Render the ORIGINAL template with the real EJS engine. Templates come in as
// a path → source map, and a custom `includer` serves partials from it, so
// no file system is needed (works in the browser too).

import ejs from "ejs";
import type { Issue } from "../issue";
import { err, ok, type Result } from "../result";
import { normalizePath, resolveIncludePath } from "../paths";

/** Template sources by path, e.g. { "views/index.ejs": "…" }. */
export type TemplateFiles = Readonly<Record<string, string>>;

export function renderEjs(
  entry: string,
  files: TemplateFiles,
  data: Record<string, unknown>,
): Result<string, Issue> {
  const byPath = new Map(
    Object.entries(files).map(([p, s]) => [normalizePath(p), s]),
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
      includer: (path, from) => {
        const resolved = resolveIncludePath(from ?? entryPath, path);
        const template = byPath.get(resolved);
        if (template === undefined)
          throw new Error(`Included file not found: ${resolved}`);
        return { filename: resolved, template };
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
