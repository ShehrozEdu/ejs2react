// Functions a page calls that only exist on the server, like t("login.title")
// (ADR-062). The server sends the browser the answers this page got, never
// the function. Not every function can work like that: this decides.

import {
  assertNever,
  isHandlebars,
  sealProps,
  unsealed,
  type Inferred,
  type SealedCalls,
  type Shape,
} from "@ejs2react/core";
import type { AppHelper } from "./helpers";

type FunctionType = Extract<Inferred, { kind: "function" }>;

export type ServerFunction = {
  /** "t", or "i18n.t" for a function in an object. */
  path: string;
  type: FunctionType;
  /** What the page does with its answers. */
  result: Inferred;
  /**
   * It's not one of the page's: each object in a list, or each one another
   * function gives, has its own (`item.plugin.cover()`, ADR-079).
   */
  method: boolean;
  /** Why its answers can't be sent; undefined: they are. */
  problem: string | undefined;
};

/**
 * Functions that turn a key into text in the visitor's language: i18next's
 * `t`, i18n's `__`, gettext… What goes in is a key, or a value to put in the
 * text. Any other function may hide what it's given: `gravatar(user.email)`
 * prints a hash. Its data is replaced by a placeholder, or must be in the
 * HTML the old page gave this visitor (ADR-070).
 */
const TRANSLATORS = new Set([
  "t",
  "$t",
  "__",
  "__n",
  "__mf",
  "gettext",
  "ngettext",
  "i18n",
  "trans",
  "translate",
]);

/** The page's functions that weren't moved to the browser (helpers.ts). */
export function serverFunctions(
  template: string,
  props: Shape,
  helpers: readonly AppHelper[],
): ServerFunction[] {
  const moved = new Set(
    helpers.filter((h) => h.serverNames.length === 0).map((h) => h.name),
  );
  // One that would need every field of an object gets its number instead
  for (const [name, { type }] of Object.entries(props))
    if (type.kind === "function" && type.readsAny && !problemOf(name, type))
      moved.delete(name);
  // columns(plugin).map(c => cell(c, item)): the browser would make its own
  // columns, and the server knows its own ones only. So both stay there.
  for (let before = -1; before !== moved.size;) {
    before = moved.size;
    for (const [name, field] of Object.entries(props))
      if (
        moved.has(name) &&
        field.type.kind === "function" &&
        field.type.result &&
        objectsGiven(field.type.result).some((to) => !moved.has(to))
      )
        moved.delete(name);
  }
  const out: ServerFunction[] = [];
  const visit = (t: Inferred, path: string, method: boolean): void => {
    if (t.kind === "function") {
      if (moved.has(path) || (method && t.asked)) return;
      out.push({
        path,
        type: t,
        result: t.result ?? { kind: "unknown" },
        method,
        problem: isHandlebars(template)
          ? "which only exists on the server"
          : // the runtime knows them by their name only
            method && [...moved].some((m) => m.split(".").at(-1) === last(path))
            ? "a function of each item, with the name of one that's in the browser"
            : problemOf(path, t),
      });
      if (t.result) visit(t.result, `${path}()`, true);
    }
    if (t.kind === "array") visit(t.of, `${path}[]`, true);
    if (t.kind !== "object") return;
    if (t.index) visit(t.index, `${path}[key]`, true);
    if (t.orList) visit(t.orList, path, method);
    for (const [key, field] of Object.entries(t.fields))
      visit(field.type, `${path}.${key}`, method);
  };
  for (const [key, field] of Object.entries(props))
    visit(field.type, key, false);
  return out;
}

function problemOf(
  path: string,
  t: Extract<Inferred, { kind: "function" }>,
): string | undefined {
  const { result } = t;
  if (result && givesFunction(result))
    return "which only exists on the server and gives another function, which can't be sent";
  if (t.takesData && !isTranslator(path) && (!t.calls || t.calls.spread))
    return "which only exists on the server, with a list of arguments (...xs) from the page's data: in React the browser would get that data itself, and the EJS page may not show it";
  return undefined;
}

/** "registry.all().cover" → "cover" */
export const last = (path: string): string => path.split(".").at(-1) ?? path;

const isTranslator = (path: string): boolean => TRANSLATORS.has(last(path));

/** The functions that objects in an answer are handed to. */
function objectsGiven(t: Inferred): string[] {
  const to =
    t.kind === "object" || t.kind === "array"
      ? (t.given ?? []).map((ref) => ref.slice(0, ref.lastIndexOf(":")))
      : [];
  if (t.kind === "array") to.push(...objectsGiven(t.of));
  if (t.kind === "object") {
    if (t.orList) to.push(...objectsGiven(t.orList));
    for (const { type } of Object.values(t.fields))
      to.push(...objectsGiven(type));
  }
  return to;
}

/** A function itself, or a list of them: there's no object to know it by. */
function givesFunction(t: Inferred): boolean {
  if (t.kind === "array") return givesFunction(t.of);
  return t.kind === "function" && t.asked !== true;
}

/** What the page does with the answers, and what may go in (ADR-070). */
export type Answered = Inferred & Partial<SealedCalls>;

/**
 * For views.json: the functions whose answers the server sends, and the props
 * with `sealed` on the values the browser gets a placeholder for. `methods`:
 * the names of the functions that objects bring along.
 */
export function answersFor(
  template: string,
  props: Shape,
  helpers: readonly AppHelper[],
): { props: Shape; answers: Record<string, Answered>; methods: string[] } {
  const possible = serverFunctions(template, props, helpers).filter(
    (f) => f.problem === undefined,
  );
  const functions = possible.filter((f) => !f.method);
  const methods = possible.filter((f) => f.method);
  const sealed = sealProps(
    props,
    new Set(functions.map((f) => f.path).filter((path) => !isTranslator(path))),
  );
  // what goes into each object's own functions, which sealProps leaves out
  const own = new Map(
    methods.map((f) => [
      f.path,
      f.type.calls && !isTranslator(f.path) ? unsealed(f.type.calls) : {},
    ]),
  );
  const marked = withMethods(sealed.props, own);
  // what they give may have placeholders in it too
  const results = new Map(
    serverFunctions(template, marked, helpers).map((f) => [f.path, f.result]),
  );
  const answers = functions.map((f): [string, Answered] => {
    const { path } = f;
    const calls = isTranslator(path) ? undefined : sealed.functions.get(path);
    return [
      path,
      { ...(results.get(path) ?? f.result), ...(calls ? goesIn(calls) : {}) },
    ];
  });
  return {
    props: marked,
    answers: Object.fromEntries(answers),
    methods: [...new Set(methods.map((f) => last(f.path)))],
  };
}

/** Only what there is to say about a call. */
function goesIn(calls: SealedCalls): Partial<SealedCalls> {
  return {
    ...(calls.sealedAt.length ? { sealedAt: calls.sealedAt } : {}),
    ...(calls.sealedAt.length && calls.texts ? { texts: calls.texts } : {}),
    ...(calls.shownAt.length ? { shownAt: calls.shownAt } : {}),
    ...(calls.sealedAt.length && calls.dataAt ? { dataAt: calls.dataAt } : {}),
    ...(calls.shownAt.length && calls.near ? { near: calls.near } : {}),
    ...(calls.shownAt.length && calls.texts ? { texts: calls.texts } : {}),
  };
}

/** The props with a mark on each function an object brings along. */
function withMethods(
  props: Shape,
  own: ReadonlyMap<string, Partial<SealedCalls>>,
): Shape {
  const map = (t: Inferred, path: string): Inferred => {
    switch (t.kind) {
      case "function": {
        const result = t.result && map(t.result, `${path}()`);
        const calls = own.get(path);
        return {
          ...t,
          ...(result ? { result } : {}),
          ...(calls ? { ...calls, method: true as const } : {}),
        };
      }
      case "array":
        return { ...t, of: map(t.of, `${path}[]`) };
      case "object":
        return {
          ...t,
          fields: shape(t.fields, `${path}.`),
          ...(t.index ? { index: map(t.index, `${path}[key]`) } : {}),
          ...(t.orList
            ? { orList: { ...t.orList, of: map(t.orList.of, `${path}[]`) } }
            : {}),
        };
      case "unknown":
      case "string":
      case "number":
      case "boolean":
      case "printable":
      case "date":
      case "self": // the object around it has them
        return t;
      default:
        return assertNever(t);
    }
  };
  const shape = (fields: Shape, prefix: string): Shape =>
    Object.fromEntries(
      Object.entries(fields).map(([key, f]) => [
        key,
        { ...f, type: map(f.type, prefix + key) },
      ]),
    );
  return shape(props, "");
}
