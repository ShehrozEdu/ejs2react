// Convert every template in the app's views folders, and decide which ones
// are pages: a template is a page when a route renders it, or when no other
// template includes it (a view rendered by a computed name is still covered).

import { posix } from "node:path";
import {
  convertTemplate,
  type ConvertResult,
  type Dataset,
  type RawHtml,
  type ReactRuntime,
  type Issue,
  type Shape,
  type VerifyReport,
} from "@ejs2react/core";
import { resolveView, type AppScan } from "./scan";

export type PageResult =
  | {
      template: string;
      root: string;
      status: "converted";
      result: ConvertResult;
    }
  | { template: string; root: string; status: "failed"; issue: Issue }
  /** ejs2react couldn't, the AI fixer could: written by a model, then proven. */
  | { template: string; root: string; status: "ai"; ai: AiPage };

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
  const out: string[] = [];
  for (const p of paths) {
    const ext = posix.extname(p).slice(1);
    if (!scan.templateExtensions.includes(ext)) continue;
    if (viewsRootOf(p, scan.viewsDirs) !== undefined) out.push(p);
  }
  return out.sort();
}

export function viewsRootOf(
  path: string,
  viewsDirs: readonly string[],
): string | undefined {
  return viewsDirs.find((d) => d === "" || path.startsWith(`${d}/`));
}

export async function convertViews(
  templates: ReadonlyMap<string, string>,
  scan: AppScan,
  options: { verify: boolean; react?: ReactRuntime; rawHtml?: RawHtml },
): Promise<ConvertedViews> {
  const results: PageResult[] = [];
  for (const template of findTemplates(templates.keys(), scan)) {
    const root = viewsRootOf(template, scan.viewsDirs) ?? "";
    const r = await convertTemplate({
      entry: template,
      root,
      load: (p) => templates.get(p),
      shell: "fragment",
      verify: options.verify,
      ...(options.react ? { react: options.react } : {}),
      ...(options.rawHtml ? { rawHtml: options.rawHtml } : {}),
    });
    results.push(
      r.ok
        ? { template, root, status: "converted", result: r.value }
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
  return {
    pages: results.filter(
      (r) => rendered.has(r.template) || !partials.has(r.template),
    ),
    partials,
  };
}
