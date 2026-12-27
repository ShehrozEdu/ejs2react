import { describe, expect, it } from "vitest";
import { collectTemplates, verifyComponent } from "./verify-component";

/** A `while` with HTML inside: ejs2react can't convert it (UNSUPPORTED_BLOCK). */
const WHILE = `<ul><% let i = 0; while (i < items.length) { %><li><%= items[i] %></li><% i++; } %></ul>`;

/** What an AI tool (or a person) would write for it. */
const GOOD = `export default function List({ items }: { items: string[] }) {
  return <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}`;

const DATA = [
  { name: "two", data: { items: ["a", "<b> & 'c'"] } },
  { name: "none", data: { items: [] } },
];

const loader =
  (files: Record<string, string>) =>
  (path: string): string | undefined =>
    files[path];

describe("verifyComponent", () => {
  it("proves a hand-written component renders the same as a template ejs2react can't convert", async () => {
    const r = await verifyComponent({
      entry: "views/list.ejs",
      load: loader({ "views/list.ejs": WHILE }),
      component: { entry: "List", modules: { List: GOOD } },
      datasets: DATA,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report.verified).toBe(true);
    expect(r.value.report.results.map((x) => x.status)).toEqual([
      "equal",
      "equal",
    ]);
    expect(r.value.inferred).toBe(false);
  });

  it("reports what a wrong component gets wrong", async () => {
    const wrong = GOOD.replace("<li key={i}>", '<li key={i} className="x">');
    const r = await verifyComponent({
      entry: "views/list.ejs",
      load: loader({ "views/list.ejs": WHILE }),
      component: { entry: "List", modules: { List: wrong } },
      datasets: DATA,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report.verified).toBe(false);
    const [first] = r.value.report.results;
    expect(first?.status).toBe("different");
    if (first?.status !== "different") return;
    expect(first.diffs[0]).toMatchObject({
      kind: "attr",
      path: "ul > li[1]",
      name: "class",
    });
  });

  it('shell "fragment": an app page renders what\'s inside <body>, not the document around it', async () => {
    const page = `<!doctype html><html lang="en"><head><title>List</title></head><body class="app">${WHILE}</body></html>`;
    const fragment = GOOD.replace(
      "return <ul>",
      "return <><title>List</title><ul>",
    ).replace("</ul>;", "</ul></>;");
    const check = (shell?: "fragment") =>
      verifyComponent({
        entry: "views/list.ejs",
        load: loader({ "views/list.ejs": page }),
        component: { entry: "List", modules: { List: fragment } },
        datasets: DATA,
        ...(shell ? { shell } : {}),
      });
    const app = await check("fragment");
    if (!app.ok) throw new Error(app.error.message);
    expect(app.value.report.verified).toBe(true);
    // As a whole document, <html lang> and <body class> are missing.
    const document = await check();
    if (!document.ok) throw new Error(document.error.message);
    expect(document.value.report.verified).toBe(false);
  });

  it("needs data when the template can't be converted (nothing to infer props from)", async () => {
    const r = await verifyComponent({
      entry: "views/list.ejs",
      load: loader({ "views/list.ejs": WHILE }),
      component: { entry: "List", modules: { List: GOOD } },
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("NEEDS_DATA");
    expect(r.error.message).toContain("UNSUPPORTED_BLOCK");
  });

  it("infers test data when the template converts, and checks the component with it", async () => {
    const r = await verifyComponent({
      entry: "views/hi.ejs",
      load: loader({
        "views/hi.ejs": `<% if (user) { %><p>Hi <%= user.name %></p><% } else { %><p>Sign in</p><% } %>`,
      }),
      component: {
        entry: "Hi",
        modules: {
          Hi: `export default function Hi({ user }: { user?: { name: string } }) {
  return user ? <p>Hi {user.name}</p> : <p>Sign in</p>;
}`,
        },
      },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.inferred).toBe(true);
    expect(r.value.datasets.map((d) => d.name)).toEqual([
      "full",
      "empty",
      "single",
      "all false",
    ]);
    expect(r.value.report.verified).toBe(true);
  });

  it("renders the template's partials and the component's own imports", async () => {
    const r = await verifyComponent({
      entry: "views/page.ejs",
      load: loader({
        "views/page.ejs": `<%- include('partials/title', { text: "Hello" }) %>${WHILE}`,
        "views/partials/title.ejs": `<h1><%= text %></h1>`,
      }),
      component: {
        entry: "Page",
        modules: {
          Page: `import Title from "./parts/Title";
import List from "./List";
export default function Page({ items }: { items: string[] }) {
  return <><Title text="Hello" /><List items={items} /></>;
}`,
          "parts/Title": `export default function Title({ text }: { text: string }) { return <h1>{text}</h1>; }`,
          List: GOOD,
        },
      },
      datasets: DATA,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.templates).toEqual([
      "views/page.ejs",
      "views/partials/title.ejs",
    ]);
    expect(r.value.report.verified).toBe(true);
  });

  it("a component that throws is reported, not thrown", async () => {
    const r = await verifyComponent({
      entry: "views/list.ejs",
      load: loader({ "views/list.ejs": WHILE }),
      component: {
        entry: "List",
        modules: {
          List: `export default function List() { throw new Error("boom"); }`,
        },
      },
      datasets: DATA,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report.results[0]).toMatchObject({
      status: "react-failed",
    });
    expect(r.value.report.verified).toBe(false);
  });
});

describe("collectTemplates", () => {
  it("follows includes (also old-style ones) without needing the template to convert", () => {
    const r = collectTemplates(
      "views/a.ejs",
      loader({
        "views/a.ejs": `<% include parts/b %><% while (x) { %><%- include("parts/c.ejs") %><% } %>`,
        "views/parts/b.ejs": `<%- include('../a') %>`,
        "views/parts/c.ejs": `c`,
      }),
    );
    if (!r.ok) throw new Error(r.error.message);
    expect(Object.keys(r.value)).toEqual([
      "views/a.ejs",
      "views/parts/b.ejs",
      "views/parts/c.ejs",
    ]);
  });

  it("a missing partial is INCLUDE_NOT_FOUND", () => {
    const r = collectTemplates(
      "views/a.ejs",
      loader({ "views/a.ejs": `<%- include('nope') %>` }),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({
      code: "INCLUDE_NOT_FOUND",
      file: "views/a.ejs",
    });
  });
});
