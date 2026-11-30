import { describe, expect, it } from "vitest";
import { convertTemplate } from "../../convert";
import { formatDiff } from "../../verify/diff";
import { parseHandlebars, partialNames } from "./parse";

/** Convert and verify a set of .hbs files; returns the page's code. */
async function proven(files: Record<string, string>, entry = "views/page.hbs") {
  const r = await convertTemplate({ entry, load: (p) => files[p] });
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  const problems = (r.value.report?.results ?? []).flatMap((d) =>
    d.status === "different"
      ? d.diffs.map((x) => `${d.name}: ${formatDiff(x)}`)
      : d.status === "react-failed"
        ? [`${d.name}: ${d.issue.message}`]
        : [],
  );
  expect(problems).toEqual([]);
  expect(r.value.report?.verified).toBe(true);
  return {
    code: r.value.files.map((f) => f.component.code).join("\n"),
    result: r.value,
  };
}

describe("Handlebars → IR → React, proven against the real engine", () => {
  it("mustaches, raw output, comments, attributes", async () => {
    const { code } = await proven({
      "views/page.hbs": `<!DOCTYPE html>
<html>
<head><title>{{title}}</title></head>
<body class="{{theme}} page">
  {{! a comment }}
  {{!-- a long comment with }} inside --}}
  <h1 id="t">{{title}}</h1>
  <div class="intro">{{{intro}}}</div>
  <a href="/users/{{user.id}}">{{user.name}}</a>
  <p>\\{{not a mustache}}</p>
</body>
</html>
`,
    });
    expect(code).toContain("{title}");
    expect(code).toContain("dangerouslySetInnerHTML");
    expect(code).toContain("user.name");
  });

  it("if / else if / else / unless, and an empty list is false", async () => {
    const { code } = await proven({
      "views/page.hbs": `<main>
{{#if items}}
  <ul>
    {{#each items}}
    <li>{{this}}</li>
    {{/each}}
  </ul>
{{else if draft}}
  <p>Draft</p>
{{else}}
  <p>Nothing yet</p>
{{/if}}
{{#unless signedIn}}<a href="/login">Sign in</a>{{/unless}}
{{^items}}<p>(empty)</p>{{/items}}
</main>`,
    });
    expect(code).toContain("Array.isArray(items)");
  });

  it("each: the item is the context; @index, @first, @last, ../ and @root", async () => {
    const { code } = await proven({
      "views/page.hbs": `<h1>{{shop}}</h1>
<ol>
  {{#each orders}}
  <li class="{{#if paid}}paid{{else}}due{{/if}}{{#if @first}} first{{/if}}">
    #{{@index}} {{id}} for {{customer.name}} at {{../shop}} / {{@root.shop}}
    {{#each lines}}<span>{{sku}} × {{qty}} ({{../id}})</span>{{/each}}
    {{#if @last}}<em>last</em>{{/if}}
  </li>
  {{else}}
  <li>No orders</li>
  {{/each}}
</ol>`,
    });
    expect(code).toMatch(/orders\.map\(\(order, index\)/);
    expect(code).toContain("order.customer.name");
  });

  it("block params and with", async () => {
    await proven({
      "views/page.hbs": `{{#each people as |person i|}}<p>{{i}}: {{person.name}}</p>{{/each}}
{{#with author}}<address>{{name}} &lt;{{email}}&gt;</address>{{else}}<p>anonymous</p>{{/with}}`,
    });
  });

  it("partials: a component each, with the right context", async () => {
    const { result } = await proven({
      "views/page.hbs": `<body>{{> header title="Shop" }}
{{#each products}}{{> card}}{{/each}}
{{> partials/footer year=year}}</body>`,
      "views/partials/header.hbs": `<header><h1>{{title}}</h1><span>{{user.name}}</span></header>`,
      "views/card.hbs": `<article><h2>{{name}}</h2><b>{{price}}</b></article>`,
      "views/partials/footer.hbs": `<footer>© {{year}}</footer>`,
    });
    expect(result.files.map((f) => f.template)).toEqual([
      "views/page.hbs",
      "views/partials/header.hbs",
      "views/card.hbs",
      "views/partials/footer.hbs",
    ]);
  });

  it("helpers the app registers become functions it passes in", async () => {
    const { code } = await proven({
      "views/page.hbs": `<p>{{shout name}} {{#if (isAdmin role)}}<b>admin</b>{{/if}}</p>`,
    });
    expect(code).toContain("shout(name)");
    expect(code).toContain("isAdmin(role)");
  });

  it("~ trims whitespace, standalone blocks leave no blank lines", async () => {
    await proven({
      "views/page.hbs": `<pre>
  {{~#if a~}}
    x
  {{~/if~}}
</pre>
<pre>
{{#if b}}
line
{{/if}}
</pre>`,
    });
  });
});

describe("layouts: the page goes where the layout says {{{body}}}", () => {
  const files: Record<string, string> = {
    "views/layout.hbs": `<!DOCTYPE html>
<html><head><title>{{title}} · Shop</title></head>
<body>{{> nav}}<main>{{{body}}}</main><footer>{{year}}</footer></body></html>`,
    "views/partials/nav.hbs": `<nav><a href="/">Home</a> {{#if user}}{{user.name}}{{/if}}</nav>`,
    "views/home.hbs": `<h1>{{title}}</h1>{{#each items}}<p>{{this}}</p>{{/each}}`,
  };

  it("one component for page + layout, proven against hbs' page-then-layout render", async () => {
    const r = await convertTemplate({
      entry: "views/home.hbs",
      layout: "views/layout.hbs",
      load: (p) => files[p],
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified).toBe(true);
    // the layout's data is the page's data
    expect(Object.keys(r.value.props).sort()).toEqual([
      "items",
      "title",
      "user",
      "year",
    ]);
    // the layout is spliced in, not a component; its partial is one
    expect(r.value.files.map((f) => f.template)).toEqual([
      "views/home.hbs",
      "views/partials/nav.hbs",
    ]);
    expect(r.value.files[0]?.component.code).toContain("<main>");
  });

  it("a layout without {{{body}}} is reported", async () => {
    const r = await convertTemplate({
      entry: "views/home.hbs",
      layout: "views/bad.hbs",
      load: (p) => ({ ...files, "views/bad.hbs": "<div>no body</div>" })[p],
    });
    expect(r.ok ? "ok" : r.error.message).toContain("has no {{{body}}}");
  });

  it("a partial the layout includes isn't wrapped in it (it would render itself forever)", async () => {
    const r = await convertTemplate({
      entry: "views/partials/nav.hbs",
      layout: "views/layout.hbs",
      load: (p) => files[p],
      verify: false,
    });
    expect(r.ok ? "ok" : r.error.message).toContain("includes the page itself");
  });
});

describe("what isn't converted is reported, never guessed", () => {
  it("unknown block helpers, @key, unclosed blocks", () => {
    const codes = [
      "{{#myHelper x}}a{{/myHelper}}",
      "{{#each obj}}{{@key}}{{/each}}",
      "{{#if a}}open",
      "{{/if}}",
    ].map((s) => {
      const r = parseHandlebars(s);
      return r.ok ? "ok" : r.error.code;
    });
    expect(codes).toEqual([
      "UNSUPPORTED_BLOCK",
      "UNSUPPORTED_EJS_POSITION",
      "UNBALANCED_HTML",
      "UNBALANCED_HTML",
    ]);
  });

  it("partialNames finds the partials a template uses", () => {
    expect(partialNames(`{{> a}} {{~> "b c" x=1}} {{> partials/d}}`)).toEqual([
      "a",
      "b c",
      "partials/d",
    ]);
  });
});
