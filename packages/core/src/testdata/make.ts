// Test-data maker: build sample props from the inferred types so that the
// verifier exercises every branch: empty and non-empty lists, true and false,
// present and missing optional values, and strings with HTML characters.

import { assertNever } from "../ir/types";
import type { Inferred, Shape } from "../infer/types";

export type Dataset = { name: string; data: Record<string, unknown> };

/**
 * Parsed JSON → datasets: one object ("data"), or an array of objects
 * ("data[0]", "data[1]"…). Anything else: undefined.
 */
export function datasetsFromJson(parsed: unknown): Dataset[] | undefined {
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const datasets: Dataset[] = [];
  for (const [i, item] of list.entries()) {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      return undefined;
    datasets.push({
      name: list.length === 1 ? "data" : `data[${i}]`,
      // a non-array object from JSON: string keys, unknown values
      data: item as Record<string, unknown>,
    });
  }
  return datasets.length > 0 ? datasets : undefined;
}

type Mode = "full" | "empty" | "single";

/** The trees around a value: the type each name stands for, and how deep we are. */
type Trees = ReadonlyMap<string, { type: Inferred; depth: number }>;
/** A tree in the test data: the root, its children and theirs. */
const TREE_DEPTH = 3;

/** A string that breaks naive escaping: `&`, `<`, `>`, `'` and `"`. */
export const TRICKY_STRING = `Tom & "Jerry" <b>'s</b>`;

/** Three datasets: everything filled, everything empty, one of each. */
export function makeDatasets(shape: Shape): Dataset[] {
  return (["full", "empty", "single"] as const).map((mode) => ({
    name: mode,
    data: makeShape(shape, mode),
  }));
}

function makeShape(
  shape: Shape,
  mode: Mode,
  trees: Trees = new Map(),
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(shape)) {
    // compared with null (`x !== null`): "empty" takes the null branch
    if (field.nullable && mode === "empty") {
      out[key] = null;
      continue;
    }
    // Optional values are `undefined` in "empty"/"single": tests the missing
    // path. The key stays present, because EJS evaluates templates inside
    // `with (locals)`, where an absent key is a ReferenceError (Express apps
    // pass `user: undefined` the same way).
    if (field.optional && mode !== "full") {
      out[key] = undefined;
      continue;
    }
    out[key] = makeValue(field.type, mode, key, trees);
  }
  return out;
}

function makeValue(
  t: Inferred,
  mode: Mode,
  key: string,
  trees: Trees = new Map(),
): unknown {
  switch (t.kind) {
    case "self": {
      const tree = trees.get(t.id);
      return tree && tree.depth < TREE_DEPTH
        ? makeValue(tree.type, mode, key, trees)
        : undefined;
    }
    case "string":
    case "printable":
    case "unknown":
      return mode === "empty" ? "" : mode === "full" ? TRICKY_STRING : key;
    case "number":
      return mode === "empty" ? 0 : mode === "full" ? 42 : 1;
    case "boolean":
      return mode !== "empty";
    case "date":
      return new Date(
        mode === "empty"
          ? 0
          : mode === "full"
            ? Date.UTC(2024, 2, 9, 14, 5)
            : Date.UTC(2023, 11, 31),
      );
    case "function":
      // Helpers: echo the arguments so their output shows up in the HTML.
      return (...args: unknown[]) =>
        args
          .map((a) =>
            typeof a === "string" ||
            typeof a === "number" ||
            typeof a === "boolean"
              ? String(a)
              : JSON.stringify(a),
          )
          .join(" ");
    case "array": {
      // a tree ends somewhere: its leaves have no children
      const tree = t.of.kind === "self" ? trees.get(t.of.id) : undefined;
      if (tree && tree.depth >= TREE_DEPTH) return [];
      const count = mode === "empty" ? 0 : mode === "full" ? 2 : 1;
      const items = Array.from({ length: count }, (_, i) =>
        makeValue(t.of, mode, `${key}${i + 1}`, trees),
      );
      // string | object items: the full list has both, so both branches run
      if (mode === "full" && t.of.kind === "object" && t.of.orString)
        items.push(TRICKY_STRING);
      return items;
    }
    case "object":
      // string | object: "single" takes the string branch
      if (t.orString && mode === "single") return key;
      return makeShape(
        t.fields,
        mode === "empty" ? "single" : mode,
        t.id === undefined
          ? trees
          : new Map(trees).set(t.id, {
              type: t,
              depth: (trees.get(t.id)?.depth ?? 0) + 1,
            }),
      );
    default:
      return assertNever(t);
  }
}
