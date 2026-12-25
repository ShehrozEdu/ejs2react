import { describe, expect, it } from "vitest";
import type { Shape } from "../infer/types";
import { makeDatasets } from "./make";

const item = {
  kind: "object",
  fields: { name: { type: { kind: "string" }, optional: false } },
  orString: true,
} as const;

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
