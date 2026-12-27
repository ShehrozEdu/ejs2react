import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const { pickFields } = createRequire(import.meta.url)(
  "../../runtime/server/ejs2react-reads.cjs",
) as {
  pickFields: (value: object, fields: object) => Record<string, unknown>;
};

/** What the browser gets for a field the page prints. */
const sent = (value: unknown, type: object = {}): unknown =>
  pickFields({ x: value }, { x: { type: { kind: "printable", ...type } } }).x;

describe("a field the page only prints goes as the text EJS prints (ADR-056)", () => {
  const day = new Date(2024, 2, 9);
  it.each([
    [true, "true"],
    [false, "false"],
    [["a", "b"], "a,b"],
    [day, String(day)],
    [10n, "10"],
    ["text", "text"],
    [0, 0],
    [null, null],
  ])("%s", (value, text) => {
    expect(sent(value)).toBe(text);
  });

  it('also tested or given to a function: the value itself ("false" would be true)', () => {
    expect(sent(false, { used: true })).toBe(false);
    expect(sent(["a"], { opaque: "describe" })).toEqual(["a"]);
  });
});
