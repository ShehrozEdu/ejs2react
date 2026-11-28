// Render the ORIGINAL Handlebars template with the real engine (ADR-040).
// Like render-ejs.ts: templates come in as a path → source map, so it works
// in the browser too.

import Handlebars from "handlebars";
import type { Issue } from "../issue";
import { partialNames } from "../parsers/hbs/parse";
import { err, ok, type Result } from "../result";
import { normalizePath, resolvePartialPath } from "../paths";
import type { TemplateFiles } from "./render-ejs";

export function renderHandlebars(
  entry: string,
  files: TemplateFiles,
  data: Record<string, unknown>,
  /** A layout the page goes into as `{{{body}}}`, as hbs and express-handlebars do. */
  layout?: string,
): Result<string, Issue> {
  const byPath = new Map(
    Object.entries(files).map(([p, s]) => [normalizePath(p), s]),
  );
  const entryPath = normalizePath(entry);
  const source = byPath.get(entryPath);
  if (source === undefined)
    return err({
      code: "EJS_RENDER_FAILED",
      message: `Template not found: ${entry}`,
    });

  // A fresh engine per render: partials and helpers don't leak between pages
  const hbs = Handlebars.create();
  // Partials are registered by the name the templates use for them
  for (const [path, text] of byPath)
    for (const name of partialNames(text)) {
      const file = resolvePartialPath(path, name, (p) => byPath.has(p));
      const partial = file === undefined ? undefined : byPath.get(file);
      if (partial !== undefined) hbs.registerPartial(name, partial);
    }
  // Functions in the data are the app's helpers (app.locals, registerHelper)
  for (const [name, value] of Object.entries(data))
    if (typeof value === "function")
      // any function can be called with any arguments
      hbs.registerHelper(
        name,
        asHelper(value as (...args: unknown[]) => unknown),
      );

  try {
    const body = hbs.compile(source)(data);
    if (layout === undefined) return ok(body);
    const frame = byPath.get(normalizePath(layout));
    if (frame === undefined)
      return err({
        code: "EJS_RENDER_FAILED",
        message: `Layout not found: ${layout}`,
      });
    // the layout gets the same data, plus the page as `body`
    return ok(hbs.compile(frame)({ ...data, body }));
  } catch (e: unknown) {
    return err({
      code: "EJS_RENDER_FAILED",
      message: `The original template failed to render: ${e instanceof Error ? e.message : String(e)}`,
    });
  }
}

/**
 * Handlebars calls a helper with the mustache's arguments plus an `options`
 * object. The component calls it the way the generated code does: the
 * arguments, and `{ hash }` only when the mustache has `key=value` pairs.
 * Called the same way on both sides, the same helper gives the same result.
 */
function asHelper(
  fn: (...args: unknown[]) => unknown,
): Handlebars.HelperDelegate {
  return (...args: unknown[]) => {
    const options: unknown = args.at(-1);
    const hash =
      typeof options === "object" && options !== null && "hash" in options
        ? options.hash
        : undefined;
    const params = args.slice(0, -1);
    return typeof hash === "object" &&
      hash !== null &&
      Object.keys(hash).length > 0
      ? fn(...params, { hash })
      : fn(...params);
  };
}
