import { describe, expect, it } from "vitest";
import { debugPrint } from "../ir/debug";
import type { Node } from "../ir/types";
import { parseTemplate } from "./parse";

function parsed(source: string): Node[] {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const print = (source: string): string => debugPrint(parsed(source));

function errorOf(source: string): string {
  const r = parseTemplate(source);
  return r.ok ? "no error" : r.error.code;
}

describe("parseTemplate: HTML", () => {
  it("builds nested elements, text and attributes", () => {
    expect(
      print("<div id=\"a\" class='b' data-x=c hidden><p>Hi</p></div>"),
    ).toBe('<div id="a" class="b" data-x="c" hidden><p>Hi</p></div>');
  });

  it("knows void elements and self-closing SVG", () => {
    expect(print('<br><img src="a.png"><svg><path d="M0"/></svg>')).toBe(
      '<br></br><img src="a.png"></img><svg><path d="M0"></path></svg>',
    );
  });

  it("keeps SVG camelCase tags, lowercases HTML tags", () => {
    expect(
      print("<DIV><svg><linearGradient></linearGradient></svg></DIV>"),
    ).toBe("<div><svg><linearGradient></linearGradient></svg></div>");
  });

  it("closes optional end tags", () => {
    expect(print("<ul><li>a<li>b</ul>")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(print("<p>one<div>x</div>")).toBe("<p>one</p><div>x</div>");
  });

  it("drops comments and the doctype", () => {
    expect(print("<!DOCTYPE html><!-- note --><b>x</b>")).toBe("<b>x</b>");
  });

  it("keeps script and style content as text", () => {
    expect(print("<script>if (a < b) { x() }</script>")).toBe(
      "<script>if (a < b) { x() }</script>",
    );
  });

  it("allows an empty attribute value", () => {
    const [el] = parsed('<input value="">');
    expect(el?.kind === "element" ? el.attrs[0]?.value : "?").toEqual([]);
  });
});

describe("parseTemplate: EJS inside HTML", () => {
  it("puts output tags in text", () => {
    expect(print("<h1>Hi <%= name %>!</h1>")).toBe("<h1>Hi {= name}!</h1>");
  });

  it("puts output tags inside attribute values", () => {
    expect(print('<a class="btn <%= size %>" href=<%- url %>>x</a>')).toBe(
      '<a class="btn {= size}" href="{- url}">x</a>',
    );
  });

  it("puts loops and ifs inside elements", () => {
    expect(
      print(
        '<ul><% users.forEach(function (u) { %><li class="<%= u.on ? "on" : "" %>"><%= u.name %></li><% }) %></ul>',
      ),
    ).toBe(
      '<ul>{for u of users}<li class="{= u.on ? "on" : ""}">{= u.name}</li>{/for}</ul>',
    );
  });

  it("handles else-if chains with elements", () => {
    expect(
      print(
        "<% if (a) { %><b>A</b><% } else if (b) { %><i>B</i><% } else { %>C<% } %>",
      ),
    ).toBe("{if a}<b>A</b>{else}{if b}<i>B</i>{else}C{/if}{/if}");
  });

  it("output inside <script>", () => {
    expect(print("<script>var d = <%- JSON.stringify(data) %>;</script>")).toBe(
      "<script>var d = {- JSON.stringify(data)};</script>",
    );
  });

  it("a ternary that writes a whole attribute becomes a conditional attribute", () => {
    expect(
      print('<option value="1" <%= sel ? "selected" : "" %>>x</option>'),
    ).toBe('<option value="1" selected?{sel}>x</option>');
    expect(print("<input <%= off ? '' : 'disabled' %>>")).toBe(
      "<input disabled?{!(off)}></input>",
    );
  });

  it("an if inside a tag becomes conditional attributes", () => {
    expect(
      print(
        '<input type="checkbox" <% if (done) { %>checked<% } else { %>title="todo"<% } %>>',
      ),
    ).toBe(
      '<input type="checkbox" checked?{done} title="todo"?{!(done)}></input>',
    );
  });

  it("else-if chains inside a tag", () => {
    expect(
      print("<b <% if (a) { %>hidden<% } else if (b) { %>inert<% } %>>x</b>"),
    ).toBe("<b hidden?{a} inert?{!(a) && (b)}>x</b>");
  });

  it("an if inside an attribute value becomes a ternary", () => {
    expect(
      print(
        '<li class="item <% if (on) { %>on<% } else { %>off<% } %>">x</li>',
      ),
    ).toBe('<li class="item {= on ? "on" : "off"}">x</li>');
  });

  it("drops EJS inside HTML comments", () => {
    expect(print("<!-- <%= secret %> -->ok")).toBe("ok");
  });
});

describe("parseTemplate: includes", () => {
  it("recognizes include() calls", () => {
    expect(
      print(
        "<%- include('partials/header', { title: 'Home' }) %><main></main>",
      ),
    ).toBe("{include partials/header { title: 'Home' }}<main></main>");
  });

  it("rewrites the legacy <% include x %> form", () => {
    expect(print("<% include partials/footer %>")).toBe(
      "{include partials/footer}",
    );
  });
});

describe("parseTemplate: errors", () => {
  it("element opened in one branch, closed outside it", () => {
    expect(errorOf("<% if (a) { %><div><% } %></div>")).toBe("UNBALANCED_HTML");
  });

  it("closing tag without an opening one", () => {
    expect(errorOf("</div>")).toBe("UNBALANCED_HTML");
  });

  it("an element that is never closed", () => {
    const r = parseTemplate("<main>\n<section>");
    expect(r.ok ? "" : r.error.message).toContain("<section> (line 2)");
  });

  it("mis-nested tags", () => {
    expect(errorOf("<b><i>x</b></i>")).toBe("UNBALANCED_HTML");
  });

  it("EJS that writes something other than a fixed attribute", () => {
    expect(errorOf("<option <%= attrs %>>x</option>")).toBe(
      "UNSUPPORTED_EJS_POSITION",
    );
    expect(errorOf("<<%= tag %>>x")).toBe("UNSUPPORTED_EJS_POSITION");
  });

  it.each([
    ["the end of the tag", "<a <% if (on) { %>><b<% } %>>x</a>"],
    ["part of a name", '<a <% if (on) { %>data-<% } %>x="1">x</a>'],
    ["part of a value", "<a <% if (on) { %>id=a<% } %>b>x</a>"],
    [
      "a quote that ends the value",
      '<a id="a<% if (on) { %>" title="<% } %>">x</a>',
    ],
    [
      "a loop",
      "<a <% if (on) { %><% xs.forEach(x => { %>a<% }) %><% } %>>x</a>",
    ],
    [
      "a space in a value without quotes",
      "<a id=<% if (on) { %>a b<% } %>>x</a>",
    ],
  ])("an if inside a tag with %s in it", (_, source) => {
    expect(errorOf(source)).toBe("UNSUPPORTED_EJS_POSITION");
  });

  it("a loop inside a tag", () => {
    expect(errorOf("<div <% for (const a of xs) { %>x<% } %>>y</div>")).toBe(
      "UNSUPPORTED_EJS_POSITION",
    );
  });

  it("layout partials that open <html> and <body> are fine (optional end tags)", () => {
    expect(print("<html><head><title>T</title></head><body><h1>x</h1>")).toBe(
      "<html><head><title>T</title></head><body><h1>x</h1></body></html>",
    );
  });
});
