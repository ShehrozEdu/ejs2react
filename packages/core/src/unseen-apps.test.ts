// What four apps showed that the tool had never seen (ADR-075).
import { describe, expect, it } from "vitest";
import { convertTemplate } from "./convert";

async function convert(files: Record<string, string>, entry = "a.ejs") {
  const r = await convertTemplate({
    entry,
    load: (p) => files[p],
    list: (dir) => Object.keys(files).filter((f) => f.startsWith(`${dir}/`)),
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

/** Proven, and React really prints this. */
async function proven(source: string): Promise<string> {
  const { report, files } = await convert({ "a.ejs": source });
  expect(report?.verified, JSON.stringify(report?.results)).toBe(true);
  return files[0]?.component.code ?? "";
}

describe("loops that count down", () => {
  it.each([
    [
      "<% for (var i = xs.length-1; i >= 0; i--) { x = xs[i]; %><p><%= i %> <%= x.name %></p><% } %>",
      "Array.from({ length: xs.length }, (_, n) => xs.length - 1 - n)",
    ],
    [
      "<% for (let i = 9; i > 0; i--) { %><p><%= i %></p><% } %>",
      "Array.from({ length: Math.ceil(9 - 0) }, (_, n) => 9 - n)",
    ],
    [
      "<% for (let y = to; y >= from; y -= 1) { %><p><%= y %></p><% } %><i><%= to * from %></i>",
      "Array.from({ length: to - from + 1 }, (_, n) => to - n)",
    ],
  ])("%s", async (source, list) => {
    expect((await proven(source)).replace(/\s+/g, " ")).toContain(list);
  });

  it("counting up from a sum: as many times as EJS", async () => {
    await proven(
      "<% for (let p = now - 1; p <= now + 1; p++) { %><a><%= p %></a><% } %><i><%= now * 1 %></i>",
    );
  });
});

describe("numbers in the test data", () => {
  it("minlength, colspan: an attribute that holds a number", async () => {
    await proven(
      '<input <% if (min) { %>minlength="<%= min %>"<% } %>><table><tr><td colspan="<%= wide %>">x</td></tr></table>',
    );
  });

  it("stars: a rating is never more than there are", async () => {
    await proven(
      "<p><%= '★'.repeat(Math.round(r.stars)) %><%= '☆'.repeat(5 - Math.round(r.stars)) %></p><% all.forEach(t => { %><i><%= '☆'.repeat(3 - t.rating) %></i><% }) %>",
    );
  });

  it("the name of a language", async () => {
    await proven(
      "<p><%= new Date(at).toLocaleDateString(locale) %> <%= new Date(at).toLocaleDateString(t('meta.dateLocale')) %></p>",
    );
  });
});

describe("partials chosen by name", () => {
  const files = {
    "v/a.ejs": "<%- include('content/' + locale + '/' + page) %>",
    "v/content/de/home.ejs": "<h1>Start</h1>",
    "v/content/de/legal.ejs": "<h1>Impressum</h1>",
    "v/content/de/terms.ejs": "<h1>AGB</h1>",
    "v/content/en/home.ejs": "<h1>Home</h1>",
    "v/content/en/legal.ejs": "<h1>Legal</h1>",
    "v/content/en/terms.ejs": "<h1>Terms</h1>",
  };

  it("by two names: every one of them is shown in the proof", async () => {
    const { report, datasets } = await convert(files, "v/a.ejs");
    expect(report?.verified, JSON.stringify(report?.results)).toBe(true);
    const shown = new Set(
      datasets.map(({ data }) => `${String(data.locale)}/${String(data.page)}`),
    );
    expect([...shown].sort()).toEqual([
      "de/home",
      "de/legal",
      "de/terms",
      "en/home",
      "en/legal",
      "en/terms",
    ]);
  });

  it("by one name at the top of a page: each of them, not only the first", async () => {
    const { datasets } = await convert(
      { ...files, "v/a.ejs": "<%- include('content/de/' + page) %>" },
      "v/a.ejs",
    );
    expect(new Set(datasets.map((d) => d.data.page))).toEqual(
      new Set(["home", "legal", "terms"]),
    );
  });

  it("one is missing: the others are shown, and it's never asked for", async () => {
    const fewer = Object.fromEntries(
      Object.entries(files).filter(
        ([path]) => path !== "v/content/en/terms.ejs",
      ),
    );
    const { report, datasets } = await convert(fewer, "v/a.ejs");
    expect(report?.verified).toBe(true);
    const shown = datasets.map(
      ({ data }) => `${String(data.locale)}/${String(data.page)}`,
    );
    expect(new Set(shown).size).toBe(5);
    expect(shown).not.toContain("en/terms");
  });
});

describe("characters and attributes", () => {
  it("names of characters that JSX doesn't know", async () => {
    const code = await proven(
      '<p title="&check; &amp; &eacute;">&check; &cross; &nbsp;&copy; &lbrace;x&rbrace; &copy 2026 &#9733; a&b</p>',
    );
    expect(code).toContain("✓");
    expect(code).toContain("&nbsp;"); // JSX knows that one
  });

  it("a stray dash in a tag, from a quote in the wrong place", async () => {
    await proven('<input name="a" placeholder="e.g. \\"21 days — PDF\\"" />');
  });

  it("an async script in the body: React loads it from the head", async () => {
    await proven(
      '<html><head><title>x</title></head><body><p>a</p><script src="https://pay.test/a.js" async></script><script src="/b.js"></script></body></html>',
    );
  });
});

describe("what a page gives its layout", () => {
  it("is there in the layout's own parts too, like in EJS", async () => {
    const { report, files } = await convert({
      "a.ejs":
        "<%- include('top', { title: 'Home', sheets: ['story'], wide: true }) %><p>x</p></body></html>",
      "top.ejs":
        "<html><head><meta content='wide=1'><%- include('head') %></head><body><%- include('nav', { title: 'Nav' }) %>",
      "head.ejs":
        '<meta content="wide=1"><title><%= title %></title><% (locals.sheets || []).forEach((s) => { %><link rel="stylesheet" href="/<%= s %>.css"><% }) %>',
      "nav.ejs": "<h1><%= title %></h1>",
    });
    expect(report?.verified, JSON.stringify(report?.results)).toBe(true);
    const code = files[0]?.component.code ?? "";
    // only what each of them uses
    expect(code).toMatch(/<Head \{\.\.\.props\} title=\{topTitle\} sheets=/);
    expect(code).toContain('<Nav {...props} title="Nav" />');
    expect(code).not.toContain("wide={");
  });
});

describe("a proof needs something in the lists", () => {
  it("EJS itself fails on every row of the test data: not proven", async () => {
    const { report } = await convert({
      "a.ejs":
        "<h1><%= o.name %></h1><% o.rows.forEach((r) => { %><i><%= decodeURIComponent('%' + r.code) %></i><% }) %>",
    });
    expect(report?.results.some((r) => r.status === "equal")).toBe(true);
    expect(report?.verified).toBe(false);
  });
});
