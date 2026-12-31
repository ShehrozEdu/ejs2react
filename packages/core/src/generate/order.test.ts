import { describe, expect, it } from "vitest";
import { convertTemplate } from "../convert";

async function convert(source: string) {
  const r = await convertTemplate({
    entry: "page.ejs",
    load: (p) => (p === "page.ejs" ? source : undefined),
  });
  if (!r.ok) throw new Error(r.error.message);
  return {
    code: r.value.files[0]?.component.code ?? "",
    verified: r.value.report?.verified,
    results: r.value.report?.results,
  };
}

describe("code that changes a value the page has already shown", () => {
  it("runs after that, like in EJS (a file browser's path)", async () => {
    const { code, verified } = await convert(
      `<h1><% let at = ''; path.split('/').forEach((part, i) => { at += part; if (i < 2) { %><a href="?path=<%= at %>"><%= part %></a>/<% at += '/'; } else { %><%= part %><% } }) %></h1>`,
    );
    expect(code).toContain('{void (at += "/")}');
    expect(verified).toBe(true);
  });

  it("a counter around an element", async () => {
    const { verified } = await convert(
      `<% let n = 1 %><ul><li><%= n %></li><li><% n++ %><b><%= n %></b></li></ul>`,
    );
    expect(verified).toBe(true);
  });

  it("nothing shown yet: it stays above, as plain code", async () => {
    const { code, verified } = await convert(
      `<% let n = 1; n += 2 %><p><%= n %></p>`,
    );
    expect(code).not.toContain("void");
    expect(verified).toBe(true);
  });
});

describe("a page that gives its data another value", () => {
  it("title = title || 'Home': a let, not a const", async () => {
    const { code, verified } = await convert(
      `<% title = title || 'Home' %><h1><%= title %></h1><p><%= text %></p>`,
    );
    expect(code).toContain("let { title } = props;");
    expect(code).toContain("const { text } = props;");
    expect(verified).toBe(true);
  });
});

describe("the space next to an if that may show nothing", () => {
  it("is still there between two inline elements (Skyport's login)", async () => {
    const message = (word: string) =>
      `<% if (msg === '${word}') { %>\n<div></div>\n<span>${word}</span>\n<% } %>\n`;
    const { verified, results } = await convert(
      `<form><% if (err) { %>\n<span>x</span>\n<% } %>\n${message("a")}${message("b")}<a href="#">y</a>\n</form>`,
    );
    expect(results?.filter((r) => r.status !== "equal")).toEqual([]);
    expect(verified).toBe(true);
  });
});
