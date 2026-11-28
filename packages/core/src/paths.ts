// Tiny POSIX path helpers. Core can't import Node's `path` (ADR-002), and
// template paths are always "/"-separated inside core.

export function normalizePath(path: string): string {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length > 0 && out.at(-1) !== "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

export function dirname(path: string): string {
  const p = normalizePath(path);
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

export function joinPath(...parts: string[]): string {
  return normalizePath(parts.filter(Boolean).join("/"));
}

/** How EJS resolves `include(path)` from inside `from`: relative, `.ejs` added. */
export function resolveIncludePath(from: string, path: string): string {
  const withExt = /\.[A-Za-z0-9]+$/.test(path) ? path : `${path}.ejs`;
  return joinPath(dirname(from), withExt);
}

/**
 * Where a Handlebars partial lives. Handlebars registers partials by name,
 * not path, so this follows the usual layouts (hbs, express-handlebars):
 * `{{> header}}` in views/blog/post.hbs is views/blog/header.hbs,
 * views/blog/partials/header.hbs, views/header.hbs or views/partials/header.hbs,
 * nearest first. Undefined when none `exists`.
 */
export function resolvePartialPath(
  from: string,
  name: string,
  exists: (path: string) => boolean,
): string | undefined {
  const ext = /\.handlebars$/i.test(from) ? ".handlebars" : ".hbs";
  const files = /\.[A-Za-z0-9]+$/.test(name)
    ? [name]
    : [`${name}${ext}`, `${name}${ext === ".hbs" ? ".handlebars" : ".hbs"}`];
  for (let dir = dirname(from); ; dir = dirname(dir)) {
    for (const folder of [dir, joinPath(dir, "partials")])
      for (const file of files) {
        const path = joinPath(folder, file);
        // a page isn't its own partial (`{{> echo}}` in echo.hbs comes from
        // a partials folder the app registers)
        if (path !== normalizePath(from) && exists(path)) return path;
      }
    if (dir === "" || dir === "." || dir === "/") return undefined;
  }
}

/** Relative path from directory `from` to `to`: ("a/b", "a/c/d") → "../c/d". */
export function relativePath(from: string, to: string): string {
  const a = normalizePath(from).split("/").filter(Boolean);
  const b = normalizePath(to).split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const up = a.slice(i).map(() => "..");
  return [...up, ...b.slice(i)].join("/");
}
