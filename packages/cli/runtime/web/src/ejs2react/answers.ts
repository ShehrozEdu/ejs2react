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
    out = put(out, path.split("."), lookup(path, table));
  return out;
}

function lookup(path: string, table: Record<string, readonly unknown[]>) {
  return (...args: unknown[]): unknown => {
    const key = JSON.stringify(args);
    // [] is an answer too: undefined, which JSON doesn't have
    if (Object.hasOwn(table, key)) return ownCopy(table[key]?.[0]);
    console.error(
      `ejs2react: the server sent no answer for ${path}(${key.slice(1, -1)}). The page calls it with something the EJS page didn't.`,
    );
    return undefined;
  };
}

/** The page may sort or change a list it gets: each call gives a new one. */
function ownCopy(answer: unknown): unknown {
  return typeof answer === "object" && answer !== null
    ? structuredClone(answer)
    : answer;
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
  if (rest.length === 0) return { ...object, [key]: value };
  const inner = object[key];
  return {
    ...object,
    [key]: put(isRecord(inner) ? inner : {}, rest, value),
  };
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
