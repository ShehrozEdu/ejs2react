import { printShape } from "./infer/types";
import { REACT_18 } from "@ejs2react/react18";
import { describe, expect, it } from "vitest";
import { convertTemplate, type LoadTemplate } from "./convert";
import { isHelperGroup, opaqueFields } from "./infer/types";
import { diffTrees, formatDiff } from "./verify/diff";
import { normalizeHtml } from "./verify/normalize";
import { renderReact } from "./verify/render-react";
import type { VerifyReport } from "./verify/verify";

const loader =
  (files: Record<string, string>): LoadTemplate =>
  (path) =>
    files[path];

function explain(report: VerifyReport | undefined): string {
  return (report?.results ?? [])
    .map((r) => {
      if (r.status === "different")
        return `${r.name}: ${r.diffs.map(formatDiff).join("; ")}`;
      if (r.status === "react-failed" || r.status === "skipped")
        return `${r.name}: ${r.issue.message}`;
      return `${r.name}: ok`;
    })
    .join("\n");
}

const site = {
  "views/index.ejs": `<%- include('partials/header', { title: "Users" }) %>
<main>
  <% if (users.length) { %>
    <ul>
      <% users.forEach(function (u) { %>
        <%- include('partials/user-card', { u }) %>
      <% }) %>
    </ul>
  <% } else { %>
    <p>Nobody here.</p>
  <% } %>
</main>
<%- include('partials/footer') %>`,
  "views/partials/header.ejs": `<header><h1><%= title %> · <%= siteName %></h1></header>`,
  "views/partials/user-card.ejs": `<li class="card"><b><%= u.name %></b> <%= u.email %></li>`,
  "views/partials/footer.ejs": `<footer>&copy; <%= year %></footer>`,
};

describe("convertTemplate", () => {
  it("converts a page with partials and verifies it", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      load: loader(site),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files.map((f) => f.module)).toEqual([
      "Index",
      "partials/Header",
      "partials/UserCard",
      "partials/Footer",
    ]);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
    expect(r.value.templates.sort()).toEqual([
      "views/index.ejs",
      "views/partials/footer.ejs",
      "views/partials/header.ejs",
      "views/partials/user-card.ejs",
    ]);
  });

  it("page props include what partials need from shared data", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      load: loader(site),
      verify: false,
    });
    if (!r.ok) throw new Error(r.error.message);
    // title and u are passed explicitly; siteName and year come from the page data
    expect(Object.keys(r.value.props).sort()).toEqual([
      "siteName",
      "users",
      "year",
    ]);
  });

  it("imports partials with relative paths", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      load: loader(site),
      verify: false,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toContain(
      'import Header from "./partials/Header";',
    );
  });

  it("root: module paths relative to a folder (app mode: the views root)", async () => {
    const r = await convertTemplate({
      entry: "views/users/list.ejs",
      root: "views",
      load: loader({
        "views/users/list.ejs": "<%- include('../nav') %><p><%= n %></p>",
        "views/nav.ejs": "<nav>x</nav>",
      }),
      verify: false,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files.map((f) => f.module)).toEqual(["users/List", "Nav"]);
    expect(r.value.files[0]?.component.code).toContain(
      'import Nav from "../Nav";',
    );
  });

  it("shell: fragment renders a full document as head + body content", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      shell: "fragment",
      load: loader({
        "views/index.ejs": `<%- include('head') %><main><%= msg %></main>
<script>console.log(1)</script>
<%- include('foot') %>`,
        "views/head.ejs":
          '<!DOCTYPE html><html lang="en"><head><title><%= title %></title><link rel="stylesheet" href="/s.css"></head><body class="page">',
        "views/foot.ejs": "</body></html>",
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    const code = r.value.files[0]?.component.code ?? "";
    expect(code.slice(code.indexOf("return ("))).not.toMatch(
      /<(html|head|body)\b/,
    );
    // the page sets them on the document's own <html> and <body> (ADR-051)
    expect(code).toContain(
      'useDocumentAttributes({ lang: "en" }, { class: "page" });',
    );
    expect(code).toContain("<title>{title}</title>");
    // no whitespace left over from between </head> and <body>
    expect(code).not.toContain('{" "}');
    expect(r.value.warnings.map((w) => w.code).sort()).toEqual([
      "LEGACY_SCRIPT",
    ]);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("reports a missing partial with its location", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": "line\n<%- include('nope') %>" }),
    });
    expect(
      r.ok
        ? null
        : { code: r.error.code, line: r.error.loc?.line, file: r.error.file },
    ).toEqual({
      code: "INCLUDE_NOT_FOUND",
      line: 2,
      file: "a.ejs",
    });
  });

  it("tags parse errors with the file they came from", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs": "<%- include('b') %>",
        "b.ejs": "<% xs.forEach(x => { %><div><% }) %></div>",
      }),
    });
    expect(r.ok ? null : [r.error.code, r.error.file]).toEqual([
      "UNBALANCED_HTML",
      "b.ejs",
    ]);
  });
});

/** Patterns found in real Express + EJS apps: each must convert AND verify. */
const PATTERNS: Record<string, string> = {
  "selected via ternary": `<select><% opts.forEach(o => { %><option value="<%= o.v %>" <%= o.v === cur ? 'selected' : '' %>><%= o.l %></option><% }) %></select>`,
  "checked via if": `<input type="checkbox" name="done" <% if (done) { %>checked<% } %>>`,
  "disabled via ternary": `<button <%= busy ? 'disabled' : '' %>>Go</button>`,
  "if inside class": `<li class="item <% if (active) { %>active<% } %>">x</li>`,
  "non-boolean conditional attribute": `<a href="/x" <% if (external) { %>target="_blank" rel="noopener"<% } %>>x</a>`,
  "default with ||": `<p>Hello <%= name || 'guest' %></p>`,
  "default with ??": `<a href="<%= url ?? '#' %>"><%= label ?? 'link' %></a>`,
  "date methods": `<time><%= post.date.toLocaleDateString('en-US') %> (<%= post.date.getFullYear() %>)</time>`,
  "new Date(string)": `<time datetime="<%= created %>"><%= new Date(created).getUTCFullYear() %></time>`,
  images: `<div><img src="/logo.png" alt="logo"><img src="<%= avatar %>" alt=""></div>`,
  "continue in a loop": `<ul><% for (const n of nav) { if (n.adminOnly && !isAdmin) continue; %><li><%= n.label %></li><% } %></ul>`,
  "return in a forEach": `<ul><% nav.forEach(n => { const l = n.label; if (n.hidden) return; %><li><%= l %></li><% }) %></ul>`,
  "an attribute from an if, right after the tag name": `<dl><dt>Due</dt><dd<% if (late) { %> class="late"<% } %>><%= due %></dd></dl>`,
  "an attribute from a ternary, right after the tag name": `<select><% opts.forEach(o => { %><option<%= o === cur ? ' selected' : '' %>><%= o %></option><% }) %></select>`,
  "Object.entries()": `<% Object.entries(byRole).forEach(([role, people]) => { %><h2><%= role %> (<%= people.length %>)</h2><p><%= people.map(p => p.name).join(', ') %></p><% }) %>`,
  "for…in with a lookup": `<dl><% for (const k in stats) { %><dt><%= k %></dt><dd><%= stats[k] %></dd><% } %></dl>`,
  "entries()": `<ol><% for (const [i, t] of todos.entries()) { %><li><%= i + 1 %>. <%= t.text %></li><% } %></ol>`,
  // whitespace next to an if/loop that renders inline content is visible
  "inline loop after text": `<p>Tags:
  <% tags.forEach(function (t, i) { %><%= i > 0 ? ', ' : '' %><a href="/t/<%= t %>"><%= t %></a><% }) %>
</p>`,
  "inline loop after an element": `<li><a href="/">x</a>
  <time><%= when %></time>
  <% tags.forEach(function (t) { %><a class="tag">#<%= t %></a> <% }) %>
</li>`,
  "inline if after an input": `<p><label for="t">Title</label>
  <input id="t" name="t" value="<%= v %>">
  <% if (err) { %><span class="error"><%= err %></span><% } %>
</p>`,
  "block loop keeps line breaks out": `<ul>
  <% items.forEach(function (x) { %>
    <li><%= x %></li>
  <% }) %>
</ul>`,
};

/** Proven with every dataset: none was skipped because EJS itself failed. */
function expectProven(report: VerifyReport | undefined): void {
  const statuses = report?.results.map((r) => r.status) ?? [];
  expect(statuses.length, explain(report)).toBeGreaterThanOrEqual(3);
  expect(new Set(statuses), explain(report)).toEqual(new Set(["equal"]));
}

async function converted(
  files: Record<string, string>,
  entry: string,
): Promise<{ code: (module: string) => string }> {
  const r = await convertTemplate({ entry, load: loader(files) });
  if (!r.ok) throw new Error(r.error.message);
  expectProven(r.value.report);
  return {
    code: (module) =>
      r.value.files.find((x) => x.module === module)?.component.code ?? "",
  };
}

const ATTRIBUTES = `<input name="q" autocorrect="off"><a href="/de" hreflang="de" itemref="p">x</a><img src="/a.png" fetchpriority="high"><button popovertarget="p" popovertargetaction="show">b</button><div id="p" itemid="urn:1">p</div><video src="/v.mp4" controlslist="nodownload" disablepictureinpicture disableremoteplayback></video>`;

it("a page and its partial read different fields of one object: both are there", async () => {
  const r = await convertTemplate({
    entry: "a.ejs",
    load: loader({
      "a.ejs":
        "<%- include('nav') %><p id='<%= user._id %>'><%= list.map(x => x.a).join() %></p>",
      "nav.ejs":
        "<% if (user.cart.length) { %><b><%= user.cart.length %></b><% } %>",
    }),
  });
  if (!r.ok) throw new Error(r.error.message);
  expectProven(r.value.report);
  expect(printShape(r.value.props)).toMatch(/_id: string;\n\s*cart: /);
});

it("app mode: a script at the start of <body> isn't a difference, its order is", async () => {
  const r = await convertTemplate({
    entry: "a.ejs",
    load: loader({
      "a.ejs":
        "<html><head><script>a()</script></head><body>\n<!-- x --><script>b()</script><h1><%= t %></h1><script>c()</script></body></html>",
    }),
    shell: "fragment",
  });
  if (!r.ok) throw new Error(r.error.message);
  expectProven(r.value.report);
  const shell = { ignoreShellAttributes: true };
  const page = (head: string, body: string) =>
    normalizeHtml(
      `<html><head>${head}</head><body>${body}<p>x</p></body></html>`,
      true,
      shell,
    );
  const [a, b] = ["<script>a()</script>", "<script>b()</script>"];
  expect(diffTrees(page(a, b), page(a + b, ""))).toEqual([]);
  expect(diffTrees(page(a, b), page(b, a))).not.toEqual([]);
});

describe("locals.x", () => {
  it("is x, so TypeScript knows it's there after the check", async () => {
    const { code } = await converted(
      {
        "a.ejs":
          "<% if (locals.crumbs) { %><ol><% crumbs.forEach(c => { %><li><%= c %></li><% }) %></ol><% } %>",
      },
      "a.ejs",
    );
    expect(code("A")).not.toContain("locals");
  });

  it("stays when a local has the same name", async () => {
    const { code } = await converted(
      {
        "a.ejs":
          "<% const title = locals.title || 'none'; %><h1><%= title %></h1>",
      },
      "a.ejs",
    );
    expect(code("A")).toContain("locals.title");
  });

  it("in a layout partial: the include's own argument", async () => {
    await converted(
      {
        "a.ejs":
          "<%- include('top', { crumbs: ['a', 'b'], kind: 'x' }) %><p>x</p></main></body></html>",
        "top.ejs":
          "<html><body><% if (locals.crumbs) { %><ol><% crumbs.forEach(c => { %><li><%= c %></li><% }) %></ol><% } %><%- include('k', { kind }) %><% ms.forEach(({ kind, text }) => { %><i class=\"<%= kind %>\"><%= text %></i><% }) %><main>",
        "k.ejs": "<b><%= kind %></b>",
      },
      "a.ejs",
    );
  });
});

describe("a partial that ends with a line break", () => {
  it("keeps a visible space when both sides are inline", async () => {
    await converted(
      {
        "a.ejs":
          "<form><%- include('csrf') %><button>Sign out</button></form><p>by <%- include('who') %>, <%- include('who') %></p>",
        "csrf.ejs": `<input type="hidden" name="_csrf" value="<%= token %>">\n`,
        "who.ejs": "<b><%= name %></b>\n",
      },
      "a.ejs",
    );
  });
});

describe("types the page's own code needs", () => {
  it("a progress bar, breadcrumbs in an array, and a limit that may be null", async () => {
    const { code } = await converted(
      {
        "a.ejs": `<% const crumbs = [['Home', '/'], [project.name, '/p']]; %>
<nav><% crumbs.forEach(c => { %><a href="<%= c[1] %>"><%= c[0] %></a><% }) %></nav>
<div role="progressbar" aria-valuenow="<%= pct %>" aria-valuemin="0" aria-valuemax="100"></div>
<% cols.forEach(col => { %><p class="<%= col.limit !== null && col.n >= col.limit ? 'full' : '' %>"><%= col.limit ? '/' + col.limit : '' %></p><% }) %>`,
      },
      "a.ejs",
    );
    expect(code("A")).toContain("aria-valuemax={100}");
    expect(code("A")).toContain("limit: number | null;");
    expect(code("A")).toContain("name: string | number;");
  });

  it("parameters get a type, and an index read is asserted like the template assumes", async () => {
    const { code } = await converted(
      {
        "a.ejs":
          "<% const cap = s => s[0].toUpperCase() + s.slice(1); function two(a, { b }, c = {}) { return a + b; } %><p><%= cap('ab') %> <%= two(1, { b: 2 }) %></p>",
      },
      "a.ejs",
    );
    expect(code("A")).toContain("(s: any) => s[0]!.toUpperCase()");
    expect(code("A")).toContain("two(a: any, { b }: any, c: any = {})");
  });
});

describe("an XML template (an RSS feed)", () => {
  it("isn't a page: refused, so the server keeps rendering it", async () => {
    const r = await convertTemplate({
      entry: "feed.ejs",
      load: loader({
        "feed.ejs": `<?xml version="1.0"?>\n<rss><% items.forEach(i => { %><title><%= i %></title><% }) %></rss>`,
      }),
    });
    expect(r.ok ? "" : r.error.message).toMatch(/XML/);
  });
});

describe("a partial chosen by name", () => {
  const files = {
    "views/home.ejs": `<% for (const widget of widgets) { %><section><h2><%= widget.title %></h2><%- include('widgets/' + widget.type, { widget }) %></section><% } %>`,
    "views/widgets/chart.ejs": `<p><%= widget.points.map(p => p * 2).join(' ') %></p>`,
    "views/widgets/list.ejs": `<ul><% widget.items.forEach(i => { %><li><%= i.name %></li><% }) %></ul>`,
    "views/widgets/note.ejs": `<p><%= widget.text %></p>`,
  };
  const list = (dir: string) =>
    Object.keys(files).filter((f) => f.replace(/\/[^/]*$/, "") === dir);

  it("becomes a choice between that folder's templates, each one tested", async () => {
    const r = await convertTemplate({
      entry: "views/home.ejs",
      load: loader(files),
      list,
    });
    if (!r.ok) throw new Error(r.error.message);
    expectProven(r.value.report);
    expect(r.value.files.map((f) => f.module)).toEqual([
      "Home",
      "widgets/Chart",
      "widgets/List",
      "widgets/Note",
    ]);
    expect(r.value.files[0]?.component.code).toContain(
      'widget.type === "chart" ?',
    );
    const [full] = r.value.datasets;
    expect(JSON.stringify(full?.data)).toMatch(/"chart".*"list".*"note"/);
  });

  it("template literals and a suffix work too", async () => {
    const r = await convertTemplate({
      entry: "views/home.ejs",
      load: loader({
        ...files,
        "views/home.ejs": "<%- include(`widgets/${kind}.ejs`, { widget }) %>",
      }),
      list,
    });
    if (!r.ok) throw new Error(r.error.message);
    expectProven(r.value.report);
  });

  it("is refused when nothing says which templates it can be", async () => {
    for (const code of [
      "include(a + b)",
      "include('none/' + x)",
      "include('widgets/' + pick())",
    ]) {
      const r = await convertTemplate({
        entry: "views/a.ejs",
        load: loader({ ...files, "views/a.ejs": `<%- ${code} %>` }),
        list,
      });
      expect(r.ok ? "" : r.error.message).toMatch(/chosen while the page/);
    }
  });
});

describe("a partial that includes itself", () => {
  const files = {
    "team.ejs": `<ul><% tree.forEach(node => { %><%- include('node', { node }) %><% }) %></ul>`,
    "node.ejs": `<li><%= node.name %><% if (node.reports.length > 0) { %><ul><% node.reports.forEach(child => { %><%- include('node', { node: child }) %><% }) %></ul><% } %></li>`,
  };
  it("calls itself, without importing itself, and is verified", async () => {
    const r = await convertTemplate({ entry: "team.ejs", load: loader(files) });
    if (!r.ok) throw new Error(r.error.message);
    const node = r.value.files.find((f) => f.module === "Node");
    expect(node?.component.code).not.toContain("import Node");
    expect(node?.component.code).toContain("<Node {...props} node={child}");
    expect(node?.component.code).toContain(
      "export type NodeItem = {\n  name: string | number;\n  reports: NodeItem[];\n};",
    );
    // the page's own props know the whole tree, and so does the test data
    expect(r.value.files[0]?.component.code).toContain("tree: NodeItem[];");
    expect(r.value.datasets[2]?.data).toEqual({
      tree: [
        {
          name: "name",
          reports: [{ name: "name", reports: [{ name: "name", reports: [] }] }],
        },
      ],
    });
    expectProven(r.value.report);
  });
});

describe("whitespace around an included partial", () => {
  it("an inline partial (<span>) keeps the space before what follows it", async () => {
    const r = await convertTemplate({
      entry: "views/p.ejs",
      load: loader({
        "views/p.ejs": `<div><%- include('stars', { n: rating }) %>
    <small>reviews</small></div>`,
        "views/stars.ejs": `<span class="stars"><%= n %></span>\n`,
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("a block partial (a whole <nav>) needs no space", async () => {
    const r = await convertTemplate({
      entry: "views/p.ejs",
      load: loader({
        "views/p.ejs": `<div><%- include('nav') %>
    <small>x</small></div>`,
        "views/nav.ejs": `<nav><a href="/">Home</a></nav>\n`,
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });
});

describe("whitespace next to a <select>", () => {
  // A select sits in the line of text, so the space before it shows. Found by
  // the marketplace pixel comparison: generator and normalizer both ignored it.
  const source = `<label>Sort
    <select name="s">
      <option value="a">A</option>
    </select>
    order</label>`;

  it("the space between a label and its select is kept", async () => {
    const r = await convertTemplate({
      entry: "views/t.ejs",
      load: loader({ "views/t.ejs": source }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
    expect(r.value.files[0]?.component.code).toMatch(/Sort\{" "\}/);
  });

  it("the proof sees a missing space there, but not the one inside the select", () => {
    const old = normalizeHtml(source);
    const same = `<label>Sort <select name="s"><option value="a">A</option></select> order</label>`;
    expect(diffTrees(old, normalizeHtml(same))).toEqual([]);
    expect(
      diffTrees(old, normalizeHtml(same.replace("Sort ", "Sort"))),
    ).not.toEqual([]);
  });
});

describe("real-world patterns convert and verify", () => {
  for (const [name, source] of Object.entries(PATTERNS)) {
    it(name, async () => {
      const r = await convertTemplate({
        entry: "views/t.ejs",
        load: loader({ "views/t.ejs": source }),
      });
      if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
      expectProven(r.value.report);
      expect(r.value.report?.verified).toBe(true);
    });
  }
});

describe("React 18 (ADR-030)", () => {
  const page = {
    "views/p.ejs": `<p>Hi <%= name %></p><title><%= title %></title>
<ul><% items.forEach(function (x) { %><li><%= x %></li><% }) %></ul>`,
  };

  it("writes the same components, and verifies them with React 18 itself", async () => {
    const r18 = await convertTemplate({
      entry: "views/p.ejs",
      load: loader(page),
      react: REACT_18,
    });
    const r19 = await convertTemplate({
      entry: "views/p.ejs",
      load: loader(page),
    });
    if (!r18.ok || !r19.ok) throw new Error("didn't convert");
    expect(r18.value.files[0]?.component.code).toBe(
      r19.value.files[0]?.component.code,
    );
    expect(r18.value.report?.verified, explain(r18.value.report)).toBe(true);
  });

  it("really renders with React 18: <title> stays where it is (React 19 moves it)", () => {
    const modules = {
      P: `export default function P() { return <><p>x</p><title>T</title></>; }`,
    };
    const html18 = renderReact("P", modules, {}, REACT_18);
    const html19 = renderReact("P", modules, {});
    expect(REACT_18.version).toMatch(/^18\./);
    expect(html18.ok && html18.value.html).toBe("<p>x</p><title>T</title>");
    expect(html19.ok && html19.value.html).not.toBe("<p>x</p><title>T</title>");
  });
});

describe("<%= %> of something that isn't text (ADR-056)", () => {
  it.each([
    [
      "a && b",
      "<%= order.gift && order.note %>",
      'String((order.gift && order.note) ?? "")',
    ],
    [
      "a && b that is missing",
      "<%= user && user.name %>",
      'String((user && user.name) ?? "")',
    ],
    ["a comparison", "<%= n > 1 %>", "String(n > 1)"],
    ["!a", "<% if (z) { %>z<% } %><%= !z %>", "String(!z)"],
    [
      "a condition with a boolean in it",
      "<%= ok ? x : !y %>",
      'String((ok ? x : !y) ?? "")',
    ],
    [
      "includes()",
      "<%= tags.includes('a') %><% tags.forEach(t => { %><i><%= t %></i><% }) %>",
      "String(",
    ],
    ["a mapped list", "<%= tags.map(t => t.toUpperCase()) %>", "String("],
  ])("%s prints like EJS", async (_, source, code) => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": `<p>Shows ${source}</p>` }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toContain(code);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("a whole attribute too; aria-* and data-* take booleans as they are", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs":
          '<a title="<%= o.g && o.n %>" data-on="<%= n > 1 %>" aria-hidden="<%= !o.g %>">x</a>',
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    const code = r.value.files[0]?.component.code;
    expect(code).toContain('title={String((o.g && o.n) ?? "")}');
    expect(code).toContain("data-on={n > 1}");
    expect(code).toContain("aria-hidden={!o.g}");
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("plain values, defaults and lengths stay as they are", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs": `<p><%= a %> <%= b || "none" %> <%= c ? "x" : "y" %> <%= d.length %></p>`,
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).not.toContain("String(");
  });

  it("one space around a <title>, or React's server and browser disagree", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs":
          '<meta name="a"> <title><%= t %></title> <meta name="b"> <b>y</b>',
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    const code = r.value.files[0]?.component.code ?? "";
    expect(code.replace(/\s+/g, " ")).toContain(
      '<meta name="a" /> <title>{t}</title> <meta name="b" /> <b>y</b>',
    );
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("a variable that holds false prints it", async () => {
    // a boolean kept in a variable: EJS prints "false", React nothing
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs": "<% const g = order.gift && order.note; %><p><%= g %></p>",
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toContain('String(g ?? "")');
    expect(r.value.report?.verified).toBe(true);
  });

  it.each([
    [
      "<% const on = a === b; %><p title='<%= on %>'><%= on %></p>",
      "{String(on)}",
    ],
    ["<p><%= item[field] %></p>", '{String(item[field] ?? "")}'],
    ["<p><%= item[field] || 'None' %></p>", '{String(item[field] || "None")}'],
    [
      "<% const v = f ? item[f.key] : ''; %><p><%= v %></p>",
      '{String(v ?? "")}',
    ],
    ["<p><%= rows[0] %></p>", "{rows[0]}"],
    ["<p><%= Object.keys(o) %></p>", "{String(Object.keys(o))}"],
    ["<p><%= [o.a].concat(o.b) %></p>", '.concat(o.b) ?? "")}'],
    [
      "<% const d = { ok: a > 2 }; %><p><%= d.ok %></p>",
      '{String(d.ok ?? "")}',
    ],
    [
      "<% const done = (o) => o.at === 'x'; %><p><%= done(o) %></p>",
      '{String(done(o) ?? "")}',
    ],
    [
      "<% function done(o) { if (o.a) return 'yes'; return o.b > 2; } %><p><%= done(o) %></p>",
      '{String(done(o) ?? "")}',
    ],
    ["<% const up = (o) => o.toUpperCase(); %><p><%= up(o) %></p>", "{up(o)}"],
    ["<% const c = { a: 'x', b: 'y' }; %><p><%= c[k] %></p>", "{c[k"],
  ])("%s → %s", async (source, code) => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": source }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toContain(code);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("a number attribute without a value stays empty, not NaN", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs":
          '<input maxlength="<%= o.max %>"><textarea rows="<%= o.rows %>"></textarea>',
      }),
      datasets: [
        { name: "none", data: { o: {} } },
        { name: "px", data: { o: { max: "60px", rows: "3" } } },
      ],
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });
});

describe("found by a second review of 0.1.1 (ADR-057)", () => {
  const convert = async (source: string) => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": source }),
    });
    if (!r.ok) throw new Error(r.error.message);
    const file = r.value.files[0];
    if (!file) throw new Error("no file");
    return { ...file, report: r.value.report };
  };
  const draw = (
    file: { module: string; component: { code: string } },
    data: object,
  ) => {
    const r = renderReact(
      file.module,
      { [file.module]: file.component.code },
      { ...data },
    );
    if (!r.ok) throw new Error(r.error.message);
    return r.value.html;
  };

  it.each([
    ["reverse", "posts.reverse()"],
    ["sort down", "posts.sort((a, b) => (a.t < b.t ? 1 : -1))"],
    ["sort up", "posts.sort((a, b) => (a.t < b.t ? -1 : 1))"],
  ])("%s after the first item was printed: not verified", async (_, code) => {
    const { report } = await convert(
      `<p><%= posts[0].t %></p><% ${code} %><% posts.forEach(p => { %><i><%= p.t %></i><% }) %>`,
    );
    expect(report?.verified).toBe(false);
  });

  it.each([
    [
      "reverse()",
      "<% posts.reverse().forEach(p => { %><i><%= p.t %></i><% }) %>",
    ],
    [
      "push()",
      "<% posts.push({ t: 'x' }) %><% posts.forEach(p => { %><i><%= p.t %></i><% }) %>",
    ],
    [
      "a field",
      "<% posts.forEach(p => { %><% p.t = p.t + '!' %><i><%= p.t %></i><% }) %>",
    ],
  ])(
    "%s: the props stay as they are, so a second drawing is the same",
    async (_, source) => {
      const page = await convert(source);
      expect(page.report?.verified, explain(page.report)).toBe(true);
      const data = { posts: [{ t: "a" }, { t: "b" }] };
      const before = JSON.stringify(data);
      expect(draw(page, data)).toBe(draw(page, data));
      expect(JSON.stringify(data)).toBe(before);
    },
  );

  it("a page that sorts a list of its own needs no copy", async () => {
    const { component, report } = await convert(
      "<% const top = posts.filter(p => p.t); top.reverse(); %><% top.forEach(p => { %><i><%= p.t %></i><% }) %>",
    );
    expect(component.code).not.toContain("ownCopy");
    expect(report?.verified, explain(report)).toBe(true);
  });

  it("for…of a string, letter by letter", async () => {
    const page = await convert(
      "<% for (const c of word) { %><i><%= c %></i><% } %>",
    );
    expect(draw(page, { word: "ab" })).toBe("<i>a</i><i>b</i>");
    const users = await convert(
      "<% for (const u of users) { %><i><%= u.name %></i><% } %>",
    );
    expect(users.component.code).toContain("users.map(");
  });

  it('an attribute that is null: title=""', async () => {
    const page = await convert('<a title="<%= x %>" data-id="<%= id %>">a</a>');
    expect(draw(page, { x: null, id: null })).toBe(
      '<a title="" data-id="">a</a>',
    );
  });

  it("aria-expanded takes true and false", async () => {
    const page = await convert(
      '<button aria-expanded="<%= open %>">a</button><% if (open) { %>b<% } %>',
    );
    expect(page.component.code).toContain("open: boolean");
    expect(page.report?.verified, explain(page.report)).toBe(true);
  });
});

describe("a component that changes its props", () => {
  it("isn't verified, whoever wrote it", () => {
    const r = renderReact(
      "A",
      {
        A: "export default function A({ xs }: { xs: string[] }) { return <p>{xs.reverse().join()}</p>; }",
      },
      { xs: ["a", "b"] },
    );
    expect(r.ok ? "" : r.error.message).toContain("drawn a second time");
  });
});

describe("an if inside a tag (ADR-058)", () => {
  // each one is proven with the generated data, and drawn in both ways here
  it.each([
    [
      "a value",
      '<a <% if (u) { %>href="<%= u %>"<% } %>>x</a>',
      'u ? (u ?? "") : undefined',
    ],
    [
      "a field of what it tests",
      '<a <% if (u) { %>href="/<%= u.id %>"<% } %>>x</a>',
      'u ? `/${u.id ?? ""}` : undefined',
    ],
    [
      "two attributes",
      '<a <% if (f) { %>data-a="<%= f.a %>" data-b="<%= JSON.stringify(f.b) %>"<% } %> class="c">x</a>',
      "data-b={",
    ],
    [
      "the same attribute in both branches",
      '<a <% if (on) { %>class="a"<% } else { %>class="b"<% } %>>x</a>',
      'className={on ? "a" : "b"}',
    ],
    [
      "one attribute, three branches",
      '<a <% if (n > 2) { %>class="a"<% } else if (n > 1) { %>class="b<%= n %>"<% } else { %>id="c"<% } %>>x</a>',
      "className={",
    ],
    [
      "an attribute that's already there",
      '<a class="z" <% if (on) { %>class="a"<% } %>>x</a>',
      'className="z"',
    ],
    [
      "one that comes after it",
      '<a <% if (on) { %>class="a &amp; b"<% } %> class="z">x</a>',
      'on ? "a & b" : "z"',
    ],
    [
      "no space after the tag name",
      '<p<% if (s) { %> style="color: <%= s %>"<% } %>>x</p>',
      "style={",
    ],
    [
      "an if in an if",
      '<a <% if (a) { %>id="i" <% if (b) { %>title="<%= b %>"<% } %><% } %>>x</a>',
      "title={a && b",
    ],
    [
      "checked in both",
      "<input <% if (a) { %>checked<% } else if (b) { %>checked<% } %>>",
      "defaultChecked={",
    ],
    [
      "a test with ||",
      '<a <% if (a || b) { %><% if (c) { %>title="t"<% } %><% } %>>x</a>',
      "(a || b) && c",
    ],
    [
      "a test with ?:",
      '<a <% if (a ? b : c) { %>title="t"<% } %>>x</a>',
      "(a ? b : c) ?",
    ],
    [
      "output in a value",
      '<a class="b <% if (x) { %>on-<%= x %><% } else { %>off<% } %>">x</a>',
      "on-${x",
    ],
    [
      "ifs in a value",
      '<a class="<% if (x) { %>a <% if (y) { %>b-<%= y %><% } %><% } %>">x</a>',
      "className={",
    ],
    [
      "two in a row",
      '<a <% if (a) { %>id="<%= a %>"<% } %> <% if (b) { %>title="<%= b %>"<% } %>>x</a>',
      "title={",
    ],
  ])("%s", async (_, source, expected) => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": source }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(explain(r.value.report)).not.toMatch(/different|became|failed/);
    expect(r.value.report?.verified).toBe(true);
    const code = r.value.files[0]?.component.code ?? "";
    expect(code.replace(/\s+/g, " ")).toContain(expected);
  });

  it("an inline handler in both branches is one handler", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs":
          '<a <% if (on) { %>onclick="a()"<% } else { %>onclick="b()"<% } %>>x</a>',
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toContain(
      'onclick: on ? "a()" : "b()"',
    );
  });
});

describe("found on real apps (ADR-058)", () => {
  const convert = async (files: Record<string, string>, entry: string) => {
    const r = await convertTemplate({ entry, load: loader(files) });
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };

  it.each([
    [
      "an if",
      "<script><% if (on) { %>go('<%= x %>');<% } else { %>stop();<% } %></script>",
    ],
    [
      "an if without an else",
      "<script>a();<% if (on) { %> b(`${1}`, '<b>'); <% } %></script>",
    ],
    [
      "else if",
      "<script><% if (n > 5) { %>a()<% } else if (n > 1) { %>b()<% } %></script>",
    ],
    [
      "a loop",
      "<script>x = [<% xs.forEach((x, i) => { %><%- i ? ',' : '' %><%- JSON.stringify(x.id) %><% }) %>];</script>",
    ],
    [
      "a variable in a branch",
      "<script><% if (on) { %><% const y = x + '!'; %>go(<%- JSON.stringify(y) %>)<% } %></script>",
    ],
    [
      "a variable at the top",
      "<script><% const y = x + '!'; %>go(<%- JSON.stringify(y) %>)</script>",
    ],
    ["raw output that's missing", "<script>go(<%- on ? null : 1 %>)</script>"],
    ["a style", "<style>a { <% if (on) { %>color: red<% } %> }</style>"],
    [
      "a title",
      "<title><% if (on) { %>A &amp; <%= x %><% } else { %>B<% } %></title>",
    ],
    ["a textarea", "<textarea><% if (on) { %><%= x %><% } %></textarea>"],
  ])("%s inside an element that holds text", async (_, source) => {
    const { report } = await convert({ "a.ejs": source }, "a.ejs");
    expect(explain(report)).not.toMatch(/different|became|failed/);
    expect(report?.verified).toBe(true);
  });

  it("refuses a </script> that only one branch has", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs": "<script>a()<% if (on) { %></script><% } %>",
      }),
    });
    expect(r.ok ? "converted" : r.error.code).toBe("UNBALANCED_HTML");
  });

  it("a partial called date.ejs doesn't hide Date", async () => {
    const { report, files } = await convert(
      {
        "a.ejs": "<%- include('date', { d }) %>",
        "date.ejs": "<b><%= new Date(d).getTime() > 0 ? 'yes' : 'no' %></b>",
      },
      "a.ejs",
    );
    expect(files[1]?.component.name).toBe("DateView");
    expect(report?.verified).toBe(true);
  });

  it("the order of <meta>s and async scripts in <head> is React's own", async () => {
    const { report } = await convert(
      {
        "a.ejs": `<html><head><meta charset="utf-8"><meta http-equiv="X-UA-Compatible" content="IE=edge"><meta name="viewport" content="width=device-width"><title>A</title><script src="/a.js"></script><script src="/b.js" async defer></script><script>a()</script></head><body>x</body></html>`,
      },
      "a.ejs",
    );
    expect(explain(report)).not.toMatch(/different/);
    expect(report?.verified).toBe(true);
  });

  it("newer and rarer HTML attributes get React's names (its types reject others)", async () => {
    const { files, report } = await convert({ "a.ejs": ATTRIBUTES }, "a.ejs");
    expect(report?.verified, explain(report)).toBe(true);
    const code = files[0]?.component.code ?? "";
    for (const [name] of ATTRIBUTES.matchAll(/[a-z]+(?==)/g))
      if (!["id", "href", "src", "name", "rel", "as"].includes(name))
        expect(code, name).not.toMatch(new RegExp(`\\b${name}=`));
    expect(code).toContain('popoverTarget="p"');
  });

  it("an icon after a stylesheet is fine; the order of stylesheets still counts", async () => {
    const { report } = await convert(
      {
        "a.ejs": `<html><head><title>A</title><link rel="stylesheet" href="/a.css"><link rel="icon" href="/i.png"><link rel="stylesheet" href="/b.css"></head><body>x</body></html>`,
      },
      "a.ejs",
    );
    expect(report?.verified, explain(report)).toBe(true);
    const head = (links: string) =>
      normalizeHtml(`<html><head>${links}</head><body></body></html>`);
    const [x, y] = ["a", "b"].map((n) => `<link rel="stylesheet" href="${n}">`);
    expect(diffTrees(head(`${x}${y}`), head(`${y}${x}`))).not.toEqual([]);
  });

  it("the order of normal scripts still counts", () => {
    const head = (scripts: string) =>
      normalizeHtml(`<html><head>${scripts}</head><body></body></html>`);
    const a = '<script src="/a.js"></script>';
    const b = '<script src="/b.js"></script>';
    expect(diffTrees(head(a + b), head(b + a))).not.toEqual([]);
  });
});

describe("ejs-mate layouts (ADR-059)", () => {
  const files = {
    "views/layout.ejs": `<html><head><title><%= title %></title></head><body><%- include('partials/nav') %><main><%- body %></main><% if (user) { %><i><%= user.name %></i><% } %></body></html>`,
    "views/partials/nav.ejs": "<nav><%= site %></nav>",
    "views/admin/list.ejs": `<% layout('layout') -%>
<ul><% xs.forEach(x => { %><li><%= x %></li><% }) %></ul>`,
  };
  const convert = (extra: Record<string, string> = {}) =>
    convertTemplate({
      entry: "views/admin/list.ejs",
      load: loader({ ...files, ...extra }),
      root: "views",
    });

  it("the page goes where the layout says body, found in the views folder", async () => {
    const r = await convert();
    if (!r.ok) throw new Error(r.error.message);
    expect(explain(r.value.report)).not.toMatch(/different|failed/);
    expect(r.value.report?.verified).toBe(true);
    expect(Object.keys(r.value.props).sort()).toEqual([
      "site",
      "title",
      "user",
      "xs",
    ]);
    expect(r.value.templates).toContain("views/layout.ejs");
    expect(r.value.files[0]?.component.code).toMatch(/<main>\s*<ul>/);
  });

  it("a wrong layout is seen: the proof renders the page in its layout too", async () => {
    const { renderEjs } = await import("./verify/render-ejs");
    const html = renderEjs("views/admin/list.ejs", files, {
      title: "T",
      site: "S",
      user: undefined,
      xs: ["a"],
    });
    expect(html.ok ? html.value : html.error.message).toMatch(
      /<nav>S<\/nav><main>\s*<ul><li>a<\/li><\/ul><\/main><\/body>/,
    );
  });

  it.each([
    ["no layout file", { "views/admin/list.ejs": "<% layout('nope') %>x" }],
    ["a layout without body", { "views/layout.ejs": "<p>x</p>" }],
    [
      "a layout in a layout",
      {
        "views/layout.ejs": "<% layout('l2') %><%- body %>",
        "views/l2.ejs": "<%- body %>",
      },
    ],
    [
      "a layout that includes the page",
      { "views/layout.ejs": "<%- body %><%- include('admin/list') %>" },
    ],
  ])("refuses %s", async (_, extra) => {
    expect((await convert(extra)).ok).toBe(false);
  });
});

describe("helpers in an object (ADR-059)", () => {
  const source =
    "<b><%= helpers.money(o.cents) %></b><%- helpers.face(req) %><i><%= helpers.when(o.at) %></i>";
  it("types what they read, and the proof runs the real ones", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": source }),
      helpers: {
        "helpers.money": { source: "(c) => '$' + (c / 100).toFixed(2)" },
        "helpers.face": {
          source:
            "function (req) { return req.session && req.session.pic ? req.session.pic + '!' : '<u>x</u>'; }",
        },
      },
      realHelpers: {
        "helpers.money": (c) => `$${(Number(c) / 100).toFixed(2)}`,
      },
    });
    if (!r.ok) throw new Error(r.error.message);
    const helpers = r.value.props.helpers?.type;
    expect(helpers?.kind === "object" && Object.keys(helpers.fields)).toEqual([
      "money",
      "face",
      "when",
    ]);
    expect(helpers && isHelperGroup(helpers)).toBe(true);
    const req = r.value.props.req?.type;
    expect(JSON.stringify(req)).toContain('"pic"');
    expect(JSON.stringify(r.value.props.o)).toContain('"number"');
    expect(r.value.report?.verified).toBe(true);
    expect(r.value.report?.results.map((x) => x.name)).toContain(
      "full, real helpers",
    );
  });

  it("a method every string or list has isn't the data's own function", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs": "<%= a.trim() %><%= b.concat('x') %><%= c.at(0) %>",
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(JSON.stringify(r.value.props)).not.toContain('"function"');
  });
});

describe("types of what a page uses (ADR-059)", () => {
  it("a list printed whole needs no other proof of its fields", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs":
          "<% xs.forEach(x => { %><b><%= x.t %></b><% }) %><script>go(<%- JSON.stringify(xs || []) %>, <%- JSON.stringify(ys.zs) || '[]' %>)</script><i><%= ys.zs.map(z => z.q) %></i>",
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(opaqueFields(r.value.props)).toEqual([]);
  });

  it("(xs.find(…) || xs[0]).id: something is there, like EJS assumes", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs":
          "<b><%= xs.length ? (xs.find(x => x.main) || xs[0]).id : '' %></b>",
      }),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toMatch(/\|\| xs\[0\]\)!\s*\.id/);
  });
});

describe("what React's types don't know", () => {
  const code = async (source: string): Promise<string> => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": source }),
    });
    if (!r.ok) throw new Error(r.error.message);
    return r.value.files[0]?.component.code ?? "";
  };

  it("an attribute of the page's own goes in through a spread", async () => {
    const out = await code(
      '<a href="/x" searchdata="a b" title="t">x</a><p disabled>y</p><td-x foo="1"></td-x>',
    );
    expect(out).toMatch(
      /href="\/x"\s+{\.\.\.{ searchdata: "a b" }}\s+title="t"/,
    );
    expect(out).toContain("<p {...{ disabled: true }}>");
  });

  it("what JSON.parse gives has no type, and neither has a callback's item", async () => {
    const out = await code(
      "<% let xs = []; try { xs = JSON.parse(s); } catch {} %><% xs.forEach(function (x) { %><i><%= x.t %></i><% }) %><%= JSON.parse(p).filter(q => q.on).length %>",
    );
    expect(out).toContain("(q: any) =>");
    expect(out).toMatch(/xs\.map\(\(x: any\b/);
  });

  it("a date minus a date is a number, like in JavaScript", async () => {
    expect(
      await code(
        "<b><%= new Date() - new Date(at) > 10 ? 'old' : 'new' %></b>",
      ),
    ).toContain("+new Date() - +new Date(at)");
  });
});

describe("HTML mistakes browsers forgive (ADR-065)", () => {
  const run = async (
    files: Record<string, string>,
  ): Promise<{ verified: boolean | undefined; repairs: string[] }> => {
    const r = await convertTemplate({ entry: "a.ejs", load: loader(files) });
    if (!r.ok) throw new Error(r.error.message);
    return {
      verified: r.value.report?.verified,
      repairs: r.value.warnings
        .filter((w) => w.code === "REPAIRED_HTML")
        .map((w) => w.message),
    };
  };

  it.each([
    ["one </div> too many", "<main><div><%= x %></div></div></main><p>y</p>"],
    ["one too few", "<section><div><b><%= x %></b></section><p>y</p>"],
    ["never closed", "<div><section><%= x %></section>"],
    [
      "too few, several deep",
      "<main><div><ul><li><%= x %></ul></main><i>y</i>",
    ],
  ])("%s: the same page as in the browser", async (_, source) => {
    const { verified, repairs } = await run({ "a.ejs": source });
    expect(verified).toBe(true);
    expect(repairs).toHaveLength(1);
  });

  it("with a header and a footer that open and close the page", async () => {
    const { verified, repairs } = await run({
      "a.ejs":
        "<%- include('h') %><main><%= x %></div></main><%- include('f') %>",
      "h.ejs": "<!DOCTYPE html><html><body>",
      "f.ejs": "</body></html>",
    });
    expect(verified).toBe(true);
    expect(repairs).toHaveLength(1);
  });

  it("not in a loop, not in a partial, not for <b> or a table", async () => {
    for (const source of [
      "<div><% xs.forEach(x => { %></div><% }) %>",
      "<div><b>a</div>",
      "<table><tr><td><div>a</td></tr></table>",
    ]) {
      const r = await convertTemplate({
        entry: "a.ejs",
        load: loader({ "a.ejs": source }),
      });
      expect(r.ok ? source : r.error.code).toBe("UNBALANCED_HTML");
    }
  });
});

it("the space before a <div> that's in the line stays (inline-flex)", async () => {
  const files = {
    "a.ejs":
      '<td><%= x %>\n<div class="mt-1 inline-flex"><%= y %></div>\n<div class="flex">z</div>\n<div style="display: inline-block">w</div></td>',
  };
  const r = await convertTemplate({ entry: "a.ejs", load: loader(files) });
  if (!r.ok) throw new Error(r.error.message);
  const code = r.value.files[0]?.component.code ?? "";
  expect(r.value.report?.verified).toBe(true);
  expect(code).toContain(`{x} <div className="mt-1 inline-flex">`);
  expect(
    normalizeHtml("<section>a <div class='inline'>b</div></section>"),
  ).not.toEqual(
    normalizeHtml("<section>a<div class='inline'>b</div></section>"),
  );
});
