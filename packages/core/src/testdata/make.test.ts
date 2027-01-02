import { describe, expect, it } from "vitest";
import { inferProps } from "../infer/infer";
import type { Shape } from "../infer/types";
import { parseTemplate } from "../parsers/parse";
import { makeDatasets } from "./make";

function inferOf(source: string): Shape {
  const nodes = parseTemplate(source);
  if (!nodes.ok) throw new Error(nodes.error.message);
  return inferProps(nodes.value);
}

const item = {
  kind: "object",
  fields: { name: { type: { kind: "string" }, optional: false } },
  orString: true,
} as const;

describe("makeDatasets: inside an object", () => {
  const shape = inferOf(
    "<% if (order.paid) { %>a<% } else { %>b<% } %><% order.items.forEach(i => { %><%= i.done ? 1 : 2 %><% }) %>",
  );
  it("a boolean is false and a list is empty in some dataset", () => {
    const orders = makeDatasets(shape).map((d) => JSON.stringify(d.data.order));
    expect(orders).toContain('{"paid":false,"items":[{"done":false}]}');
    expect(orders).toContain('{"paid":true,"items":[]}');
  });

  it("a dataset that repeats another is left out", () => {
    const names = makeDatasets(inferOf("<%= title %>")).map((d) => d.name);
    expect(names).toEqual(["full", "empty", "single"]);
  });
});

describe("makeDatasets: nullable", () => {
  it("a field compared with null is null in the empty data", () => {
    const shape: Shape = {
      sale: { type: { kind: "number" }, optional: false, nullable: true },
    };
    const [full, empty] = makeDatasets(shape);
    expect(full?.data.sale).toBe(42);
    expect(empty?.data.sale).toBeNull();
  });
});

describe("makeDatasets: string | object", () => {
  it("a list's full data has a string among the objects, so both branches are proven", () => {
    const shape: Shape = {
      items: { type: { kind: "array", of: item }, optional: false },
    };
    const [full, empty, single] = makeDatasets(shape);
    const items = full?.data.items;
    expect(
      Array.isArray(items) && items.some((i) => typeof i === "string"),
    ).toBe(true);
    expect(
      Array.isArray(items) && items.some((i) => typeof i === "object"),
    ).toBe(true);
    expect(empty?.data.items).toEqual([]);
    expect(single?.data.items).toHaveLength(1);
  });

  it("a single value is the object in full data and the string in single data", () => {
    const shape: Shape = { user: { type: item, optional: false } };
    const [full, , single] = makeDatasets(shape);
    expect(typeof full?.data.user).toBe("object");
    expect(typeof single?.data.user).toBe("string");
  });
});

describe("words the page compares with", () => {
  const datasets = (source: string) => {
    const r = parseTemplate(source);
    if (!r.ok) throw new Error(r.error.message);
    return makeDatasets(inferProps(r.value));
  };

  it("each is used once: that part of the page is proven too", () => {
    const made = datasets(
      `<% if (order.status === 'paid') { %><b>Paid</b><% } else if ('sent' == order.status) { %><i>Sent</i><% } %>`,
    );
    const statuses = made.map(
      (d) => (d.data.order as { status: string }).status,
    );
    expect(statuses).toContain("paid");
    expect(statuses).toContain("sent");
    expect(made.map((d) => d.name)).toContain("words 2");
  });

  it("items of a list get different ones", () => {
    const made = datasets(
      `<% nodes.forEach(n => { %><% if (n.state === 'on') { %>1<% } else if (n.state === 'off') { %>0<% } %><% }) %>`,
    ).find((d) => d.name === "words 1");
    expect(made?.data.nodes).toMatchObject([
      { state: "on" },
      { state: "off" },
      { state: "on" },
    ]);
  });

  it("a number and a text: either", () => {
    const made = datasets(
      `<option <%= range == 30 || range === '' ? 'selected' : '' %>>x</option>`,
    );
    expect(made.map((d) => d.data.range)).toEqual(
      expect.arrayContaining([30, ""]),
    );
  });

  it("no comparisons: no more sets than before", () => {
    expect(datasets(`<p><%= name %></p>`).map((d) => d.name)).not.toContain(
      "words 1",
    );
  });
});
