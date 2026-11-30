import { assertNever, type Attr, type Node } from "./types";

/**
 * A compact, readable dump of IR nodes, for tests and debugging:
 *   <ul class="x">{for u of users}<li>{= u.name}</li>{/for}</ul>
 */
export function debugPrint(nodes: readonly Node[]): string {
  return nodes.map(printNode).join("");
}

function printAttr(a: Attr): string {
  const when = a.when !== undefined ? `?{${a.when}}` : "";
  if (a.value === null) return ` ${a.name}${when}`;
  const value = a.value
    .map((p) =>
      p.kind === "text" ? p.value : `{${p.escaped ? "=" : "-"} ${p.code}}`,
    )
    .join("");
  return ` ${a.name}="${value}"${when}`;
}

function printNode(n: Node): string {
  switch (n.kind) {
    case "element":
      return `<${n.tag}${n.attrs.map(printAttr).join("")}>${debugPrint(n.children)}</${n.tag}>`;
    case "text":
      return n.value;
    case "expr":
      return `{${n.escaped ? "=" : "-"} ${n.code}}`;
    case "if":
      return `{if ${n.test}}${debugPrint(n.then)}${n.else ? `{else}${debugPrint(n.else)}` : ""}{/if}`;
    case "loop":
      return `{for ${n.item}${n.index ? `, ${n.index}` : ""} of ${n.list}}${debugPrint(n.body)}{/for}`;
    case "include":
      return `{include ${n.path}${n.args ? ` ${n.args}` : ""}}`;
    case "code":
      return `{code ${n.code}}`;
    default:
      return assertNever(n);
  }
}
