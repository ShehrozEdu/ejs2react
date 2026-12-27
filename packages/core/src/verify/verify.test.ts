import { describe, expect, it } from "vitest";
import { generateComponent } from "../generate/component";
import { inferProps } from "../infer/infer";
import { parseTemplate } from "../parsers/parse";
import { makeDatasets, TRICKY_STRING, type Dataset } from "../testdata/make";
import { diffTrees, formatDiff } from "./diff";
import { dropInjectedPreloads, normalizeHtml } from "./normalize";
import { renderEjs } from "./render-ejs";
import { renderReact } from "./render-react";
import { verify, type VerifyReport } from "./verify";

/** Convert one template (plus partials) and verify it with generated data. */
async function convertAndVerify(
  files: Record<string, string>,
  entry = "index.ejs",
  datasets?: Dataset[],
): Promise<VerifyReport> {
  const modules: Record<string, string> = {};
  let entryProps = {};
  for (const [path, source] of Object.entries(files)) {
    const parsed = parseTemplate(source);
    if (!parsed.ok) throw new Error(`${path}: ${parsed.error.message}`);
    const name = path.replace(/\.ejs$/, "");
    const g = await generateComponent(parsed.value, { name: "C" });
    if (!g.ok) throw new Error(g.error.message);
    // tests name partials in PascalCase already, so default include paths match
    modules[name] = g.value.code;
    if (path === entry) entryProps = inferProps(parsed.value);
  }
  return verify({
    ejs: { entry, files },
    react: { entry: entry.replace(/\.ejs$/, ""), modules },
    datasets: datasets ?? makeDatasets(entryProps),
  });
}

function explain(report: VerifyReport): string {
  return report.results
    .map((r) => {
      if (r.status === "different")
        return `${r.name}: ${r.diffs.map(formatDiff).join("; ")}`;
      if (r.status === "react-failed" || r.status === "skipped")
        return `${r.name}: ${r.issue.message}`;
      return `${r.name}: ok`;
    })
    .join("\n");
}

describe("renderEjs", () => {
  it("renders with includes from a file map", () => {
    const r = renderEjs(
      "views/index.ejs",
      {
        "views/index.ejs": "<%- include('partials/hi', { n: 2 }) %>!",
        "views/partials/hi.ejs": "hi <%= who %> <%= n %>",
      },
      { who: "Ann" },
    );
    expect(r).toEqual({ ok: true, value: "hi Ann 2!" });
  });

  it("resolves nested includes relative to each partial", () => {
    const r = renderEjs(
      "views/a.ejs",
      {
        "views/a.ejs": "<%- include('parts/b') %>",
        "views/parts/b.ejs": "b+<%- include('c') %>",
        "views/parts/c.ejs": "c",
      },
      {},
    );
    expect(r).toEqual({ ok: true, value: "b+c" });
  });

  it("returns template errors as values", () => {
    const r = renderEjs("a.ejs", { "a.ejs": "<%= missing.x %>" }, {});
    expect(r.ok ? "" : r.error.code).toBe("EJS_RENDER_FAILED");
  });
});

describe("renderReact", () => {
  it("transpiles and renders TSX modules in memory", () => {
    const r = renderReact(
      "Page",
      {
        Page: 'import Hi from "./parts/Hi";\nexport default function Page(p: { who: string }) { return <div><Hi who={p.who} /></div>; }',
        "parts/Hi":
          "export default function Hi(p: { who: string }) { return <b>hi {p.who}</b>; }",
      },
      { who: "<Ann>" },
    );
    expect(r.ok ? r.value.html : r.error.message).toBe(
      "<div><b>hi &lt;Ann&gt;</b></div>",
    );
  });
});

describe("normalize + diff", () => {
  it("ignores whitespace layout, attribute order, entities and comments", () => {
    const a = normalizeHtml(
      '<ul>\n  <li class="b a" id="x">Tom &amp; Jerry&#39;s</li>\n  <!-- c -->\n</ul>',
    );
    const b = normalizeHtml(
      '<ul><li id="x" class="a b">Tom &amp; Jerry&#x27;s</li></ul>',
    );
    expect(diffTrees(a, b)).toEqual([]);
  });

  it("finds real differences with a readable path", () => {
    const a = normalizeHtml("<ul><li>a</li><li>b</li></ul>");
    const b = normalizeHtml('<ul><li>a</li><li class="x">c</li></ul>');
    expect(diffTrees(a, b).map(formatDiff)).toEqual([
      'ul > li[2]: attribute class (absent) became "x"',
      'ul > li[2] > text(): text "b" became "c"',
    ]);
  });

  it("ignores the image preloads React adds, and empty src", () => {
    const ejs = normalizeHtml('<p><img src="a.png"><img src=""></p>');
    const react = dropInjectedPreloads(
      normalizeHtml(
        '<link rel="preload" as="image" href="a.png"/><p><img src="a.png"/><img/></p>',
      ),
      ejs,
    );
    expect(diffTrees(ejs, react)).toEqual([]);
  });

  it("keeps preload links the template wrote itself", () => {
    const html = '<link rel="preload" as="image" href="hero.png"><p>x</p>';
    const ejs = normalizeHtml(html);
    expect(dropInjectedPreloads(normalizeHtml(html), ejs)).toEqual(ejs);
  });

  it('value="" on a text input is no value; on a button it is (an empty label)', () => {
    expect(normalizeHtml('<input name="q" value="">')).toEqual(
      normalizeHtml('<input name="q">'),
    );
    expect(normalizeHtml('<input type="submit" value="">')).not.toEqual(
      normalizeHtml('<input type="submit">'),
    );
  });

  it("dropTags leaves out elements at any depth, before whitespace is cleaned", () => {
    const tree = normalizeHtml(
      '<div>a <script src="x.js"></script> b<title>T</title></div><style>p{}</style>',
      false,
      { dropTags: new Set(["script", "title", "style"]) },
    );
    expect(tree).toEqual(normalizeHtml("<div>a b</div>"));
  });

  it("an empty <tbody> is no <tbody>: browsers only add one for rows, React code writes it", () => {
    // EJS with an empty list vs. the usual React code for it
    expect(
      normalizeHtml("<table>\n  \n</table><table><tbody></tbody></table>"),
    ).toEqual(normalizeHtml("<table></table><table></table>"));
    // with rows the browser adds the <tbody> itself: the same on both sides
    expect(normalizeHtml("<table><tr><td>1</td></tr></table>")).toEqual(
      normalizeHtml("<table><tbody><tr><td>1</td></tr></tbody></table>"),
    );
    // a <tbody> with attributes, or outside a table, still counts
    expect(
      diffTrees(
        normalizeHtml("<table></table>"),
        normalizeHtml('<table><tbody class="x"></tbody></table>'),
      ).map(formatDiff),
    ).toEqual(['table > tbody: extra <tbody class="x">']);
  });

  it("aligns children, so one extra element is one diff", () => {
    const a = normalizeHtml("<p>1</p><p>2</p><p>3</p>");
    const b = normalizeHtml("<p>1</p><div>new</div><p>2</p><p>3</p>");
    expect(diffTrees(a, b).map(formatDiff)).toEqual(["div: extra <div>"]);
  });
});

describe("makeDatasets", () => {
  it("builds full, empty and single datasets", () => {
    const sets = makeDatasets({
      title: { type: { kind: "printable" }, optional: false },
      user: {
        type: {
          kind: "object",
          fields: { name: { type: { kind: "string" }, optional: false } },
        },
        optional: true,
      },
      tags: {
        type: { kind: "array", of: { kind: "string" } },
        optional: false,
      },
    });
    // no boolean, number or list inside an object: "empty lists" adds nothing
    expect(sets.map((s) => s.name)).toEqual([
      "full",
      "empty",
      "single",
      "all false",
    ]);
    expect(sets[0]?.data).toEqual({
      title: TRICKY_STRING,
      user: { name: TRICKY_STRING },
      // all different, and in no order
      tags: [TRICKY_STRING, `A ${TRICKY_STRING}`, `Z ${TRICKY_STRING}`],
    });
    expect(sets[1]?.data).toEqual({ title: "", user: undefined, tags: [] });
  });
});

describe("verify: end to end", () => {
  it("a list page converts and renders the same", async () => {
    const report = await convertAndVerify({
      "index.ejs": `<h1><%= title %></h1>
<% if (users.length > 0) { %>
  <ul class="users">
    <% users.forEach(function (u) { %>
      <li class="<%= u.admin ? 'admin' : '' %>"><%= u.name %> (<%= u.age %>)</li>
    <% }) %>
  </ul>
<% } else { %>
  <p>No users yet.</p>
<% } %>`,
    });
    expect(explain(report)).not.toContain("became");
    expect(report.verified, explain(report)).toBe(true);
  });

  it("forms, booleans, styles and entities", async () => {
    const report = await convertAndVerify({
      "index.ejs": `<form action="/save" method="post">
  <label for="n">Name &amp; nick</label>
  <input id="n" name="name" value="<%= name %>" required>
  <input type="checkbox" <%# keep %> checked>
  <textarea name="bio"><%= bio %></textarea>
  <select name="c"><option value="1">One</option></select>
  <button type="submit" style="color: red; font-weight: bold" disabled>Save</button>
</form>`,
    });
    expect(report.verified, explain(report)).toBe(true);
  });

  it("raw HTML, script data and a partial", async () => {
    const report = await convertAndVerify(
      {
        "index.ejs": `<%- include('Header', { title: "Home" }) %>
<main><%- body %></main>
<p>Note: <%- note %></p>
<script>window.DATA = <%- JSON.stringify(items) %>;</script>`,
        "Header.ejs":
          "<header><h1><%= title %></h1><small><%= site %></small></header>",
      },
      "index.ejs",
      [
        {
          name: "manual",
          data: {
            body: "<b>hi</b>",
            note: "<i>x</i>",
            items: [1, 2],
            site: "S",
          },
        },
      ],
    );
    expect(report.verified, explain(report)).toBe(true);
  });

  it("catches a real difference", () => {
    const files = { "index.ejs": "<p><%= n %></p>" };
    const report = verify({
      ejs: { entry: "index.ejs", files },
      react: {
        entry: "index",
        modules: {
          index: "export default function P() { return <p>wrong</p>; }",
        },
      },
      datasets: [{ name: "d", data: { n: 1 } }],
    });
    expect(report.verified).toBe(false);
    expect(explain(report)).toContain('text "1" became "wrong"');
  });

  it("skips datasets the old template can't render", () => {
    const report = verify({
      ejs: { entry: "a.ejs", files: { "a.ejs": "<%= user.name %>" } },
      react: {
        entry: "a",
        modules: { a: "export default function A() { return null; }" },
      },
      datasets: [{ name: "no-user", data: {} }],
    });
    expect(report.results[0]?.status).toBe("skipped");
    expect(report.verified).toBe(false); // nothing was compared
  });
});

describe("what counts as verified", () => {
  const run = (names: string[], source: string) =>
    convertAndVerify(
      { "index.ejs": source },
      "index.ejs",
      names.map((name) => ({
        name,
        data: { xs: name === "empty" ? [] : [1] },
      })),
    );
  const throws = "<% xs.forEach(x => { %><b><%= x.a.b %></b><% }) %><p>x</p>";
  it("not a page where only the empty dataset could be compared", async () => {
    expect((await run(["full", "empty"], throws)).verified).toBe(false);
    expect(
      (await run(["full", "empty"], "<p><%= xs.length %></p>")).verified,
    ).toBe(true);
  });
});
