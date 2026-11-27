// App mode: a page is mounted inside the React app's root element, so it
// can't render <html>, <head> or <body> itself. Unwrap them: their children
// stay in place, and React 19 hoists <title>, <meta> and <link> into the real
// document head on its own.

import type { Issue } from "../issue";
import { assertNever, type Node } from "./types";

const SHELL = new Set(["html", "head", "body"]);

export type Unwrapped = { nodes: Node[]; warnings: Issue[] };

/** Remove the document shell from a page and flag what can't come along. */
export function unwrapDocument(nodes: readonly Node[]): Unwrapped {
  const warnings: Issue[] = [];

  // Unwrapping puts texts side by side (after </head>, after <body>): merge
  // them, so the generator sees one whitespace run and can drop it.
  const list = (items: readonly Node[]): Node[] =>
    mergeTexts(items.flatMap(one));
  const one = (n: Node): Node[] => {
    switch (n.kind) {
      case "element": {
        const tag = n.tag.toLowerCase();
        if (SHELL.has(tag)) {
          if (n.attrs.length > 0) {
            warnings.push({
              code: "DOCUMENT_ATTRIBUTES",
              message: `<${tag} ${n.attrs.map((a) => a.name).join(" ")}>: a component can't set attributes on <${tag}>. Set them in apps/web/index.html, or in a useEffect if they change per page.`,
              loc: n.loc,
            });
          }
          return list(n.children);
        }
        if (tag === "script" && !n.attrs.some((a) => a.name === "src")) {
          warnings.push({
            code: "LEGACY_SCRIPT",
            message:
              "An inline <script> doesn't run when React renders it in the browser. Move its code into a useEffect, or into a module the page imports.",
            loc: n.loc,
          });
        }
        return [{ ...n, children: list(n.children) }];
      }
      case "text":
      case "expr":
      case "include":
      case "code":
        return [n];
      case "if":
        return [
          {
            ...n,
            then: list(n.then),
            ...(n.else ? { else: list(n.else) } : {}),
          },
        ];
      case "loop":
        return [{ ...n, body: list(n.body) }];
      default:
        return assertNever(n);
    }
  };

  return { nodes: list(nodes), warnings };
}

function mergeTexts(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    const last = out.at(-1);
    if (n.kind === "text" && last?.kind === "text") {
      out[out.length - 1] = {
        ...last,
        value: last.value + n.value,
        loc: { ...last.loc, end: n.loc.end },
      };
    } else out.push(n);
  }
  return out;
}
