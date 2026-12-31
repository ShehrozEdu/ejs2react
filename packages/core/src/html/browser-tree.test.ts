import { describe, expect, it } from "vitest";
import { convertTemplate } from "../convert";
import { normalizeHtml } from "../verify/normalize";

const convert = async (
  source: string,
  partials: Record<string, string> = {},
) => {
  const files: Record<string, string> = { "a.ejs": source, ...partials };
  const r = await convertTemplate({
    entry: "a.ejs",
    load: (p) => files[p],
    shell: "fragment",
  });
  if (!r.ok) throw new Error(r.error.message);
  return {
    code: r.value.files[0]?.component.code ?? "",
    report: r.value.report,
  };
};

describe("a table's rows", () => {
  it("get the <tbody> a browser puts around them, a loop's rows too", async () => {
    const { code, report } = await convert(
      `<table><thead><tr><th>N</th></tr></thead>
       <% list.forEach((x) => { %><tr><td><%= x.name %></td></tr><% }) %>
       <tr><td>end</td></tr></table>`,
    );
    expect(code.match(/<tbody>/g)).toHaveLength(1);
    expect(code).toMatch(/<\/thead>\s*<tbody>\s*\{list\.map/);
    expect(code).toMatch(/end<\/td>\s*<\/tr>\s*<\/tbody>/);
    expect(report?.verified).toBe(true);
  });

  it("from a partial count as well", async () => {
    const { code, report } = await convert(
      `<table><% for (const x of list) { %><%- include("row", { x }) %><% } %></table>`,
      { "row.ejs": `<tr><td><%= x.name %></td></tr>` },
    );
    expect(code).toMatch(/<table>\s*<tbody>/);
    expect(report?.verified).toBe(true);
  });

  it("that have a <tbody> or a <thead> already stay as they are", async () => {
    const { code } = await convert(
      `<table><thead><tr><th>N</th></tr></thead><tbody id="t"><tr><td>1</td></tr></tbody></table>`,
    );
    expect(code.match(/<tbody/g)).toHaveLength(1);
  });
});

describe("two <title>s", () => {
  it("the first is the page's: the second isn't written", async () => {
    const { code, report } = await convert(
      `<title>Shop</title><div><title>Done</title><svg><title>Tip</title></svg></div>`,
    );
    expect(code).toContain("<title>Shop</title>");
    expect(code).not.toContain("Done");
    expect(code).toContain("<title>Tip</title>");
    expect(report?.verified).toBe(true);
  });

  it("a partial's title comes first too; one in an if may not be there", async () => {
    const head = { "head.ejs": "<title>Shop</title>" };
    const one = await convert(
      `<%- include("head") %><title>Done</title><p>a</p>`,
      head,
    );
    expect(one.code).not.toContain("Done");
    expect(one.report?.verified).toBe(true);
    const two = await convert(
      `<% if (x) { %><title>X</title><% } else { %><title>Y</title><% } %><p>a</p>`,
    );
    expect(two.code).toContain("X");
    expect(two.code).toContain("Y");
    expect(two.report?.verified).toBe(true);
  });

  it("the proof fails when React would show another one", async () => {
    // The page's own comes first; the shared partial keeps its title
    const { report } = await convert(
      `<title>Done</title><%- include("head") %><p>a</p>`,
      { "head.ejs": "<title>Shop</title>" },
    );
    expect(report?.verified).toBe(false);
    const html = "<title>A</title><p>x</p><title>B</title>";
    expect(JSON.stringify(normalizeHtml(html))).toContain("A");
    expect(
      JSON.stringify(normalizeHtml(html, false, { title: "last" })),
    ).toContain("B");
  });
});
