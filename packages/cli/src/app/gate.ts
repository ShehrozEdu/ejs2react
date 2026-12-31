// Which converted pages are good enough to replace their EJS page (ADR-049).
//
// A page goes into the React app only when it's proven, type-checks, and has
// everything it needs in the browser. Any other page stays EJS: the server
// renders it as before, and one bad page can't break the app's build. What
// ejs2react made of it is still written, as a draft outside the app.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { opaqueFields } from "@ejs2react/core";
import { typecheckFiles } from "../typecheck";
import { pageOutput } from "./generate";
import { serverFunctions } from "./answers";
import type { AppScan } from "./scan";
import type { Kept, PageResult } from "./views";

/** The same pages, with `keep` set on those that must stay EJS. */
export function gatePages(
  pages: readonly PageResult[],
  scan: AppScan,
): PageResult[] {
  const typeErrors = checkTypes(pages, scan);
  return pages.map((page) => {
    if (page.status !== "converted") return page;
    const keep = keepReason(page, scan, typeErrors.get(page.template) ?? []);
    return keep ? { ...page, keep } : page;
  });
}

function keepReason(
  page: Extract<PageResult, { status: "converted" }>,
  scan: AppScan,
  typeErrors: readonly string[],
): Kept | undefined {
  const stuck = serverFunctions(
    page.template,
    page.result.props,
    scan.helpers,
  ).filter((f) => f.problem !== undefined);
  const [first] = stuck;
  if (first)
    return {
      why: "helpers",
      detail: `it calls ${first.path}(), ${first.problem ?? ""}${
        stuck.length > 1
          ? ` (also: ${stuck
              .slice(1)
              .map((f) => `${f.path}()`)
              .join(", ")})`
          : ""
      }`,
    };
  const [opaque] = opaqueFields(page.result.props);
  if (opaque)
    return {
      why: "opaque",
      detail: `it gives ${opaque.path} to ${opaque.by}(), and ejs2react can't read which fields that needs; the page could be wrong without them`,
    };
  if (page.result.report && !page.result.report.verified)
    return { why: "different", detail: "it isn't proven to render the same" };
  const [typeError] = typeErrors;
  if (typeError !== undefined)
    return {
      why: "types",
      detail: `its code has ${typeErrors.length} type error${typeErrors.length === 1 ? "" : "s"}: ${typeError}`,
    };
  return undefined;
}

/** Type-check every page at once; template → its errors (its partials' too). */
function checkTypes(
  pages: readonly PageResult[],
  scan: AppScan,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const usedBy = new Map<string, string[]>(); // module → the pages it's in
  const dir = mkdtempSync(join(tmpdir(), "ejs2react-types-"));
  try {
    const written = new Set<string>();
    for (const page of pages) {
      if (page.status !== "converted") continue;
      for (const { module, code } of pageOutput(page, scan)?.files ?? []) {
        usedBy.set(module, [...(usedBy.get(module) ?? []), page.template]);
        const path = join(dir, `${module}.tsx`);
        if (written.has(path)) continue;
        written.add(path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, code);
      }
    }
    if (written.size === 0) return out;
    for (const issue of typecheckFiles([...written])) {
      if (issue.file === undefined) continue; // no React types to check with
      const module = relative(dir, issue.file)
        .split(sep)
        .join("/")
        .replace(/\.tsx$/, "");
      const text = `${module}.tsx:${issue.loc?.line ?? 0} ${issue.message}`;
      for (const template of usedBy.get(module) ?? [])
        out.set(template, [...(out.get(template) ?? []), text]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}
