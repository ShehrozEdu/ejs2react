// Convert every template in the app's views folders, and decide which ones
// are pages: a template is a page when a route renders it, or when no other
// template includes it (a view rendered by a computed name is still covered).

import { posix } from "node:path";
import {
  convertTemplate,
  dirname,
  isHandlebars,
  joinPath,
  partialNames,
  resolveIncludePath,
  resolvePartialPath,
  type ConvertResult,
  type Dataset,
  type Frame,
  type GivenTexts,
  type RawHtml,
  type ReactRuntime,
  type Issue,
  type Shape,
  type VerifyReport,
} from "@ejs2react/core";
import { frameOf, layoutNames, layoutOf } from "./layouts";
import { templateModule, viewsRootOf } from "./register";
import { resolveView, type AppScan } from "./scan";
import { realHelpers, sendPageOf } from "./sent";

export type PageResult =
  | {
      template: string;
      root: string;
      status: "converted";
      result: ConvertResult;
      /** The layout express-ejs-layouts must put it in (ADR-067). */
      frame?: Frame;
      /** Set when it stays an EJS page anyway (see gate.ts). */
      keep?: Kept;
    }
  | { template: string; root: string; status: "failed"; issue: Issue }
  /** ejs2react couldn't, the AI fixer could: written by a model, then proven. */
  | { template: string; root: string; status: "ai"; ai: AiPage };

/** Why a page that converted still isn't used in the React app. */
export type Kept = {
  why: "different" | "helpers" | "types" | "opaque";
  /** For people: "it calls money(), which only exists on the server". */
  detail: string;
};

export type AiPage = {
  /** The page component (one file, TSX or JSX as configured). */
  code: string;
  /** What the server sends it: ejs2react's props, or read off the AI's data. */
  props: Shape;
  /** The proof, with the data it used. */
  report: VerifyReport;
  datasets: readonly Dataset[];
  /** True when the model wrote the test data too. */
  dataFromAi: boolean;
  tries: number;
  model: string;
  /** What ejs2react made of it alone. */
  before: "failed" | "different";
};

export type ConvertedViews = {
  pages: PageResult[];
  /** Templates only used through include() (or spliced in as layouts). */
  partials: Set<string>;
};

/** Templates under the views folders with an EJS extension. */
export function findTemplates(
  paths: Iterable<string>,
  scan: Pick<AppScan, "viewsDirs" | "templateExtensions">,
): string[] {
  return [...paths]
    .filter(
      (p) =>
        isTemplate(p, scan) && viewsRootOf(p, scan.viewsDirs) !== undefined,
    )
    .sort();
}

/** By its extension: partials may be outside the views folders too. */
export function isTemplate(
  path: string,
  scan: Pick<AppScan, "templateExtensions">,
): boolean {
  return scan.templateExtensions.includes(posix.extname(path).slice(1));
}

/**
 * The default layouts of the two Handlebars engines for Express: hbs's
 * `layout.hbs` and express-handlebars' `layouts/main.handlebars`, at the
 * views root.
 */
function layoutCandidates(root: string, ext: string): string[] {
  const at = (p: string) => (root ? `${root}/${p}` : p);
  return [at(`layout.${ext}`), at(`layouts/main.${ext}`)];
}

function isLayout(template: string, root: string): boolean {
  if (!isHandlebars(template)) return false;
  const ext = posix.extname(template).slice(1);
  return (
    layoutCandidates(root, ext).includes(template) ||
    template.startsWith(root ? `${root}/layouts/` : "layouts/")
  );
}

/**
 * Every template some template includes: `{{> name}}` (Handlebars) or
 * `include('path')` (EJS). Read from the sources, so a partial is known as
 * one even when the page that includes it doesn't convert.
 */
function includedTemplates(
  templates: ReadonlyMap<string, string>,
  given: (template: string) => GivenTexts,
): Set<string> {
  const out = new Set<string>();
  for (const [path, source] of templates) {
    if (isHandlebars(path)) {
      for (const name of partialNames(source)) {
        const file = resolvePartialPath(path, name, (p) => templates.has(p));
        if (file) out.add(file);
      }
      continue;
    }
    // include(body): the pages the app gives it
    for (const m of source.matchAll(/\binclude\(\s*([\w$]+)\s*[,)]/g))
      for (const name of given(path)(m[1] ?? "") ?? []) {
        const file = resolveIncludePath(path, name);
        if (templates.has(file)) out.add(file);
      }
    // include('widgets/' + type): any template in that folder
    for (const m of source.matchAll(
      /\binclude\(\s*(?:(['"])([^'"]*\/)[^'"]*\1\s*\+|`([^`$]*\/)[^`$/]*\$\{)/g,
    )) {
      const folder = joinPath(dirname(path), m[2] ?? m[3] ?? "");
      // 'content/' + locale + '/' + page: in the folders in it too
      const rest = source.slice(m.index + m[0].length).split(/[,)]/)[0] ?? "";
      for (const t of templates.keys())
        if (
          rest.includes("/")
            ? t.startsWith(`${folder}/`)
            : dirname(t) === folder
        )
          out.add(t);
    }
    for (const m of source.matchAll(/\binclude\(\s*(['"`])([^'"`]+)\1/g)) {
      const name = m[2];
      if (name === undefined) continue;
      const file = resolveIncludePath(path, name);
      if (templates.has(file)) out.add(file);
    }
  }
  return out;
}

/** The layout a Handlebars page is rendered into, if the app has one. */
export function layoutFor(
  template: string,
  root: string,
  templates: ReadonlyMap<string, string>,
): string | undefined {
  if (!isHandlebars(template)) return undefined;
  const ext = posix.extname(template).slice(1);
  return layoutCandidates(root, ext).find((p) => templates.has(p));
}

/**
 * EJS looks for `include("components/nav")` next to the template, then in the
 * views folders. Here the second kind is written as the first.
 */
function nearIncludes(
  templates: ReadonlyMap<string, string>,
  viewsDirs: readonly string[],
): Map<string, string> {
  const near = (from: string, name: string): string => {
    if (/^[/.]/.test(name) || templates.has(resolveIncludePath(from, name)))
      return name;
    const root = viewsDirs.find((d) =>
      templates.has(resolveIncludePath(joinPath(d, "x"), name)),
    );
    if (root === undefined) return name;
    const path = posix.relative(dirname(from), joinPath(root, name));
    return path.startsWith(".") ? path : `./${path}`;
  };
  return new Map(
    [...templates].map(([path, source]) => [
      path,
      isHandlebars(path)
        ? source
        : source.replace(
            /(\binclude\(\s*(['"`]))([^'"`$]+)(?=\2)/g,
            (_, start: string, _quote: string, name: string) =>
              start + near(path, name),
          ),
    ]),
  );
}

export async function convertViews(
  sources: ReadonlyMap<string, string>,
  scan: AppScan,
  options: {
    verify: boolean;
    react?: ReactRuntime;
    rawHtml?: RawHtml;
    /** The app's own stylesheets. */
    styles?: readonly string[];
  },
): Promise<ConvertedViews> {
  const templates = nearIncludes(sources, scan.viewsDirs);
  const results: PageResult[] = [];
  // Handlebars partials: the layout wraps pages, not the partials it (or a
  // page) includes. Wrapping `nav` in a layout that says {{> nav}} made a
  // component that renders itself forever.
  const fileOf = (view: string) =>
    resolveView(view, scan, (p) => templates.has(p));
  const given = (template: string): GivenTexts => {
    const calls = [...scan.given].filter(([v]) => fileOf(v) === template);
    return (name) => {
      const texts = calls.map(([, names]) => names.get(name));
      return texts.every((t) => t != null) ? texts.flat() : undefined;
    };
  };
  const included = includedTemplates(templates, given);
  // what the helpers read from the data they're given is data the page needs
  const helpers = Object.fromEntries(
    scan.helpers
      .filter((h) => h.package === undefined)
      .map((h) => [
        h.name,
        {
          source: h.source,
          uses: h.uses ?? [],
          server: h.serverNames.length > 0,
        },
      ]),
  );
  const real = realHelpers(scan.helpers);
  // express-ejs-layouts: the files that are layouts, and each page's one
  const { layouts } = scan;
  const frames = new Set(layouts ? [...layoutNames(layouts)].map(fileOf) : []);
  const viewsOf = (template: string) =>
    [...(layouts?.byView.keys() ?? [])].filter((v) => fileOf(v) === template);
  for (const template of findTemplates(templates.keys(), scan)) {
    const root = viewsRootOf(template, scan.viewsDirs) ?? "";
    // a Handlebars layout wraps pages; it isn't a page itself (ADR-044)
    if (isLayout(template, root)) continue;
    if (frames.has(template)) continue;
    let layout = included.has(template)
      ? undefined
      : layoutFor(template, root, templates);
    let frame: Frame | undefined;
    if (layouts && !included.has(template) && !isHandlebars(template)) {
      const name = layoutOf(viewsOf(template), layouts);
      if (name !== false) {
        layout = name === null ? undefined : fileOf(name);
        if (layout === undefined) {
          results.push({
            template,
            root,
            status: "failed",
            issue: {
              code: "INCLUDE_NOT_FOUND",
              message:
                name === null
                  ? "Its layout is computed at runtime, so ejs2react can't tell what goes around this page."
                  : `Its layout "${name}" isn't in the views folder.`,
              file: template,
            },
          });
          continue;
        }
        frame = frameOf(layout, layouts);
      }
    }
    const r = await convertTemplate({
      entry: template,
      root,
      load: (p) => templates.get(p),
      list: (dir) =>
        [...templates.keys()].filter(
          (p) => dir === "" || p.startsWith(`${dir}/`),
        ),
      given: given(template),
      written: (field) => scan.written.get(field),
      constants: Object.fromEntries(
        // one that a render call gives too may be something else
        [...scan.constants].filter(
          ([name]) => ![...scan.given.values()].some((g) => g.has(name)),
        ),
      ),
      moduleOf: (path) => templateModule(path, scan.viewsDirs),
      ...(options.styles ? { styles: options.styles } : {}),
      shell: "fragment",
      helpers,
      realHelpers: real,
      send: sendPageOf(scan.helpers),
      runsScripts: true,
      verify: options.verify,
      ...(options.react ? { react: options.react } : {}),
      ...(options.rawHtml ? { rawHtml: options.rawHtml } : {}),
      ...(layout ? { layout } : {}),
      ...(frame?.takes ? { layoutTakes: frame.takes } : {}),
    });
    results.push(
      r.ok
        ? {
            template,
            root,
            status: "converted",
            result: r.value,
            ...(frame ? { frame } : {}),
          }
        : { template, root, status: "failed", issue: r.error },
    );
  }

  const partials = new Set<string>();
  for (const r of results) {
    if (r.status !== "converted") continue;
    for (const used of r.result.templates)
      if (used !== r.template) partials.add(used);
  }
  const rendered = new Set<string>();
  for (const route of scan.routes) {
    for (const view of route.views) {
      const file = resolveView(view, scan, (p) => templates.has(p));
      if (file) rendered.add(file);
    }
  }
  // …and in a route ejs2react can't follow: made in a loop over plugins
  for (const view of scan.given.keys()) {
    const file = fileOf(view);
    if (file) rendered.add(file);
  }
  // what the sources include counts too: a partial of a page that failed
  for (const t of included) partials.add(t);
  return {
    pages: results.filter(
      (r) => rendered.has(r.template) || !partials.has(r.template),
    ),
    partials,
  };
}
