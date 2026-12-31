// Functions a page calls that only exist on the server, like t("login.title")
// (ADR-062). The server sends the browser the answers this page got, never
// the function. Not every function can work like that: this decides.

import {
  assertNever,
  isHandlebars,
  type Inferred,
  type Shape,
} from "@ejs2react/core";
import type { AppHelper } from "./helpers";

export type ServerFunction = {
  /** "t", or "i18n.t" for a function in an object. */
  path: string;
  /** What the page does with its answers. */
  result: Inferred;
  /** Why its answers can't be sent; undefined: they are. */
  problem: string | undefined;
};

/**
 * Functions that turn a key into text in the visitor's language: i18next's
 * `t`, i18n's `__`, gettext… What goes in is a key, or a value to put in the
 * text. Any other function may hide what it's given: `gravatar(user.email)`
 * prints a hash, and React in the browser would need the address itself.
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
  const out: ServerFunction[] = [];
  const visit = (t: Inferred, path: string, inList: boolean): void => {
    if (t.kind === "function" && !moved.has(path))
      out.push({
        path,
        result: t.result ?? { kind: "unknown" },
        problem: isHandlebars(template)
          ? "which only exists on the server"
          : inList
            ? "a function of each item, which only exists on the server"
            : problemOf(path, t),
      });
    if (t.kind === "array") visit(t.of, `${path}[]`, true);
    if (t.kind !== "object") return;
    if (t.index) visit(t.index, `${path}[key]`, true);
    for (const [key, field] of Object.entries(t.fields))
      visit(field.type, `${path}.${key}`, inList);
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
  if (result && !travels(result))
    return "which only exists on the server and gives a date or another function, which JSON can't hold";
  const name = path.split(".").at(-1) ?? path;
  if (t.takesData && !TRANSLATORS.has(name))
    return "which only exists on the server, with the page's data: in React the browser would get that data itself, and the EJS page may not show it";
  return undefined;
}

/** Whether JSON can hold it: text, or a list or an object of that (ADR-064). */
function travels(t: Inferred): boolean {
  switch (t.kind) {
    case "unknown":
    case "string":
    case "number":
    case "boolean":
    case "printable":
      return true;
    case "date":
    case "function":
      return false;
    case "self": // a tree: the object around it says
      return true;
    case "array":
      return travels(t.of);
    case "object":
      return (
        (t.index === undefined || travels(t.index)) &&
        Object.values(t.fields).every((f) => travels(f.type))
      );
    default:
      return assertNever(t);
  }
}

/** For views.json: the functions whose answers the server sends. */
export function answeredFunctions(
  functions: readonly ServerFunction[],
): Record<string, Inferred> {
  return Object.fromEntries(
    functions.flatMap((f) =>
      f.problem === undefined ? [[f.path, f.result]] : [],
    ),
  );
}
