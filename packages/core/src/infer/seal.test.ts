import { describe, expect, it } from "vitest";
import { parseTemplate } from "../parsers/parse";
import { inferProps } from "./infer";
import { sealProps } from "./seal";
import { mergeInferred, type Shape } from "./types";

const infer = (source: string, partials: Record<string, Shape> = {}): Shape => {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return inferProps(r.value, { includeShape: (p) => partials[p] });
};

/** Paths of the sealed values, and the positions of `fmt`'s arguments. */
function seal(shape: Shape, answered = ["fmt", "ui.fmt"]) {
  const { props, functions } = sealProps(shape, new Set(answered));
  const json = JSON.stringify(props);
  expect(json).not.toMatch(/"given"|"open"/); // the evidence is gone
  return {
    sealed: [...json.matchAll(/"(\w+)":\{"type":\{[^{}]*"sealed":true/g)].map(
      (m) => m[1],
    ),
    fmt: functions.get("fmt") ?? functions.get("ui.fmt"),
  };
}

describe("values only handed to a function on the server (ADR-070)", () => {
  it("tested or handed on, in a list or not: a placeholder will do", () => {
    const r = seal(
      infer(
        "<% if (v.min && fmt(v.min, 2)) { %><%= fmt(v.min, 1) %><% } %><% list.forEach(x => { %><%= fmt(x.kb) %><% }) %>",
      ),
    );
    expect(r).toEqual({
      sealed: ["min", "kb"],
      fmt: { sealedAt: [0], shownAt: [], texts: { 1: ["2", "1"] } },
    });
  });

  it("a text the template says itself, next to it: both will do (ADR-078)", () => {
    const r = seal(infer("<%= fmt(v.a || '/none.png') %><%= fmt('x') %>"));
    expect(r.sealed).toEqual(["a"]);
    expect(r.fmt).toEqual({
      sealedAt: [0],
      shownAt: [],
      texts: { 0: ['"/none.png"', '"x"'] },
    });
  });

  it("a field of an answer, only handed on: a placeholder too (ADR-078)", () => {
    const page = infer("<% const b = ask().a %><%= fmt(b) %>");
    expect(seal(page, ["fmt", "ask"]).sealed).toEqual(["a"]);
    expect(seal(page, ["fmt"]).sealed).toEqual([]); // ask runs in the browser
  });

  it("asked whether it's there: that's all the page knows", () => {
    const r = seal(
      infer(
        "<% if (typeof v.a !== 'undefined' && v.b != null) { %><%= fmt(v.a) %><%= fmt(v.b) %><% } %>",
      ),
    );
    expect(r.sealed).toEqual(["a", "b"]);
  });

  it.each([
    ["printed in capitals", "<%= fmt(v.a) %><%= v.a.toUpperCase() %>"],
    ["compared", "<%= fmt(v.a) %><% if (v.a > 1) { %>x<% } %>"],
    ["its length", "<%= fmt(v.a) %><%= v.a.length %>"],
    ["read by its name", "<%= fmt(v.a) %><%= v[key].toUpperCase() %>"],
    ["part of another value", "<%= fmt(v.a) %><%= fmt(v.a + 1) %>"],
    ["all of it printed", "<%= fmt(v.a) %><%- JSON.stringify(v) %>"],
    ["a list the template makes", "<%= fmt(v.a) %><%= fmt(['x']) %>"],
    ["another call's answer", "<% const b = ask().a %><%= fmt(b) %>"],
    ["a list of arguments", "<%= fmt(v.a) %><%= fmt(...v.b) %>"],
  ])("%s: the value itself is needed", (_, source) => {
    const r = seal(infer(source));
    expect(r.sealed).toEqual([]);
    expect(r.fmt?.sealedAt).toEqual([]);
    expect(r.fmt?.shownAt).toContain(0);
  });

  it("one value that's shown leaves the others their placeholder", () => {
    const r = seal(infer("<%= fmt(v.a) %><%= fmt(v.b) %><%= v.b %>"));
    expect(r).toEqual({
      sealed: ["a"],
      fmt: { sealedAt: [0], shownAt: [0] },
    });
  });

  it("…unless the template works one out: where it came from can't be seen", () => {
    const r = seal(infer("<%= fmt(v.a) %><%= fmt(v.b + 1) %>"));
    expect(r.sealed).toEqual([]);
  });

  it("a function that runs in the browser needs the value", () => {
    expect(seal(infer("<%= fmt(v.a) %>"), []).sealed).toEqual([]);
  });

  it("its code is known: what it does with the value stays on the server", () => {
    const r = parseTemplate("<%= fmt(v.a) %>");
    if (!r.ok) throw new Error(r.error.message);
    const by = (server: boolean) =>
      seal(
        inferProps(r.value, {
          helpers: { fmt: { source: "(x) => db.get(x.trim())", server } },
        }),
      ).sealed;
    expect(by(true)).toEqual(["a"]);
    expect(by(false)).toEqual([]);
  });

  it("through a partial, and what the partial does with it", () => {
    const page = (partial: string) =>
      seal(
        infer("<%- include('p', { x: v, fmt }) %><%= fmt(v.b) %>", {
          p: infer(partial),
        }),
      ).sealed;
    expect(page("<%= fmt(x.a) %>")).toEqual(["a", "b"]);
    expect(page("<%= fmt(x.a) %><%= x.b %>")).toEqual(["a"]);
  });

  it("a page and its partial, about the same data", () => {
    const a = infer("<%= fmt(v.a) %>");
    const b = infer("<p><%= v.a %></p>");
    const merge = (x: Shape, y: Shape): Shape => {
      const v = x.v;
      if (!v || !y.v) throw new Error("no v");
      return { ...x, v: { ...v, type: mergeInferred(v.type, y.v.type) } };
    };
    expect(seal(merge(a, a)).sealed).toEqual(["a"]);
    expect(seal(merge(a, b)).sealed).toEqual([]);
  });
});
