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

  it("through partials, also one that shows nothing", async () => {
    const files: Record<string, string> = {
      "page.ejs":
        "<section>a\n<%- include('flash') %>\nb <%- include('one') %><b>c</b>\n<%- include('one') %> d</section>",
      "flash.ejs": "<% if (msg) { %>\n<div><%= msg %></div>\n<% } %>\n",
      "one.ejs": "\n<%- include('two') %>\n",
      "two.ejs": "<a>\n  <%= x %>\n</a>",
    };
    const r = await convertTemplate({
      entry: "page.ejs",
      load: (p) => files[p],
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.report?.verified, JSON.stringify(r.value.report)).toBe(true);
  });

  it("next to a list or an if that may show nothing", async () => {
    const r = await convert(
      "<section>a\n<% xs.forEach(x => { %>\n<div><%= x %></div>\n<% }) %>\n<b>b</b><% if (on) { %>\n<i>c</i><% } %></section>",
    );
    expect(r.verified).toBe(true);
  });
});

/** Random pages, the same ones every time. */
function randomPages(seed: number) {
  const below = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  const pick = (from: readonly string[]): string =>
    from[below(from.length)] ?? "";
  const space = () => pick(["", "", " ", "\n  ", "\n"]);
  let files: Record<string, string> = {};
  let words = 0;
  const inside = (depth: number): string => {
    let out = space();
    for (let i = below(3) + 1; i > 0; i--) out += node(depth - 1) + space();
    return out;
  };
  const node = (depth: number): string => {
    const kids = () => inside(depth);
    const leaf = [
      () => `w${++words}`,
      () => "<%= a %>",
      () => pick(["<br>", "<img alt=x>", "<script>var q</script>", "<input>"]),
    ];
    const nested = [
      () => `<b>${kids()}</b>`,
      () => `<span>${kids()}</span>`,
      () => `<div>${kids()}</div>`,
      () => `<button>${space()}x${space()}</button>`,
      () => `<i class="inline-block">${kids()}</i>`,
      () => `<% if (on) { %>${kids()}<% } %>`,
      () => `<% if (on) { %>${kids()}<% } else { %>${kids()}<% } %>`,
      () => `<% xs.forEach(x => { %>${kids()}<% }) %>`,
      () => {
        const name = `p${++words}.ejs`;
        files[name] = kids();
        return `<%- include('${name}') %>`;
      },
    ];
    const all = depth > 0 ? [...leaf, ...nested] : leaf;
    return all[below(all.length)]?.() ?? "";
  };
  return (): Record<string, string> => {
    files = {};
    words = 0;
    const page = `<div>${space()}${node(3)}${space()}${node(2)}${space()}</div>`;
    return { ...files, "page.ejs": page };
  };
}

it("150 random pages: every space that shows, and no other", async () => {
  const next = randomPages(7);
  for (let i = 0; i < 150; i++) {
    const files = next();
    const r = await convertTemplate({
      entry: "page.ejs",
      load: (p) => files[p],
    });
    expect(r.ok && r.value.report?.verified, JSON.stringify(files)).toBe(true);
  }
}, 30_000);
