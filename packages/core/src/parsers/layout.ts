// ejs-mate (and ejs-locals): `<% layout('layout') %>` in a page puts the page
// in views/layout.ejs, where that says `<%- body %>` (ADR-059).

import { dirname, joinPath, normalizePath } from "../paths";
import { tokenizeEjs, type EjsToken } from "./ejs/tokenize";

const LAYOUT_CALL = /^\s*layout\(\s*(['"`])([^'"`$]+)\1\s*\)\s*;?\s*$/;

export function isLayoutCall(t: EjsToken): boolean {
  return t.kind === "scriptlet" && LAYOUT_CALL.test(t.code);
}

/** The layout a page asks for: "layout". The last call counts. */
export function layoutName(source: string): string | undefined {
  if (!source.includes("layout(")) return undefined;
  const tokens = tokenizeEjs(source);
  if (!tokens.ok) return undefined;
  const call = tokens.value.filter(isLayoutCall).at(-1);
  return call?.kind === "scriptlet"
    ? LAYOUT_CALL.exec(call.code)?.[2]
    : undefined;
}

/**
 * The layout's file. ejs-mate looks in the views folder, whatever folder the
 * page is in: of the folders around the page, the outermost that has it.
 */
export function layoutPath(
  page: string,
  name: string,
  exists: (path: string) => boolean,
): string | undefined {
  const file = name.endsWith(".ejs") ? name : `${name}.ejs`;
  let found: string | undefined;
  for (let dir = dirname(page); ; dir = dirname(dir)) {
    const path = joinPath(dir, file);
    if (path !== normalizePath(page) && exists(path)) found = path;
    if (dir === "") return found;
  }
}
