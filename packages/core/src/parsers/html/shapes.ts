// A page with two shapes: an `if` that opens an element and doesn't close it.
//
//   <main> <% if (saved) { %> <div class="note"> Saved! <% } %> <table>…</main>
//
// With `saved`, a browser puts the table inside the note; without it, next to
// it. No single JSX element says that, but each page on its own is plain HTML.
// So the page is read twice, once per answer, and the two trees are put
// together again: what's equal once, the rest in `saved ? … : …`.

import type { Node } from "../../ir/types";

/** The two trees as one, with an `if` where they differ. */
export function mergeShapes(
  test: string,
  yes: readonly Node[],
  no: readonly Node[],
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
    ...different(test, a, b),
    ...yes.slice(yes.length - end),
  ];
}

/** Two lists that begin and end differently. */
function different(test: string, a: Node[], b: Node[]): Node[] {
  const [x, y] = [a[0], b[0]];
  // the same element around different children: the `if` goes inside it
  if (x?.kind === "element" && y?.kind === "element" && sameTag(x, y))
    return [
      { ...x, children: mergeShapes(test, x.children, y.children) },
      ...mergeShapes(test, a.slice(1), b.slice(1)),
    ];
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
