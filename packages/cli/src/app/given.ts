// The fixed texts an app gives its views: `res.render('layout', { body:
// 'home' })`. With `include(body)` in layout.ejs, they're the pages it can be.

import type { WrittenTexts } from "@ejs2react/core";
import { stringValue, walkJs, type AnyNode } from "./js";

/** View → name → the texts it's given. null: something else too, once. */
export type GivenTexts = ReadonlyMap<
  string,
  ReadonlyMap<string, readonly string[] | null>
>;

type Call = ReadonlyMap<string, string | null> | null;

export function findGivenTexts(programs: readonly AnyNode[]): GivenTexts {
  const calls = new Map<string, Call[]>();
  for (const program of programs)
    walkJs(program, (n) => {
      if (
        n.type !== "CallExpression" ||
        n.callee.type !== "MemberExpression" ||
        n.callee.property.type !== "Identifier" ||
        n.callee.property.name !== "render"
      )
        return undefined;
      const view = stringValue(n.arguments[0]);
      if (view === undefined) return undefined;
      calls.set(view, [...(calls.get(view) ?? []), textsIn(n.arguments[1])]);
      return undefined;
    });
  return new Map(
    [...calls].map(([view, all]) => {
      const names = new Set(all.flatMap((c) => [...(c?.keys() ?? [])]));
      return [
        view,
        new Map(
          [...names].map((name) => {
            const said = all.map((c) => c?.get(name) ?? null);
            const texts = said.filter((t) => t !== null);
            return [
              name,
              texts.length === said.length ? [...new Set(texts)] : null,
            ];
          }),
        ),
      ];
    }),
  );
}

/**
 * What the app's code writes for each field, wherever it does: `partial:
 * 'cover.ejs'`. For `include(plugin.folder + '/' + plugin.partial)`: the
 * names it can be (ADR-079).
 */
export function findFieldTexts(
  programs: readonly AnyNode[],
): ReadonlyMap<string, WrittenTexts> {
  // const FOLDER = 'core/partials'
  const constants = new Map<string, Set<string>>();
  for (const program of programs)
    walkJs(program, (n) => {
      if (n.type !== "VariableDeclarator" || n.id.type !== "Identifier")
        return undefined;
      const text = stringValue(n.init);
      if (text !== undefined) addTo(constants, n.id.name, text);
      return undefined;
    });
  const texts = new Map<string, Set<string>>();
  const open = new Set<string>(); // something else too, somewhere
  const write = (name: string, value: AnyNode): void => {
    if (value.type === "ConditionalExpression") {
      write(name, value.consequent);
      write(name, value.alternate);
      return;
    }
    if (value.type === "LogicalExpression") {
      write(name, value.left);
      write(name, value.right);
      return;
    }
    const text = stringValue(value);
    if (text !== undefined) {
      addTo(texts, name, text);
      return;
    }
    if (value.type === "Literal") return; // null, false
    if (value.type === "Identifier") {
      if (value.name === "undefined" || value.name === name) return;
      const known = constants.get(value.name);
      if (known) for (const t of known) addTo(texts, name, t);
      else open.add(name);
      return;
    }
    // { partial: plugin.partial }: a copy
    if (
      value.type === "MemberExpression" &&
      value.property.type === "Identifier" &&
      !value.computed &&
      value.property.name === name
    )
      return;
    open.add(name);
  };
  for (const program of programs)
    walkJs(program, (n, parents) => {
      if (n.type === "Property") {
        // const { partial = 'x' } = plugin: it's read there, not written
        if (parents.at(-1)?.type === "ObjectPattern" || n.computed)
          return undefined;
        const name =
          n.key.type === "Identifier" ? n.key.name : stringValue(n.key);
        if (name !== undefined) write(name, n.value);
      }
      if (
        n.type === "AssignmentExpression" &&
        n.left.type === "MemberExpression" &&
        !n.left.computed &&
        n.left.property.type === "Identifier"
      )
        write(n.left.property.name, n.right);
      return undefined;
    });
  return new Map(
    [...texts].map(([name, all]) => [
      name,
      { texts: [...all], only: !open.has(name) },
    ]),
  );
}

function addTo(
  map: Map<string, Set<string>>,
  name: string,
  text: string,
): void {
  const all = map.get(name);
  if (all) all.add(text);
  else map.set(name, new Set([text]));
}

/** null: it can't be read here (a variable, or `{ ...data }`). */
function textsIn(data: AnyNode | undefined): Call {
  if (data?.type !== "ObjectExpression") return null;
  const out = new Map<string, string | null>();
  for (const p of data.properties) {
    if (p.type !== "Property" || p.computed) return null;
    const name = p.key.type === "Identifier" ? p.key.name : stringValue(p.key);
    if (name !== undefined) out.set(name, stringValue(p.value) ?? null);
  }
  return out;
}
