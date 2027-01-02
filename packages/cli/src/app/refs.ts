// Objects given to a function that stays on the server (ADR-078), as the
// browser reads them: the same as in runtime/web/src/ejs2react/answers.ts,
// which is copied into the converted app and can't be imported here
// (refs.test.ts holds the two to the same answers).

const REF = "ejs2react:ref";
/** Where an object keeps its number: no loop or copy of the page sees it. */
const NUMBER = Symbol.for(REF);
const refOf = (value: object): unknown => Reflect.get(value, NUMBER);
const number = (value: object, ref: unknown): void => {
  Object.defineProperty(value, NUMBER, { value: ref });
};

/** A stand-in's name, for a page that hands it on: `fields(plugin, t)`. */
const NAMED = Symbol.for("ejs2react:named");
export function withName<T extends object>(path: string, fn: T): T {
  return Object.defineProperty(fn, NAMED, { value: path });
}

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

/** The stand-in for function number n of the page's objects ("#3"). */
export type MethodOf = (n: number) => (...args: unknown[]) => unknown;

/** Take the numbers off the data, and remember them. */
export function openRefs(value: unknown, methodOf: MethodOf): unknown {
  if (Array.isArray(value)) return value.map((v) => openRefs(v, methodOf));
  if (typeof value !== "object" || value === null || value instanceof Date)
    return value;
  const record = value as Record<string, unknown>; // not a list: see above
  if (record["ejs2react:function"] === true) return onlyThere;
  const method = record["ejs2react:method"];
  if (typeof method === "number") return methodOf(method);
  const date = record["ejs2react:date"];
  if (typeof date === "string") return new Date(date);
  const ref = record[REF];
  if (typeof ref === "number") {
    const inner = openRefs(record["value"], methodOf);
    if (typeof inner === "object" && inner !== null) number(inner, ref);
    return inner;
  }
  return Object.fromEntries(
    Object.entries(record).map(([k, v]) => [k, openRefs(v, methodOf)]),
  );
}

function onlyThere(): never {
  throw new Error("this function only exists on the server");
}

/** A date of the page's data; "" stays "" (it says that there's none). */
export const openDate = (value: unknown): unknown =>
  typeof value === "string" &&
  /^(\d{4}|[+-]\d{6})-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    ? new Date(value)
    : value;
