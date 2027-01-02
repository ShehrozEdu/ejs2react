// Values the page only hands to a function that stays on the server (ADR-070):
//   <%= duration(voucher.minutes) %>
// The old page shows "2 hours", never the minutes. In React the browser makes
// that call, and looks the answer up. It needs something to look it up with,
// and that needn't be the value: a placeholder does. This decides for which
// values that's enough.

import { assertNever } from "../ir/types";
import {
  withoutEvidence,
  type Calls,
  type Inferred,
  type Shape,
} from "./types";

/** A function's arguments, by position. */
export type SealedCalls = {
  /** A placeholder. */
  sealedAt: number[];
  /**
   * Data the browser gets as it is, so the old page must have shown it. In
   * both lists: some calls give a placeholder there, others (`raw` in the
   * props) the data.
   */
  shownAt: number[];
  /** What the template itself says there, as JSON: { 0: ['"/none.png"'] }. */
  texts?: Record<number, string[]>;
  /** `pageUrl(page - 1)` → { 0: [-1] }: fine when it showed `page`. */
  near?: Record<number, number[]>;
};

export type Sealed = {
  /** The props, with `sealed` on the values that get a placeholder. */
  props: Shape;
  functions: Map<string, SealedCalls>;
};

/**
 * `answered`: the paths of the functions whose answers the server sends.
 * Any other function runs in the browser and needs the value itself.
 */
export function sealProps(props: Shape, answered: ReadonlySet<string>): Sealed {
  const functions = new Map<string, Calls>();
  const values: { given: readonly string[]; open: boolean }[] = [];
  const visit = (t: Inferred, path: string, open: boolean): void => {
    const all = open || t.open === true || isWhole(t);
    if (t.given) values.push({ given: t.given, open: all || !isScalar(t) });
    switch (t.kind) {
      case "function":
        if (t.calls) functions.set(path, t.calls);
        // one that runs in the browser gives the value itself
        if (t.result) visit(t.result, `${path}()`, !answered.has(path));
        return;
      case "array":
        visit(t.of, `${path}[]`, all);
        return;
      case "object":
        // read with a computed key: any field may be the one
        for (const [key, f] of Object.entries(t.fields))
          visit(f.type, `${path}.${key}`, all || t.index !== undefined);
        if (t.index) visit(t.index, `${path}[key]`, true);
        return;
      case "unknown":
      case "string":
      case "number":
      case "boolean":
      case "printable":
      case "date":
      case "self":
        return;
      default:
        assertNever(t);
    }
  };
  for (const [key, f] of Object.entries(props)) visit(f.type, key, false);

  // A value is sealed if it only goes to positions that can take placeholders:
  // those where the browser always knows where its value comes from.
  const seen = new Set(values.flatMap((v) => v.given));
  const possible = new Set<string>();
  for (const [path, calls] of functions) {
    const refs = calls.refs.map(parseRef);
    // under another name in a partial: its calls aren't all known here
    const own = refs.every((ref) => ref.path === path);
    if (!own || calls.spread || !answered.has(path)) continue;
    for (const { at, text } of refs)
      if (
        !calls.constant.includes(at) &&
        !calls.data.includes(at) &&
        !calls.near?.some((near) => near.startsWith(`${at}:`)) &&
        // (one that isn't in the props: made by the template)
        refs.every((other) => other.at !== at || seen.has(other.text))
      )
        possible.add(text);
  }
  const fits = (v: (typeof values)[number]): boolean =>
    !v.open && v.given.every((ref) => possible.has(ref));
  const sealed = new Set(values.filter(fits).flatMap((v) => v.given));
  const raw = new Set(values.filter((v) => !fits(v)).flatMap((v) => v.given));

  const out = new Map<string, SealedCalls>();
  for (const [path, calls] of functions) {
    const at = calls.refs.map((ref) => ({
      i: parseRef(ref).at,
      sealed: sealed.has(ref),
      raw: !sealed.has(ref) || raw.has(ref),
    }));
    const positions = (
      how: "sealed" | "raw",
      more: readonly number[],
    ): number[] =>
      [...new Set([...more, ...at.filter((a) => a[how]).map((a) => a.i)])].sort(
        (a, b) => a - b,
      );
    out.set(path, {
      ...saidIn(calls),
      sealedAt: positions("sealed", []),
      shownAt: positions("raw", calls.data),
    });
  }
  return {
    props: mapShape(props, (t) => {
      const type = withoutEvidence(t);
      if (!t.given) return type;
      if (t.key) return { ...type, key: true, raw: true };
      return t.given.every((ref) => sealed.has(ref) && !raw.has(ref))
        ? { ...type, sealed: true }
        : t.given.some((ref) => possible.has(ref))
          ? { ...type, raw: true }
          : type;
    }),
    functions: out,
  };
}

/** No placeholders: what goes in must be in the old page, all of it. */
export function unsealed(calls: Calls): SealedCalls {
  const at = [...calls.refs.map((ref) => parseRef(ref).at), ...calls.data];
  return {
    ...saidIn(calls),
    sealedAt: [],
    shownAt: [...new Set(at)].sort((a, b) => a - b),
  };
}

/** What the template itself says in a call, by position. */
function saidIn(calls: Calls): Pick<SealedCalls, "texts" | "near"> {
  const near: Record<number, number[]> = {};
  for (const text of calls.near ?? []) {
    const [i, added] = text.split(":").map(Number);
    if (i !== undefined && added !== undefined) (near[i] ??= []).push(added);
  }
  const texts: Record<number, string[]> = {};
  for (const text of calls.texts ?? []) {
    const colon = text.indexOf(":");
    (texts[Number(text.slice(0, colon))] ??= []).push(text.slice(colon + 1));
  }
  return {
    ...(calls.texts ? { texts } : {}),
    ...(calls.near ? { near } : {}),
  };
}

/** "i18n.t:0#7" → { path: "i18n.t", at: 0 } */
function parseRef(text: string): { path: string; at: number; text: string } {
  const [ref = ""] = text.split("#");
  const colon = ref.lastIndexOf(":");
  return { path: ref.slice(0, colon), at: Number(ref.slice(colon + 1)), text };
}

const isWhole = (t: Inferred): boolean => "whole" in t && t.whole === true;

/** One value, that JSON holds as one. "unknown": an object gets a number. */
function isScalar(t: Inferred): boolean {
  return ["unknown", "string", "number", "boolean", "printable"].includes(
    t.kind,
  );
}

/** The same shape, each type in it changed by `f` (the outer ones last). */
function mapShape(shape: Shape, f: (t: Inferred) => Inferred): Shape {
  const map = (t: Inferred): Inferred => {
    if (t.kind === "array") return f({ ...t, of: map(t.of) });
    if (t.kind === "object")
      return f({
        ...t,
        fields: mapShape(t.fields, f),
        ...(t.index ? { index: map(t.index) } : {}),
      });
    if (t.kind === "function") {
      const out = { ...t };
      delete out.calls;
      return f(t.result ? { ...out, result: map(t.result) } : out);
    }
    return f(t);
  };
  return Object.fromEntries(
    Object.entries(shape).map(([key, x]) => [key, { ...x, type: map(x.type) }]),
  );
}
