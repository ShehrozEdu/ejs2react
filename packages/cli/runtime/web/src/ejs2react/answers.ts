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
  let out = props;
  for (const [path, table] of Object.entries(answers ?? {}))
    out = put(out, path.split("."), lookup(path, openTable(table)));
  return out;
}

function lookup(path: string, table: Record<string, readonly unknown[]>) {
  return (...args: unknown[]): unknown => {
    const key = keyOf(args);
    // [] is an answer too: undefined, which JSON doesn't have
    if (Object.hasOwn(table, key)) return ownCopy(table[key]?.[0]);
    console.error(
      `ejs2react: the server sent no answer for ${path}(${key.slice(1, -1)}). The page calls it with something the EJS page didn't.`,
    );
    return undefined;
  };
}

/** The page may sort or change a list it gets: each call gives a new one. */
function ownCopy(value: unknown): unknown {
  if (Array.isArray(value)) return sameRef(value, value.map(ownCopy));
  if (!isRecord(value) || value instanceof Date) return value;
  return sameRef(
    value,
    Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ownCopy(v)])),
  );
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

/** A copy of an object is still that object. */
export function sameRef<T extends object>(from: object, to: T): T {
  const ref = refOf(from);
  if (ref !== undefined && from !== to) number(to, ref);
  return to;
}

/** A call's arguments, written like the server wrote them. */
export function keyOf(args: readonly unknown[]): string {
  return JSON.stringify(args, (_key, v: unknown) => {
    const ref = typeof v === "object" && v !== null ? refOf(v) : undefined;
    return ref === undefined ? v : { [REF]: ref };
  });
}

/** Take the numbers off the data, and remember them. */
export function openRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(openRefs);
  if (!isRecord(value) || value instanceof Date) return value;
  // `typeof plugin.scan === "function"`: it's on the server, and that's all
  if (value["ejs2react:function"] === true) return onlyThere;
  const date = value["ejs2react:date"];
  if (typeof date === "string") return new Date(date);
  const ref = value[REF];
  if (typeof ref === "number") {
    const inner = openRefs(value["value"]);
    if (typeof inner === "object" && inner !== null) number(inner, ref);
    return inner;
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, openRefs(v)]),
  );
}

function onlyThere(): never {
  throw new Error("ejs2react: this function only exists on the server");
}

const openTable = (table: Answers[string]): Answers[string] =>
  Object.fromEntries(
    Object.entries(table).map(([key, answer]) => [key, answer.map(openRefs)]),
  );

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
