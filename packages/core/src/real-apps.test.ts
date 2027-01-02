// What the first try on four apps we'd never seen got wrong (2026-12-31).

import { expect, it } from "vitest";
import { convertTemplate } from "./convert";

async function convert(files: Record<string, string>) {
  const r = await convertTemplate({
    entry: "views/x.ejs",
    load: (p) => files[p],
  });
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  const [page] = r.value.files;
  return {
    code: page?.component.code ?? "",
    proven: r.value.report?.verified,
    warnings: r.value.warnings.map((w) => w.code),
  };
}
const page = (source: string) => convert({ "views/x.ejs": source });

it("texts[language], language from a list: a lookup table with known fields", async () => {
  const { code, proven } = await page(
    `<p><%= req.texts.name %></p><% languages.forEach((l) => { %><b><%= req.texts[l] %></b><% }) %>`,
  );
  expect(proven).toBe(true);
  expect(code).toContain("Record<string, string | number>");
});

it("rows[i] with a counter is still a list", async () => {
  const { code } = await page(
    `<% for (let i = 0; i < rows.length; i++) { %><b><%= rows[i].name %></b><% } %>`,
  );
  expect(code).not.toContain("Record<");
});

it("Alpine: @click is written as x-on:click; names with a dot; not renamed in SVG", async () => {
  const { code, proven } = await page(
    `<div x-data="{ open: false }" @click.away="open = false"><button @click="open = !open" x-show.transition="open"><svg><path x-show="!open" d="M0 0" stroke-linecap="round "></path></svg></button></div>`,
  );
  expect(proven).toBe(true);
  expect(code).toContain('x-on:click="open = !open"');
  expect(code).toContain('"x-on:click.away"');
  expect(code).toContain('"x-show.transition"');
  expect(code).toContain('strokeLinecap="round"');
});

it("@click without Alpine (Vue) isn't renamed, and isn't proven", async () => {
  const { code, proven } = await page(`<button @click="go">Go</button>`);
  expect(code).not.toContain("x-on:");
  expect(proven).toBe(false);
});

it('href="<%- id %>": proven, with a warning about quotes', async () => {
  const { proven, warnings } = await page(`<a href="/view/<%- id %>">x</a>`);
  expect(proven).toBe(true);
  expect(warnings).toContain("RAW_ATTRIBUTE");
});

it("attributes written by a template literal, or kept in a variable", async () => {
  const { code, proven } = await page(
    '<a class="b" <%- url ? `href="/go/${url}" title="Go"` : "" %>>x</a><% let on = dark ? "checked" : "" %><input type="checkbox" <%= on %>>',
  );
  expect(proven).toBe(true);
  expect(code).toMatch(/href=\{url \? `\/go\/\$\{url/);
  expect(code).toContain("defaultChecked={Boolean(dark)}");
});

it("a script after </body>, with a <div> still open: it goes in the div", async () => {
  const { proven, warnings } = await page(
    `<!DOCTYPE html><html><head><title>x</title></head><body><div id="a"><p>Hi</p></body></html><script>go()</script>`,
  );
  expect(proven).toBe(true);
  expect(warnings).toContain("REPAIRED_HTML");
});

it("a </li> or </span> that closes nothing is ignored; </p> makes an empty paragraph", async () => {
  expect((await page(`<ul><li>a</li></li></ul><i>x</i></span>`)).proven).toBe(
    true,
  );
  const { proven, code } = await page(`<div>a</p></div>`);
  expect(proven).toBe(true);
  expect(code).toMatch(/<p \/>|<p><\/p>/);
});

it("preload links in any order; a comment in a style attribute", async () => {
  const { proven } = await page(
    `<html><head><title>x</title><link rel="manifest" href="/m.json"><link rel="preload" href="/a.png" as="image"><link rel="preload" href="/a.css" as="style"><link rel="stylesheet" href="/a.css"></head><body><p style="color: red; /* big */ top: 1px">x</p></body></html>`,
  );
  expect(proven).toBe(true);
});

it("code TypeScript takes: URLSearchParams, a split, an empty object, `false ?`", async () => {
  const { code } = await page(
    `<% const p = new URLSearchParams(); p.set("a", action); const [first, ...rest] = name.split("-"); const seen = {}; seen[first] = 1; %><% if (false) { %><%= user.x %><% } %><p><%= p.toString() + first.toUpperCase() + rest.length %></p>`,
  );
  expect(code).toContain("action: string;");
  expect(code).toContain('[first = "", ...rest]');
  expect(code).toContain("seen: Record<string, any>");
  expect(code).toContain("false as boolean");
});
