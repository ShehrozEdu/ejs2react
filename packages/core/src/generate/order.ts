// The order of a template's own code. EJS runs a page from top to bottom:
//
//   <a href="?path=<%= path %>">…</a>  <% path += "/" %>
//
// A component's code goes above its `return`, so `path += "/"` would run
// before the link is made. Code that changes a value the page has already
// shown stays where it is: JSX is worked out from top to bottom too.

import { parse, type AnyNode } from "acorn";
import type { Node } from "../ir/types";
import { walk } from "../ir/walk";

type CodeNode = Extract<Node, { kind: "code" }>;

/** The code nodes among `nodes` (and in their elements) that can't move up. */
export function changesAfterUse(nodes: readonly Node[]): CodeNode[] {
  const steps = inOrder(nodes);
  return steps.flatMap((step, i): CodeNode[] => {
    if (typeof step === "string") return [];
    const names = changes(step.code);
    if (!names) return [];
    const uses = (text: string): boolean =>
      names.some((name) => mentions(text, name));
    const shown = steps
      .slice(0, i)
      .some((s) => typeof s === "string" && uses(s));
    // `const next = path + "/"` further down does move up: then it has to come
    // before that, and the proof says whether the page is still right
    const neededAbove = steps
      .slice(i + 1)
      .some((s) => typeof s !== "string" && uses(s.code) && !changes(s.code));
    return shown && !neededAbove ? [step] : [];
  });
}

/** Every name the template gives a new value, anywhere in it. */
export function assignedNames(nodes: readonly Node[]): ReadonlySet<string> {
  const names = new Set<string>();
  walk(nodes, (n) => {
    if (n.kind === "code") for (const x of assignedIn(n.code)) names.add(x);
  });
  return names;
}

/** A statement as an expression: without its `;`, safe after a `//` comment. */
export function asExpression(code: string): string {
  const trimmed = code.trim().replace(/;$/, "");
  return trimmed.includes("//") ? `${trimmed}\n` : trimmed;
}

/** Outputs as text and scriptlets as nodes, as EJS would come across them. */
function inOrder(nodes: readonly Node[]): (string | CodeNode)[] {
  return nodes.flatMap((n) =>
    n.kind === "code"
      ? [n]
      : n.kind === "element"
        ? [JSON.stringify(n.attrs), ...inOrder(n.children)]
        : n.kind === "text"
          ? []
          : [JSON.stringify(n)],
  );
}

/** What an expression statement changes; undefined for anything else. */
function changes(code: string): string[] | undefined {
  const body = programOf(code);
  if (body.length === 0 || body.some((s) => s.type !== "ExpressionStatement"))
    return undefined;
  const names = assignedIn(code);
  return body.length === 1 && names.length > 0 ? names : undefined;
}

/** Names on the left of `=`, `+=`…, and with `++` or `--`. */
function assignedIn(code: string): string[] {
  const names: string[] = [];
  const visit = (n: AnyNode): void => {
    const target =
      n.type === "AssignmentExpression"
        ? n.left
        : n.type === "UpdateExpression"
          ? n.argument
          : undefined;
    if (target?.type === "Identifier") names.push(target.name);
    for (const value of Object.values(n) as unknown[])
      for (const child of Array.isArray(value) ? (value as unknown[]) : [value])
        if (isNode(child)) visit(child);
  };
  programOf(code).forEach(visit);
  return names;
}

function programOf(code: string): AnyNode[] {
  try {
    return parse(code, {
      ecmaVersion: "latest",
      allowReturnOutsideFunction: true,
    }).body;
  } catch {
    return [];
  }
}

function isNode(v: unknown): v is AnyNode {
  return typeof v === "object" && v !== null && "type" in v;
}

function mentions(text: string, name: string): boolean {
  return new RegExp(
    `(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`,
  ).test(text);
}
