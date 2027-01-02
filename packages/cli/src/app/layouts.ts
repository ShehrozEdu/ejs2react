// The npm package express-ejs-layouts (ADR-067): the app, not the page, says
// which layout a page goes in: `app.set("layout", "layouts/main")`, or
// `res.render("home", { layout: "layouts/plain" })`.

import type { Frame, Taken } from "@ejs2react/core";
import { stringValue, walkJs, type AnyNode } from "./js";

const PACKAGE = "express-ejs-layouts";

/** A layout by name; false: none; null: computed at runtime. */
type LayoutName = string | false | null;

export type AppLayouts = {
  /** For a page whose res.render doesn't say. */
  default: LayoutName;
  /** View name → what each res.render of it says; undefined: nothing. */
  byView: ReadonlyMap<string, readonly (LayoutName | undefined)[]>;
  /** `app.set("layout extractScripts", true)`: `<%- script %>` in the layout. */
  takes: readonly Taken[];
};

const EXTRACT: Readonly<Record<string, Taken>> = {
  "layout extractScripts": "script",
  "layout extractStyles": "style",
  "layout extractMetas": "meta",
};

/** Undefined when the app doesn't use the package. */
export function findLayouts(
  programs: readonly AnyNode[],
  settings: ReadonlyMap<string, AnyNode>,
): AppLayouts | undefined {
  const byView = new Map<string, (LayoutName | undefined)[]>();
  const seen = { used: false };
  for (const program of programs)
    walkJs(program, (n) => {
      if (n.type === "Literal" && n.value === PACKAGE) seen.used = true;
      if (
        n.type !== "CallExpression" ||
        n.callee.type !== "MemberExpression" ||
        n.callee.property.type !== "Identifier" ||
        n.callee.property.name !== "render"
      )
        return undefined;
      const view = stringValue(n.arguments[0]);
      if (view === undefined) return undefined;
      const said = byView.get(view) ?? [];
      said.push(layoutIn(n.arguments[1]));
      byView.set(view, said);
      return undefined;
    });
  if (!seen.used) return undefined;
  const set = settings.get("layout");
  return {
    default: set ? layoutValue(set) : "layout",
    byView,
    takes: Object.entries(EXTRACT).flatMap(([name, what]) => {
      const value = settings.get(name);
      return value?.type === "Literal" && value.value === true ? [what] : [];
    }),
  };
}

/** `layout` in `{ title, layout: "x" }`. */
function layoutIn(data: AnyNode | undefined): LayoutName | undefined {
  if (data?.type !== "ObjectExpression") return undefined;
  for (const p of data.properties)
    if (
      p.type === "Property" &&
      !p.computed &&
      (p.key.type === "Identifier" ? p.key.name : stringValue(p.key)) ===
        "layout"
    )
      return layoutValue(p.value);
  return undefined;
}

/** The package takes `true` for the file named "layout". */
function layoutValue(n: AnyNode): LayoutName {
  if (n.type === "Literal" && typeof n.value === "boolean")
    return n.value && "layout";
  return stringValue(n) ?? null;
}

/**
 * The layout to convert a page with. A page can be rendered in more than one;
 * then it's the one used most, and for the others the server sends the EJS
 * page (it checks, for every request).
 */
export function layoutOf(
  views: readonly string[],
  layouts: AppLayouts,
): LayoutName {
  const said = views
    .flatMap((v) => layouts.byView.get(v) ?? [])
    .map((name) => (name === undefined ? layouts.default : name));
  if (said.length === 0) return layouts.default;
  const count = (name: LayoutName) => said.filter((s) => s === name).length;
  return said.reduce((best, s) => (count(s) > count(best) ? s : best));
}

/** Every layout the app names: these files aren't pages. */
export function layoutNames(layouts: AppLayouts): Set<string> {
  return new Set(
    [layouts.default, ...[...layouts.byView.values()].flat()].filter(
      (name): name is string => typeof name === "string",
    ),
  );
}

export const frameOf = (path: string, layouts: AppLayouts): Frame => ({
  path,
  ...(layouts.takes.length > 0 ? { takes: layouts.takes } : {}),
});
