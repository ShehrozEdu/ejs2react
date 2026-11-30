import ejs from "ejs";
import { describe, expect, it } from "vitest";
import { tokenizeEjs, type EjsToken } from "./tokenize";

function tokens(source: string): EjsToken[] {
  const r = tokenizeEjs(source);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

/** Compact view for assertions: ["text:hi", "out=:x", "js: if (a) {"] */
function shapes(source: string): string[] {
  return tokens(source).map((t) => {
    switch (t.kind) {
      case "text":
        return `text:${t.value}`;
      case "output":
        return `${t.escaped ? "out=" : "out-"}:${t.code}`;
      case "scriptlet":
        return `js:${t.code}`;
      default: {
        const never: never = t;
        return never;
      }
    }
  });
}

/**
 * Run our tokens as a template (with no HTML escaping), so we can compare the
 * printed text with what real EJS prints for the same source.
 */
function runTokens(source: string, data: Record<string, unknown>): string {
  let js = "let __out = '';\n";
  for (const t of tokens(source)) {
    if (t.kind === "text") js += `__out += ${JSON.stringify(t.value)};\n`;
    else if (t.kind === "output") js += `__out += String(${t.code});\n`;
    else js += `${t.code}\n`;
  }
  js += "return __out;";
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- test-only interpreter for our own tokens
  const fn = new Function(...Object.keys(data), js) as (
    ...args: unknown[]
  ) => string;
  return fn(...Object.values(data));
}

describe("tokenizeEjs", () => {
  it("splits text, output and scriptlet tags", () => {
    expect(shapes("a<%= x %>b<%- y %><% if (z) { %>c<% } %>")).toEqual([
      "text:a",
      "out=: x ",
      "text:b",
      "out-: y ",
      "js: if (z) { ",
      "text:c",
      "js: } ",
    ]);
  });

  it("records line and column", () => {
    const [, out] = tokens("line1\n  <%= name %>");
    expect(out?.loc).toMatchObject({ line: 2, column: 3, start: 8 });
  });

  it("drops comments without splitting the text", () => {
    expect(shapes("a<%# note %>b")).toEqual(["text:ab"]);
  });

  it("turns <%% into a literal <%", () => {
    expect(shapes("<%% x %>")).toEqual(["text:<% x %>"]);
  });

  it("strips one trailing semicolon from output code", () => {
    expect(shapes("<%= x; %>")).toEqual(["out=: x "]);
  });

  it("reports an unclosed tag with its location", () => {
    const r = tokenizeEjs("ok\n<% if (a) {");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("UNCLOSED_TAG");
      expect(r.error.loc).toMatchObject({ line: 2, column: 1 });
    }
  });

  it("reports a tag that opens inside another tag", () => {
    const r = tokenizeEjs('<% x = "<%" %>');
    expect(r.ok ? "" : r.error.code).toBe("UNCLOSED_TAG");
  });

  it("-%> removes the following line break", () => {
    expect(shapes("<% a() -%>\nnext")).toEqual(["js: a() ", "text:next"]);
  });

  it("<%_ and _%> remove spaces and tabs around the tag", () => {
    expect(shapes("x\n  <%_ a() _%>  \ny")).toEqual([
      "text:x\n",
      "js: a() ",
      "text:y",
    ]);
  });
});

describe("tokenizeEjs matches real EJS output", () => {
  const cases: [string, string][] = [
    ["plain", "Hello\nworld"],
    ["output", "Hi <%= name %>!"],
    ["if", "<% if (n > 1) { %>many<% } else { %>one<% } %>"],
    [
      "loop + trim",
      "<ul>\n<% for (const i of items) { -%>\n  <li><%= i %></li>\n<% } -%>\n</ul>",
    ],
    ["slurp", "<div>\n    <%_ if (true) { _%>\n  yes\n    <%_ } _%>\n</div>"],
    ["literal open", "<%% raw %> and <%%= x %>"],
    ["literal close", "a %%> b"],
    ["comment trim", "a\n<%# c -%>\nb"],
    ["stray close", "a %> b -%>\nc"],
    ["crlf trim", "<% if (true) { -%>\r\nx\r\n<% } -%>\r\n"],
    ["semicolon", "<%= name; %>"],
  ];
  const data = { name: "Ann", n: 2, items: ["a", "b"] };

  for (const [label, source] of cases) {
    it(label, () => {
      const expected = ejs.render(source, data, { escape: String });
      expect(runTokens(source, data)).toBe(expected);
    });
  }
});
