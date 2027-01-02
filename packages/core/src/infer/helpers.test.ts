import { describe, expect, it } from "vitest";
import { parseTemplate } from "../parsers/parse";
import { inferProps, type HelperSource } from "./infer";
import { opaqueFields, printShape, type Shape } from "./types";

function shape(
  source: string,
  helpers: Record<string, HelperSource> = {},
): Shape {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return inferProps(r.value, { helpers });
}
const props = (source: string, helpers?: Record<string, HelperSource>) =>
  printShape(shape(source, helpers));

describe("what a helper reads from its argument (TeamHub's missing 'late')", () => {
  it("isOverdue(task) reads task.due, so the page needs it", () => {
    const printed = props(
      "<%= task.title %><% if (isOverdue(task)) { %>late<% } %>",
      {
        isOverdue: {
          source:
            '(task) => Boolean(task.due) && task.status !== "done" && new Date(task.due) < NOW',
          uses: ['const NOW = new Date("2026-06-15")'],
        },
      },
    );
    expect(printed).toMatch(/due\??: Date/);
    expect(printed).toMatch(/status\??: string/);
    // the helper's own names aren't the page's props
    expect(printed).not.toContain("NOW");
  });

  it("through another function of its file, a declaration, destructuring", () => {
    const printed = props("<%= label(user) %>", {
      label: {
        source: "function label(u) { return full(u) + u.city; }",
        uses: ["const full = ({ first, last }) => first + ' ' + last;"],
      },
    });
    for (const f of ["first", "last", "city"]) expect(printed).toContain(f);
  });

  it("what a helper gives back is still the same data", () => {
    expect(
      props("<% const p = pick(users) %><%= p.name %>", {
        pick: { source: "(list) => list.find((u) => u.active)" },
      }),
    ).toContain("name: string | number");
  });

  it("a helper that checks its argument doesn't make it optional where the page needs it", () => {
    const percent = { source: "(a, b) => (b ? a / b : 0)" };
    expect(
      props("<%= b.total.toLocaleString() %><%= percent(b.spent, b.total) %>", {
        percent,
      }),
    ).toContain("total: ");
  });

  it("a function declared in the template", () => {
    for (const fn of [
      "const full = (u) => u.first + ' ' + u.last;",
      "function full(u) { return u.first + ' ' + u.last; }",
    ]) {
      const printed = props(`<% ${fn} %><%= full(user) %>`);
      expect(printed).toContain("first");
      expect(printed).toContain("last");
    }
  });

  it("a helper that calls itself ends", () => {
    expect(
      props("<%= depth(node) %>", {
        depth: {
          source:
            "function depth(n) { return n.parent ? 1 + depth(n.parent) : 0; }",
        },
      }),
    ).toContain("parent");
  });
});

describe("an object given to code ejs2react can't read", () => {
  it("is opaque: which fields it needs isn't known", () => {
    const s = shape("<%= user.name %><%= describe(user) %>");
    expect(opaqueFields(s)).toEqual([{ path: "user", by: ["describe"] }]);
    // through a helper: that one stays on the server, where it gets all of it
    const list = shape(
      "<% for (const u of users) { %><%= u.name %><%= f(u) %><% } %>",
      { f: { source: "(u) => _.size(u)" } },
    );
    expect(opaqueFields(list)).toEqual([]);
    expect(list.f?.type).toMatchObject({ readsAny: true });
  });

  it("not for text and numbers, nor when the helper can be read", () => {
    expect(opaqueFields(shape("<%= money(o.total) %>"))).toEqual([]);
    expect(
      opaqueFields(
        shape("<%= u.name %><%= f(u) %>", { f: { source: "(u) => u.age" } }),
      ),
    ).toEqual([]);
    expect(opaqueFields(shape("<%= u.name %><%= String(u) %>"))).toEqual([]);
  });
});
