// What a second round of eight unseen apps showed (ADR-076).

import { describe, expect, it } from "vitest";
import { convertTemplate } from "./convert";

async function convert(
  files: Record<string, string>,
  datasets?: { name: string; data: Record<string, unknown> }[],
  given?: readonly string[],
) {
  const r = await convertTemplate({
    entry: "a.ejs",
    load: (p) => files[p],
    list: (dir) => Object.keys(files).filter((p) => p.startsWith(dir)),
    ...(datasets ? { datasets } : {}),
    given: (name) => (name === "body" ? given : undefined),
  });
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.message}`);
  const code = r.value.files.map((f) => f.component.code).join("\n");
  return { ...r.value, code };
}

/** Converted, and proven the same in a browser's own reading of the HTML. */
async function proven(
  source: string,
  datasets?: { name: string; data: Record<string, unknown> }[],
) {
  const out = await convert({ "a.ejs": source }, datasets);
  expect(out.report?.verified, JSON.stringify(out.report?.results)).toBe(true);
  return out;
}

const messages = (out: { warnings: { message: string }[] }) =>
  out.warnings.map((w) => w.message).join("\n");

describe("a </form> in the wrong place, as browsers read it", () => {
  it("one without a <form> is ignored", async () => {
    const out = await proven("<div><p>x</p></form></div><i>y</i>");
    expect(messages(out)).toContain("closes nothing");
  });

  it("one that comes too early: what's open stays in the form", async () => {
    const out = await proven(
      `<section><form action="/a"><h1>t</h1><div><div><input name="q"></form><b>in</b></div><i>in too</i></div><u>out</u></section>`,
    );
    expect(out.code).toMatch(/<b>in<\/b>[\s\S]*<\/form>[\s\S]*<u>out/);
  });

  it("with list items and paragraphs still open", async () => {
    await proven(
      `<div><form><ul><li>a<li>b</form>c</ul>d</div><div><form><div><p>x</form>y</div></div>`,
    );
  });

  it("a <button>, <span> or <form> that's never closed ends with the <div>", async () => {
    await proven(
      `<div><form><button>Go</></form></div><div><span>x</div><div><form><input></div><p>after</p>`,
    );
  });

  it("in a table cell it's another matter: still refused", async () => {
    await expect(
      convert({
        "a.ejs":
          "<form><table><tr><td><div>x</form></div></td></tr></table></form>",
      }),
    ).rejects.toThrow("UNBALANCED_HTML");
  });
});

it("<a> typed for </a>: the link ends there, and the report says so", async () => {
  const page = (rest: string) =>
    `<div><ul><li><a href="/">Home<a></li><% if (on) { %><li><a href="/b">B</a></li><% } %></ul></div>${rest}`;
  const out = await proven(page(""));
  expect(out.code).toContain('<a href="/">Home</a>');
  expect(messages(out)).toContain("`<a>` where `</a>` was most likely meant");
  // a browser puts what comes after it in an (empty) link: not the same page
  await expect(proven(page("<p>after</p>"))).rejects.toThrow();
});

it("an if inside another one opens the table that's closed after it", async () => {
  const out = await proven(
    `<% if (tab === "a") { %><div><% if (keys.length > 0) { %><table class="t"><tbody><% for (const k of keys) { %><tr><td><%= k.name %></td></tr><% } %><% } else { %><p>none</p><% } %></tbody></table></div><% } else { %><b>other</b><% } %>`,
  );
  expect(messages(out)).toContain("The page has two shapes");
});

it("an else-if chain where each part leaves its own element open", async () => {
  await proven(
    `<main><% if (t === "a") { %><div class="a"><div><p>1</p></div><% } else if (t === "b") { %><section><p>2</p><% } else { %><ul><li>3</li></ul><% } %></main>`,
  );
});

describe("attributes React does something else with", () => {
  it("javascript: links stay, with a ref", async () => {
    const out = await proven(
      `<a href="javascript:void(0)" class="x">a</a><a href=" JavaScript:go('<%= id %>')">b</a>`,
    );
    expect(out.code).toContain(
      `"href": "javascript:void(0)"`.replace(/"href"/, "href"),
    );
    expect(messages(out)).toContain("React refuses such a link");
  });

  it("one from the data isn't let through", async () => {
    const out = await convert({ "a.ejs": `<a href="<%= url %>">a</a>` }, [
      { name: "full", data: { url: "javascript:alert(1)" } },
    ]);
    expect(out.report?.verified).toBe(false);
  });

  it("value on a <select> does nothing in HTML, so it chooses nothing", async () => {
    const out = await proven(
      `<select name="g" value="<%= g %>"><option>Male</option><option>Female</option></select>`,
      [{ name: "full", data: { g: "Female" } }],
    );
    expect(out.code).not.toContain("defaultValue");
    expect(out.code).toContain("value: String(");
  });

  it("no quotes around a value: tested without spaces, and it says so", async () => {
    const out = await proven(
      `<p><%= name %></p><input type="hidden" name="id" value=<%= row.id %>>`,
    );
    expect(messages(out)).toContain("has no quotes around it");
  });
});

it("an argument the partial doesn't use isn't a prop", async () => {
  const out = await convert({
    "a.ejs": "<%- include('b', { page: 'x', current: 'x' }) %>",
    "b.ejs": "<i><%= page %></i>",
  });
  expect(out.report?.verified).toBe(true);
  expect(out.code).toContain('<B {...props} page="x" />');
});

describe("loops that stop, or go on", () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `n${i}` }));
  const sizes = [0, 1, 3, 4, 5, 6, 9].map((n) => ({
    name: `${n} rows`,
    data: { xs: rows(n), max: 2 },
  }));

  it("break after the row", async () => {
    await proven(
      `<p><% for (let i=0; i<xs.length; i++) { %><%= xs[i].name %><% if (i < 2) { %>, <% } %><% if (i > 3) { break } %><% } %></p>`,
      sizes,
    );
  });

  it("break before the row's end, in for…of and with a last word", async () => {
    await proven(
      `<ul><% for (const x of xs) { %><li><%= x.name %></li><% if (x.name === "n2") { %><li>more</li><% break; } %><li>-</li><% } %></ul>`,
      sizes,
    );
  });

  it("break with the page's own limit, made-up data too", async () => {
    await proven(
      `<% for (let i = 0; i < xs.length; i++) { if (i >= max) break; %><i><%= xs[i].name %></i><% } %>`,
    );
  });

  it("break on something the row works out: refused", async () => {
    await expect(
      convert({
        "a.ejs": `<% let n = 0; for (const x of xs) { n += x.size; %><i><%= n %></i><% if (n > 3) break; } %>`,
      }),
    ).rejects.toThrow("UNSUPPORTED_BLOCK");
  });

  const pages = `<ul><% var i = (Number(current) > 5 ? Number(current) - 4 : 1) %><% if (i !== 1) { %><li>…</li><% } %><% for(; i <= (Number(current) + 4) && i <= pages; i++ ) { %><% if (i == current) { %><li><b><%= i %></b></li><% } else { %><li><a href="/?page=<%= i %>"><%= i %></a></li><% } %><% if (i == Number(current) + 4 && i < pages) { %><li>…</li><% } %><% } %></ul>`;
  it("the pagination many apps have: for (; i <= a && i <= b; i++)", async () => {
    const at = [1, 2, 5, 6, 9, 12].flatMap((current) =>
      [1, 4, 12].map((n) => ({
        name: `${current} of ${n}`,
        data: { current, pages: n },
      })),
    );
    await proven(pages, at);
    await proven(pages);
  });

  it("when the counter is read after the loop: refused", async () => {
    await expect(
      convert({ "a.ejs": `${pages}<p><%= i %></p>` }),
    ).rejects.toThrow("UNSUPPORTED_BLOCK");
  });
});

describe("a layout that includes its page by name: include(body)", () => {
  const files = {
    "a.ejs": `<html><body><%- include("nav") %><main class="<%= body.startsWith("admin/") ? "admin" : "" %>"><%- include(body) %></main></body></html>`,
    "nav.ejs": "<nav><%= site %></nav>",
    "home.ejs":
      "<h1><%= title %></h1><% topics.forEach((t) => { %><p><%= t.name %></p><% }) %>",
    "about.ejs": "<h2>About <%= title %></h2>",
    "admin/users.ejs":
      "<% users.forEach((u) => { %><i><%= u.email %></i><% }) %>",
    "other.ejs": "<html><body>its own page</body></html>",
  };

  const names = ["about", "admin/users", "home"];

  it("nobody knows what it can be: refused, not guessed", async () => {
    await expect(convert(files)).rejects.toThrow("which ones it can be");
  });

  it("is the pages the app gives it, and each of them is proven", async () => {
    const out = await convert(files, undefined, names);
    expect(out.report?.verified, JSON.stringify(out.report?.results)).toBe(
      true,
    );
    expect([...out.templates].sort()).toEqual([
      "a.ejs",
      "about.ejs",
      "admin/users.ejs",
      "home.ejs",
      "nav.ejs",
    ]);
    for (const body of ["about", "admin/users", "home"])
      expect(out.code).toContain(`body === "${body}"`);
  });

  it("a page that is different in React isn't missed", async () => {
    const out = await convert(
      {
        ...files,
        "about.ejs": "<p><b>x<pre>y</pre></b></p>",
      },
      undefined,
      names,
    );
    expect(out.report?.verified).toBe(false);
  });
});

describe("elements where HTML doesn't allow them: where a browser puts them", () => {
  it.each([
    [
      "a link in a link",
      `<div><a href="#" class="n"> <a href="/c">c</a> </a><a href="/u">u</a></div>`,
    ],
    ["a <center> in a <p>", "<div><p>a<center>b</center></p>c</div>"],
    [
      "a <div> in a table",
      `<div>x<table><div><i><%= a %></i></div><thead><tr><th>h</th></tr></thead><tbody><% xs.forEach((x) => { %><tr><td><%= x %></td></tr><% }) %></tbody></table></div>`,
    ],
    [
      "words for an empty table",
      `<table><tbody><% if (xs.length === 0) { %><p>None</p><% } %><% xs.forEach((x) => { %><tr><td><%= x %></td></tr><% }) %></tbody></table>`,
    ],
  ])("%s", async (_, source) => {
    await proven(source);
  });

  it("where it depends on too much, it says so instead", async () => {
    const out = await convert({ "a.ejs": "<p><b>x<pre>y</pre></b></p>" });
    expect(out.report?.verified).toBe(false);
    expect(JSON.stringify(out.report)).toContain("INVALID_NESTING");
  });
});

it('href={ok ? url : "javascript:…"}: React writes the one, a ref the other', async () => {
  const out = await proven(
    `<% xs.forEach(x => { %><a href="<%= x.url.startsWith("http") ? x.url : "javascript:void(0)" %>"><%= x.name %></a><% }) %>`,
  );
  expect(out.code).toMatch(
    /\.\.\.\(x\.url\.startsWith\("http"\)\s*\? \{\}\s*: \{ href: "javascript:void\(0\)" \}\)/,
  );
});

it("the fourth item of a list: the test data has one", async () => {
  await proven(`<p><%= team[3].name %></p><p><%= team[0].name %></p>`);
});

it("data called `key`, which React keeps for itself: it comes as key_", async () => {
  const out = await proven(
    `<% if (key.length > 0) { %><p><%= key %></p><% } %><i><%= locals.key %></i>`,
  );
  expect(out.code).toContain("key_: key");
});

it("data that only EJS in an HTML comment reads isn't missed", async () => {
  const out = await convert({
    "a.ejs": `<p><%= dept.name %></p><!-- <b><%= dept.open ? 1 : 0 %></b> -->`,
  });
  expect(out.report?.verified).toBe(true);
});

it("a menu after each row's cells: browsers put them all before the table", async () => {
  const out = await proven(
    `<div><table><thead><tr><th>n</th></tr></thead><tbody><% files.forEach(f => { %><% const id = "m-" + f.id; %><tr><td><a href="#<%= id %>"><%= f.name %></a></td><div id="<%= id %>"><% if (f.zip) { %><b>zip</b><% } %></div></tr><% }) %></tbody></table></div>`,
  );
  expect(out.code.indexOf("<b>zip</b>")).toBeLessThan(
    out.code.indexOf("<table"),
  );
});

it("time[0], and time printed: it's a text, not a list", async () => {
  const out = await proven(
    `<% for (let i = 0; i < starts.length; ++i) { %><th><%= starts[i] %></th><% if (day.time[0] == starts[i][0]) { %><b>x</b><% } %><% } %>`,
  );
  expect(out.code).toContain("starts: string[]");
});
