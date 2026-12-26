// Inferred types as plain data. `printType` turns them into TypeScript source.

/**
 * What we know about one value in the template's data.
 *
 * `whole`: the page prints all of it (`<%- JSON.stringify(x) %>`), so the
 * server may send all of it. Without it, the server only sends known fields.
 */
export type Inferred =
  | { kind: "unknown"; whole?: boolean }
  /** `oneOf`: it names a partial, so test data must use one of these. */
  | { kind: "string"; oneOf?: readonly string[] }
  | { kind: "number" }
  | { kind: "boolean" }
  /** Only ever printed (`<%= x %>`): string or number, we can't tell which. */
  | { kind: "printable" }
  /** Used as a date: `d.getFullYear()`, `new Date(d)`. */
  | { kind: "date" }
  /** Called like a helper: `formatDate(d)`. */
  | { kind: "function" }
  | { kind: "array"; of: Inferred; whole?: boolean }
  /**
   * `orString`: the value may also be a plain string, e.g. a list of
   * `'Name'` or `{ name, url }` that the template tells apart with
   * `typeof item === 'string'`. Printed as `string | { … }`.
   */
  | {
      kind: "object";
      fields: Shape;
      /** Set when something inside it is the same type again (a tree). */
      id?: string;
      whole?: boolean;
      orString?: boolean;
      /**
       * Read with a computed key (`counts[c.slug]`): the values of any key.
       * Printed as `Record<string, T>` (with the known fields, if any).
       */
      index?: Inferred;
    }
  /**
   * The object around it with this `id`: a comment's replies are comments.
   * Comes from a partial that includes itself. Printed as a named type.
   */
  | { kind: "self"; id: string };

/** `nullable`: compared with null (`x !== null`), so `T | null`. */
export type Field = { type: Inferred; optional: boolean; nullable?: boolean };

/** The fields of an object type, also used for the component's props. */
export type Shape = Record<string, Field>;

const UNKNOWN: Inferred = { kind: "unknown" };

/**
 * Combine two pieces of evidence about the same value (for example a page
 * and its partial both reading `user`). Objects merge field by field; a
 * field missing on one side becomes optional.
 */
export function mergeInferred(a: Inferred, b: Inferred): Inferred {
  const merged = mergeKinds(a, b);
  return isWhole(a) || isWhole(b) ? asWhole(merged) : merged;
}

const isWhole = (t: Inferred): boolean => "whole" in t && t.whole === true;

/** Mark a value as printed whole; text and numbers always are. */
export function asWhole(t: Inferred): Inferred {
  return t.kind === "unknown" || t.kind === "array" || t.kind === "object"
    ? { ...t, whole: true }
    : t;
}

function mergeKinds(a: Inferred, b: Inferred): Inferred {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (a.kind === "self") return a;
  if (b.kind === "self") return b;
  if (a.kind === "object" && b.kind === "object") {
    const out: Inferred = {
      kind: "object",
      fields: mergeShapes(a.fields, b.fields),
    };
    if (a.orString || b.orString) out.orString = true;
    const id = a.id ?? b.id;
    if (id !== undefined) out.id = id;
    const index =
      a.index && b.index
        ? mergeInferred(a.index, b.index)
        : (a.index ?? b.index);
    if (index) out.index = index;
    return out;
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
  if (a.kind === "string" && b.kind === "string") return a.oneOf ? a : b;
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
      out[key] = withNullable(
        {
          type: mergeInferred(x.type, y.type),
          optional: x.optional || y.optional,
        },
        x,
        y,
      );
    else if (x) out[key] = { ...x, optional: true };
    else if (y) out[key] = { ...y, optional: true };
  }
  return out;
}

/** A merged field is nullable if either side was. */
function withNullable(f: Field, x: Field, y: Field): Field {
  return x.nullable || y.nullable ? { ...f, nullable: true } : f;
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
      ? withNullable(
          {
            type: mergeInferred(x.type, y.type),
            optional: x.optional && y.optional,
          },
          x,
          y,
        )
      : y;
  }
  return out;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Named types a printed type refers to: name → source (for trees). */
export type NamedTypes = Map<string, string>;

/**
 * Inferred → TypeScript type source, e.g. `{ name: string }[]`. A tree needs
 * a name to refer to itself: it goes into `named`.
 */
export function printType(
  t: Inferred,
  indent = "",
  named: NamedTypes = new Map(),
): string {
  if (t.kind === "object" && t.id !== undefined) {
    if (!named.has(t.id)) {
      named.set(t.id, ""); // reserved while its own fields are printed
      const { id, orString, ...rest } = t;
      named.set(id, printType(rest, "", named));
      if (orString) return `string | ${id}`;
    }
    return t.orString ? `string | ${t.id}` : t.id;
  }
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
    case "self":
      return t.id;
    case "array": {
      const inner = printType(t.of, indent, named);
      return /^[\w.]+$/.test(inner) || inner.startsWith("{")
        ? `${inner}[]`
        : `(${inner})[]`;
    }
    case "object": {
      let shape = printShape(t.fields, indent, named);
      if (t.index) {
        const record = `Record<string, ${printType(t.index, indent, named)}>`;
        shape =
          Object.keys(t.fields).length === 0 ? record : `${shape} & ${record}`;
      }
      return t.orString ? `string | ${shape}` : shape;
    }
    default: {
      const never: never = t;
      return never;
    }
  }
}

export function printShape(
  shape: Shape,
  indent = "",
  named: NamedTypes = new Map(),
): string {
  const keys = Object.keys(shape).sort();
  // No known fields: still accept extra keys, because includes spread the
  // parent's props into the partial (`<Nav {...props} />`).
  if (keys.length === 0) return "Record<string, unknown>";
  const inner = `${indent}  `;
  const lines = keys.map((key) => {
    const f = shape[key] ?? { type: UNKNOWN, optional: false };
    const name = IDENTIFIER.test(key) ? key : JSON.stringify(key);
    const type = printType(f.type, inner, named);
    // `(() => any) | null`: a function type needs parentheses before `| null`
    const nullable = f.nullable
      ? `${type.includes("=>") ? `(${type})` : type} | null`
      : type;
    return `${inner}${name}${f.optional ? "?" : ""}: ${nullable};`;
  });
  return `{\n${lines.join("\n")}\n${indent}}`;
}
