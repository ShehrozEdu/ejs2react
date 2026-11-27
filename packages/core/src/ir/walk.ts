import { assertNever, type Node } from "./types";

/** All kind strings: "element" | "text" | … (an indexed access type). */
export type NodeKind = Node["kind"];

/** The one node shape with kind K, e.g. NodeOf<"loop"> is the loop shape. */
export type NodeOf<K extends NodeKind> = Extract<Node, { kind: K }>;

/**
 * A mapped type: one handler per kind, and each handler gets the exact shape.
 * Forgetting a kind is a compile error, just like a missing `switch` case.
 */
export type Visitor<R> = { [K in NodeKind]: (node: NodeOf<K>) => R };

/** Call the handler that matches `node.kind`. */
export function visit<R>(node: Node, visitor: Visitor<R>): R {
  // TypeScript can't link `node.kind` to the matching handler's parameter type
  // (a "correlated union"), so we widen the handler once, here, safely:
  // the handler we pick is always the one for this node's own kind.
  const handler = visitor[node.kind] as (node: Node) => R;
  return handler(node);
}

/** The child lists of a node, in document order. */
export function childLists(node: Node): Node[][] {
  switch (node.kind) {
    case "element":
      return [node.children];
    case "if":
      return node.else ? [node.then, node.else] : [node.then];
    case "loop":
      return [node.body];
    case "text":
    case "expr":
    case "include":
    case "code":
      return [];
    default:
      return assertNever(node);
  }
}

/** Depth-first, pre-order walk. `parents` lists the ancestors, nearest last. */
export function walk(
  nodes: readonly Node[],
  fn: (node: Node, parents: readonly Node[]) => void,
  parents: readonly Node[] = [],
): void {
  for (const node of nodes) {
    fn(node, parents);
    for (const list of childLists(node)) {
      walk(list, fn, [...parents, node]);
    }
  }
}
