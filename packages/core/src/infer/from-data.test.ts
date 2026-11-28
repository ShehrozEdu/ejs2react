import { describe, expect, it } from "vitest";
import { shapeOfData, shapeOfValue } from "./from-data";
import { printShape } from "./types";

describe("shapeOfValue", () => {
  it("reads JSON values", () => {
    expect(shapeOfValue("a")).toEqual({ kind: "string" });
    expect(shapeOfValue(1)).toEqual({ kind: "number" });
    expect(shapeOfValue(false)).toEqual({ kind: "boolean" });
    expect(shapeOfValue(null)).toEqual({ kind: "unknown" });
    expect(shapeOfValue([])).toEqual({
      kind: "array",
      of: { kind: "unknown" },
    });
  });

  it("reads what generated test data can hold: dates and helpers", () => {
    expect(shapeOfValue(new Date(0))).toEqual({ kind: "date" });
    expect(shapeOfValue(() => "")).toEqual({ kind: "function" });
  });

  it("merges array items: a key only some items have is optional", () => {
    expect(shapeOfValue([{ id: 1, note: "x" }, { id: 2 }])).toEqual({
      kind: "array",
      of: {
        kind: "object",
        fields: {
          id: { type: { kind: "number" }, optional: false },
          note: { type: { kind: "string" }, optional: true },
        },
      },
    });
  });
});

describe("shapeOfData", () => {
  it("merges the datasets: null or missing somewhere makes a field optional", () => {
    const shape = shapeOfData([
      { title: "Orders", user: null, orders: [] },
      { title: "x", user: { name: "Ann" }, orders: [{ id: 1, paid: true }] },
      { title: "y", orders: [] },
    ]);
    expect(printShape(shape)).toBe(
      [
        "{",
        "  orders: {",
        "    id: number;",
        "    paid: boolean;",
        "  }[];",
        "  title: string;",
        "  user?: {",
        "    name: string;",
        "  };",
        "}",
      ].join("\n"),
    );
  });

  it("ignores datasets that aren't objects", () => {
    expect(shapeOfData([1, "x", null, [1]])).toEqual({});
  });
});
