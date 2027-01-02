// What a browser makes of HTML that React takes literally (ADR-068).
//
// - `<table><tr>` gets a <tbody> around its rows. React puts a <tr> straight
//   into the <table>: CSS like `tbody tr` misses it, and React warns.
// - The first <title> of a page is its title. React 19 puts the newest one
//   first in <head>, so the last one would win.

import { assertNever, type Attr, type Node } from "../ir/types";
import { spacingOf, type SpacingRules } from "./css";

/** The template an include brings in, when it's known. */
type NodesOf = (includePath: string) => readonly Node[] | undefined;

type Rows = "rows" | "nothing" | "other";

/** Does it put rows, and only rows, in the table around it? */
function rowsIn(nodes: readonly Node[], of: NodesOf, depth = 0): Rows {
  let found: Rows = "nothing";
  for (const n of nodes) {
    const one = rowsOf(n, of, depth);
    if (one === "other") return "other";
    if (one === "rows") found = "rows";
  }
  return found;
}

function rowsOf(n: Node, of: NodesOf, depth: number): Rows {
  switch (n.kind) {
    case "element":
      return n.tag.toLowerCase() === "tr" ? "rows" : "other";
    case "text":
      return n.value.trim() === "" ? "nothing" : "other";
    case "code":
      return "nothing";
    case "expr":
      return "other";
    case "if":
      return rowsIn([...n.then, ...(n.else ?? [])], of, depth);
    case "loop":
      return rowsIn(n.body, of, depth);
    case "include": {
      const nodes = depth < 5 ? of(n.path) : undefined; // 5: may include itself
      return nodes ? rowsIn(nodes, of, depth + 1) : "other";
    }
    default:
      return assertNever(n);
  }
}

/** Note what the app's CSS says about the spaces at and in each element. */
export function withSpacing(
  nodes: readonly Node[],
  rules: SpacingRules,
): Node[] {
  return mapElements(nodes, (n) => {
    const spacing = spacingOf(rules, n.tag.toLowerCase(), (name) =>
      fixedText(n.attrs, name),
    );
    return spacing.display || spacing.pre ? { ...n, spacing } : n;
  });
}

/** The strings in a piece of code (not those with output in them). */
const STRINGS = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`$\\]|\\.)*)`/g;

/**
 * All the fixed text an attribute may hold; for other output, a space.
 * `class="<%= on ? 'row active' : 'row' %>"` → " row active row"
 */
export const fixedText = (attrs: readonly Attr[], name: string): string =>
  attrs
    .filter((a) => a.name.toLowerCase() === name)
    .flatMap((a) => a.value ?? [])
    .map((p) =>
      p.kind === "text"
        ? p.value
        : [...p.code.matchAll(STRINGS)]
            .map(([, a, b, c]) => a ?? b ?? c ?? "")
            .join(" ")
            .replace(/\\[nrt]/g, " "),
    )
    .join(" ");

const TABLE_PARTS = /^(table|thead|tbody|tfoot|tr)$/;
/** What a table may hold directly, or has rules of its own (a <form>). */
const IN_TABLE =
  /^(caption|colgroup|col|thead|tbody|tfoot|tr|td|th|script|style|template|input|form)$/;

/** `<table><div>…</div><tr>`: a browser puts the <div> before the table. */
export function withStraysMoved(nodes: readonly Node[]): Node[] {
  return nodes.flatMap((n): Node[] => {
    switch (n.kind) {
      case "element": {
        const children = withStraysMoved(n.children);
        if (n.tag.toLowerCase() !== "table") return [{ ...n, children }];
        const strays: Node[] = [];
        const rest = takeStrays(children, strays);
        return [...strays, { ...n, children: rest }];
      }
      case "if":
        return [
          {
            ...n,
            then: withStraysMoved(n.then),
            ...(n.else ? { else: withStraysMoved(n.else) } : {}),
          },
        ];
      case "loop":
        return [{ ...n, body: withStraysMoved(n.body) }];
      case "text":
      case "expr":
      case "include":
      case "code":
        return [n];
      default:
        return assertNever(n);
    }
  });
}

/** The children that stay; the others go to `strays`, in order. */
function takeStrays(children: readonly Node[], strays: Node[]): Node[] {
  return children.flatMap((n): Node[] => {
    if (isStray(n)) {
      strays.push(n);
      return [];
    }
    if (n.kind === "element" && TABLE_PARTS.test(n.tag.toLowerCase()))
      return [{ ...n, children: takeStrays(n.children, strays) }];
    // `<% rows.forEach(r => { %><tr>…<div>menu</div></tr>`: one loop for the
    // menus, before the table, and one for the rows
    if (n.kind === "loop") {
      const [body, out] = split(n.body);
      if (out.length > 0) strays.push({ ...n, body: out });
      return [{ ...n, body }];
    }
    if (n.kind === "if") {
      const [then, out] = split(n.then);
      const [other, otherOut] = split(n.else ?? []);
      if (out.length + otherOut.length === 0) return [n];
      strays.push({
        kind: "if",
        test: n.test,
        loc: n.loc,
        then: out,
        ...(otherOut.length > 0 ? { else: otherOut } : {}),
      });
      return [{ ...n, then, ...(n.else ? { else: other } : {}) }];
    }
    return [n];
  });
}

/** What stays, and the strays with the names they may use. */
function split(nodes: readonly Node[]): [Node[], Node[]] {
  const strays: Node[] = [];
  const rest = takeStrays(nodes, strays);
  if (strays.length === 0) return [[...nodes], []];
  const code = nodes.filter((n) => n.kind === "code");
  // `total += r.price` can't run twice
  if (!code.every((n) => ONLY_NAMES.test(n.code))) return [[...nodes], []];
  return [rest, [...code, ...strays]];
}

/** `const x = …`, and nothing that changes another name. */
const ONLY_NAMES =
  /^\s*(?:const|let|var|function)\b(?![\s\S]*(?:\+\+|--|[-+*/]=))/;

/** An element that can't be there, or an if/loop with nothing else in it. */
function isStray(n: Node): boolean {
  switch (n.kind) {
    case "element":
      return !IN_TABLE.test(n.tag.toLowerCase());
    case "if":
      return onlyStrays([...n.then, ...(n.else ?? [])]);
    case "loop":
      return onlyStrays(n.body);
    case "text":
    case "expr":
    case "include":
    case "code":
      return false;
    default:
      return assertNever(n);
  }
}

const onlyStrays = (nodes: readonly Node[]): boolean =>
  nodes.some(isStray) &&
  nodes.every(
    (n) => isStray(n) || (n.kind === "text" && n.value.trim() === ""),
  );

/** Put a <tbody> around rows that stand directly in a <table>. */
export function withTableBodies(nodes: readonly Node[], of: NodesOf): Node[] {
  return mapElements(nodes, (n) =>
    n.tag.toLowerCase() === "table"
      ? { ...n, children: groupRows(n.children, of) }
      : n,
  );
}

function groupRows(children: readonly Node[], of: NodesOf): Node[] {
  const out: Node[] = [];
  let rows: Node[] = [];
  const close = (): void => {
    const [first] = rows;
    if (!first) return;
    // what follows the last row (spaces, code) stays outside
    let end = rows.length;
    while (end > 1 && rowsOf(rows[end - 1] ?? first, of, 0) !== "rows") end--;
    out.push(
      {
        kind: "element",
        tag: "tbody",
        attrs: [],
        children: rows.slice(0, end),
        loc: first.loc,
      },
      ...rows.slice(end),
    );
    rows = [];
  };
  for (const n of children) {
    const kind = rowsOf(n, of, 0);
    if (kind === "rows" || (kind === "nothing" && rows.length > 0))
      rows.push(n);
    else {
      close();
      out.push(n);
    }
  }
  close();
  return out;
}

/** Leave out every <title> that comes after one that's always there. */
export function withFirstTitle(nodes: readonly Node[], of: NodesOf): Node[] {
  let found = false;
  const list = (items: readonly Node[], always: boolean): Node[] =>
    items.flatMap((n) => one(n, always));
  const one = (n: Node, always: boolean): Node[] => {
    switch (n.kind) {
      case "element": {
        const tag = n.tag.toLowerCase();
        if (tag === "svg") return [n]; // its <title> is a tooltip
        if (tag !== "title")
          return [{ ...n, children: list(n.children, always) }];
        if (found) return [];
        found = always;
        return [n];
      }
      case "if": {
        const then = list(n.then, false);
        return [{ ...n, then, ...(n.else && { else: list(n.else, false) }) }];
      }
      case "loop":
        return [{ ...n, body: list(n.body, false) }];
      case "include":
        if (always && !found) found = hasTitle(of(n.path) ?? [], of, 0);
        return [n];
      case "text":
      case "expr":
      case "code":
        return [n];
      default:
        return assertNever(n);
    }
  };
  return list(nodes, true);
}

/** Does this template always bring a <title>? */
function hasTitle(nodes: readonly Node[], of: NodesOf, depth: number): boolean {
  return nodes.some((n) => {
    if (n.kind === "include")
      return depth < 5 && hasTitle(of(n.path) ?? [], of, depth + 1);
    if (n.kind !== "element") return false;
    const tag = n.tag.toLowerCase();
    return (
      tag === "title" || (tag !== "svg" && hasTitle(n.children, of, depth))
    );
  });
}

type ElementNode = Extract<Node, { kind: "element" }>;

/** Change elements, the inner ones first. */
function mapElements(
  nodes: readonly Node[],
  change: (n: ElementNode) => ElementNode,
): Node[] {
  return nodes.map((n): Node => {
    switch (n.kind) {
      case "element":
        return change({ ...n, children: mapElements(n.children, change) });
      case "if":
        return {
          ...n,
          then: mapElements(n.then, change),
          ...(n.else && { else: mapElements(n.else, change) }),
        };
      case "loop":
        return { ...n, body: mapElements(n.body, change) };
      case "text":
      case "expr":
      case "code":
      case "include":
        return n;
      default:
        return assertNever(n);
    }
  });
}
