// Inferred types as plain data. `printType` turns them into TypeScript source.

/**
 * What we know about one value in the template's data.
 *
 * `whole`: the page prints all of it (`<%- JSON.stringify(x) %>`), so the
 * server may send all of it. Without it, the server only sends known fields.
 *
 * `opaque`: given to a function ejs2react can't read (its name). If it's an
 * object, that function may need fields nothing else mentions.
 */
export type Inferred = InferredKind & Given;

/**
 * Evidence for `sealProps`: the page's functions this value goes into, as
 * "function:position#value" (`fmt(x.minutes)`: "fmt:0#7"). `open`: the page also does
 * something else with it than that, or testing whether it's there.
 * `sealed`: `sealProps` decided the browser gets a placeholder for it.
 */
export type Given = {
  given?: readonly string[];
  open?: Open;
  /**
   * The template itself reads `item[field.name]` with it: the browser needs
   * it for that, whichever function it's given to as well.
   */
  key?: true;
  /** "unshown": only when the old page didn't show it this time. */
  sealed?: true | "unshown";
  /**
   * …or that it gets the value, where others go as placeholders. "sent": the
   * page's own code compares it, so the browser has it in any case.
   */
  raw?: true | "sent";
};

/**
 * What else the page does with a value it hands to a function. "printed":
 * only shows it, so a visitor who doesn't see it can do with a placeholder.
 * "compared" with a text the template says itself: the browser needs it.
 */
export type Open = "printed" | "compared" | true;

/** Both uses. Compared: the browser has it, whatever else is done with it. */
export function bothOpen(a?: Open, b?: Open): Open | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  if (a === "compared" || b === "compared") return "compared";
  return a === true || b === true ? true : "printed";
}

/** A partial's text or number that no function gets: what it's used for. */
export const openByType = (t: Inferred): Open | undefined =>
  t.kind === "boolean" && t.tested
    ? undefined
    : ("values" in t && t.values?.length) || (t.kind === "string" && t.oneOf)
      ? "compared"
      : true;

/**
 * What goes into a function, by position. `refs`: a value of the page's data
 * as it is ("fmt:0#7", see `Given`). `constant`: something the template says
 * itself. `data`: anything else.
 */
export type Calls = {
  refs: readonly string[];
  constant: readonly number[];
  data: readonly number[];
  /** `pageUrl(page - 1)` → "0:-1": data, with a number added (at 0, -1). */
  near?: readonly string[];
  /** `icon(x || "/a.png")`, `icon("/b.png")` → '0:"/a.png"', '0:"/b.png"'. */
  texts?: readonly string[];
  /** `fmt(...xs)`: which position gets what isn't known. */
  spread?: boolean;
};

/** A list, as a part of another type (see `orList`). */
export type ListType = Given & {
  kind: "array";
  of: Inferred;
  whole?: boolean;
  least?: number;
};

type InferredKind =
  | { kind: "unknown"; whole?: boolean }
  /**
   * `oneOf`: it names a partial, so test data must use one of these.
   * `json`: read with `JSON.parse(x)`, so it holds this, as JSON.
   */
  | {
      kind: "string";
      oneOf?: readonly string[];
      /** …and there's no partial for any other. */
      partial?: true;
      /** With another value that names a part: how long this one stays. */
      every?: number;
      json?: Inferred;
      values?: Values;
      text?: true;
      asIs?: true;
      /** `date.toLocaleString(x)`: a language, or it throws. */
      locale?: true;
    }
  /** `most`: higher makes no sense (`"☆".repeat(5 - rating)`). */
  | { kind: "number"; values?: Values; most?: number }
  /** `tested`: all we know is that it's asked about (`if (user)`). */
  | { kind: "boolean"; tested?: true }
  /**
   * Only ever printed (`<%= x %>`): string or number, we can't tell which.
   * `used`: also tested, compared or given to a function, so the server must
   * send the value itself and not the text EJS prints for it.
   * `text` (a string has it too): it's printed, and maybe tested, but nothing
   * else. Then the text EJS prints does as well as a value that's there
   * (`true`, a date), and React would print those differently (ADR-071).
   */
  | {
      kind: "printable";
      opaque?: string;
      used?: boolean;
      values?: Values;
      text?: true;
      /**
       * (A string has it too.) Printed only where React writes "true" and "false" as EJS does
       * (`value="<%= x %>"`), so a boolean can be sent as it is.
       */
      asIs?: true;
    }
  /** Used as a date: `d.getFullYear()`, `new Date(d)`. */
  | { kind: "date" }
  /**
   * Called like a helper: `formatDate(d)`. `result`: what the page does
   * with what it gives. `takesData`: a value from the page's data goes in
   * (`gravatar(user.email)`), not only what the template says itself
   * (`t("login.title")`).
   */
  | {
      kind: "function";
      result?: Inferred;
      takesData?: boolean;
      calls?: Calls;
      /** Never called, only `typeof plugin.scan === "function"`. */
      asked?: true;
      /**
       * Its code could run in the browser, but it reads any field of an object
       * it's given (`item[plugin.kindField]`): that would need all of them.
       */
      readsAny?: true;
      /** One of an object that isn't always the same: `item.plugin.cover()`. */
      method?: true;
    }
  /** `least`: how many items `xs[1].name` needs (2). */
  | { kind: "array"; of: Inferred; whole?: boolean; least?: number }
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
      opaque?: string;
      orString?: boolean;
      /**
       * …or a list: `include('widgets/' + type, { data })`, where one widget
       * reads `data.total` and another `data.map(…)`.
       */
      orList?: ListType;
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

/**
 * What the template compares a value with (`status === "paid"`). The test
 * data uses each of them, or the proof would never see that part of the page.
 */
export type Values = readonly (string | number)[];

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
export function mergeInferred(
  a: Inferred,
  b: Inferred,
  /** How two objects' fields merge: `combineShapes` for the same data. */
  fields: (a: Shape, b: Shape) => Shape = mergeShapes,
): Inferred {
  const merged = withGiven(withValues(mergeKinds(a, b, fields), a, b), a, b);
  const by = [opaqueBy(a), opaqueBy(b)].reduce(bothNames);
  const out = by === undefined ? merged : asOpaque(merged, by);
  return isWhole(a) || isWhole(b) ? asWhole(out) : out;
}

/** Where either side's value goes. Used by one side only: open. */
function withGiven(t: Inferred, a: Inferred, b: Inferred): Inferred {
  const rest = withoutEvidence(t);
  const given = new Set([...(a.given ?? []), ...(b.given ?? [])]);
  const elsewhere = [a, b]
    .map((x) =>
      // (what's read of an object says so itself)
      given.size > 0 && !x.given && isUsed(x) && x.kind !== "object"
        ? bothOpen(x.open, openByType(x))
        : x.open,
    )
    .reduce(bothOpen);
  return {
    ...rest,
    ...(given.size > 0 ? { given: [...given] } : {}),
    ...(elsewhere ? { open: elsewhere } : {}),
    ...(a.key || b.key ? { key: true as const } : {}),
  };
}

/** The type alone, without where its value goes. */
export function withoutEvidence(t: Inferred): Inferred {
  const out = { ...t };
  delete out.given;
  delete out.open;
  delete out.key;
  return out;
}

const isUsed = (t: Inferred): boolean => t.kind !== "unknown";

/** Two templates that call the same function. */
export function mergeCalls(
  a: Calls | undefined,
  b: Calls | undefined,
): Calls | undefined {
  if (!a || !b) return a ?? b;
  const all = <T>(x: readonly T[], y: readonly T[]): T[] => [
    ...new Set([...x, ...y]),
  ];
  return {
    refs: all(a.refs, b.refs),
    constant: all(a.constant, b.constant),
    data: all(a.data, b.data),
    ...(a.near || b.near ? { near: all(a.near ?? [], b.near ?? []) } : {}),
    ...(a.texts || b.texts ? { texts: all(a.texts ?? [], b.texts ?? []) } : {}),
    ...(a.spread || b.spread ? { spread: true } : {}),
  };
}

/** The words either side is compared with, on what became of the two. */
function withValues(t: Inferred, a: Inferred, b: Inferred): Inferred {
  if (t.kind !== "string" && t.kind !== "number" && t.kind !== "printable")
    return t;
  const values = new Set([...valuesOf(a), ...valuesOf(b)]);
  return values.size > 0 ? { ...t, values: [...values] } : t;
}

const valuesOf = (t: Inferred): Values => ("values" in t && t.values) || [];

const opaqueBy = (t: Inferred): string | undefined =>
  t.kind === "object" || t.kind === "printable" ? t.opaque : undefined;

/** "describe", "icon.of" → "describe, icon.of": each of them gets the value. */
export function bothNames(
  a: string | undefined,
  b: string | undefined,
): string | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  return [...new Set([...a.split(", "), ...b.split(", ")])].join(", ");
}

/** The names two includes have for one value: first's, then what's new. */
export function bothChoices(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): readonly string[] | undefined {
  if (!a || !b) return a ?? b;
  return [...a, ...b.filter((name) => !a.includes(name))];
}

/** Mark a value as given to a function that can't be read. */
export function asOpaque(t: Inferred, by: string): Inferred {
  switch (t.kind) {
    case "object":
    case "printable":
      return { ...t, opaque: bothNames(t.opaque, by) ?? by };
    case "array":
      return { ...t, of: asOpaque(t.of, by) };
    default:
      return t;
  }
}

/**
 * Objects whose fields aren't all known, because a function that can't be
 * read gets them whole: `describe(user)`. Sending only the known fields
 * could make the page wrong without an error. `by`: each function's name.
 */
export function opaqueFields(
  shape: Shape,
  prefix = "",
): { path: string; by: string[] }[] {
  const out: { path: string; by: string[] }[] = [];
  const visit = (t: Inferred, path: string): void => {
    // printed whole (JSON.stringify): all of it is sent, so nothing is missing
    if (isWhole(t)) return;
    if (t.kind === "array") visit(t.of, `${path}[]`);
    if (t.kind === "function" && t.result) visit(t.result, `${path}()`);
    if (t.kind !== "object") return;
    if (t.opaque !== undefined) out.push({ path, by: t.opaque.split(", ") });
    if (t.index) visit(t.index, `${path}[key]`);
    if (t.orList) visit(t.orList, path);
    out.push(...opaqueFields(t.fields, `${path}.`));
  };
  for (const [key, field] of Object.entries(shape))
    visit(field.type, prefix + key);
  return out;
}

/** An object of functions only (`app.locals.helpers`): it can't be sent. */
export function isHelperGroup(t: Inferred): boolean {
  if (t.kind !== "object" || t.index) return false;
  const fields = Object.values(t.fields);
  return fields.length > 0 && fields.every((f) => f.type.kind === "function");
}

const isWhole = (t: Inferred): boolean => "whole" in t && t.whole === true;

/**
 * Fields taken to be text or numbers because the template only prints them:
 * a boolean, a list or a date would look different in React.
 */
export function printedFields(shape: Shape, prefix = ""): string[] {
  const visit = (t: Inferred, path: string): string[] => {
    if (t.kind === "printable") return [path];
    if (t.kind === "array") return visit(t.of, `${path}[]`);
    return t.kind === "object"
      ? [
          ...printedFields(t.fields, `${path}.`),
          ...(t.orList ? visit(t.orList, path) : []),
        ]
      : [];
  };
  return Object.entries(shape).flatMap(([key, field]) =>
    visit(field.type, prefix + key),
  );
}

/** Mark a value as printed whole; text and numbers always are. */
export function asWhole(t: Inferred): Inferred {
  return t.kind === "unknown" || t.kind === "array" || t.kind === "object"
    ? { ...t, whole: true }
    : t;
}

/** Only given to a function: it may be anything, "printable" is a guess. */
const isHandedOn = (t: Inferred): boolean =>
  t.kind === "printable" && !!t.given && !t.open && !t.values && !t.text;

function mergeKinds(
  a: Inferred,
  b: Inferred,
  merge: (a: Shape, b: Shape) => Shape,
): Inferred {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (isHandedOn(a) && ["object", "array"].includes(b.kind)) return b;
  if (isHandedOn(b) && ["object", "array"].includes(a.kind)) return a;
  if (a.kind === "function" && b.kind === "function") {
    const out: Inferred = { kind: "function" };
    const result =
      a.result && b.result
        ? mergeInferred(a.result, b.result, merge)
        : (a.result ?? b.result);
    if (result) out.result = result;
    if (a.takesData || b.takesData) out.takesData = true;
    const calls = mergeCalls(a.calls, b.calls);
    if (calls) out.calls = calls;
    if (a.asked && b.asked) out.asked = true;
    if (a.readsAny || b.readsAny) out.readsAny = true;
    return out;
  }
  if (isYesOrNo(a, b)) return b;
  if (isYesOrNo(b, a)) return a;
  if (a.kind === "printable" && b.kind === "printable")
    return bothText(a, b, b.used ? { ...a, used: true } : a);
  if (a.kind === "self") return a;
  if (b.kind === "self") return b;
  if (a.kind === "object" && b.kind === "object") {
    const out: Inferred = {
      kind: "object",
      fields: merge(a.fields, b.fields),
    };
    if (a.orString || b.orString) out.orString = true;
    const id = a.id ?? b.id;
    if (id !== undefined) out.id = id;
    const index =
      a.index && b.index
        ? mergeInferred(a.index, b.index, merge)
        : (a.index ?? b.index);
    if (index) out.index = index;
    const list =
      a.orList && b.orList
        ? mergeInferred(a.orList, b.orList, merge)
        : (a.orList ?? b.orList);
    if (list?.kind === "array") out.orList = list;
    return out;
  }
  // one widget reads `data.total`, another `data.map(…)`
  if (a.kind === "object" && b.kind === "array") return orList(a, b, merge);
  if (b.kind === "object" && a.kind === "array") return orList(b, a, merge);
  // ['a', { name }]: a string or an object
  if (a.kind === "object" && isText(b)) return { ...a, orString: true };
  if (b.kind === "object" && isText(a)) return { ...b, orString: true };
  if (a.kind === "array" && b.kind === "array") {
    const least = Math.max(a.least ?? 0, b.least ?? 0);
    return {
      kind: "array",
      of: mergeInferred(a.of, b.of, merge),
      ...(least > 0 ? { least } : {}),
    };
  }
  if (a.kind === "printable" && (b.kind === "string" || b.kind === "number"))
    return bothText(a, b, b);
  if (b.kind === "printable" && (a.kind === "string" || a.kind === "number"))
    return bothText(a, b, a);
  // `new Date(created)` and `<%= created %>`: an ISO string, most likely
  if (isDateText(a, b) || isDateText(b, a)) return { kind: "string" };
  if (a.kind === "string" && b.kind === "string") {
    const out = { ...b, ...a };
    if (a.json && b.json) out.json = mergeInferred(a.json, b.json, merge);
    const oneOf = bothChoices(a.oneOf, b.oneOf);
    if (oneOf) out.oneOf = oneOf;
    return bothText(a, b, out);
  }
  if (a.kind === "number" && b.kind === "number")
    return a.most === undefined ? { ...a, ...b } : a;
  if (a.kind === "boolean" && b.kind === "boolean") return a.tested ? b : a;
  if (a.kind === b.kind) return a;
  // `if (user)` in the menu, `user.name` in the page: asking whether it's
  // there says nothing about what it is
  if (a.kind === "boolean") return asTested(b);
  if (b.kind === "boolean") return asTested(a);
  return UNKNOWN; // real conflict (array vs string…): don't guess
}

/** Handed to a function here, and `x === true` there: a boolean. */
const isYesOrNo = (a: Inferred, b: Inferred): boolean =>
  a.kind === "printable" &&
  !!a.given &&
  !a.values &&
  !a.text &&
  a.open !== "printed" &&
  b.kind === "boolean" &&
  !b.tested;

function orList(
  object: Extract<Inferred, { kind: "object" }>,
  list: ListType,
  merge: (a: Shape, b: Shape) => Shape,
): Inferred {
  const both = object.orList ? mergeInferred(object.orList, list, merge) : list;
  return both.kind === "array" ? { ...object, orList: both } : object;
}

/** Also tested, in another template: its text won't do ("false" is there). */
function asTested(t: Inferred): Inferred {
  if (t.kind !== "string" && t.kind !== "printable") return t;
  const out = { ...t };
  delete out.text;
  return out.kind === "printable" ? { ...out, used: true } : out;
}

/** Does the text of the value do as well as the value? */
function onlyText(t: Inferred): boolean {
  return (
    (t.kind === "string" && t.text === true) ||
    (t.kind === "printable" && (t.text === true || !t.used))
  );
}

const printsText = (t: Inferred): boolean =>
  (t.kind === "string" || t.kind === "printable") && !t.asIs;

/** `merged`, marked `text` only when that's true in both places. */
function bothText(a: Inferred, b: Inferred, merged: Inferred): Inferred {
  if (merged.kind !== "string" && merged.kind !== "printable") return merged;
  const out = { ...merged };
  delete out.text;
  delete out.asIs;
  if ((out.kind === "string" || out.used) && !printsText(a) && !printsText(b))
    out.asIs = true;
  if ((out.kind === "string" || out.used) && onlyText(a) && onlyText(b))
    out.text = true;
  return out;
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
 * made optional: that side just doesn't use it. Nor is one inside an object:
 * the page reads `user.id` and its menu `user.cart`, of the same user.
 */
export function combineShapes(a: Shape, b: Shape): Shape {
  const out: Shape = { ...a };
  for (const [key, y] of Object.entries(b)) {
    const x = out[key];
    out[key] = x
      ? withNullable(
          {
            type: mergeInferred(x.type, y.type, combineShapes),
            // one that only tests it doesn't say it's always there
            optional:
              x.type.kind === "boolean" && y.type.kind !== "boolean"
                ? y.optional
                : y.type.kind === "boolean" && x.type.kind !== "boolean"
                  ? x.optional
                  : x.optional && y.optional,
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
      // A list or an object it gives: what the page reads of it is known.
      return t.result?.kind === "array" || t.result?.kind === "object"
        ? `(...args: any[]) => ${printType(t.result, indent, named)}`
        : "(...args: any[]) => any";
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
      // It's one or the other. Typed as both, each partial can take it as the
      // one it knows, with no check in the page that the template didn't have.
      if (t.orList) shape = `${shape} & ${printType(t.orList, indent, named)}`;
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
