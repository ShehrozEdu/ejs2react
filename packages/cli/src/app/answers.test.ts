import { describe, expect, it, vi } from "vitest";
import { inferProps, parseTemplate } from "@ejs2react/core";
import {
  parsePage,
  readAnswers,
  withAnswers,
} from "../../runtime/web/src/ejs2react/answers";
import { serverFunctions } from "./answers";

const call = (fn: unknown, ...args: unknown[]): unknown =>
  (fn as (...a: unknown[]) => unknown)(...args); // a stand-in: see withAnswers

describe("the stand-in in the browser", () => {
  it("looks up what the server answered, by the same arguments", () => {
    const own = { a: () => "own" };
    const props = withAnswers(
      { x: 1, helpers: own },
      {
        t: { '["a"]': ["A"], '["n",{"count":2}]': ["2 things"], "[]": [] },
        "helpers.b": { "[1]": [false] },
        "i18n.t": { '["b"]': ["B"] },
      },
    );
    expect(props.x).toBe(1);
    expect(call(props.t, "a")).toBe("A");
    expect(call(props.t, "n", { count: 2 })).toBe("2 things");
    expect(call(props.t)).toBeUndefined();
    const helpers = props.helpers as Record<string, unknown>;
    expect(call(helpers.a)).toBe("own"); // moved to the browser: still there
    expect(call(helpers.b, 1)).toBe(false);
    expect(own).not.toHaveProperty("b");
    expect(call((props.i18n as Record<string, unknown>).t, "b")).toBe("B");
  });

  it("what JSON doesn't have comes back: a BigInt, NaN, Infinity, no date", () => {
    const mark = (value: unknown) => ({ "ejs2react:value": value });
    const text = JSON.stringify({
      size: mark("-12345678901234567890n"),
      list: [mark("NaN"), mark("-Infinity"), mark("Invalid Date"), mark(1)],
    });
    expect(parsePage(text)).toEqual({
      size: -12345678901234567890n,
      list: [NaN, -Infinity, new Date(NaN), mark(1)],
    });
  });

  it("a list is a new one each time: the page may sort it", () => {
    const props = withAnswers({}, { menu: { "[]": [["b", "a"]] } });
    (call(props.menu) as string[]).sort();
    expect(call(props.menu)).toEqual(["b", "a"]);
  });

  it("says so when there's no answer, and names like toString aren't one", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {
      /* quiet */
    });
    const props = withAnswers({}, { t: {} });
    expect(call(props.t, "constructor")).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("takes only what looks like answers", () => {
    expect(readAnswers({ t: { "[]": ["a"] } })).toEqual({ t: { "[]": ["a"] } });
    for (const other of [undefined, null, [], "t", { t: 1 }, { t: { a: 1 } }])
      expect(readAnswers(other)).toBeUndefined();
  });
});

describe("which functions can stay on the server", () => {
  const problems = (source: string): Record<string, string | undefined> => {
    const r = parseTemplate(source);
    if (!r.ok) throw new Error(r.error.message);
    return Object.fromEntries(
      serverFunctions("a.ejs", inferProps(r.value), []).map((f) => [
        f.path,
        f.problem,
      ]),
    );
  };

  it("page data may go in; not a list of arguments nobody can follow", () => {
    const found = problems(
      "<%= t(x.kind) %><%= i18n.__('a', { n: x.n }) %><%= asset('a.css') %><%= gravatar(user.email) %><%= any(...xs) %>",
    );
    expect(found).toMatchObject({
      t: undefined,
      "i18n.__": undefined,
      asset: undefined,
      gravatar: undefined,
    });
    expect(found.any).toContain("that data itself");
  });

  it("lists, objects and dates; a function of each item too, not one it gives", () => {
    const found = problems(
      "<% all().forEach(x => { %><%= x.a %><% }) %><%= now().getFullYear() %><% log().forEach(x => { %><%= x.at.getMonth() %><% if (typeof x.undo === 'function') { %>!<% } %><% }) %><% menu().forEach(x => { %><%= x.price(2) %><% }) %><% xs.forEach(x => { %><%= x.label() %><% }) %>",
    );
    expect(found).toHaveProperty("all", undefined);
    expect(found).toHaveProperty("now", undefined);
    expect(found).toHaveProperty("log", undefined); // only asked: undo
    expect(found).toHaveProperty("menu", undefined);
    expect(found).toHaveProperty(["menu()[].price"], undefined);
    expect(found).toHaveProperty(["xs[].label"], undefined);
    expect(problems("<%= make()(2) %>").make).toContain("another function");
  });
});
