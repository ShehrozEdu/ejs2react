import { describe, expect, it } from "vitest";
import { convertTemplate } from "../convert";
import { normalizeHtml } from "../verify/normalize";

async function convert(source: string) {
  const r = await convertTemplate({
    entry: "page.ejs",
    load: (p) => (p === "page.ejs" ? source : undefined),
  });
  if (!r.ok) throw new Error(r.error.message);
  const { report } = r.value;
  return {
    verified: report?.verified,
    html: report?.results.map((x) =>
      x.status === "equal" ? x.reactHtml : x.status,
    ),
  };
}

const same = (a: string, b: string): boolean =>
  JSON.stringify(normalizeHtml(a, false)) ===
  JSON.stringify(normalizeHtml(b, false));

describe("the proof reads spaces like a browser", () => {
  it.each([
    // the space shows, whichever element it's in
    ["<a>one\n</a><b>two</b>", "<a>one</a><b>two</b>", false],
    ["one<a>\ntwo</a>", "one<a>two</a>", false],
    // the link's underline is longer with it
    ["<a>one </a>two", "<a>one</a> two", false],
    // a second one doesn't show
    ["<a>one </a> two", "<a>one </a>two", true],
    // nor one at the end of a line, however deep
    ["<p>a <b>b <i>c\n</i></b>\n</p>", "<p>a <b>b <i>c</i></b></p>", true],
    // nor one inside a button's edges; around it, it does
    ["a <button> b </button> c", "a <button>b</button> c", true],
    ["a <button>b</button> c", "a<button>b</button> c", false],
    // a script isn't there for the text around it
    ["a <script>x</script>b", "a<script>x</script>b", false],
    // a no-break space always shows
    ["a&nbsp; b", "a b", false],
  ])("%j and %j: %s", (a, b, equal) => {
    expect(same(a, b)).toBe(equal);
  });
});

describe("the component keeps the spaces that show", () => {
  it.each([
    [
      '<p><a href="/a">\n  one\n</a><b>two</b></p>',
      '<p><a href="/a">one </a><b>two</b></p>',
    ],
    ["<p>one<b>\n two\n</b></p>", "<p>one<b> two</b></p>"],
    ["<p><b>\n one\n</b>\n</p>", "<p><b>one</b></p>"],
    ["<p>a\n<script>1</script>\nb</p>", "<p>a <script>1</script> b</p>"],
  ])("%j", async (source, html) => {
    const r = await convert(source);
    expect(r.html?.[0]).toBe(html);
    expect(r.verified).toBe(true);
  });

  it("next to a list or an if that may show nothing", async () => {
    const r = await convert(
      "<p>a\n<% xs.forEach(x => { %>\n<div><%= x %></div>\n<% }) %>\n<b>b</b><% if (on) { %>\n<i>c</i><% } %></p>",
    );
    expect(r.verified).toBe(true);
  });
});
