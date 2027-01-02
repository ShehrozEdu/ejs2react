import { describe, expect, it } from "vitest";
import { convertTemplate } from "../../convert";

async function convert(source: string) {
  const r = await convertTemplate({
    entry: "page.ejs",
    load: (p) => (p === "page.ejs" ? source : undefined),
  });
  if (!r.ok) return { error: r.error.message };
  return {
    code: r.value.files[0]?.component.code ?? "",
    verified: r.value.report?.verified,
    bad: r.value.report?.results.filter((x) => x.status !== "equal"),
    warnings: r.value.warnings.map((w) => w.code),
  };
}

describe("an if that opens an element and doesn't close it", () => {
  it("both shapes of the page (Skyport's success message)", async () => {
    const r = await convert(`<main><h1>Nodes</h1>
<% if (query.err === 'none') { %>
<div class="mt"><div class="note"><p>Success!</p></div>
<% } %>
<div id="table"><% nodes.forEach(n => { %><p><%= n.name %></p><% }) %></div>
</main><footer>end</footer>`);
    expect(r.bad).toEqual([]);
    expect(r.verified).toBe(true);
    expect(r.warnings).toContain("REPAIRED_HTML");
    // what both have is there once
    expect(r.code?.match(/<h1>/g)).toHaveLength(1);
    expect(r.code?.match(/<footer>/g)).toHaveLength(1);
  });

  it("a branch that closes its parent (TradeByte's transaction)", async () => {
    const r = await convert(`<div class="card"><div>
<% if (message === 'Low') { %>
<b>Add money</b></div></div>
<% } else { %><p><%= message %></p><form><input name="x"></form></div></div><% } %>
<p>after</p>`);
    expect(r.bad).toEqual([]);
    expect(r.verified).toBe(true);
  });

  it("two of them", async () => {
    const r = await convert(
      `<div><% if (a === 'x') { %><section><i>1</i><% } %><p>m</p><% if (b === 'y') { %><section><i>2</i><% } %><p>n</p></div><p>z</p>`,
    );
    expect(r.bad).toEqual([]);
    expect(r.verified).toBe(true);
  });

  it("still refused in a loop: the number of shapes isn't known", async () => {
    const r = await convert(`<div><% xs.forEach(x => { %><div><% }) %></div>`);
    expect(r.error).toContain("opens inside an if/loop block");
  });
});

it("an attribute printed as fixed text", async () => {
  const r = await convert(
    `<input <% if (locked) { %> <%= "readonly" %> <% } %> name="n" <%= 'required' %>>`,
  );
  expect(r.bad).toEqual([]);
  expect(r.verified).toBe(true);
});
