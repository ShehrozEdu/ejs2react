// Parts of a page the proof never got to (ADR-080), and what came out once it
// did: real Chrome showed a dashboard that crashed while the proof said fine.
import { expect, it } from "vitest";
import { convertTemplate } from "./convert";
import { inferProps } from "./infer/infer";
import { printShape } from "./infer/types";
import { parseTemplate } from "./parsers/parse";

async function convert(files: Record<string, string>) {
  const r = await convertTemplate({
    entry: "views/a.ejs",
    load: (path) => files[path],
    list: (dir) => Object.keys(files).filter((f) => f.startsWith(`${dir}/`)),
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

const WIDGETS = {
  "views/a.ejs": `<% entries.forEach(e => { if (e.ready && !e.empty) { %><section><%- include('widgets/' + e.type, { data: e.data }) %></section><% } else { %><i>empty</i><% } }) %>`,
  "views/widgets/stat.ejs": `<b><%= data.total %></b>`,
  "views/widgets/latest.ejs": `<% const items = data || []; %><ul><% items.forEach(x => { %><li><%= x.title %></li><% }) %></ul>`,
};

it("widgets with one name for an object and a list: each gets its own kind", async () => {
  const r = await convert(WIDGETS);
  expect(printShape(r.props)).toMatch(/\} & \{\s+title: [^}]+\}\[\]/);
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
  // (`ready && !empty`: never so when all booleans are the same)
  expect(r.unproven).toEqual([]);
});

it("says which parts no data got to", async () => {
  const r = await convert({
    "views/a.ejs": `<h1><%= title %></h1>\n<% if (title.startsWith('zz') && title.length === 3) { %><p>x</p><% } %>`,
  });
  expect(r.report?.verified).toBe(true);
  expect(r.unproven).toEqual([{ file: "views/a.ejs", line: 2 }]);
});

it("finds data for a guest, a count and a field read by its name", async () => {
  const r = await convert({
    "views/a.ejs": `<%- include('menu') %><p><%= user && user.name %></p><% list.slice(0, options.count).forEach(x => { %><i><%= x.name %></i><% }) %><% fields.forEach(f => { if (item[f.name]) { %><b><%= item[f.name] %></b><% } }) %><p><%= item.title %></p>`,
    "views/menu.ejs": `<% if (locals.user) { %><a><%= user.name %></a><% } else if (locals.isShared) { %>shared<% } else { %>guest<% } %>`,
  });
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
  expect(r.unproven).toEqual([]);
});

it("the same template always gets the same data", async () => {
  const [a, b] = [await convert(WIDGETS), await convert(WIDGETS)];
  expect(JSON.stringify(a.datasets)).toBe(JSON.stringify(b.datasets));
});

it("an empty --x in a style is a value, not nothing", async () => {
  const r = await convert({
    "views/a.ejs": `<p style="--bg: <%= bg %>; color: <%= color %>">x</p>`,
  });
  expect(r.report?.verified, JSON.stringify(r.report)).toBe(true);
});

it("plugins.flatMap(p => p.actions || []): a list of actions", () => {
  const nodes = parseTemplate(
    "<% const all = plugins.flatMap(p => p.actions || []); all.forEach(a => { %><b><%= a.label %></b><% }) %>",
  );
  if (!nodes.ok) throw new Error(nodes.error.message);
  expect(printShape(inferProps(nodes.value))).toMatch(
    /actions\??: \{\s+label: string \| number;\s+\}\[\]/,
  );
});
