// Node-by-node diff of two normalized DOM trees, with readable paths like
// `ul > li[2]`. Children are aligned with an LCS on their "signature"
// (tag name or #text), so one extra <li> doesn't make every later one differ.

import type { NormNode } from "./normalize";

export type DomDiff =
  | { kind: "text"; path: string; expected: string; actual: string }
  | {
      kind: "attr";
      path: string;
      name: string;
      expected: string | undefined;
      actual: string | undefined;
    }
  | { kind: "missing"; path: string; expected: string }
  | { kind: "extra"; path: string; actual: string };

/** Compare `expected` (old EJS) with `actual` (new React). */
export function diffTrees(
  expected: readonly NormNode[],
  actual: readonly NormNode[],
  limit = 50,
): DomDiff[] {
  const diffs: DomDiff[] = [];
  diffChildren(expected, actual, "", diffs, limit);
  return diffs;
}

function signature(n: NormNode): string {
  return n.type === "text" ? "#text" : n.tag;
}

function diffChildren(
  a: readonly NormNode[],
  b: readonly NormNode[],
  parent: string,
  out: DomDiff[],
  limit: number,
): void {
  for (const [x, y] of align(a, b)) {
    if (out.length >= limit) return;
    if (x && y) diffNode(x, y, childPath(parent, a, x), out, limit);
    else if (x)
      out.push({
        kind: "missing",
        path: childPath(parent, a, x),
        expected: describe(x),
      });
    else if (y)
      out.push({
        kind: "extra",
        path: childPath(parent, b, y),
        actual: describe(y),
      });
  }
}

function diffNode(
  x: NormNode,
  y: NormNode,
  path: string,
  out: DomDiff[],
  limit: number,
): void {
  if (x.type === "text" && y.type === "text") {
    if (x.value !== y.value)
      out.push({ kind: "text", path, expected: x.value, actual: y.value });
    return;
  }
  if (x.type !== "element" || y.type !== "element") return; // aligned pairs share a signature
  const ax = new Map(x.attrs);
  const ay = new Map(y.attrs);
  for (const name of new Set([...ax.keys(), ...ay.keys()])) {
    if (ax.get(name) !== ay.get(name)) {
      out.push({
        kind: "attr",
        path,
        name,
        expected: ax.get(name),
        actual: ay.get(name),
      });
    }
  }
  diffChildren(x.children, y.children, path, out, limit);
}

/** Pairs of aligned children; one side `undefined` means missing/extra. */
function align(
  a: readonly NormNode[],
  b: readonly NormNode[],
): [NormNode | undefined, NormNode | undefined][] {
  const n = a.length;
  const m = b.length;
  // lcs[i][j] = LCS length of a[i..] and b[j..]
  const lcs: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = lcs[i] ?? [];
      const x = a[i];
      const y = b[j];
      row[j] =
        x && y && signature(x) === signature(y)
          ? (lcs[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const pairs: [NormNode | undefined, NormNode | undefined][] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    const x = a[i];
    const y = b[j];
    if (x && y && signature(x) === signature(y)) {
      pairs.push([x, y]);
      i++;
      j++;
    } else if (
      y &&
      (x === undefined || (lcs[i]?.[j + 1] ?? 0) >= (lcs[i + 1]?.[j] ?? 0))
    ) {
      pairs.push([undefined, y]);
      j++;
    } else {
      pairs.push([x, undefined]);
      i++;
    }
  }
  return pairs;
}

function childPath(
  parent: string,
  siblings: readonly NormNode[],
  node: NormNode,
): string {
  const sig = signature(node);
  const same = siblings.filter((s) => signature(s) === sig);
  const label = sig === "#text" ? "text()" : sig;
  const step = same.length > 1 ? `${label}[${same.indexOf(node) + 1}]` : label;
  return parent === "" ? step : `${parent} > ${step}`;
}

function describe(n: NormNode): string {
  if (n.type === "text") return JSON.stringify(n.value);
  const attrs = n.attrs.map(([k, v]) => ` ${k}="${v}"`).join("");
  return `<${n.tag}${attrs}>`;
}

/** One line per diff, for the CLI and reports. */
export function formatDiff(d: DomDiff): string {
  switch (d.kind) {
    case "text":
      return `${d.path}: text ${JSON.stringify(d.expected)} became ${JSON.stringify(d.actual)}`;
    case "attr":
      return `${d.path}: attribute ${d.name} ${d.expected === undefined ? "(absent)" : JSON.stringify(d.expected)} became ${d.actual === undefined ? "(absent)" : JSON.stringify(d.actual)}`;
    case "missing":
      return `${d.path}: missing ${d.expected}`;
    case "extra":
      return `${d.path}: extra ${d.actual}`;
    default: {
      const never: never = d;
      return never;
    }
  }
}
