import { describe, expect, it } from "vitest";
import { convertTemplate } from "../convert";
import { spacingOf, spacingRules } from "./css";

const of = (css: string, tag: string, attrs: Record<string, string> = {}) =>
  spacingOf(spacingRules([css]), tag, (name) => attrs[name] ?? "");

describe("what a stylesheet says about spaces", () => {
  it.each([
    [
      ".row-form { display: inline; }",
      "form",
      { class: "x row-form" },
      "inline",
    ],
    [".a, .card{display:inline-block}", "div", { class: "card" }, "box"],
    [
      "@media (min-width: 1px) { ul.nav > li.item { color: red; display: inline-flex !important } }",
      "li",
      { class: "item" },
      "box",
    ],
    ["#main:hover{display:inline}", "div", { id: "main" }, "inline"],
    [".sm\\:in{display:inline}", "div", { class: "sm:in" }, "inline"],
    ["form{display:inline}", "form", {}, "inline"],
  ])("%s", (css, tag, attrs, display) => {
    expect(of(css, tag, attrs).display).toBe(display);
  });

  it.each([
    [".a{display:block}", { class: "a" }],
    [".a::before{display:inline-block}", { class: "a" }],
    ["/* .a{display:inline} */", { class: "a" }],
    [".a.b{display:inline}", { class: "a" }],
    ["section.a{display:inline}", { class: "a" }],
  ])("not %s", (css, attrs) => {
    expect(of(css, "div", attrs)).toEqual({});
  });

  it("white-space that shows, in the CSS, a style or a class", () => {
    expect(of(".m{white-space:pre-wrap}", "div", { class: "m" }).pre).toBe(
      true,
    );
    expect(of("", "div", { style: "white-space: pre" }).pre).toBe(true);
    expect(of("", "div", { class: "md:whitespace-pre-line" }).pre).toBe(true);
    expect(of(".m{white-space:nowrap}", "div", { class: "m" })).toEqual({});
  });

  it("a rule for a class no template has is left out", () => {
    const rules = spacingRules(
      [".list-inline > li{display:inline-block}"],
      () => false,
    );
    expect(rules.size).toBe(0);
  });
});

async function convert(source: string, styles: string[]) {
  const r = await convertTemplate({
    entry: "a.ejs",
    load: (p) => (p === "a.ejs" ? source : undefined),
    styles,
  });
  if (!r.ok) throw new Error(r.error.message);
  return {
    verified: r.value.report?.verified,
    code: r.value.files[0]?.component.code ?? "",
  };
}

describe("the page", () => {
  const source = `<td><a href="/e">Edit</a>\n  <form class="row-form"><button>Hide</button></form></td>`;

  it("keeps the space before a form that's in the line (NutriKenya)", async () => {
    const inline = await convert(source, [".row-form{display:inline}"]);
    expect(inline.verified).toBe(true);
    expect(inline.code).toContain('{" "}');
    const block = await convert(source, [".row-form{margin:0}"]);
    expect(block.code).not.toContain('{" "}');
  });

  it("and the one between cards that stand in a row, also from its <style>", async () => {
    const { verified, code } = await convert(
      `<style>.card{display:inline-block}</style><% xs.forEach((x) => { %>\n<div class="card">\n  <%= x %>\n</div>\n<% }) %>`,
      [],
    );
    expect(verified).toBe(true);
    expect(code).toContain('{" "}');
  });

  it("a class it has only sometimes counts", async () => {
    const { verified, code } = await convert(
      `<ul><li class="<% if (on) { %>\r\n  row wide\r\n<% } else { %>block<% } %>"><a href="/a">a</a></li>\n<li class="<%= b ? 'row' : 'block' %>">b</li></ul>`,
      [".row{display:inline-block}"],
    );
    expect(verified).toBe(true);
    expect(code).toContain('{" "}');
    expect(code).toContain('" row wide "');
  });

  it("keeps every space and line break where they show", async () => {
    const { verified, code } = await convert(
      `<div class="msg">\n  <b><%= a %></b>\n  end</div><p>\n  x\n</p>`,
      [".msg { white-space: pre-wrap }"],
    );
    expect(verified).toBe(true);
    expect(code).toContain("\\n  end");
  });
});
