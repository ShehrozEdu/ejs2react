// Ordinary EJS that DVinyl (30+ pages) uses and that wasn't understood yet.
import { expect, it } from "vitest";
import { convertTemplate } from "./convert";
import { inferProps } from "./infer/infer";
import { printShape } from "./infer/types";
import { parseTemplate } from "./parsers/parse";

async function convert(files: Record<string, string>) {
  const r = await convertTemplate({
    entry: "views/a.ejs",
    load: (path) => files[path],
    list: (dir) =>
      Object.keys(files).filter((f) => f.replace(/\/[^/]*$/, "") === dir),
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

const code = (r: Awaited<ReturnType<typeof convert>>): string =>
  r.files[0]?.component.code ?? "";

it("items the template groups itself: what's read of a row is the item's", async () => {
  const r = await convert({
    "views/a.ejs": `<% const days = [];
notes.forEach(n => {
  const key = n.createdAt.slice(0, 10);
  if (!days.length || days[days.length - 1].key !== key) days.push({ key, rows: [] });
  days[days.length - 1].rows.push(n);
}) %>
<% days.forEach(day => { %><h2><%= day.key %></h2><% day.rows.forEach(n => { %><p class="<%= n.read ? 'old' : '' %>"><%= n.text %></p><% }) %><% }) %>`,
  });
  expect(r.report?.verified).toBe(true);
  expect(printShape(r.props)).toContain("text: string | number;");
  expect(printShape(r.props)).toContain("read: boolean;");
});

it("Object.entries({ ...a, ...b }): the values of both", () => {
  const nodes = parseTemplate(
    "<% const vars = Object.entries({ ...layout.cssVars, ...look.cssVars }).map(([k, v]) => `${k}: ${v};`).join(' '); %><p><%= vars %></p>",
  );
  if (!nodes.ok) throw new Error(nodes.error.message);
  const shape = printShape(inferProps(nodes.value));
  expect(
    shape.match(/cssVars: Record<string, string \| number>/g),
  ).toHaveLength(2);
});

it("a footer partial and the page both close the document", async () => {
  const r = await convert({
    "views/head.ejs": `<!DOCTYPE html><html><head><title>x</title></head><body>`,
    "views/foot.ejs": `<footer>end</footer></body></html>`,
    "views/a.ejs": `<%- include('head') %><p><%= name %></p><%- include('foot') %>\n</body>\n</html>`,
  });
  expect(r.report?.verified).toBe(true);
  expect(r.warnings.map((w) => w.message).join()).toContain(
    "</body> comes a second time",
  );
});

it("a partial chosen by a ternary, or else by name", async () => {
  const r = await convert({
    "views/a.ejs": `<% fields.forEach(field => { %><%- include('fields/' + (field.name === 'cost' ? 'price' : field.type), { field }) %><% }) %>`,
    "views/fields/price.ejs": `<b><%= field.label %></b>`,
    "views/fields/text.ejs": `<input name="<%= field.name %>">`,
    "views/fields/date.ejs": `<input type="date" name="<%= field.name %>">`,
  });
  expect(r.report?.verified).toBe(true);
  expect(code(r)).toContain('field.name === "cost" ?');
  expect(code(r)).toContain('field.type === "date" ?');
});

it("for loops that go by more than one", async () => {
  const r = await convert({
    "views/a.ejs": `<% const now = 2024; for (let y = Math.floor(now / 10) * 10; y >= 1950; y -= 10) { const on = y === 1990; %><i class="<%= on ? 'on' : '' %>"><%= y %></i><% } %><% for (let i = 0; i < total; i += 3) { %><b><%= i %></b><% } %>`,
  });
  expect(r.report?.verified).toBe(true);
});

it("a folder and a partial the app's code names, paths and .ejs included", async () => {
  const files = {
    "views/a.ejs": `<%- include('../' + plugin.folder + '/' + plugin.form, { zone: 'top' }) %><% plugin.parts.forEach(part => { %><%- include('../' + plugin.folder + '/' + part.partial, { part }) %><% }) %>`,
    "plugins/books/partials/form.ejs": `<form class="<%= zone %>"><input name="isbn"></form>`,
    "plugins/games/partials/form.ejs": `<form class="<%= zone %>"><input name="ean"></form>`,
    "plugins/games/partials/cast.ejs": `<b><%= part.label %></b>`,
    "views/other/form.ejs": `<i>not one of them</i>`,
  };
  const written: Record<string, string[]> = {
    folder: ["plugins/books/partials", "plugins/games/partials"],
    form: ["form"],
    partial: ["cast.ejs"],
  };
  const r = await convertTemplate({
    entry: "views/a.ejs",
    load: (path) => Object.entries(files).find(([p]) => p === path)?.[1],
    list: (dir) =>
      Object.keys(files).filter((f) => dir === "" || f.startsWith(`${dir}/`)),
    written: (field) => {
      const texts = written[field];
      return texts && { texts, only: true };
    },
  });
  if (!r.ok) throw new Error(r.error.message);
  expect(r.value.report?.verified, JSON.stringify(r.value.report)).toBe(true);
  const page = code(r.value);
  expect(page).toContain('plugin.folder === "plugins/books/partials" ?');
  expect(page).toContain('part.partial === "cast.ejs" ?');
  expect(page).not.toContain("Other");
});

it("an attribute put together in a ternary: its quotes are escaped, or not", async () => {
  const r = await convert({
    "views/a.ejs": `<input <%= f.kind ? ('data-kind="' + f.kind + '"') : '' %>><a <%- f.url ? 'href="' + f.url + '" class="on"' : '' %>>x</a>`,
  });
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
  // &#34;: the value itself has the quotes
  expect(r.report?.results[0]?.status).toBe("equal");
  expect(JSON.stringify(r.report)).toContain("data-kind=&#34;");
});

it("a tag whose name is one of two", async () => {
  const r = await convert({
    "views/a.ejs": `<% cards.forEach(card => { const tag = card.href ? 'a' : 'div'; %><<%= tag %><% if (card.href) { %> href="/x<%= card.href %>"<% } %> class="card"><b><%= card.title %></b></<%= tag %>><% }) %>`,
  });
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
  expect(code(r)).toContain('tag === "a" ?');
  expect(code(r)).toContain("<div");
});

it("rows of two: what's read of a cell is the field's", async () => {
  const r = await convert({
    "views/a.ejs": `<% const rows = []; let pending = null;
for (const field of fields) {
  if (field.wide) { if (pending) { rows.push([pending]); pending = null; } rows.push([field]); }
  else if (pending) { rows.push([pending, field]); pending = null; }
  else pending = field;
}
if (pending) rows.push([pending]); %>
<% rows.forEach(row => { %><div class="n<%= row.length %>"><% row.forEach(f => { %><label><%= f.label %></label><% }) %></div><% }) %>`,
  });
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
  expect(printShape(r.props)).toContain("label: string | number;");
});

it("the template's own function that writes HTML", async () => {
  const r = await convert({
    "views/a.ejs": `<% const spine = (item, where = 'top') => { %><% if (!item.title) return; %><i class="<%= where %>"><%= item.title %></i><% }; %>
<% shelves.forEach(shelf => { const at = shelf.spine; %><div id="<%= at %>"><% shelf.standing.forEach(item => spine(item, shelf.name)) %><% if (shelf.first) { spine(shelf.first) } %></div><% }) %>
<% loose.forEach(row) %><% function row(x, i) { %><p><%= i %>: <%= x.label %></p><% } %>`,
  });
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
  const props = printShape(r.props);
  expect(props.match(/title\??: string \| number;/g)).toHaveLength(2);
  expect(props).toContain("label: string | number;");
});

it("one that calls itself stays refused", async () => {
  await expect(
    convert({
      "views/a.ejs": `<% function tree(n) { %><li><%= n.name %><% n.kids.forEach(k => tree(k)) %></li><% } %><% tree(root) %>`,
    }),
  ).rejects.toThrow("contains HTML");
});

const props = (template: string): string => {
  const nodes = parseTemplate(template);
  if (!nodes.ok) throw new Error(nodes.error.message);
  return JSON.stringify(inferProps(nodes.value));
};

it("escaped JSON shows every field; not when words are taken out of it", () => {
  const whole = (js: string): boolean =>
    props("<script>const x = <%- " + js + " %></script>").includes(
      '"whole":true',
    );
  expect(whole("JSON.stringify(xs).replace(/</g, '\\\\u003c')")).toBe(true);
  expect(
    whole(
      "JSON.stringify(xs).replace(/<\\/script/gi, '').replace(/\"/g, '&quot;')",
    ),
  ).toBe(true);
  expect(whole('JSON.stringify(xs).replace(/"email":"[^"]*"/g, \'\')')).toBe(
    false,
  );
  expect(whole("JSON.stringify(xs).replace(/[!-~]/g, '')")).toBe(false);
  expect(whole("JSON.stringify(xs).replace(secret, '')")).toBe(false);
});

it("a partial only asks whether it's there, the page prints it: text", async () => {
  const r = await convert({
    "views/a.ejs": "<h1><%= item.title %></h1><%- include('b', { item }) %>",
    "views/b.ejs": "<% if (item.title) { %><p>named</p><% } %>",
  });
  expect(printShape(r.props)).not.toContain("boolean");
  expect(r.report?.verified).toBe(true);
});

it("a list cut in two ways, and copies of one, are that list", async () => {
  const r = await convert({
    "views/a.ejs": `<% const shown = all ? covers.slice(0, 4) : covers.slice(0, 2);
const tags = [...new Set(names)]; %>
<% shown.forEach(c => { %><img src="<%= c.url %>"><% }) %>
<% tags.forEach(x => { %><i><%= x %></i><% }); %><% [...rows].reverse().forEach(r => { %><b><%= r.id %></b><% }) %>`,
  });
  const types = printShape(r.props);
  expect(types).toContain("url: string");
  expect(types).toContain("id: string");
  expect(types).toMatch(/names: \(?string/);
  expect(r.report?.verified).toBe(true);
});

it("a random id is made once per page, and proven", async () => {
  const r = await convert({
    "views/a.ejs":
      '<% const id = \'box\' + Math.random().toString(36).slice(2); %><label for="<%= id %>"><%= name %></label><input id="<%= id %>">',
  });
  expect(code(r)).toContain("const [id] = useState(");
  expect(code(r)).toMatch(/import \{[^}]*useState/);
  expect(r.report?.verified).toBe(true);
});

it("random on every draw isn't proven", async () => {
  const r = await convert({
    "views/a.ejs":
      '<% xs.forEach(x => { %><p id="<%= Math.random() %>"><%= x %></p><% }) %>',
  });
  expect(r.report?.verified).toBe(false);
});
