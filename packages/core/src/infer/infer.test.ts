import { describe, expect, it } from "vitest";
import { parseTemplate } from "../parsers/parse";
import { makeDatasets } from "../testdata/make";
import { inferProps } from "./infer";
import {
  mergeInferred,
  mergeShapes,
  printShape,
  type Inferred,
  type Shape,
} from "./types";

function props(source: string): string {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return printShape(inferProps(r.value));
}

/** One set of the test data a page's types give. */
function testData(source: string, name: string): unknown {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return makeDatasets(inferProps(r.value)).find((d) => d.name === name)?.data;
}

const lines = (...l: string[]): string =>
  `{\n${l.map((x) => `  ${x}`).join("\n")}\n}`;

describe("lookup tables read by key (TeamHub's password leak)", () => {
  it("Object.entries(x): the values have a type, whatever happens in between", () => {
    expect(
      props(
        `<% Object.entries(byRole).sort(([a], [b]) => a.localeCompare(b)).forEach(([role, people]) => { %>
<h2><%= role %> <%= people.length %></h2><%= people.map(p => p.name).join(', ') %><% }) %>`,
      ),
    ).toBe(
      lines("byRole: Record<string, {", "  name: string | number;", "}[]>;"),
    );
  });

  it("Object.values(x), and for…in / Object.keys(x) with x[key]", () => {
    expect(
      props("<% Object.values(m).forEach(v => { %><%= v.a %><% }) %>"),
    ).toBe(lines("m: Record<string, {", "  a: string | number;", "}>;"));
    const stats = "stats: Record<string, string | number>;";
    expect(
      props("<% for (const k in stats) { %><%= k %><%= stats[k] %><% } %>"),
    ).toBe(lines(stats));
    expect(
      props("<% Object.keys(stats).forEach(k => { %><%= stats[k] %><% }) %>"),
    ).toBe(lines(stats));
  });

  it("an index is still an index: xs[i] in a counted loop", () => {
    expect(
      props(
        "<% for (let i = 0; i < xs.length; i++) { %><%= xs[i].name %><% } %>",
      ),
    ).toBe(lines("xs: {", "  name: string | number;", "}[];"));
  });
});

describe("JSON.stringify(x) on the page: the old page showed all of x", () => {
  const typeOf = (source: string): Inferred | undefined => {
    const r = parseTemplate(source);
    if (!r.ok) throw new Error(r.error.message);
    return inferProps(r.value).x?.type;
  };
  it("printed: whole", () => {
    expect(
      typeOf("<script>const d = <%- JSON.stringify(x) %>;</script>"),
    ).toEqual({ kind: "unknown", whole: true });
    expect(
      typeOf(`<a data-x='<%= JSON.stringify(x) %>'><%= x.name %></a>`),
    ).toMatchObject({ kind: "object", whole: true });
  });
  it("not printed (a log line), or filtered: not whole", () => {
    expect(typeOf("<% console.log(JSON.stringify(x)) %>")).toEqual({
      kind: "unknown",
    });
    expect(typeOf("<%= JSON.stringify(x, ['id']) %>")).toEqual({
      kind: "unknown",
    });
    expect(typeOf("<%= JSON.stringify(x).length %>")).toEqual({
      kind: "unknown",
    });
  });
});

describe("small signs of a type (TeamHub)", () => {
  it("x || 24 is a number; 'a'.repeat(n) needs a number", () => {
    expect(props(`<i style="width: <%= size || 24 %>px"></i>`)).toBe(
      lines("size?: number;"),
    );
    expect(props("<%= '!'.repeat(n) %>")).toBe(lines("n: number;"));
  });

  it("', ' + x.name + '!': text", () => {
    expect(props("<%= x.a ? ', ' + x.a.name + ' ' + x.b : '' %>")).toBe(
      lines(
        "x: {",
        "  a?: {",
        "    name: string | number;",
        "  };",
        "  b: string | number;",
        "};",
      ),
    );
  });

  it("status.includes(key), and nothing else: a list", () => {
    expect(
      props(
        `<% cols.forEach(({ key }) => { %><p class="<%= status.includes(key) ? 'on' : '' %>"><%= key %></p><% }) %>`,
      ),
    ).toBe(
      lines(
        "cols: {",
        "  key: string | number;",
        "}[];",
        "status: (string | number)[];",
      ),
    );
    expect(props("<%= s %><%= s.includes('x') ? 1 : 2 %>")).toBe(
      lines("s: string;"),
    );
  });

  it("URLSearchParams and URL are globals, not data", () => {
    expect(
      props(
        "<%= new URLSearchParams({ q }).toString() %><%= new URL(u).host %>",
      ),
    ).not.toContain("URL");
  });
});

describe("inferProps", () => {
  it("printed values are string | number", () => {
    expect(props("<h1><%= title %></h1>")).toBe(
      lines("title: string | number;"),
    );
  });

  it("typeof x === 'string' next to x.field: a string or an object", () => {
    const list = `<% items.forEach(function (item) { %>
<% if (typeof item === 'string') { %><%= item %><% } else { %><%= item.name %><% } %>
<% }) %>`;
    expect(props(list)).toBe(
      lines("items: (string | {", "  name: string | number;", "})[];"),
    );
    // reversed operands and !== mean the same; user.name runs when user is
    // undefined too (typeof undefined !== "string"), so user is required
    expect(props(`<%= 'string' !== typeof user ? user.name : user %>`)).toBe(
      lines("user: string | {", "  name: string | number;", "};"),
    );
  });

  it("a local from filter/slice is the same list: its fields type the data", () => {
    const source = `<% const inCat = products.filter(function (p) { return p.on; }); %>
<% inCat.slice(0, 3).forEach(function (p) { %><a href="<%= p.slug %>"><%= p.name %></a><% }) %>`;
    expect(props(source)).toBe(
      lines(
        "products: {",
        "  name: string | number;",
        "  on: boolean;", // only tested, by the filter callback
        "  slug: string;",
        "}[];",
      ),
    );
  });

  it("values read with a computed key: Record<string, T>", () => {
    expect(
      props(
        "<% cats.forEach(function (c) { %><b><%= counts[c.slug] || 0 %></b><% }) %>",
      ),
    ).toBe(
      lines(
        "cats: {",
        "  slug: string | number;",
        "}[];",
        "counts: Record<string, number>;",
      ),
    );
  });

  it("x !== null: T | null (not optional), so the check narrows it", () => {
    expect(
      props("<% if (p.sale !== null) { %><b><%= p.sale * 2 %></b><% } %>"),
    ).toBe(lines("p: {", "  sale: number | null;", "};"));
  });

  it("a === b between two data values: they share a type", () => {
    // cat is tested (so optional), and compared with a string: a string
    expect(
      props(
        `<a href="<%= c.slug %>">x</a><% if (c.slug === cat) { %>!<% } %><%= cat ? 'yes' : 'no' %>`,
      ),
    ).toBe(lines("c: {", "  slug: string;", "};", "cat?: string;"));
    // a ?? b too
    expect(props("<%= x.n * 2 %><%= x.m ?? x.n %>")).toBe(
      lines("x: {", "  m?: number;", "  n: number;", "};"),
    );
  });

  it("helper arguments are printable; reduce's second parameter is an element", () => {
    expect(props("<%= fmt(o.total) %>")).toBe(
      lines(
        "fmt: (...args: any[]) => any;",
        "o: {",
        "  total: string | number;",
        "};",
      ),
    );
    expect(
      props("<%= xs.reduce(function (s, x) { return s + x.n; }, 0) %>"),
    ).toBe(lines("xs: {", "  n: number;", "}[];"));
  });

  it("read unguarded somewhere: required, even if tested elsewhere", () => {
    expect(props("<% if (user) { %>hi<% } %><p><%= user.name %></p>")).toBe(
      lines("user: {", "  name: string | number;", "};"),
    );
    // only read inside the guard: optional
    expect(props("<% if (user) { %><p><%= user.name %></p><% } %>")).toBe(
      lines("user?: {", "  name: string | number;", "};"),
    );
    expect(props("<%= user && user.name ? user.name : 'Guest' %>")).toBe(
      lines("user?: {", "  name?: string | number;", "};"),
    );
  });

  it("Math.min.apply(null, xs.map(…)): the mapped values are numbers", () => {
    expect(
      props(
        "<%= Math.min.apply(null, ps.map(function (p) { return p.a ?? p.b; })) %>",
      ),
    ).toBe(lines("ps: {", "  a?: number;", "  b: number;", "}[];"));
  });

  it("const x = user.name: x is user.name", () => {
    expect(props("<% const n = user.name; %><p><%= n %></p>")).toBe(
      lines("user: {", "  name: string | number;", "};"),
    );
  });

  it("loops make arrays; item fields make object types", () => {
    expect(
      props("<% users.forEach(function (u) { %><li><%= u.name %></li><% }) %>"),
    ).toBe(lines("users: {", "  name: string | number;", "}[];"));
  });

  it("for…of with destructuring", () => {
    expect(
      props(
        "<% for (const { id, label } of items) { %><%= label %><%= id * 2 %><% } %>",
      ),
    ).toBe(
      lines("items: {", "  id: number;", "  label: string | number;", "}[];"),
    );
  });

  it("comparisons and arithmetic give numbers and strings", () => {
    expect(props('<% if (count > 0 && role === "admin") { %>x<% } %>')).toBe(
      lines("count: number;", "role: string;"),
    );
  });

  it("a tested value with fields is optional", () => {
    expect(props("<% if (user) { %><%= user.name %><% } %>")).toBe(
      lines("user?: {", "  name: string | number;", "};"),
    );
  });

  it("a value that is only tested is a boolean", () => {
    expect(props("<% if (loggedIn) { %>hi<% } %>")).toBe(
      lines("loggedIn: boolean;"),
    );
  });

  it("method calls tell strings and arrays apart", () => {
    expect(props("<%= name.toUpperCase() %><%= tags.join(', ') %>")).toBe(
      lines("name: string;", "tags: (string | number)[];"),
    );
  });

  it("a || b and a ?? b print a: it's a value, not a boolean", () => {
    expect(props("<%= name || 'anon' %><%= nick ?? '-' %>")).toBe(
      lines("name?: string | number;", "nick?: string | number;"),
    );
    expect(props('<a href="<%= url || "#" %>">x</a>')).toBe(
      lines("url?: string;"),
    );
  });

  it("a && b tests a and prints b; ternaries print both branches", () => {
    expect(props("<%= show && label %><%= big ? x : y %>")).toBe(
      lines(
        "big: boolean;",
        "label: string | number;",
        "show: boolean;",
        "x: string | number;",
        "y: string | number;",
      ),
    );
  });

  it("dates: Date methods and new Date()", () => {
    expect(
      props(
        "<%= post.at.getFullYear() %><%= new Date(created).toISOString() %>",
      ),
    ).toBe(lines("created: Date;", "post: {", "  at: Date;", "};"));
    expect(
      props(
        '<time datetime="<%= created %>"><%= new Date(created).getDay() %></time>',
      ),
    ).toBe(lines("created: string;"));
  });

  it("for…of over list.entries() types the item", () => {
    expect(
      props(
        "<% for (const [i, p] of posts.entries()) { %><%= i %><%= p.title %><% } %>",
      ),
    ).toBe(lines("posts: {", "  title: string | number;", "}[];"));
  });

  it("a conditional attribute's condition is tested", () => {
    expect(props("<input <%= done ? 'checked' : '' %>>")).toBe(
      lines("done: boolean;"),
    );
  });

  it("free functions are helpers", () => {
    expect(props("<%= formatDate(post.date) %>")).toBe(
      lines(
        "formatDate: (...args: any[]) => any;",
        "post: {",
        "  date: string | number;", // a helper's argument: printed by it
        "};",
      ),
    );
  });

  it("ignores locals, globals and loop variables", () => {
    expect(
      props(
        "<% const n = Math.max(a, 1) %><% for (const x of xs) { %><%= x %><%= n %><% } %>",
      ),
    ).toBe(lines("a: number;", "xs: (string | number)[];"));
  });

  it("locals.x is the same as x", () => {
    expect(props("<%= locals.title %>")).toBe(lines("title: string | number;"));
  });

  it("callbacks inside expressions see array items", () => {
    expect(props("<%= posts.filter(p => p.published).length %>")).toBe(
      lines("posts: {", "  published: boolean;", "}[];"),
    );
  });

  it(".length plus printing means a string", () => {
    expect(props("<% if (bio.length > 100) { %><%= bio %><% } %>")).toBe(
      lines("bio: string;"),
    );
  });
});

describe("mergeInferred", () => {
  it("narrows printable with a concrete type", () => {
    expect(mergeInferred({ kind: "printable" }, { kind: "number" })).toEqual({
      kind: "number",
    });
  });

  it("merges object fields, missing ones become optional", () => {
    const a: Shape = { name: { type: { kind: "string" }, optional: false } };
    const b: Shape = { age: { type: { kind: "number" }, optional: false } };
    expect(printShape(mergeShapes(a, b))).toBe(
      lines("age?: number;", "name?: string;"),
    );
  });

  it("a string and an object: string | object (data like ['a', { name }])", () => {
    const obj: Inferred = {
      kind: "object",
      fields: { name: { type: { kind: "string" }, optional: false } },
    };
    expect(mergeInferred(obj, { kind: "string" })).toEqual({
      ...obj,
      orString: true,
    });
    expect(mergeInferred({ kind: "printable" }, obj)).toEqual({
      ...obj,
      orString: true,
    });
    // kept when two objects merge
    expect(mergeInferred({ ...obj, orString: true }, obj)).toMatchObject({
      orString: true,
    });
  });

  it("gives up on real conflicts", () => {
    expect(
      mergeInferred(
        { kind: "string" },
        { kind: "array", of: { kind: "unknown" } },
      ),
    ).toEqual({
      kind: "unknown",
    });
  });
});

it("a key of an object the template wrote is text, also when it's tested", () => {
  expect(
    props(
      "<% if (error) { const texts = { a: 'x' }; %><%= texts[error] || 'y' %><% } %>",
    ),
  ).toBe(lines("error?: string | number;"));
});

describe("the data's own functions (ADR-062)", () => {
  const typeOf = (source: string, name = "t"): Inferred | undefined => {
    const r = parseTemplate(source);
    if (!r.ok) throw new Error(r.error.message);
    return inferProps(r.value)[name]?.type;
  };

  it("only what the template says goes in", () => {
    expect(
      typeOf(
        "<%= t('a') %><%= t(`b`, { n: 1, list: ['x', -2] }, undefined) %>",
      ),
    ).toEqual({ kind: "function", result: { kind: "printable" } });
  });

  it("something from the data goes in, directly or through a variable", () => {
    for (const code of [
      "t(user.email)",
      "t('kind.' + x)",
      "t('n', { count: list.length })",
      "t(`a${x}`)",
      "t(...xs)",
      "t(other())",
    ])
      expect(typeOf(`<%= ${code} %>`), code).toMatchObject({
        takesData: true,
      });
    expect(
      typeOf("<% const e = 'x' + user.email; %><%= t(e) %>"),
    ).toMatchObject({ takesData: true });
  });

  it("knows what the page does with the result", () => {
    expect(typeOf("<% if (t('a')) { %>b<% } %>")).toEqual({
      kind: "function",
      result: { kind: "boolean", tested: true },
    });
    expect(
      typeOf("<% t().forEach(x => { %><%= x.name %><% }) %>"),
    ).toMatchObject({ result: { kind: "array" } });
    expect(typeOf("<% const c = t('dark'); %><%= c.color %>")).toMatchObject({
      result: { kind: "object" },
    });
    expect(typeOf("<%= i18n.t('a') %>", "i18n")).toMatchObject({
      fields: {
        t: { type: { kind: "function", result: { kind: "printable" } } },
      },
    });
  });

  it("a value inside { … } is given to the function as it is", () => {
    expect(typeOf("<%= t('hi', { name: user.name }) %>", "user")).toMatchObject(
      {
        fields: {
          name: { type: { kind: "printable", opaque: "t", used: true } },
        },
      },
    );
  });
});

it("a running total: what's added is a number", () => {
  expect(
    props(
      "<% let total = 0; for (const i of cart) { %><%= i.price %><% total += i.price; } %><%= total %>",
    ),
  ).toBe(lines("cart: {", "  price: number;", "}[];"));
});

describe("text that looks like something else", () => {
  it("slice next to charAt, or printed: text", () => {
    expect(
      props("<%= s.name.charAt(0).toUpperCase() + s.name.slice(1) %>"),
    ).toBe(lines("s: {", "  name: string;", "};"));
    expect(props("<%= title.slice(0, 10) %>")).toBe(lines("title: string;"));
  });

  it("slice of a list stays a list", () => {
    expect(props("<% xs.slice(0, 3).forEach(x => { %><%= x.t %><% }) %>")).toBe(
      lines("xs: {", "  t: string | number;", "}[];"),
    );
  });

  it("encodeURIComponent takes text or a number", () => {
    expect(props('<a href="/s?q=<%= encodeURIComponent(q) %>">x</a>')).toBe(
      lines("q: string | number;"),
    );
  });

  it("JSON.parse(x): text, and what it holds is known", () => {
    const source =
      "<% let xs = []; try { xs = JSON.parse(s.list); } catch {} %><% xs.forEach(x => { %><%= x.name.trim() %><% }) %>";
    expect(props(source)).toContain("list: string;");
    expect(testData(source, "single")).toEqual({
      s: { list: '[{"name":"name"}]' },
    });
  });
});

it("one item of a list: at(), pop()", () => {
  expect(props("<% const l = xs.at(-1); %><%= l.t %>")).toBe(
    lines("xs: {", "  t: string | number;", "}[];"),
  );
  expect(props("<%= xs.pop().t %>")).toContain("t: string | number;");
});

it("a function's list: what the page reads of it is known", () => {
  expect(
    props("<% menu().filter(m => m.on).forEach(m => { %><%= m.t %><% }) %>"),
  ).toContain("menu: (...args: any[]) => {");
});

it("a condition with one value from the data stands for it", () => {
  expect(
    props(
      "<% const xs = ui ? ui.menu() : []; xs.filter(m => m.on).forEach(m => { %><%= m.t %><% }) %>",
    ),
  ).toMatch(/menu: \(\.\.\.args: any\[\]\) => \{\s+on: boolean;\s+t: string/);
});

it("sort((a, b) => …): both are items of the list", () => {
  expect(props("<%= xs.sort((a, b) => a.n - b.n).length %>")).toBe(
    lines("xs: {", "  n: number;", "}[];"),
  );
});
