// Which converted pages are good enough to replace their EJS page (ADR-049).
//
// A page goes into the React app only when it's proven, type-checks, and has
// everything it needs in the browser. Any other page stays EJS: the server
// renders it as before, and one bad page can't break the app's build. What
// ejs2react made of it is still written, as a draft outside the app.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { opaqueFields } from "@ejs2react/core";
import { relaxTypes } from "../relax-types";
import { pageOutput } from "./generate";
import { last, serverFunctions } from "./answers";
import type { AppScan } from "./scan";
import type { Kept, PageResult } from "./views";

/**
 * The same pages, with `keep` set on those that must stay EJS. Type errors
 * that are only about types are repaired in the pages' code (relax-types.ts).
 */
export async function gatePages(
  pages: readonly PageResult[],
  scan: AppScan,
): Promise<PageResult[]> {
  const { typeErrors, repaired } = await checkTypes(pages, scan);
  return pages.map((before) => {
    if (before.status !== "converted") return before;
    const page = withCode(before, scan, repaired);
    const keep = keepReason(page, scan, typeErrors.get(page.template) ?? []);
    return keep ? { ...page, keep } : page;
  });
}

function keepReason(
  page: Extract<PageResult, { status: "converted" }>,
  scan: AppScan,
  typeErrors: readonly string[],
): Kept | undefined {
  const functions = serverFunctions(
    page.template,
    page.result.props,
    scan.helpers,
  );
  const stuck = functions.filter((f) => f.problem !== undefined);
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
  // one that stays on the server gets the whole object there (ADR-078)
  const answered = new Set(functions.map((f) => f.path));
  const methods = new Set(
    functions.filter((f) => f.method).map((f) => last(f.path)),
  );
  const [opaque] = opaqueFields(page.result.props).flatMap(({ path, by }) => {
    // plugin.cover(item): known by its name, whichever object it's of
    const unread = by.find(
      (name) => !answered.has(name) && !methods.has(last(name)),
    );
    return unread === undefined ? [] : [{ path, by: unread }];
  });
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

/** Repaired modules: their code, and how many values became `any`. */
type Repaired = ReadonlyMap<string, { code: string; casts: number }>;

/** The page with the repaired code in it, and a warning for each `any`. */
function withCode(
  page: Extract<PageResult, { status: "converted" }>,
  scan: AppScan,
  repaired: Repaired,
): Extract<PageResult, { status: "converted" }> {
  const modules = pageOutput(page, scan)?.files ?? [];
  const warnings = [...page.result.warnings];
  // the same files, in the same order (see pageOutput)
  const files = page.result.files.map((f, i) => {
    const fixed = repaired.get(modules[i]?.module ?? "");
    if (!fixed) return f;
    if (fixed.casts > 0)
      warnings.push({
        code: "LOOSE_TYPE",
        message: `${fixed.casts === 1 ? "One value is" : `${fixed.casts} values are`} written \`as any\` in ${f.module}.tsx: the template uses them in a way strict TypeScript doesn't accept. What the page does is the same.`,
        file: f.template,
      });
    return { ...f, component: { ...f.component, code: fixed.code } };
  });
  return { ...page, result: { ...page.result, files, warnings } };
}

/** Type-check every page at once; template → its errors (its partials' too). */
async function checkTypes(
  pages: readonly PageResult[],
  scan: AppScan,
): Promise<{ typeErrors: Map<string, string[]>; repaired: Repaired }> {
  const out = new Map<string, string[]>();
  const repaired = new Map<string, { code: string; casts: number }>();
  const moduleOf = (path: string): string =>
    relative(dir, path)
      .split(sep)
      .join("/")
      .replace(/\.tsx$/, "");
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
    if (written.size === 0) return { typeErrors: out, repaired };
    const { issues, changed } = await relaxTypes([...written]);
    for (const [path, casts] of changed)
      repaired.set(moduleOf(path), {
        code: readFileSync(path, "utf8"),
        casts,
      });
    for (const issue of issues) {
      if (issue.file === undefined) continue; // no React types to check with
      const module = moduleOf(issue.file);
      const text = `${module}.tsx:${issue.loc?.line ?? 0} ${issue.message}`;
      for (const template of usedBy.get(module) ?? [])
        out.set(template, [...(out.get(template) ?? []), text]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { typeErrors: out, repaired };
}
