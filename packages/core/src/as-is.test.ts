import { expect, it } from "vitest";
import { convertTemplate } from "./convert";

const convert = async (source: string) => {
  const r = await convertTemplate({
    entry: "a.ejs",
    load: (path) => (path === "a.ejs" ? source : undefined),
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

it("a boolean in value=, data-* and aria-*: React writes it like EJS (ADR-080)", async () => {
  const r = await convert(
    '<% if (sold) { %><b>Sold</b><% } %><input type="hidden" name="s" value="<%= sold %>"><i data-on="<%= on %>" aria-label="<%= on %>"><% if (on) { %>on<% } %></i>',
  );
  expect(r.props["sold"]?.type).toMatchObject({ asIs: true });
  expect(r.props["on"]?.type).toMatchObject({ asIs: true });
  expect(r.report?.verified).toBe(true);
});

it.each([
  "<p><%= sold %></p>",
  '<a title="<%= sold %>">x</a>',
  "<% [sold].forEach((s) => { %><p><%= s %></p><% }) %>",
  "<i data-x='<%= sold.substring(1) %>'></i>",
  "<% const s = sold; %><p><%= s %></p>",
])("%s doesn't", async (also) => {
  const r = await convert(
    `<% if (sold) { %><b>Sold</b><% } %><input value="<%= sold %>">${also}`,
  );
  expect(r.props["sold"]?.type).not.toMatchObject({ asIs: true });
});

it("JSON.stringify of something that isn't there prints nothing in a script", async () => {
  const r = await convert(
    "<script>var a = '<%- JSON.stringify(user ? user.role : null) %>';</script><% if (user) { %><%= user.name %><% } %>",
  );
  expect(r.files[0]?.component.code).toContain(
    'JSON.stringify(user ? user.role : null) ?? ""',
  );
  expect(r.report?.verified).toBe(true);
});
