// What an attacker (or a curious user) could get from a converted app that
// the original app didn't give them. Each test is something found in the
// security review of 2026-12-26 (ADR-052).
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openPage } from "./open-page";

const RUNTIME = join(import.meta.dirname, "../../runtime/server");
const require = createRequire(import.meta.url);

// Just enough of Express's types for these tests (express is plain JS here)
type Res = {
  render: (view: string, data?: object) => void;
  json: (body: unknown) => void;
  status: (code: number) => Res;
  send: (body: string) => void;
};
type Req = { query: Record<string, string> };
type App = {
  use: (h: (...args: never[]) => void) => void;
  get: (path: string, h: (req: Req, res: Res) => void) => void;
  set: (key: string, value: unknown) => void;
  locals: Record<string, unknown>;
  listen: (port: number, ready: () => void) => Server;
};
const express = require("express") as () => App;

const text = { type: { kind: "printable" }, optional: false };
// t() gets the value as it is
const given = {
  type: { kind: "printable", used: true, opaque: "t" },
  optional: false,
};
const bool = { type: { kind: "boolean" }, optional: false };
const fn = { type: { kind: "function" }, optional: false };
const object = (fields: object) => ({
  type: { kind: "object", fields },
  optional: false,
});
const list = (fields: object) => ({
  type: { kind: "array", of: { kind: "object", fields } },
  optional: false,
});

const printed = { kind: "printable" };
const VIEWS: Record<
  string,
  { source: string; props: object; answers?: object }
> = {
  "views/login.ejs": {
    source: `<h1><%= t('title') %></h1><%= t('hi', { name: who.name, at: who.at }) %><%= on('beta') %><% if (user.can('edit')) { %>EDIT<% } %><% if (isAdmin) { %><%= t('admin') %><% } %><%= t('none') %>`,
    props: {
      who: object({ name: given, at: given }),
      isAdmin: bool,
      user: object({ can: fn, name: text }),
      t: fn,
      on: fn,
    },
    answers: {
      t: printed,
      on: printed,
      "user.can": { kind: "boolean" },
    },
  },
  "views/hidden.ejs": {
    source:
      "<% if (who.mail && icon(who.mail)) { %><img src='<%= icon(who.mail) %>'><% } %><b><%= who.name %></b><%= size(who.name, 2) %><%= icon(who.none) %>",
    props: {
      who: object({
        mail: { type: { kind: "printable", used: true, sealed: true } },
        none: { type: { kind: "printable", used: true, sealed: true } },
        name: given,
      }),
      icon: fn,
      size: fn,
    },
    answers: {
      icon: { ...printed, sealedAt: [0] },
      size: { ...printed, shownAt: [0] },
    },
  },
  "views/unshown.ejs": {
    source:
      "<% if (isAdmin) { %><%= mail %><% } %><img src='<%= icon(mail) %>'>",
    props: { mail: given, isAdmin: bool, icon: fn },
    answers: { icon: { ...printed, shownAt: [0] } },
  },
  // the same, as ejs2react types it now: hidden from who doesn't see it
  "views/for-admins.ejs": {
    source:
      "<% if (isAdmin) { %><%= mail %><% } %><img src='<%= icon(mail) %>'>",
    props: {
      mail: { ...given, type: { ...given.type, sealed: "unshown" } },
      isAdmin: bool,
      icon: fn,
    },
    answers: { icon: { ...printed, sealedAt: [0], shownAt: [0] } },
  },
  "views/whole.ejs": {
    source:
      "<% const open = users.filter((u) => u.open); %><script>const users = <%- JSON.stringify(open) %>; const api = <%- JSON.stringify(status()) %>;</script>",
    props: {
      users: {
        type: { kind: "array", of: { kind: "unknown" }, whole: true },
        optional: false,
      },
      status: fn,
    },
    answers: { status: { kind: "unknown", whole: true } },
  },
  "views/asked.ejs": {
    source:
      "<% if (plugin.cover) { %>COVER<% } %><% if (plugin.store) { %>STORE<% } %><% if (owner()) { %>OWNED<% } %><%= plugin.name %>",
    props: {
      plugin: object({
        cover: { type: { kind: "boolean", tested: true }, optional: false },
        store: { type: { kind: "boolean", tested: true }, optional: false },
        name: text,
      }),
      owner: fn,
    },
    answers: { owner: { kind: "boolean", tested: true } },
  },
  "views/kinds.ejs": {
    source: "<%= data.total %><% [].concat(data).map(x => x.title) %>",
    props: { data: object({ total: text }) },
  },
  "views/online.ejs": {
    source:
      "<%= online.size %><%= online.has(name) ? 'on' : 'off' %><%= ages.get(name) %>",
    props: {
      name: text,
      online: object({ size: text, has: fn }),
      ages: object({ get: fn }),
    },
    answers: {
      "online.has": { kind: "boolean", sealedAt: [0] },
      "ages.get": { ...printed, sealedAt: [0] },
    },
  },
  "views/once.ejs": {
    source: "<p><%= next() %></p>",
    props: { next: fn },
    answers: { next: printed },
  },
  "views/menu.ejs": {
    source: `<% menu().filter(m => !m.admin || isAdmin).forEach(m => { %><%= m.label %><% if (isAdmin) { %><%= m.key %><% } %><% }) %><%= menu()[0].hint %>`,
    props: { isAdmin: bool, menu: fn },
    answers: {
      menu: {
        kind: "array",
        of: object({ admin: bool, label: text, key: text, hint: text }).type,
      },
    },
  },
  "views/node.ejs": {
    source:
      "<%= process.env.EJS2REACT_SHOWN %><%= global.shop.menu()[0].t %><%= shopName %>",
    props: {
      process: object({ env: object({ EJS2REACT_SHOWN: text }) }),
      global: object({ shop: object({ menu: fn }) }),
      shopName: text,
    },
    answers: {
      "global.shop.menu": { kind: "array", of: object({ t: text }).type },
    },
  },
  "views/moving.ejs": {
    source: "<%= tick().n %><%= tick().n %>",
    props: { tick: fn },
    answers: { tick: object({ n: text }).type },
  },
  "views/person.ejs": {
    source: `<h1><%= person.name %></h1><% if (isAdmin) { %><p><%= person.salary %> <%= note %></p><% } %><%- include('partials/tail', { who: person }) %>`,
    props: {
      person: object({ name: text, salary: text, phone: text }),
      isAdmin: bool,
      note: text,
    },
  },
  "views/list.ejs": {
    source: `<% people.filter(p => p.visible).sort((a, b) => a.n - b.n).forEach(p => { %><%= p.name %><% }) %><%= people.length %><%= late(people[0]) %>`,
    props: {
      people: list({ visible: bool, n: text, name: text, due: text }),
      late: fn,
    },
  },
  "views/text.ejs": { source: "<p><%= text %></p>", props: { text } },
  "views/broken.ejs": {
    source: "<p><%= a.b.c %></p>",
    props: { a: object({ b: object({ c: text }) }) },
  },
};
const PARTIAL = `<% if (who.isBoss) { %><%= who.phone %><% } %>`;

let root: string;
let base: string;
let count = 0;
let server: Server;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "ejs2react-security-"));
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  for (const [path, v] of Object.entries(VIEWS)) write(path, v.source);
  write("views/partials/tail.ejs", PARTIAL);
  write(
    "dist/index.html",
    '<html><head><title>x</title></head><body><div id=root></div><script src="/assets/a.js"></script></body></html>',
  );
  write(
    "ejs2react/views.json",
    JSON.stringify({
      webDist: "dist",
      views: Object.fromEntries(
        Object.entries(VIEWS).map(([k, v]) => [
          k,
          { props: v.props, answers: v.answers },
        ]),
      ),
    }),
  );
  cpSync(
    join(RUNTIME, "ejs2react-server.cjs"),
    join(root, "ejs2react/server.cjs"),
  );
  cpSync(
    join(RUNTIME, "ejs2react-reads.cjs"),
    join(root, "ejs2react/reads.cjs"),
  );

  const app = express();
  (require(join(root, "ejs2react/server.cjs")) as (app: App) => void)(app);
  app.set("views", join(root, "views"));
  app.set("view engine", "ejs");
  // the helper reads a field the template never names
  app.locals.late = (p: { due: string }) => (p.due < "2026" ? "late" : "");
  app.get("/person", (req, res) => {
    res.render("person", {
      isAdmin: req.query.admin === "1",
      note: "NOTE",
      person: { name: "Ann", salary: "SALARY", phone: "PHONE", isBoss: false },
    });
  });
  const texts: Record<string, string> = {
    title: "Sign in </script>",
    admin: "ADMINTEXT",
    unused: "UNUSEDTEXT",
  };
  app.get("/login", (_req, res) => {
    class User {
      #secret = "SECRET";
      name = "USERNAME";
      can(what: string) {
        return this.#secret !== "" && what === "edit";
      }
    }
    res.render("login", {
      t: (key: string, o?: { name: string }) =>
        key === "hi" ? `Hi ${o?.name ?? ""}` : texts[key],
      on: () => true,
      user: new User(),
      who: { name: "Ann", at: new Date(0), email: "EMAIL" },
      isAdmin: false,
    });
  });
  const icon = (mail?: string) =>
    mail === undefined ? "none" : `/icons/${mail.length}.png`;
  app.get("/hidden", (_req, res) => {
    res.render("hidden", {
      who: { mail: "ann@hidden.test", name: "O'Ann <x>" },
      icon,
      size: (name: string, by: number) => name.length * by,
    });
  });
  app.get("/unshown", (req, res) => {
    const isAdmin = req.query.admin === "1";
    res.render("unshown", { mail: "ann@hidden.test", isAdmin, icon });
  });
  app.get("/for-admins", (req, res) => {
    const isAdmin = req.query.admin === "1";
    res.render("for-admins", { mail: "ann@hidden.test", isAdmin, icon });
  });
  app.get("/whole", (_req, res) => {
    res.render("whole", {
      users: [
        { open: true, name: "Ann", at: new Date(0), tags: [{ id: 1 }] },
        { open: false, name: "HIDDENUSER", tags: [{ id: "HIDDENUSER" }] },
      ],
      status: () => ({ key: { set: true } }),
    });
  });
  app.get("/asked", (req, res) => {
    res.render("asked", {
      plugin: {
        cover: () => "x",
        store: { secret: "HIDDENSTORE" },
        name: req.query["fn"] ? () => "x" : "Music",
      },
      owner: () => ({ mail: "HIDDENOWNER" }),
    });
  });
  app.get("/kinds", (_req, res) => {
    res.render("kinds", { data: [{ title: "a" }] });
  });
  app.get("/online", (_req, res) => {
    res.render("online", {
      name: "Ann",
      online: new Set(["Ann", "OTHERUSER"]),
      ages: new Map([
        ["Ann", 30],
        ["OTHERUSER", 77],
      ]),
    });
  });
  app.get("/once", (_req, res) => {
    // each answer is used up, and it's an object: only the EJS can show it
    res.render("once", { next: () => ({ toString: () => `N${++count}` }) });
  });
  app.get("/menu", (_req, res) => {
    const item = { secret: "MENUSECRET", key: "MENUKEY" };
    res.render("menu", {
      isAdmin: false,
      menu: () => [
        { ...item, admin: false, label: "Home", hint: "HINT0" },
        { ...item, admin: true, label: "ADMINLABEL", hint: "HINT1" },
      ],
    });
  });
  app.get("/node", (_req, res) => {
    process.env.EJS2REACT_SHOWN = "SHOWN";
    process.env.EJS2REACT_HIDDEN = "HIDDENENV";
    Object.assign(globalThis, {
      shop: { menu: () => [{ t: "T", u: "HIDDENU" }], key: "HIDDENKEY" },
      shopName: "Shop",
    });
    res.render("node");
  });
  app.get("/moving", (_req, res) => {
    let n = 0;
    res.render("moving", { tick: () => ({ n: ++n }) });
  });
  app.get("/list", (_req, res) => {
    res.render("list", {
      people: [
        { name: "Zed", n: 2, visible: true, due: "2025" },
        { name: "HIDDEN", n: 0, visible: false, due: "HIDDENDUE" },
        { name: "Amy", n: 1, visible: true, due: "AMYDUE" },
      ],
    });
  });
  app.get("/text", (req, res) => {
    res.render("text", { text: req.query.t });
  });
  app.get("/broken", (_req, res) => {
    res.render("broken", {});
  });
  // the app's own JSON, that looks like one of our answers
  app.get("/document", (_req, res) => {
    res.json({ redirect: "javascript:alert(1)" });
  });
  // the app has an API of its own, next to a page with the same name
  app.get("/api/person", (_req, res) => {
    res.json({ own: true });
  });
  const onError = (...[, , res]: [Error, Req, Res]) => {
    res.status(500).send("Sorry, something broke.");
  };
  // Express knows an error handler by its four parameters
  app.use(Object.defineProperty(onError, "length", { value: 4 }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  const address = server.address();
  base = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

/** What the converted pages send (ADR-060) */
const OURS = { headers: { "X-Ejs2react": "1" } };

const both = async (path: string): Promise<string[]> => [
  await (await fetch(`${base}/api${path}`, OURS)).text(),
  await (await openPage(base + path)).text(),
];

describe("the server sends what the old page read for this request, no more", () => {
  it("a field shown only to admins isn't sent to others", async () => {
    for (const answer of await both("/person")) {
      expect(answer).toContain("Ann");
      expect(answer).not.toContain("SALARY");
      expect(answer).not.toContain("NOTE"); // at the top of the data too
      expect(answer).not.toContain("PHONE"); // nor through a partial
    }
    for (const answer of await both("/person?admin=1")) {
      expect(answer).toContain("SALARY");
      expect(answer).toContain("NOTE");
      expect(answer).not.toContain("PHONE");
    }
  });

  it("a filtered-out item keeps its place, not its fields; the order stays", async () => {
    const { data } = (await (await fetch(`${base}/api/list`, OURS)).json()) as {
      data: unknown;
    };
    expect(data).toEqual({
      people: [
        { name: "Zed", n: 2, visible: true, due: "2025" }, // the helper read due
        { visible: false },
        { name: "Amy", n: 1, visible: true },
      ],
    });
  });
});

describe("functions that stay on the server: only their answers (ADR-062)", () => {
  it("what this page asked, for this visitor; not the function or its texts", async () => {
    const { data, answers } = (await (
      await fetch(`${base}/api/login`, OURS)
    ).json()) as { data: unknown; answers: unknown };
    expect(answers).toEqual({
      t: {
        '["title"]': ["Sign in </script>"],
        '["hi",{"name":"Ann","at":"1970-01-01T00:00:00.000Z"}]': ["Hi Ann"],
        '["none"]': [], // undefined
      },
      on: { '["beta"]': ["true"] }, // printed: the text EJS prints
      "user.can": { '["edit"]': [true] },
    });
    expect(data).toEqual({
      isAdmin: false,
      user: {},
      who: { name: "Ann", at: "1970-01-01T00:00:00.000Z" },
    });
    for (const answer of await both("/login")) {
      expect(answer).toContain("Sign in ");
      expect(answer).not.toMatch(/ADMINTEXT|UNUSEDTEXT|SECRET|USERNAME|EMAIL/);
    }
    // in the page's HTML it can't end the <script> it's in
    expect((await both("/login"))[1]).toContain("Sign in \\u003c/script>");
  });

  it("what only goes into a function here has a placeholder (ADR-070)", async () => {
    const [api, page] = await both("/hidden");
    const { data, answers } = JSON.parse(api ?? "") as Record<string, unknown>;
    const seal = "ejs2react:hidden:1";
    expect(data).toEqual({ who: { mail: seal, name: "O'Ann <x>" } });
    expect(answers).toEqual({
      icon: { [JSON.stringify([seal])]: ["/icons/15.png"], "[null]": ["none"] },
      size: { [JSON.stringify(["O'Ann <x>", 2])]: [18] },
    });
    for (const answer of [api, page])
      expect(answer).not.toContain("hidden.test");
  });

  it("a Set and a Map: their answers, not who else is in them", async () => {
    const [api, page] = await both("/online");
    const { data, answers } = JSON.parse(api ?? "") as Record<string, unknown>;
    expect(data).toMatchObject({ online: { size: 2 } });
    const key = '["ejs2react:hidden:1"]';
    expect(answers).toEqual({
      "online.has": { [key]: [true] },
      "ages.get": { [key]: [30] },
    });
    for (const answer of [api, page])
      expect(answer).not.toMatch(/OTHERUSER|77/);
  });

  it("data a function gets that this visitor's page doesn't show: the EJS page", async () => {
    // the address is only shown to an admin
    const [api, page] = await both("/unshown");
    for (const answer of [api, page])
      expect(answer).not.toContain("hidden.test");
    expect(page).toContain("/icons/15.png");
    const [admin] = await both("/unshown?admin=1");
    expect(JSON.parse(admin ?? "")).toMatchObject({
      data: { mail: "ann@hidden.test" },
    });
  });

  it("…or a placeholder, when the page only prints it: React either way", async () => {
    const [api, page] = await both("/for-admins");
    for (const answer of [api, page])
      expect(answer).not.toContain("hidden.test");
    expect(JSON.parse(api ?? "")).toMatchObject({
      data: { mail: "ejs2react:hidden:1" },
      answers: { icon: { '["ejs2react:hidden:1"]': ["/icons/15.png"] } },
    });
    const [admin] = await both("/for-admins?admin=1");
    expect(JSON.parse(admin ?? "")).toMatchObject({
      data: { mail: "ann@hidden.test" },
    });
  });

  it("JSON.stringify of a filtered list: nothing of the ones left out", async () => {
    const [api] = await both("/whole");
    expect(api).not.toContain("HIDDENUSER");
    expect(JSON.parse(api ?? "")).toMatchObject({
      data: {
        users: [
          {
            open: true,
            name: "Ann",
            at: "1970-01-01T00:00:00.000Z",
            tags: [{ id: 1 }],
          },
          { open: false },
        ],
      },
      answers: { status: { "[]": [{ key: { set: true } }] } },
    });
  });

  it("only asked whether it's there: that it is, for a function and an object too", async () => {
    const [api, page] = await both("/asked");
    expect(api).not.toContain("HIDDEN");
    expect(page).not.toContain("HIDDEN");
    expect(JSON.parse(api ?? "")).toMatchObject({
      data: { plugin: { cover: true, store: true, name: "Music" } },
      answers: { owner: { "[]": [true] } },
    });
    // a function the page prints: JSON would leave it out without a word
    const [odd] = await both("/asked?fn=1");
    expect(JSON.parse(odd ?? "")).toMatchObject({ legacy: "views/asked.ejs" });
  });

  it("a list where the page was typed to read an object: the EJS page", async () => {
    const [api] = await both("/kinds");
    expect(JSON.parse(api ?? "")).toMatchObject({ legacy: "views/kinds.ejs" });
  });

  it("a list: only the fields and the items this page read (ADR-064)", async () => {
    const [api, page] = await both("/menu");
    expect((JSON.parse(api ?? "") as { answers: unknown }).answers).toEqual({
      menu: {
        "[]": [
          [{ admin: false, label: "Home", hint: "HINT0" }, { admin: true }],
        ],
      },
    });
    for (const answer of [api, page])
      expect(answer).not.toMatch(/ADMINLABEL|HINT1|MENUKEY|MENUSECRET/);
  });

  it("Node's global and process, which any EJS page can read", async () => {
    const [api, page] = await both("/node");
    expect(JSON.parse(api ?? "")).toMatchObject({
      data: {
        process: { env: { EJS2REACT_SHOWN: "SHOWN" } },
        shopName: "Shop",
      },
      answers: { "global.shop.menu": { "[]": [[{ t: "T" }]] } },
    });
    for (const answer of [api, page]) expect(answer).not.toContain("HIDDEN");
  });

  it("a list that differs each time: the EJS page", async () => {
    const [api] = await both("/moving");
    expect(JSON.parse(api ?? "")).toMatchObject({
      legacy: "views/moving.ejs",
      html: "12",
    });
  });

  it("an answer that can't be sent: the EJS page, rendered once", async () => {
    const [api, page] = await both("/once");
    expect(JSON.parse(api ?? "")).toEqual({
      legacy: "views/once.ejs",
      html: "<p>N1</p>",
    });
    expect(page).toBe("<p>N2</p>");
  });
});

describe("data can't change the page it's put in", () => {
  it("$' and $& in a text are just text", async () => {
    const t = "a$'b$&c$`d</script><b>";
    const html = (await both(`/text?t=${encodeURIComponent(t)}`))[1] ?? "";
    const json =
      /<script id="ejs2react-page" type="application\/json">(.*?)<\/script>/.exec(
        html,
      )?.[1] ?? "";
    expect(JSON.parse(json)).toMatchObject({ data: { text: t } });
    expect(html.match(/assets\/a\.js/g)).toHaveLength(1);
  });
});

describe("answers", () => {
  it("an error goes to the app's own error handler: no paths, no template source", async () => {
    for (const answer of await both("/broken")) {
      expect(answer).toBe("Sorry, something broke.");
    }
  });

  it("ours are marked, so the app's own JSON is never taken for one", async () => {
    const ours = await fetch(`${base}/api/text?t=a`, OURS);
    expect(ours.headers.get("x-ejs2react")).toBe("1");
    const own = await fetch(`${base}/api/document`, OURS);
    expect(own.headers.get("x-ejs2react")).toBeNull();
  });

  it("the app's own /api answers as before; only our pages' requests are ours (ADR-060)", async () => {
    const own = await fetch(`${base}/api/person`);
    expect(await own.json()).toEqual({ own: true });
    expect(own.headers.get("x-ejs2react")).toBeNull();
    const ours = await fetch(`${base}/api/person`, OURS);
    expect(await ours.json()).toMatchObject({ view: "views/person.ejs" });
    const nested = await fetch(`${base}/api/api/person`, OURS);
    expect(await nested.json()).toEqual({ own: true });
  });

  it("page data isn't kept by a cache, and is never read as HTML", async () => {
    const { headers } = await fetch(`${base}/api/person`, OURS);
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });
});
