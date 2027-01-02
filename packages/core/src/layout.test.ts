import ejsLayouts from "express-ejs-layouts";
import { describe, expect, it } from "vitest";
import { convertTemplate, type ConvertInput } from "./convert";
import type { Taken } from "./parsers/layout";
import { renderEjs } from "./verify/render-ejs";

const MAIN = `<!DOCTYPE html><html><head><title><%= title %></title><%- style %></head>
<body><main><%- body %></main><aside><%- defineContent("side") %></aside><%- script %></body></html>`;
const HOME = `<style>h1 { color: red }</style>
<h1><%= title %></h1><div><script>go(1)</script></div>
<% if (admin) { %><script>go(2)</script><% } %>
<%- contentFor("side") %>
<p><%= note %></p>`;
const takes: Taken[] = ["script", "style"];
const files = { "views/home.ejs": HOME, "views/main.ejs": MAIN };

const convert = async (more: Partial<ConvertInput> = {}) => {
  const all: Record<string, string> = files;
  const r = await convertTemplate({
    entry: "views/home.ejs",
    load: (p) => all[p],
    layout: "views/main.ejs",
    layoutTakes: takes,
    ...more,
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

it("a page in an express-ejs-layouts layout: one component, proven", async () => {
  const { report, files: out, props } = await convert();
  expect(report?.verified).toBe(true);
  expect(Object.keys(props).sort()).toEqual(["admin", "note", "title"]);
  const code = out[0]?.component.code ?? "";
  expect(code).toContain("<aside>");
  expect(code).not.toMatch(/contentFor|defineContent|body\b.*dangerously/);
  // moved to where the layout prints them
  expect(code.indexOf("go(1)")).toBeGreaterThan(code.indexOf("</aside>"));
});

it("the proof renders what the package itself renders", () => {
  const data = { title: "T", admin: true, note: "n" };
  const mine = renderEjs("views/home.ejs", files, data, {
    path: "views/main.ejs",
    takes,
  });
  if (!mine.ok) throw new Error(mine.error.message);
  // the real package, around a res.render that reads from `files`
  const sent: string[] = [];
  const settings: Record<string, unknown> = {
    layout: "main",
    "layout extractScripts": true,
    "layout extractStyles": true,
  };
  const res: Parameters<typeof ejsLayouts>[1] = {
    locals: {},
    render(view, options, done) {
      const r = renderEjs(`views/${view}.ejs`, files, options);
      if (!r.ok) throw new Error(r.error.message);
      if (done) done(null, r.value);
      else sent.push(r.value);
    },
  };
  ejsLayouts({ app: { get: (name) => settings[name] } }, res, () => undefined);
  res.render("home", data);
  expect(sent).toEqual([mine.value]);
});

describe("a page that closes an element of its layout (TradeByte)", () => {
  it("is read together with the layout, as the browser gets it", async () => {
    const files: Record<string, string> = {
      "views/layouts/main.ejs": `<html><head><title>T</title></head><body><div class="row"><%- include('../partials/nav') %> <%- body %></div><script src="/a.js"></script></body></html>`,
      "views/partials/nav.ejs": `<nav><%= user %></nav>`,
      "views/market.ejs": `<section><p><%= price %></p></section></div><aside>x</aside>`,
    };
    const r = await convertTemplate({
      entry: "views/market.ejs",
      load: (p) => files[p],
      layout: "views/layouts/main.ejs",
      shell: "fragment",
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.results.filter((x) => x.status !== "equal")).toEqual(
      [],
    );
    expect(r.value.report?.verified).toBe(true);
    expect(r.value.warnings.map((w) => w.code)).toContain("REPAIRED_HTML");
  });
});
