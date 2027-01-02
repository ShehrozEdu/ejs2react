// Add a page to an app `convert` wrote: one import and one entry in
// apps/web/src/views.ts (or .js), and its props in the server's views.json.
// Used by `verify --app` once a hand-written page is proven (ADR-034).

import {
  componentName,
  dirname,
  joinPath,
  relativePath,
  type Inferred,
  type Shape,
} from "@ejs2react/core";

/** Where a page's module lives, relative to apps/web/src/pages, no extension. */
export function pageModule(
  template: string,
  root: string,
  viewsDirs: readonly string[],
): string {
  // The same rule convertTemplate uses: its folder under the views root, and
  // the component's name. "views/users/index.ejs" → "users/Index"
  const rel = relativePath(root, template).replace(/\.[^./]+$/, "");
  const module = joinPath(dirname(rel), componentName(rel));
  return viewsDirs.length > 1 ? `${slugify(root || "root")}/${module}` : module;
}

/**
 * Where any template's component goes: a page's place, or `shared/…` for a
 * partial outside the views folders (`plugins/books/partials/form.ejs`).
 */
export function templateModule(
  template: string,
  viewsDirs: readonly string[],
): string {
  const root = viewsRootOf(template, viewsDirs);
  return root === undefined
    ? joinPath("shared", dirname(template), componentName(template))
    : pageModule(template, root, viewsDirs);
}

/** The views folder a template is in. */
export function viewsRootOf(
  path: string,
  viewsDirs: readonly string[],
): string | undefined {
  return viewsDirs.find((d) => d === "" || path.startsWith(`${d}/`));
}

/** "My App" → "my-app" (package names, page folders). */
export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "app"
  );
}

/** The component's name in views.ts: unique among the names already used. */
export function viewName(module: string, used: ReadonlySet<string>): string {
  const base = componentName(module.replaceAll("/", "-"));
  let name = base;
  for (let i = 2; used.has(name); i++) name = `${base}${i}`;
  return name;
}

/** `folder`: "pages" (Vite) or "views" (Next.js, ADR-045). */
export const viewImport = (
  name: string,
  module: string,
  folder = "pages",
): string => `import ${name} from "./${folder}/${module}";`;

/**
 * For JSON.stringify: props as the app needs them, without the words the
 * template compares a value with (for the test data only), and without the
 * evidence of where a value goes (`sealProps` has read it by then).
 */
export function forApp(this: unknown, key: string, value: unknown): unknown {
  // what a partial's name is compared with is no name of a partial
  const isChoice = isRecord(this) && this["partial"] === true;
  return isForTests(key, value, isChoice) ? undefined : value;
}

const isForTests = (key: string, value: unknown, isChoice: boolean): boolean =>
  (((key === "values" && !isChoice) || key === "given") &&
    Array.isArray(value)) ||
  (key === "open" && (value === true || typeof value === "string")) ||
  ((key === "most" || key === "every" || key === "least") &&
    typeof value === "number") ||
  // a field with that name has a type
  (key === "calls" && isRecord(value) && !("type" in value));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/** What the browser does with a type is make dates again, and functions. */
const IN_BROWSER = new Set(["kind", "of", "fields", "index", "orList", "id"]);

/**
 * For JSON.stringify: props as views.ts has them. An allow-list, because a new
 * note for the server would be a type error there, and it's nobody's business.
 */
export function forBrowser(this: unknown, key: string, value: unknown) {
  // (a template's field can be called "kind": what it has is an object)
  if (!isRecord(this) || key === "") return value;
  if (typeof this["kind"] === "string")
    return IN_BROWSER.has(key) ? value : undefined;
  return key === "nullable" && typeof value === "boolean" ? undefined : value;
}

export const viewEntry = (template: string, name: string, props: Shape) =>
  `  ${JSON.stringify(template)}: {\n    component: ${name},\n    props: ${JSON.stringify(props, forBrowser)},\n  },`;

/**
 * views.ts with one more page. `undefined` when the file doesn't look like
 * the one ejs2react wrote (then a person adds the two lines).
 */
export function addView(
  source: string,
  view: { template: string; module: string; props: Shape },
): { source: string; name: string } | undefined {
  const used = new Set(
    [...source.matchAll(/^import (\w+) from /gm)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    ),
  );
  const name = viewName(view.module, used);
  const start = source.indexOf("export const VIEWS");
  const end = source.lastIndexOf("};");
  if (start < 0 || end < start) return undefined;
  const lines = [
    source.slice(0, start).trimEnd(),
    // the folder the file already imports pages from (Next.js: views, ADR-045)
    viewImport(
      name,
      view.module,
      /from "\.\/views\//.test(source) ? "views" : "pages",
    ),
    "",
    source.slice(start, end).trimEnd(),
    viewEntry(view.template, name, view.props),
    source.slice(end),
  ];
  return { source: lines.join("\n"), name };
}

/** Fields (a.b.c) with no known type: the server would send them whole. */
export function untypedFields(shape: Shape, prefix = ""): string[] {
  const out: string[] = [];
  const visit = (t: Inferred, path: string): void => {
    if (t.kind === "unknown") out.push(path);
    else if (t.kind === "array") visit(t.of, `${path}[]`);
    else if (t.kind === "object") {
      out.push(...untypedFields(t.fields, `${path}.`));
      if (t.orList) visit(t.orList, path);
    }
  };
  for (const [key, field] of Object.entries(shape))
    visit(field.type, prefix + key);
  return out;
}
