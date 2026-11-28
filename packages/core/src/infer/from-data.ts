// Props read off sample data instead of the template. For a page someone else
// wrote (handoff, ADR-033): ejs2react couldn't read the template, but the
// data that proved the component says which fields the page uses.

import { mergeInferred, mergeShapes, type Inferred, type Shape } from "./types";

/** The type of one value: what JSON (and generated test data) can hold. */
export function shapeOfValue(value: unknown): Inferred {
  if (value === null || value === undefined) return { kind: "unknown" };
  if (value instanceof Date) return { kind: "date" };
  if (Array.isArray(value)) {
    // `unknown` is the neutral start: mergeInferred(unknown, x) is x. Objects
    // merge field by field, so a key only some items have becomes optional.
    const of = value.reduce<Inferred>(
      (acc, item) => mergeInferred(acc, shapeOfValue(item)),
      { kind: "unknown" },
    );
    return { kind: "array", of };
  }
  switch (typeof value) {
    case "string":
      return { kind: "string" };
    case "number":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "function":
      return { kind: "function" };
    case "object":
      return { kind: "object", fields: fieldsOf(value) };
    default:
      return { kind: "unknown" };
  }
}

/**
 * The props of a page, from every dataset it was proven with. A field that's
 * `null` or missing in some dataset is optional.
 */
export function shapeOfData(datasets: readonly unknown[]): Shape {
  const [first, ...rest] = datasets.filter(isRecord).map(fieldsOf);
  return rest.reduce(mergeShapes, first ?? {});
}

function fieldsOf(value: object): Shape {
  const out: Shape = {};
  for (const [key, v] of Object.entries(value))
    out[key] = {
      type: shapeOfValue(v),
      optional: v === null || v === undefined,
    };
  return out;
}

function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
