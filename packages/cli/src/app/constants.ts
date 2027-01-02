// What the app puts on `app.locals` that's written out in its code:
// `app.locals.CORNERS = { left: "top-2 left-2" }`. The page gets exactly that,
// so the proof uses it too: made-up values for `CORNERS[DEFAULT_CORNER]` name
// a corner that isn't there, and EJS itself fails (ADR-079).

import { walkJs, type AnyNode, type ParsedFile } from "./js";
import {
  assignedToLocals,
  localsKey,
  Lookup,
  type Found,
  type ProjectFiles,
} from "./helpers";

/** Name on app.locals → its value. Only those set once, to a fixed value. */
export function findConstants(
  file: ParsedFile,
  appName: string,
  project: ProjectFiles,
): ReadonlyMap<string, unknown> {
  const lookup = new Lookup(project);
  const found = new Map<string, Found[]>();
  const add = (name: string, value: Found): void => {
    found.set(name, [...(found.get(name) ?? []), value]);
  };
  walkJs(file.program, (n) => {
    if (n.type === "AssignmentExpression") {
      const name = localsKey(n.left, appName);
      if (name !== undefined) add(name, lookup.value(n.right, file));
      return undefined;
    }
    for (const source of assignedToLocals(n, appName) ?? [])
      for (const [name, value] of lookup.members(source, file))
        add(name, value);
    return undefined;
  });
  const out = new Map<string, unknown>();
  for (const [name, [value, another]] of found) {
    if (another) continue;
    const fixed = constant(value, lookup, 0);
    if (fixed) out.set(name, fixed.value);
  }
  return out;
}

/** In an object, because the value itself may be undefined. */
type Fixed = { value: unknown } | undefined;

const MAX_DEPTH = 12;

function constant(found: Found, lookup: Lookup, depth: number): Fixed {
  if (depth > MAX_DEPTH || !found) return undefined;
  const of = (n: AnyNode, file: ParsedFile): Fixed =>
    constant(lookup.value(n, file), lookup, depth + 1);
  if (found.kind === "object") {
    const members = [...lookup.membersOf(found, 0)];
    // `{ ...rest }` or `{ [key]: 1 }` that can't be read: a part is missing
    if (
      !found.node.properties.every((p) =>
        p.type === "SpreadElement"
          ? of(p.argument, found.file) !== undefined
          : !p.computed,
      )
    )
      return undefined;
    const out: Record<string, unknown> = {};
    for (const [key, member] of members) {
      const fixed = constant(member, lookup, depth + 1);
      if (!fixed) return undefined;
      out[key] = fixed.value;
    }
    return { value: out };
  }
  if (found.kind !== "value") return undefined;
  const { node: n, file } = found;
  const all = (nodes: readonly (AnyNode | null)[]): unknown[] | undefined => {
    const out: unknown[] = [];
    for (const node of nodes) {
      if (!node) return undefined;
      const item = of(
        node.type === "SpreadElement" ? node.argument : node,
        file,
      );
      if (!item) return undefined;
      if (node.type !== "SpreadElement") out.push(item.value);
      else if (Array.isArray(item.value))
        out.push(...(item.value as unknown[]));
      else return undefined;
    }
    return out;
  };
  switch (n.type) {
    case "Literal":
      return n.value instanceof RegExp ? undefined : { value: n.value };
    case "ArrayExpression": {
      const items = all(n.elements);
      return items && { value: items };
    }
    case "TemplateLiteral": {
      const values = all(n.expressions);
      // ${5} and ${"px"}, not ${[1, 2]}
      if (!values?.every((v) => typeof v === "string" || typeof v === "number"))
        return undefined;
      const text = n.quasis.flatMap((q, i) => [
        q.value.cooked ?? "",
        values[i] ?? "",
      ]);
      return { value: text.join("") };
    }
    case "UnaryExpression": {
      const x = of(n.argument, file)?.value;
      return n.operator === "-" && typeof x === "number"
        ? { value: -x }
        : undefined;
    }
    case "BinaryExpression": {
      if (n.left.type === "PrivateIdentifier") return undefined;
      const a = of(n.left, file)?.value;
      const b = of(n.right, file)?.value;
      if (typeof a === "number" && typeof b === "number" && n.operator === "*")
        return { value: a * b }; // 5 * 1024 * 1024
      return typeof a === "string" &&
        typeof b === "string" &&
        n.operator === "+"
        ? { value: a + b }
        : undefined;
    }
    // new Set(["price", "notes"])
    case "NewExpression": {
      if (n.callee.type !== "Identifier" || n.callee.name !== "Set")
        return undefined;
      const items = all(n.arguments);
      return items?.length === 1 && Array.isArray(items[0])
        ? { value: new Set(items[0]) }
        : undefined;
    }
    // Object.freeze({ … })
    case "CallExpression": {
      const [arg] = n.arguments;
      return n.callee.type === "MemberExpression" &&
        n.callee.object.type === "Identifier" &&
        n.callee.object.name === "Object" &&
        n.callee.property.type === "Identifier" &&
        n.callee.property.name === "freeze" &&
        arg &&
        arg.type !== "SpreadElement"
        ? of(arg, file)
        : undefined;
    }
    default:
      return undefined;
  }
}
