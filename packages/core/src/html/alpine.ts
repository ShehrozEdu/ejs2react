// Alpine.js: `@click="open = !open"` is short for `x-on:click="…"`. React leaves
// out a name that starts with "@", so the long name is written.

import { assertNever, type Attr, type Node } from "../ir/types";
import { walk } from "../ir/walk";

/** Alpine's own attributes. Vue has `@click` too, but another long name. */
const ALPINE =
  /^x-(data|show|on|bind|text|html|model|if|for|init|ref|cloak)(?![\w-])/i;

export function usesAlpine(nodes: readonly Node[]): boolean {
  let found = false;
  walk(nodes, (n) => {
    if (n.kind === "element")
      found ||= n.attrs.some((a) => ALPINE.test(a.name));
  });
  return found;
}

export function longNames(nodes: readonly Node[]): Node[] {
  const name = (a: Attr): Attr =>
    a.name.startsWith("@") ? { ...a, name: `x-on:${a.name.slice(1)}` } : a;
  return nodes.map((n): Node => {
    switch (n.kind) {
      case "element":
        return {
          ...n,
          attrs: n.attrs.map(name),
          children: longNames(n.children),
        };
      case "if":
        return {
          ...n,
          then: longNames(n.then),
          ...(n.else ? { else: longNames(n.else) } : {}),
        };
      case "loop":
        return { ...n, body: longNames(n.body) };
      case "text":
      case "expr":
      case "include":
      case "code":
        return n;
      default:
        return assertNever(n);
    }
  });
}
