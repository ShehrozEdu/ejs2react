// A page with two shapes: an `if` that opens an element and doesn't close it.
//
//   <main> <% if (saved) { %> <div class="note"> Saved! <% } %> <table>…</main>
//
// With `saved`, a browser puts the table inside the note; without it, next to
// it. No single JSX element says that, but each page on its own is plain HTML.
// So the page is read twice, once per answer, and the two trees are put
// together again: what's equal once, the rest in `saved ? … : …`.

import type { Node } from "../../ir/types";

/**
 * The two trees as one, with an `if` where they differ. `deep`: the test
 * uses a name that may be declared in a loop or an if, so the `if` goes in
 * there.
 */
export function mergeShapes(
  test: string,
  yes: readonly Node[],
  no: readonly Node[],
  deep = false,
): Node[] {
  let start = 0;
  while (start < yes.length && start < no.length) {
    if (!same(yes[start], no[start])) break;
    start++;
  }
  let end = 0;
  while (end < yes.length - start && end < no.length - start) {
    if (!same(yes[yes.length - 1 - end], no[no.length - 1 - end])) break;
    end++;
  }
  const a = yes.slice(start, yes.length - end);
  const b = no.slice(start, no.length - end);
  return [
    ...yes.slice(0, start),
    ...different(test, a, b, deep),
    ...yes.slice(yes.length - end),
  ];
}

/** Two lists that begin and end differently. */
function different(test: string, a: Node[], b: Node[], deep: boolean): Node[] {
  const [x, y] = [a[0], b[0]];
  // the same element around different children: the `if` goes inside it
  if (x?.kind === "element" && y?.kind === "element" && sameTag(x, y))
    return [
      { ...x, children: mergeShapes(test, x.children, y.children, deep) },
      ...mergeShapes(test, a.slice(1), b.slice(1), deep),
    ];
  const inner = deep && x && y ? within(test, x, y) : undefined;
  if (inner) return [inner, ...mergeShapes(test, a.slice(1), b.slice(1), deep)];
  const loc = (x ?? y)?.loc;
  if (!loc) return [];
  return [
    {
      kind: "if",
      test,
      then: a,
      ...(b.length > 0 ? { else: b } : {}),
      loc,
    },
  ];
}

/** The same loop or the same if, with another tag somewhere in it. */
function within(test: string, a: Node, b: Node): Node | undefined {
  if (
    a.kind === "loop" &&
    b.kind === "loop" &&
    a.list === b.list &&
    a.item === b.item &&
    a.index === b.index
  )
    return { ...a, body: mergeShapes(test, a.body, b.body, true) };
  if (a.kind === "if" && b.kind === "if" && a.test === b.test)
    return {
      ...a,
      then: mergeShapes(test, a.then, b.then, true),
      ...(a.else || b.else
        ? { else: mergeShapes(test, a.else ?? [], b.else ?? [], true) }
        : {}),
    };
  return undefined;
}

function sameTag(
  a: Extract<Node, { kind: "element" }>,
  b: Extract<Node, { kind: "element" }>,
): boolean {
  return a.tag === b.tag && textOf(a.attrs) === textOf(b.attrs);
}

function same(a: Node | undefined, b: Node | undefined): boolean {
  return a !== undefined && b !== undefined && keyOf(a) === keyOf(b);
}

/** A node as text, without where it was: equal nodes give equal texts. */
const KEYS = new WeakMap<Node, string>();
function keyOf(n: Node): string {
  let key = KEYS.get(n);
  if (key === undefined) KEYS.set(n, (key = textOf(n)));
  return key;
}

const textOf = (value: unknown): string =>
  JSON.stringify(value, (k, v: unknown) => (k === "loc" ? undefined : v));
