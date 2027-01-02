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
  };
}

describe("attributes inside an <svg>", () => {
  it("names with a colon are written React's way", async () => {
    const { code, verified } = await convert(
      `<svg xmlns:xlink="http://www.w3.org/1999/xlink" xml:space="preserve"><use xlink:href="#a" xlink:title="b"/></svg>`,
    );
    expect(code).toContain('xmlnsXlink="http://www.w3.org/1999/xlink"');
    expect(code).toContain('xlinkTitle="b"');
    expect(verified).toBe(true);
  });

  it("a name React's types don't know goes through a spread", async () => {
    const { code, verified } = await convert(
      `<svg clasversion="1.1" fill="red"></svg>`,
    );
    expect(code).toContain('{...{ clasversion: "1.1" }}');
    expect(code).toContain('fill="red"');
    expect(verified).toBe(true);
  });

  it("means what it means to a browser, however it's written", async () => {
    // HTML reads viewbox as viewBox, and strokeWidth as strokewidth (nothing)
    const { code, verified } = await convert(
      `<svg viewbox="0 0 9 9"><path strokeWidth="2" STROKE-LINECAP="round"/></svg>`,
    );
    expect(code).toContain('viewBox="0 0 9 9"');
    expect(code).toContain('strokewidth: "2"');
    expect(code).toContain('strokeLinecap="round"');
    expect(verified).toBe(true);
  });
});

describe("attributes whose names come from the data", () => {
  it("a data- attribute with a value in its name, also in an if", async () => {
    const { code, verified } = await convert(
      `<p data-<%= id %>="<%= v %>" <% if (on) { %>data-x-<%= k2 %>="1"<% } %> class="a">x</p>`,
    );
    expect(code).toContain("{...{ [`data-${id");
    expect(verified).toBe(true);
  });

  it("a loop in the tag that writes them (DynamoDB Admin)", async () => {
    const { code, verified } = await convert(
      `<select><option
        <% keys.forEach(k => { %>
          data-key-<%= k.type.toLowerCase() %>="<%= k.name %>"
        <% }) %>
        <% if (sel) { %> selected<% } %>
      ><%= title %></option></select><ul><% for (const x of xs) { %><li <% for (const y of x.ys) { %>data-<%= y.a %>=1 aria-label="<%= y.b %>" <% } %>>z</li><% } %></ul>`,
    );
    expect(code).toContain("Object.assign(");
    expect(verified).toBe(true);
  });

  it("names made by quotes in the wrong place are left out, and it says so", async () => {
    const r = await convertTemplate({
      entry: "page.ejs",
      load: () =>
        `<p style="a:url(\\"b,%3E%3C/c 12px\\");color:red" id="x">y</p>`,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified).toBe(true);
    expect(JSON.stringify(r.value.warnings)).toContain("12px");
  });

  it("other names, and other things in such a loop, are still refused", async () => {
    for (const source of [
      `<p <%= name %>="x">`,
      `<p on<%= name %>="x">`,
      `<p <% xs.forEach(x => { %>class="<%= x %>"<% }) %>></p>`,
      `<p <% xs.forEach(x => { %>data-a<% }) %>></p>`,
      `<p <% xs.forEach(x => { %>data-a="1"><% }) %></p>`,
    ])
      await expect(convert(source)).rejects.toThrow();
  });
});
