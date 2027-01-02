// App mode: a page is mounted inside the React app's root element, so it
// can't render <html>, <head> or <body> itself. Unwrap them: their children
// stay in place, and React 19 hoists <title>, <meta> and <link> into the real
// document head on its own. Attributes of <html> and <body>
// (`<body class="app">`) are handed back, for the component to set on the
// real ones while it's shown (ADR-051).

import type { Issue } from "../issue";
import { assertNever, type Attr, type Node } from "./types";

const SHELL = new Set(["html", "head", "body"]);

/** An attribute the page sets on the document's own <html> or <body>. */
export type ShellAttribute = { tag: "html" | "body"; attr: Attr };

export type Unwrapped = {
  nodes: Node[];
  attributes: ShellAttribute[];
  warnings: Issue[];
};

export type UnwrapOptions = {
  /** The app runs the page's own <script>s (runtime/web/…/scripts.ts, ADR-054). */
  runsScripts?: boolean;
};

/** Remove the document shell from a page and flag what can't come along. */
export function unwrapDocument(
  nodes: readonly Node[],
  options: UnwrapOptions = {},
): Unwrapped {
  const warnings: Issue[] = [];
  const attributes: ShellAttribute[] = [];

  // Unwrapping puts texts side by side (after </head>, after <body>): merge
  // them, so the generator sees one whitespace run and can drop it.
  // `always`: not inside an if or a loop, so its attributes always count.
  const list = (items: readonly Node[], always = false): Node[] =>
    mergeTexts(items.flatMap((n) => one(n, always)));
  const one = (n: Node, always: boolean): Node[] => {
    switch (n.kind) {
      case "element": {
        const tag = n.tag.toLowerCase();
        if (SHELL.has(tag)) {
          const lost: string[] = [];
          for (const attr of n.attrs) {
            // onload has fired by the time a component could set it
            if (
              (tag === "html" || tag === "body") &&
              always &&
              !isEvent(attr) &&
              attr.spread === undefined
            )
              attributes.push({ tag, attr });
            else lost.push(attr.name);
          }
          if (lost.length > 0)
            warnings.push({
              code: "DOCUMENT_ATTRIBUTES",
              message: `<${tag} ${lost.join(" ")}>: the component can't set ${lost.length === 1 ? "this" : "these"} on <${tag}>. Set ${lost.length === 1 ? "it" : "them"} in apps/web/index.html, or in a useEffect if the page needs its own.`,
              loc: n.loc,
            });
          return list(n.children, always);
        }
        if (tag === "script" && !options.runsScripts) {
          const src = n.attrs.find((a) => a.name.toLowerCase() === "src");
          const url = src?.value?.map((p) =>
            p.kind === "text" ? p.value : `<%= ${p.code} %>`,
          );
          if (!src)
            warnings.push({
              code: "LEGACY_SCRIPT",
              message:
                "An inline <script> doesn't run when React renders it in the browser. Move its code into a useEffect, or into a module the page imports.",
              loc: n.loc,
            });
          else
            warnings.push({
              code: "LEGACY_SCRIPT",
              message: `<script src="${url?.join("") ?? ""}"> doesn't run when React renders it in the browser, so what it does on the page (menus, counters) stops working. Move its code into a useEffect in the page that needs it, or load it in apps/web/index.html if it works on the whole document.`,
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

  return { nodes: list(nodes, true), attributes, warnings };
}

const isEvent = (a: Attr): boolean => /^on/i.test(a.name);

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
