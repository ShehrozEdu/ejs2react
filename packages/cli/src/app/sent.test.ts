import { convertTemplate, type HelperSource } from "@ejs2react/core";
import { describe, expect, it } from "vitest";
import type { AppHelper } from "./helpers";
import { realHelpers, sendPage, sendPageOf } from "./sent";

const helper = (name: string, source: string, uses?: string[]): AppHelper => ({
  name,
  source,
  file: "app.js",
  line: 1,
  serverNames: [],
  ...(uses ? { uses } : {}),
});

async function prove(
  source: string,
  helpers: AppHelper[] = [],
  known: Record<string, HelperSource> = {},
) {
  const r = await convertTemplate({
    entry: "a.ejs",
    load: (p) => (p === "a.ejs" ? source : undefined),
    helpers: known,
    realHelpers: realHelpers(helpers),
    send: sendPage,
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.value.report;
}

describe("the proof uses what the server would send", () => {
  it("lists, conditions, dates and trees still prove", async () => {
    const report = await prove(
      `<% if (admin) { %><b><%= u.salary %></b><% } %><ul><% items.filter(i => i.on).forEach(i => { %><li><%= i.name %> <%= i.at.getFullYear() %></li><% }) %></ul><%= items.length %>`,
    );
    expect(report?.verified, JSON.stringify(report)).toBe(true);
  });

  // TeamHub's missing "late", if ejs2react hadn't read the helper's code: the
  // old proof passed, because both sides were rendered without task.due.
  const late = helper("late", "(t) => (t.due && t.due < NOW ? 'late' : '')", [
    "const NOW = 5;",
  ]);
  it("a field only a helper reads, and nobody found: not proven, and named", async () => {
    const report = await prove("<p><%= task.title %> <%= late(task) %></p>", [
      late,
    ]);
    expect(report?.verified).toBe(false);
    expect(JSON.stringify(report)).toContain("reads task.due");
  });

  it("found (the helper's code was read): proven, with the real helper", async () => {
    const report = await prove(
      "<p><%= task.title %> <%= late(task) %></p>",
      [late],
      { late: { source: late.source, uses: late.uses ?? [] } },
    );
    expect(report?.verified, JSON.stringify(report)).toBe(true);
    expect(report?.results.map((r) => r.name)).toContain("full, real helpers");
  });

  it("a helper that answers differently each time proves nothing either way", async () => {
    const report = await prove("<p><%= id(x) %></p>", [
      helper("id", "() => String(Math.random())"),
    ]);
    expect(report?.verified).toBe(true);
    expect(report?.results.every((r) => !r.name.includes("real"))).toBe(true);
  });
});

describe("server-only functions (ADR-062)", () => {
  const answered = (source: string, helpers: AppHelper[] = []) =>
    convertTemplate({
      entry: "a.ejs",
      load: (p) => (p === "a.ejs" ? source : undefined),
      send: sendPageOf(helpers),
    }).then((r) => {
      if (!r.ok) throw new Error(r.error.message);
      return r.value.report;
    });

  it("React is proven with the answers, in every place a page can ask", async () => {
    const report = await answered(
      `<h1 title="<%= t('a') %>"><%= i18n.t('b', { n: list.length }) %></h1><% if (can('edit')) { %><%- t('raw') %><% } else { %>no<% } %><% list.forEach(x => { %><li><%= t('kind.' + x.kind) %> <%= t(x.label) %></li><% }) %>`,
    );
    expect(report?.verified, JSON.stringify(report)).toBe(true);
  });

  it("a list or an object as the answer (ADR-064)", async () => {
    const report = await answered(
      `<% const items = ui.menu("main").filter(m => !m.admin || isAdmin); if (items.length === 0) { %>none<% } %><% items.sort((a, b) => a.n - b.n).forEach(m => { %><a href="<%= m.url %>"><%= m.label %></a><% }) %><%= ui.menu("main").length %><p><%= site().owner.name %></p>`,
    );
    expect(report?.verified, JSON.stringify(report)).toBe(true);
  });

  it("data for a function on the server: hidden, or shown anyway (ADR-070)", async () => {
    const hidden = await answered(
      `<% if (u.mail && icon(u.mail)) { %><img src="<%= icon(u.mail) %>"><% } %><%= list.map(x => icon(x.id)).join() %>`,
    );
    expect(hidden?.verified, JSON.stringify(hidden)).toBe(true);
    const shown = await answered(`<b><%= u.mail %></b><%= icon(u.mail) %>`);
    expect(shown?.verified, JSON.stringify(shown)).toBe(true);
    // one of them shown, and the other still hidden (ADR-079)
    const both = await answered(
      `<b><%= u.mail %></b><%= icon(u.mail) %><% list.forEach(x => { %><%= icon(x.mail) %><% }) %>`,
    );
    expect(both?.verified, JSON.stringify(both)).toBe(true);
    const same = await answered(
      `<% if (u.logo) { %><i><%= icon(u.logo) %></i><% } %><% if (list.length > 0) { %><i><%= icon(list[0].logo) %></i><b><%= list[0].logo %></b><% } %>`,
    );
    expect(same?.verified, JSON.stringify(same)).toBe(true);
    // the page's own code reads a field of that name with it
    const key = await answered(
      `<% list.forEach(x => { if (icon(x.id)) { %><%= u[x.id] %><% } }) %>`,
    );
    expect(key?.verified, JSON.stringify(key)).toBe(true);
    // printed against other letters: it's in the page all the same
    const glued = await answered(
      `<select name="<%= u.mail %>Preset"></select><% if (icon(u.mail) === "x") { %>x<% } %><%= icon(u.mail) %>`,
    );
    expect(glued?.verified, JSON.stringify(glued)).toBe(true);
    const not = await answered(`<%= icon(u.mail + "!") %>`);
    expect(not?.verified).toBe(false);
    expect(JSON.stringify(not)).toContain("data the page doesn't show");
  });

  it("links to the next page: the number before or after one it shows", async () => {
    const links = `<% if (at > 1) { %><a href="<%= icon(at - 1) %>">‹</a><% } %><a href="<%= icon(at + 1) %>">›</a>`;
    const shown = await answered(`<b><%= at %></b>${links}`);
    expect(shown?.verified, JSON.stringify(shown)).toBe(true);
    const not = await answered(links);
    expect(JSON.stringify(not)).toContain("data the page doesn't show");
  });

  it("a Set in the data: only what the page asked it (ADR-070)", async () => {
    const report = await answered(
      `<% if (online.size > 0) { %><%= online.size %><% } %><% users.forEach(u => { %><p><%= u.name %><% if (online.has(u.name)) { %> on<% } %></p><% }) %>`,
    );
    expect(report?.verified, JSON.stringify(report)).toBe(true);
  });

  it("an object as an argument: its number, not its fields (ADR-078)", async () => {
    for (const page of [
      "<p><%= user.name %> <%= icon(user) %></p>",
      `<% const a = icon(typeof user !== "undefined" ? user : null, "home"); %><p><%= a.name %> <%= dot(locals.user, 1).x %></p>`,
      // a date in an answer, and an answer that is one
      "<% r.log().forEach(x => { %><%= x.at.getFullYear() %><% }) %><%= r.now().getMonth() %>",
      // an item of an answer goes into the next function
      `<% r.all(settings).forEach(p => { %><p><%= p.name %><%= has(p) ? "y" : "n" %><% if (typeof p.scan === "function") { %>S<% } %></p><% }) %>`,
      // new objects each time: the browser has one of them
      `<% if (r.all().length) { %><% r.all().forEach(p => { %><%= has(p) ? p.name : "" %><% }) %><% } %>`,
      // a field of an answer goes on, and a default the page says itself
      "<% r.all().forEach(p => { %><img src='<%= icon(p.logo || `/none.png`) %>'><% }) %><%= icon('/b.png') %>".replaceAll(
        "`",
        '"',
      ),
      // the language of a date
      "<%= new Date(at).toLocaleDateString(lang(code)) %><%= n.toLocaleString(code2) %>",
      // a page that changes its data works on a copy: still that object
      `<% list.sort((a, b) => a.n - b.n).forEach(x => { %><b><%= x.n %><%= icon(x) %></b><% }) %>`,
    ]) {
      const report = await answered(page);
      expect(report?.verified, page + JSON.stringify(report)).toBe(true);
    }
  });

  it("functions that objects bring along (ADR-079)", async () => {
    for (const page of [
      // each item has its own
      "<% xs.forEach(x => { %><p><%= x.label(2) %><%= x.name %></p><% }) %>",
      // one in an answer, with an object and a literal
      "<% xs.forEach(x => { const p = r.byKind(x.kind); %><% const c = (p && typeof p.cover === 'function') ? p.cover(x, { big: true }) : null; %><% if (c) { %><img src='<%= c.url %>'><% } %><% }) %>",
      // under another name, and what it gives has one too
      "<% const p = r.main() || null; %><% if (p && p.badge) { %><b><%= p.badge(user).text('a') %><%= user.name %></b><% } %>",
      // a list it gives
      "<% xs.forEach(x => { x.parts().forEach(y => { %><i><%= y.name %></i><% }) }) %>",
      // the page's own function goes in
      "<% r.all().map(p => ({ id: p.id, fields: fields(p, t) })).forEach(m => { %><%= m.id %><% m.fields.forEach(f => { %><u><%= f.label %></u><% }) %><% }) %><%= t('x') %>",
    ]) {
      const report = await answered(page);
      expect(report?.verified, page + JSON.stringify(report)).toBe(true);
    }
  });

  it("a helper that reads any field of an object stays on the server", async () => {
    const source =
      "(plugin, item) => plugin.fields.map((f) => String(item[f.name]))";
    const template =
      "<% values(plugin, item).forEach(v => { %><i><%= v %></i><% }) %><img src='<%= icon(item.cover) %>'><%= has(item) ? 1 : 2 %>";
    const r = await convertTemplate({
      entry: "a.ejs",
      load: (p) => (p === "a.ejs" ? template : undefined),
      helpers: { values: { source, uses: [] } },
      send: sendPageOf([helper("values", source)]),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified, JSON.stringify(r.value.report)).toBe(true);
  });

  it("hidden data with some of the data only: the old page then, and it says so", async () => {
    // the code is on the page for some, and elsewhere it's only handed on
    const page =
      "<% if (x.shown) { %><b><%= x.code %></b><% } %><% if (x.code !== 'zz') { %><%= icon(x.code) %><% } %>";
    const r = await convertTemplate({
      entry: "a.ejs",
      load: (p) => (p === "a.ejs" ? page : undefined),
      send: sendPageOf([]),
    });
    if (!r.ok) throw new Error(r.error.message);
    const { report, warnings } = r.value;
    const old = report?.results.filter((d) => d.status === "old-page") ?? [];
    expect(old.length, JSON.stringify(report)).toBeGreaterThan(0);
    if (report?.verified)
      expect(warnings.map((w) => w.code)).toContain("SERVED_AS_EJS");
  });
});
