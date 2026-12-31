// ejs-mate (and ejs-locals): `<% layout('layout') %>` in a page puts the page
// in views/layout.ejs, where that says `<%- body %>` (ADR-059).

import { assertNever, type Node } from "../ir/types";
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

// express-ejs-layouts (ADR-067): the app says which layout, not the page.

/** What it can move out of the page, for the layout to print: `<%- script %>`. */
export type Taken = "script" | "style" | "meta";

/** A layout the app puts a page in. */
export type Frame = { path: string; takes?: readonly Taken[] };

const TAKEN: Readonly<Record<Taken, readonly string[]>> = {
  script: ["script"],
  style: ["style", "link"],
  meta: ["meta"],
};

/** The same in finished HTML, as the package finds them. */
const TAKEN_HTML: Readonly<Record<Taken, RegExp>> = {
  script: /<script[\s\S]*?>[\s\S]*?<\/script>/g,
  style: /<style[\s\S]*?>[\s\S]*?<\/style>|<link[\s\S]*?>(?:<\/link>)?/g,
  meta: /<meta[\s\S]*?>/g,
};

const MARK = "&&<>&&";
/** `<%- contentFor('sidebar') %>`: what follows goes in that part of the layout. */
export const contentFor = (name: string): string => `${MARK}${name}${MARK}`;

/** What the layout gets of a page's HTML: `body`, and the parts it moved. */
export function layoutLocals(
  html: string,
  takes: readonly Taken[] = [],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let body = html;
  for (const what of takes) {
    out[what] = (body.match(TAKEN_HTML[what]) ?? []).join("\n");
    body = body.replace(TAKEN_HTML[what], "");
  }
  // text, name, text, name, text…
  const parts = body.split(/\r?\n?&&<>&&(.+?)&&<>&&\r?\n?/);
  out.body = parts[0];
  for (let i = 1; i < parts.length; i += 2) out[parts[i] ?? ""] = parts[i + 1];
  out.defineContent = (name: string) => out[name] ?? "";
  return out;
}

const PART = /^\s*(contentFor|defineContent)\(\s*(['"`])([^'"`$]+)\2\s*\)\s*$/;

/** The page as the layout gets it: name → nodes, "body" is the page itself. */
export function pageParts(
  page: readonly Node[],
  takes: readonly Taken[] = [],
): Map<string, Node[]> {
  const parts = new Map<string, Node[]>();
  let rest = [...page];
  for (const what of takes) {
    const [taken, left] = take(rest, TAKEN[what]);
    parts.set(what, taken);
    rest = left;
  }
  let into: Node[] = [];
  parts.set("body", into);
  for (const n of rest) {
    const part = n.kind === "expr" && !n.escaped ? PART.exec(n.code) : null;
    if (part?.[1] === "contentFor") {
      into = [];
      parts.set(part[3] ?? "", into);
    } else into.push(n);
  }
  return parts;
}

/** The part a layout prints here: `body`, `script`, `defineContent('x')`. */
export function partAt(
  code: string,
  parts: ReadonlyMap<string, Node[]>,
): readonly Node[] | undefined {
  const call = PART.exec(code);
  if (call?.[1] === "defineContent") return parts.get(call[3] ?? "") ?? [];
  return parts.get(code.trim());
}

/** Split into the elements with these tags, wherever they are, and the rest. */
function take(
  nodes: readonly Node[],
  tags: readonly string[],
): [taken: Node[], rest: Node[]] {
  const taken: Node[] = [];
  const rest: Node[] = [];
  for (const n of nodes) {
    switch (n.kind) {
      case "element": {
        if (tags.includes(n.tag)) {
          taken.push(n);
          break;
        }
        const [inner, left] = take(n.children, tags);
        taken.push(...inner);
        rest.push(inner.length > 0 ? { ...n, children: left } : n);
        break;
      }
      case "if": {
        const [then, thenRest] = take(n.then, tags);
        const [other, otherRest] = take(n.else ?? [], tags);
        if (then.length + other.length === 0) {
          rest.push(n);
          break;
        }
        taken.push({ ...n, then, else: other });
        rest.push({ ...n, then: thenRest, else: otherRest });
        break;
      }
      case "loop": {
        const [inner, left] = take(n.body, tags);
        if (inner.length > 0) taken.push({ ...n, body: inner });
        rest.push(inner.length > 0 ? { ...n, body: left } : n);
        break;
      }
      case "text":
      case "expr":
      case "include":
      case "code":
        rest.push(n);
        break;
      default:
        assertNever(n);
    }
  }
  return [taken, rest];
}
