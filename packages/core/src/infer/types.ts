// Inferred types as plain data. `printType` turns them into TypeScript source.

/** What we know about one value in the template's data. */
export type Inferred =
  | { kind: "unknown" }
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  /** Only ever printed (`<%= x %>`): string or number, we can't tell which. */
  | { kind: "printable" }
  /** Used as a date: `d.getFullYear()`, `new Date(d)`. */
  | { kind: "date" }
  /** Called like a helper: `formatDate(d)`. */
  | { kind: "function" }
  | { kind: "array"; of: Inferred }
  /**
   * `orString`: the value may also be a plain string, e.g. a list of
   * `'Name'` or `{ name, url }` that the template tells apart with
   * `typeof item === 'string'`. Printed as `string | { … }`.
   */
  | { kind: "object"; fields: Shape; orString?: boolean };

export type Field = { type: Inferred; optional: boolean };

/** The fields of an object type, also used for the component's props. */
export type Shape = Record<string, Field>;

const UNKNOWN: Inferred = { kind: "unknown" };

/**
 * Combine two pieces of evidence about the same value (for example a page
 * and its partial both reading `user`). Objects merge field by field; a
 * field missing on one side becomes optional.
 */
export function mergeInferred(a: Inferred, b: Inferred): Inferred {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (a.kind === "object" && b.kind === "object") {
    const fields = mergeShapes(a.fields, b.fields);
    return a.orString || b.orString
      ? { kind: "object", fields, orString: true }
      : { kind: "object", fields };
  }
  // ['a', { name }]: a string or an object
  if (a.kind === "object" && isText(b)) return { ...a, orString: true };
  if (b.kind === "object" && isText(a)) return { ...b, orString: true };
  if (a.kind === "array" && b.kind === "array") {
    return { kind: "array", of: mergeInferred(a.of, b.of) };
  }
  if (a.kind === "printable" && (b.kind === "string" || b.kind === "number"))
    return b;
  if (b.kind === "printable" && (a.kind === "string" || a.kind === "number"))
    return a;
  // `new Date(created)` and `<%= created %>`: an ISO string, most likely
  if (isDateText(a, b) || isDateText(b, a)) return { kind: "string" };
  if (a.kind === b.kind) return a;
  return UNKNOWN; // real conflict (array vs string…): don't guess
}

function isText(t: Inferred): boolean {
  return t.kind === "string" || t.kind === "printable";
}

function isDateText(a: Inferred, b: Inferred): boolean {
  return a.kind === "date" && (b.kind === "string" || b.kind === "printable");
}

export function mergeShapes(a: Shape, b: Shape): Shape {
  const out: Shape = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[key];
    const y = b[key];
    if (x && y)
      out[key] = {
        type: mergeInferred(x.type, y.type),
        optional: x.optional || y.optional,
      };
    else if (x) out[key] = { type: x.type, optional: true };
    else if (y) out[key] = { type: y.type, optional: true };
  }
  return out;
}

/**
 * Combine the data needs of several templates that get the SAME data (a page
 * and its partials). Unlike `mergeShapes`, a key missing on one side is not
 * made optional: that side just doesn't use it.
 */
export function combineShapes(a: Shape, b: Shape): Shape {
  const out: Shape = { ...a };
  for (const [key, y] of Object.entries(b)) {
    const x = out[key];
    out[key] = x
      ? {
          type: mergeInferred(x.type, y.type),
          optional: x.optional && y.optional,
        }
      : y;
  }
  return out;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Inferred → TypeScript type source, e.g. `{ name: string }[]`. */
export function printType(t: Inferred, indent = ""): string {
  switch (t.kind) {
    case "unknown":
      return "unknown";
    case "string":
    case "number":
    case "boolean":
      return t.kind;
    case "printable":
      return "string | number";
    case "date":
      return "Date";
    case "function":
      // Helpers from app.locals: we only know they're called. `any` keeps the
      // generated code compiling until someone writes the real signature.
      return "(...args: any[]) => any";
    case "array": {
      const inner = printType(t.of, indent);
      return /^[\w.]+$/.test(inner) || inner.startsWith("{")
        ? `${inner}[]`
        : `(${inner})[]`;
    }
    case "object":
      return t.orString
        ? `string | ${printShape(t.fields, indent)}`
        : printShape(t.fields, indent);
    default: {
      const never: never = t;
      return never;
    }
  }
}

export function printShape(shape: Shape, indent = ""): string {
  const keys = Object.keys(shape).sort();
  // No known fields: still accept extra keys, because includes spread the
  // parent's props into the partial (`<Nav {...props} />`).
  if (keys.length === 0) return "Record<string, unknown>";
  const inner = `${indent}  `;
  const lines = keys.map((key) => {
    const f = shape[key] ?? { type: UNKNOWN, optional: false };
    const name = IDENTIFIER.test(key) ? key : JSON.stringify(key);
    return `${inner}${name}${f.optional ? "?" : ""}: ${printType(f.type, inner)};`;
  });
  return `{\n${lines.join("\n")}\n${indent}}`;
}
