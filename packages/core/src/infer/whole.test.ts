import { describe, expect, it } from "vitest";
import { parseTemplate } from "../parsers/parse";
import { inferProps } from "./infer";
import type { Inferred } from "./types";

/** The paths of what a page prints whole (not of what is inside those). */
function whole(source: string): string[] {
  const parsed = parseTemplate(source);
  if (!parsed.ok) throw new Error("doesn't parse");
  const visit = (t: Inferred, path: string): string[] => {
    if ("whole" in t && t.whole) return [path];
    if (t.kind === "array") return visit(t.of, `${path}[]`);
    if (t.kind === "function")
      return t.result ? visit(t.result, `${path}()`) : [];
    if (t.kind !== "object") return [];
    return [
      ...(t.index ? visit(t.index, `${path}[key]`) : []),
      ...Object.entries(t.fields).flatMap(([key, f]) =>
        visit(f.type, `${path}.${key}`),
      ),
    ];
  };
  return Object.entries(inferProps(parsed.value)).flatMap(([key, f]) =>
    visit(f.type, key),
  );
}

describe("what JSON.stringify shows all of (ADR-080)", () => {
  it.each([
    ["{ a: x.a, b: [x.b], ...y }", ["x.a", "x.b", "y"]],
    ["Object.values(x)", ["x"]],
    [
      "Object.fromEntries(Object.entries(x).map(([k, v]) => [k, { a: v.a }]))",
      ["x[key].a"],
    ],
    ["xs.map((x) => ({ a: x.a }))", ["xs[].a"]],
    ["on ? x : y", ["x", "y"]],
    ["api.status()", ["api.status()"]],
    ["ps.map((p) => ({ id: p.id, f: p.all() }))", ["ps[].all()", "ps[].id"]],
    ["xs.filter((x) => x.open)", ["xs"]],
  ])("JSON.stringify(%s)", (code, paths) => {
    expect(whole(`<%- JSON.stringify(${code}) %>`).sort()).toEqual(paths);
    expect(
      whole(`<% const all = ${code}; %><%- JSON.stringify(all) %>`).sort(),
    ).toEqual(paths);
  });
});

it("one list or the other: what's done with it is done with both", () => {
  const parsed = parseTemplate(
    `<% const rows = Array.isArray(f.columns) && f.columns.length ? f.columns : (f.options || []).map((o) => ({ name: o.value })); %><% rows.forEach((r) => { %><%= r.name %><% }) %>`,
  );
  if (!parsed.ok) throw new Error("doesn't parse");
  expect(inferProps(parsed.value)["f"]?.type).toMatchObject({
    fields: {
      columns: { type: { of: { fields: { name: {} } } } },
      options: {
        type: { of: { fields: { value: { type: { kind: "printable" } } } } },
      },
    },
  });
});
