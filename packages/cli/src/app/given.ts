// The fixed texts an app gives its views: `res.render('layout', { body:
// 'home' })`. With `include(body)` in layout.ejs, they're the pages it can be.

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
