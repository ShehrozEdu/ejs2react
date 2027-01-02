// Added by ejs2react (ADR-062): functions that only exist on the server, like
// t("login.title"). The function and what's behind it (language files, a
// database) stay there. The server rendered the EJS page for this request, and
// sends the answers that page got: function → arguments (as JSON) → [answer].
// The React page calls the same functions with the same arguments, so it gets
// a stand-in that looks them up.

export type Answers = Record<string, Record<string, readonly unknown[]>>;

/** The page's props, with a stand-in for each function the server answered. */
export function withAnswers(
  props: Record<string, unknown>,
  answers: Answers | undefined,
): Record<string, unknown> {
  let out = asProps(props);
  for (const [path, table] of Object.entries(answers ?? {}))
    if (!path.startsWith("#"))
      out = put(
        out,
        path.split("."),
        withName(path, lookup(path, table, methodsIn(answers))),
      );
  return out;
}

/** React keeps `key` and `ref` for itself: a page gets these as `key_`. */
function asProps(data: Record<string, unknown>): Record<string, unknown> {
  const { key, ref, ...props } = data;
  if (key !== undefined) props.key_ = key;
  if (ref !== undefined) props.ref_ = ref;
  return props;
}

/** The stand-in for function number n of the page's objects. */
export type MethodOf = (n: number) => (...args: unknown[]) => unknown;

/**
 * `item.plugin.cover(item)` (ADR-079): a function an object brings along. It's
 * { "ejs2react:method": 3 } there, and what it answered is under "#3".
 */
export const methodsIn =
  (answers: Answers | undefined): MethodOf =>
  (n) =>
    lookup(`#${n}`, answers?.[`#${n}`] ?? {}, methodsIn(answers));

function lookup(path: string, table: Answers[string], methodOf: MethodOf) {
  return (...args: unknown[]): unknown => {
    const key = keyOf(args);
    // [] is an answer too: undefined, which JSON doesn't have.
    // Opened anew each time: the page may sort or change a list it gets
    if (Object.hasOwn(table, key)) return openRefs(table[key]?.[0], methodOf);
    // A page without it would be wrong: the visitor gets the EJS page
    throw new Error(
      `ejs2react: the server sent no answer for ${path}(${key.slice(1, -1)}). The page calls it with something the EJS page didn't.`,
    );
  };
}

/**
 * Objects the page gives to a server-only function (ADR-078). The server
 * numbered them: { "ejs2react:ref": 3, "value": { …the fields the page shows } }.
 * The browser asks for the answer for object 3, and doesn't need the rest.
 */
const REF = "ejs2react:ref";
/** Where an object keeps its number: no loop or copy of the page sees it. */
const NUMBER = Symbol.for(REF);
const refOf = (value: object): unknown => Reflect.get(value, NUMBER);
const number = (value: object, ref: unknown): void => {
  Object.defineProperty(value, NUMBER, { value: ref });
};

/** A stand-in's name, for a page that hands it on: `fields(plugin, t)`. */
const NAMED = Symbol.for("ejs2react:named");
const withName = <T extends object>(path: string, fn: T): T =>
  Object.defineProperty(fn, NAMED, { value: path });

/** A copy of an object is still that object. */
export function sameRef<T extends object>(from: object, to: T): T {
  const ref = refOf(from);
  if (ref !== undefined && from !== to) number(to, ref);
  return to;
}

/** A call's arguments, written like the server wrote them. */
export function keyOf(args: readonly unknown[]): string {
  return JSON.stringify(args, (_key, v: unknown) => {
    if (typeof v === "function") {
      const name: unknown = Reflect.get(v, NAMED);
      return name === undefined ? undefined : { "ejs2react:named": name };
    }
    const ref = typeof v === "object" && v !== null ? refOf(v) : undefined;
    return ref === undefined ? v : { [REF]: ref };
  });
}

/**
 * A date of the page's data. An empty or another text that came instead of one
 * stays what it is: `new Date("")` counts as there, and "" doesn't.
 */
export const openDate = (value: unknown): unknown =>
  typeof value === "string" &&
  /^(\d{4}|[+-]\d{6})-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    ? new Date(value)
    : value;

/** Take the numbers off the data, and remember them. */
export function openRefs(value: unknown, methodOf: MethodOf): unknown {
  if (Array.isArray(value)) return value.map((v) => openRefs(v, methodOf));
  if (!isRecord(value) || value instanceof Date) return value;
  // `typeof plugin.scan === "function"`: it's on the server, and that's all
  if (value["ejs2react:function"] === true) return onlyThere;
  const method = value["ejs2react:method"];
  if (typeof method === "number") return methodOf(method);
  const date = value["ejs2react:date"];
  if (typeof date === "string") return new Date(date);
  const ref = value[REF];
  if (typeof ref === "number") {
    const inner = openRefs(value["value"], methodOf);
    if (typeof inner === "object" && inner !== null) number(inner, ref);
    return inner;
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, openRefs(v, methodOf)]),
  );
}

function onlyThere(): never {
  throw new Error("ejs2react: this function only exists on the server");
}

/**
 * Read the server's JSON. It marks what JSON doesn't have as
 * { "ejs2react:value": "…" }: a BigInt ("5n"), NaN, Infinity, an invalid date.
 */
export function parsePage(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown) => {
    if (!isRecord(value)) return value;
    const marked = value["ejs2react:value"];
    if (typeof marked !== "string") return value;
    if (marked === "Invalid Date") return new Date(NaN);
    return /^-?\d+n$/.test(marked)
      ? BigInt(marked.slice(0, -1))
      : Number(marked);
  });
}

/** A copy of `object` with `value` at `path` ("i18n.t": inside i18n). */
function put(
  object: Record<string, unknown>,
  path: readonly string[],
  value: unknown,
): Record<string, unknown> {
  const [key, ...rest] = path;
  if (key === undefined) return object;
  if (rest.length === 0) return sameRef(object, { ...object, [key]: value });
  const inner = object[key];
  return sameRef(object, {
    ...object,
    [key]: put(isRecord(inner) ? inner : {}, rest, value),
  });
}

/** The answers in the server's JSON, if there are any. */
export function readAnswers(json: unknown): Answers | undefined {
  return isRecord(json) &&
    Object.values(json).every(
      (table) => isRecord(table) && Object.values(table).every(Array.isArray),
    )
    ? (json as Answers) // checked above
    : undefined;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
