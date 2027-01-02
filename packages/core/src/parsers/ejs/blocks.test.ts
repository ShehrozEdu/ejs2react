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

  it("for…of over xs.entries(): a loop over xs with an index", () => {
    expect(
      shape("<% for (const [i, r] of post.reviews.entries()) { %>x<% } %>"),
    ).toEqual([{ loop: "post.reviews", item: "r", index: "i", body: [1] }]);
    // no index name: just the item
    expect(shape("<% for (const [, r] of rs.entries()) { %>x<% } %>")).toEqual([
      { loop: "rs", item: "r", body: [1] },
    ]);
  });

  it("switch: an if / else if chain (cases with break, default last)", () => {
    expect(
      shape(
        "<% switch (o.status) { case 'a': %>A<% break; case 'b': case 'c': %>B<% break; default: %>Z<% } %>",
      ),
    ).toEqual([
      {
        if: "o.status === 'a'",
        then: [1],
        else: [
          { if: "o.status === 'b' || o.status === 'c'", then: [3], else: [5] },
        ],
      },
    ]);
    // no default: nothing renders when no case matches
    expect(
      shape("<% switch (n) { case 1: %>one<% break; case 2: %>two<% } %>"),
    ).toEqual([
      { if: "n === 1", then: [1], else: [{ if: "n === 2", then: [3] }] },
    ]);
  });

  it("a switch stays refused when it isn't a plain chain", () => {
    for (const source of [
      // falls through from a to b
      "<% switch (s) { case 'a': %>A<% case 'b': %>B<% break; } %>",
      // default before the last case
      "<% switch (s) { default: %>Z<% break; case 'a': %>A<% break; } %>",
      // a call in the value: it would run once per case
      "<% switch (next()) { case 'a': %>A<% break; } %>",
      // a break inside an if: not the case's end
      "<% switch (s) { case 'a': if (x) { break; } %>A<% break; } %>",
    ]) {
      const r = blocks(source);
      expect(r.ok ? "converted" : r.error.code, source).toBe(
        "UNSUPPORTED_BLOCK",
      );
    }
  });

  it("a range with literal bounds becomes a list of its numbers", () => {
    expect(shape("<% for (let i = 1; i <= 5; i++) { %>x<% } %>")).toEqual([
      { loop: "[1, 2, 3, 4, 5]", item: "i", body: [1] },
    ]);
    expect(shape("<% for (let i = 0; i < 3; i += 1) { %>x<% } %>")).toEqual([
      { loop: "[0, 1, 2]", item: "i", body: [1] },
    ]);
    expect(shape("<% for (let i = 3; i < 3; ++i) { %>x<% } %>")).toEqual([
      { loop: "[]", item: "i", body: [1] },
    ]);
  });

  it("a range up to a value: Array.from, counting like the for loop", () => {
    // <= counts floor(end - start) + 1; Array.from's length floors for us
    expect(
      shape("<% for (let p = 1; p <= totalPages; p++) { %>x<% } %>"),
    ).toEqual([
      {
        loop: "Array.from({ length: totalPages - 1 + 1 }, (_, n) => 1 + n)",
        item: "p",
        body: [1],
      },
    ]);
    // < counts ceil(end - start)
    expect(
      shape("<% for (let i = start; i < data.count; i++) { %>x<% } %>"),
    ).toEqual([
      {
        loop: "Array.from({ length: Math.ceil(data.count - start) }, (_, n) => start + n)",
        item: "i",
        body: [1],
      },
    ]);
  });

  it("ranges stay refused when the loop isn't a plain count", () => {
    for (const source of [
      "<% for (let i = 0; i <= next(); i++) { %>x<% } %>", // a call in the bound
      "<% for (let i = 0; i < 9; i += step) { %>x<% } %>", // a step that could be 0
      "<% for (let i = 0; i < 9; i++) { %><% i++ %>x<% } %>", // the body moves i
    ]) {
      const r = blocks(source);
      expect(r.ok ? "converted" : r.error.code, source).toBe(
        "UNSUPPORTED_BLOCK",
      );
    }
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

  it("a template function (macro): each call is what it writes", () => {
    expect(
      shape(
        "<% function row(u) { %><tr></tr><% } %><% row(me); users.forEach(u => row(u)) %>",
      ),
    ).toEqual([
      { loop: "[{ u: me }]", item: "{ u }", body: [1] },
      {
        loop: "users",
        item: "u",
        body: [{ loop: "[{ u }]", item: "{ u }", body: [1] }],
      },
    ]);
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

describe("buildBlocks: leaving a loop round early", () => {
  it("if (x) continue; → the rest runs only when not x", () => {
    expect(
      shape("<% for (const u of us) { if (u.off) continue; %>hi<% } %>"),
    ).toEqual([
      {
        loop: "us",
        item: "u",
        body: [{ if: "u.off", then: [], else: [1] }],
      },
    ]);
  });

  it("return in a forEach callback is the same; code around it stays in place", () => {
    expect(
      shape(
        "<% us.forEach(u => { const a = u.a; if (!a) { %>none<% return; } const b = 1; %>hi<% }) %>",
      ),
    ).toEqual([
      {
        loop: "us",
        item: "u",
        body: [
          { code: "const a = u.a;" },
          { if: "!a", then: [1], else: [{ code: "const b = 1;" }, 3] },
        ],
      },
    ]);
  });

  it("else, and an else that leaves", () => {
    expect(
      shape(
        "<% for (const u of us) { if (u.a) { continue; } else { %>b<% } %>c<% } %>",
      ),
    ).toEqual([
      { loop: "us", item: "u", body: [{ if: "u.a", then: [], else: [1, 3] }] },
    ]);
    expect(
      shape(
        "<% for (const u of us) { if (u.a) { %>b<% } else continue; %>c<% } %>",
      ),
    ).toEqual([
      { loop: "us", item: "u", body: [{ if: "u.a", then: [1, 3], else: [] }] },
    ]);
  });

  it("a continue or return of an inner plain loop or function is left alone", () => {
    const code =
      "for (const x of u.xs) { if (!x) continue; n++; }\nconst f = () => { return 1; };";
    expect(shape(`<% for (const u of us) { ${code} %>hi<% } %>`)).toEqual([
      {
        loop: "us",
        item: "u",
        body: [
          { code: "for (const x of u.xs) { if (!x) continue; n++; }" },
          { code: "const f = () => { return 1; };" },
          1,
        ],
      },
    ]);
  });

  it("nested deeper with nothing after it: the same", () => {
    expect(
      shape(
        "<% for (const u of us) { if (a) { %>x<% if (c) continue; %>y<% } } %>",
      ),
    ).toEqual([
      {
        loop: "us",
        item: "u",
        body: [{ if: "a", then: [1, { if: "c", then: [], else: [3] }] }],
      },
    ]);
  });

  it("break, and a jump nested deeper, are refused with a reason", () => {
    for (const jump of [
      "if (a) { if (b) break; }",
      "if (f(u)) break;",
      "if (a) { if (b) continue; n++; }",
      "if (a) { b(); if (c) { continue; } d(); }",
      "if (a) { %>x<% if (c) continue; %>y<% }",
    ]) {
      const r = blocks(`<% for (const u of us) { ${jump} %>hi<% } %>`);
      expect(r.ok ? "" : r.error.code).toBe("UNSUPPORTED_BLOCK");
      expect(r.ok ? "" : r.error.message).toMatch(/break|continue/);
    }
  });
});
