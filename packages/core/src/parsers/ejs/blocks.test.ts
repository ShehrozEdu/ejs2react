import { describe, expect, it } from "vitest";
import { buildBlocks, UNNAMED_ITEM, type Flow } from "./blocks";
import { tokenizeEjs } from "./tokenize";

function blocks(source: string) {
  const t = tokenizeEjs(source);
  if (!t.ok) throw new Error(t.error.message);
  return buildBlocks(source, t.value);
}

/** Flow tree without locations, for readable assertions. */
function strip(flows: Flow[]): unknown[] {
  return flows.map((f) => {
    switch (f.kind) {
      case "chunk":
        return f.token;
      case "code":
        return { code: f.code };
      case "if":
        return f.else
          ? { if: f.test, then: strip(f.then), else: strip(f.else) }
          : { if: f.test, then: strip(f.then) };
      case "loop":
        return {
          loop: f.list,
          item: f.item,
          ...(f.index ? { index: f.index } : {}),
          body: strip(f.body),
        };
      default: {
        const never: never = f;
        return never;
      }
    }
  });
}

function shape(source: string): unknown[] {
  const r = blocks(source);
  if (!r.ok) throw new Error(r.error.message);
  return strip(r.value);
}

describe("buildBlocks: if", () => {
  it("nests chunks inside if / else", () => {
    // tokens: 0 text "a", 1 js, 2 text "yes", 3 js, 4 text "no", 5 js
    expect(shape("a<% if (ok) { %>yes<% } else { %>no<% } %>")).toEqual([
      0,
      { if: "ok", then: [2], else: [4] },
    ]);
  });

  it("turns else-if into a nested if", () => {
    expect(shape("<% if (a) { %>A<% } else if (b) { %>B<% } %>")).toEqual([
      { if: "a", then: [1], else: [{ if: "b", then: [3] }] },
    ]);
  });

  it("handles if without braces", () => {
    expect(shape("<% if (a) %>A")).toEqual([{ if: "a", then: [1] }]);
  });
});

describe("buildBlocks: loops", () => {
  it("for…of", () => {
    expect(shape("<% for (const u of users) { %><%= u %><% } %>")).toEqual([
      { loop: "users", item: "u", body: [1] },
    ]);
  });

  it("forEach with a function and an index", () => {
    expect(shape("<% users.forEach(function (u, i) { %>x<% }) %>")).toEqual([
      { loop: "users", item: "u", index: "i", body: [1] },
    ]);
  });

  it("arrow forEach with destructuring", () => {
    expect(shape("<% items.forEach(({ name }) => { %>x<% }); %>")).toEqual([
      { loop: "items", item: "{ name }", body: [1] },
    ]);
  });

  it("for…in loops over the keys", () => {
    expect(shape("<% for (const k in obj) { %>x<% } %>")).toEqual([
      { loop: "Object.keys(obj)", item: "k", body: [1] },
    ]);
  });

  it("counted for loop", () => {
    expect(
      shape("<% for (let i = 0; i < rows.length; i++) { %>x<% } %>"),
    ).toEqual([{ loop: "rows", item: UNNAMED_ITEM, index: "i", body: [1] }]);
  });

  it("loops inside ifs inside loops", () => {
    expect(
      shape(
        "<% for (const g of groups) { %><% if (g.on) { %><% g.items.forEach(i => { %>x<% }) %><% } %><% } %>",
      ),
    ).toEqual([
      {
        loop: "groups",
        item: "g",
        body: [
          { if: "g.on", then: [{ loop: "g.items", item: "i", body: [3] }] },
        ],
      },
    ]);
  });
});

describe("buildBlocks: plain code and errors", () => {
  it("keeps scriptlets without HTML as code", () => {
    expect(shape("<% const total = items.length %>n=<%= total %>")).toEqual([
      { code: "const total = items.length" },
      1,
      2,
    ]);
  });

  it("a loop with no HTML inside is just code", () => {
    expect(shape("<% let s = 0; xs.forEach(x => { s += x }) %>")).toEqual([
      { code: "let s = 0;" },
      { code: "xs.forEach(x => { s += x })" },
    ]);
  });

  it("rejects a while loop that wraps HTML", () => {
    const r = blocks("<% while (more()) { %>x<% } %>");
    expect(r.ok ? "" : r.error.code).toBe("UNSUPPORTED_BLOCK");
    expect(r.ok ? "" : r.error.message).toContain("while");
  });

  it("rejects template functions (macros)", () => {
    const r = blocks("<% function row(u) { %><tr></tr><% } %>");
    expect(r.ok ? "" : r.error.message).toContain("function");
  });

  it("maps JS syntax errors back to the template line", () => {
    const r = blocks("line 1\nline 2\n<% if (a { %>x<% } %>");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("JS_SYNTAX_ERROR");
      expect(r.error.loc?.line).toBe(3);
    }
  });

  it("reports a missing closing brace", () => {
    const r = blocks("<% if (a) { %>x");
    expect(r.ok ? "" : r.error.code).toBe("JS_SYNTAX_ERROR");
  });
});
