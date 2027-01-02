import { createRequire } from "node:module";
import { convertTemplate } from "@ejs2react/core";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { pickFields, readBy, PrintedError } =
  require("../../runtime/server/ejs2react-reads.cjs") as {
    pickFields: (
      value: object,
      fields: object,
      reads?: unknown,
    ) => Record<string, unknown>;
    readBy: (
      ejs: unknown,
      entry: string,
      files: object,
      data: object,
    ) => { html: string; reads: unknown };
    PrintedError: new () => Error;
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

describe("a value of another type than the template suggests (ADR-071)", () => {
  const day = new Date(2024, 2, 9);

  /** What's sent for this template and data, with the types the tool infers. */
  async function send(source: string, data: object) {
    const load = (path: string) => (path === "a.ejs" ? source : undefined);
    const page = await convertTemplate({ entry: "a.ejs", load });
    if (!page.ok) throw new Error(page.error.message);
    const seen = readBy(require("ejs"), "a.ejs", { load }, data);
    return pickFields(data, page.value.props, seen.reads);
  }

  it("printed, and maybe tested: the text EJS prints", async () => {
    // a logo that's only switched on: React leaves out src={true}
    expect(await send('<img src="<%= x %>">', { x: true })).toEqual({
      x: "true",
    });
    const tested = "<% if (x) { %><b><%= x %></b><% } %>";
    expect(await send(tested, { x: day })).toEqual({ x: String(day) });
    expect(await send(tested, { x: ["a", "b"] })).toEqual({ x: "a,b" });
    // still false for the if
    expect(await send(tested, { x: false })).toEqual({ x: false });
  });

  it.each([
    [
      "compared",
      '<a title="<%= x %>"><% if (x == true) { %>1<% } %></a>',
      true,
    ],
    ["compared with text", "<i><%= x === 'a' ? 1 : 2 %><%= x %></i>", true],
    [
      "false, tested and printed",
      "<i><%= x %></i><% if (!x) { %>-<% } %>",
      false,
    ],
    [
      "compared, a list of two",
      "<% if (x != '') { %><b><%= x %></b><% } %>",
      ["a", "b"],
    ],
  ])("%s: React can't have it right, so not sent", async (_, source, x) => {
    await expect(send(source, { x })).rejects.toThrow(PrintedError);
  });

  it("a flash message, a list with one text: the list", async () => {
    const source = "<% if (x != '') { %><b><%= x %></b><% } %>";
    expect(await send(source, { x: ["Saved"] })).toEqual({ x: ["Saved"] });
    expect(await send(source, { x: [] })).toEqual({ x: [] });
  });

  it("compared but not printed: the value", async () => {
    const source = "<% if (x === 'a') { %><b>a</b><% } %><i><%= y %></i>";
    expect(await send(source, { x: false, y: "b" })).toEqual({
      x: false,
      y: "b",
    });
  });
});
