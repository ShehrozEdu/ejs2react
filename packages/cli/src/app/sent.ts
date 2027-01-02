// The proof with what production really sends (ADR-052). The converted
// server watches the EJS page and sends only what it read; here the same code
// (runtime/server/ejs2react-reads.cjs) does it for the test data, so React is
// proven with that, and not with data it wouldn't have.

import { createRequire } from "node:module";
import { join } from "node:path";
import {
  resolveIncludePath,
  isHelperGroup,
  layoutName,
  layoutPath,
  shapeOfData,
  type Frame,
  type HelperFunction,
  type Inferred,
  type SendPage,
  type Shape,
} from "@ejs2react/core";
import { answersFor, type Answered } from "./answers";
import {
  keyOf,
  openDate,
  openRefs,
  sameRef,
  withName,
  type MethodOf,
} from "./refs";
import type { AppHelper } from "./helpers";
import { forApp } from "./register";
import { runtimeDir } from "./runtime";

type Reads = WeakMap<object, { got: ReadonlySet<string> }> & {
  /** Functions objects brought along (ADR-079), and what they were asked. */
  methods: readonly { holder: object; name: string; type: Inferred }[];
  calls: WeakMap<object, Map<string, { calls: Calls }>>;
};
type Calls = { objects: Map<string, { given: Set<object> }> };
type Seen = {
  html: string;
  reads: Reads;
  calls: Reads["calls"];
  printed: ReadonlySet<string>;
};
type ReadsModule = {
  readBy: (
    engine: unknown,
    entry: string,
    files: {
      load: (path: string) => string;
      resolve: (name: string, from: string) => string;
      layout?: (name: string) => string;
      frame?: Frame;
      answered?: readonly string[];
      methods?: readonly string[];
    },
    data: object,
  ) => Seen;
  pickFields: (
    data: object,
    props: Shape,
    reads: Reads,
  ) => Record<string, unknown>;
  takeAnswers: (
    data: object,
    wanted: Record<string, Answered>,
    seen: Seen,
    seals: unknown,
  ) => Answers;
  sealFields: (
    picked: Record<string, unknown>,
    props: Shape,
    seals: unknown,
  ) => Record<string, unknown>;
  Seals: new (page: Seen) => unknown;
  toWire: (value: unknown) => unknown;
  checkRefs: (data: unknown, answers: unknown) => void;
  HiddenError: new () => Error;
  callsOf: (data: object, path: string, calls: unknown) => Calls | undefined;
};
/** Function → arguments as JSON → [answer], or [] for undefined. */
type Answers = Record<string, Record<string, unknown[]>>;

const require = createRequire(import.meta.url);
const ejs: unknown = require("ejs");
const {
  readBy,
  pickFields,
  sealFields,
  Seals,
  takeAnswers,
  callsOf,
  toWire,
  checkRefs,
  HiddenError,
} = require(join(runtimeDir(), "server", "ejs2react-reads.cjs")) as ReadsModule;

/** Sent as JSON, and read like parsePage does in the browser (answers.ts). */
const overWire = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_key, v: unknown) => {
    if (typeof v !== "object" || v === null || !("ejs2react:value" in v))
      return v;
    const marked = String(v["ejs2react:value"]);
    if (marked === "Invalid Date") return new Date(NaN);
    return marked.endsWith("n") ? BigInt(marked.slice(0, -1)) : Number(marked);
  });

/** Every function is in the browser too: for a page a person or the AI wrote. */
export const sendPage: SendPage = (page) =>
  send(page, page.props ?? shapeOfData([page.data]), {}, []);

/**
 * As the converted app does it: `helpers` are in the browser, the answers of
 * other functions come from the server (ADR-062).
 */
export const sendPageOf =
  (helpers: readonly AppHelper[]): SendPage =>
  (page) => {
    const { props, answers, methods } = answersFor(
      page.entry,
      page.props ?? shapeOfData([page.data]),
      helpers,
    );
    return send(page, asInApp(props), asInApp(answers), methods);
  };

/** The types as the app has them: what's lost on the way must fail here too. */
const asInApp = <T extends object>(types: T): T =>
  JSON.parse(JSON.stringify(types, forApp)) as T;

function send(
  { entry, files, data, frame }: Parameters<SendPage>[0],
  shape: Shape,
  answered: Record<string, Answered>,
  methods: readonly string[],
): ReturnType<SendPage> {
  const seen = readBy(
    ejs,
    entry,
    {
      load: (path) => {
        // Missing: two names in the test data that no template has together.
        // EJS throws for it, so it's never sent (as in core's render-ejs.ts).
        return files[path] ?? "";
      },
      resolve: (name, from) => resolveIncludePath(from, name),
      ...(layoutName(files[entry] ?? "") === undefined
        ? {}
        : {
            layout: (name: string) =>
              layoutPath(entry, name, (p) => files[p] !== undefined) ?? name,
          }),
      ...(frame ? { frame } : {}),
      answered: Object.keys(answered),
      methods,
    },
    data,
  );
  const { reads, calls } = seen;
  const seals = new Seals(seen);
  const fields = sealFields(pickFields(data, shape, reads), shape, seals);
  // first: it may find that two objects are one (ADR-078)
  let taken: Answers;
  try {
    taken = takeAnswers(data, answered, seen, seals);
  } catch (e) {
    // what the app's server does then: see pageBody in server.cjs
    if (e instanceof HiddenError)
      return { data: {}, unknown: [], old: e.message };
    throw e;
  }
  const wire = toWire(fields);
  // helpers are in the browser already
  const answerWire = toWire(taken);
  checkRefs(wire, answerWire);
  const answers = overWire(answerWire) as Answers;
  const names = reads.methods.map((m) => m.name);
  const methodOf: MethodOf = (n) =>
    lookup(names[n] ?? "", answers[`#${n}`] ?? {}, methodOf);
  const picked = openRefs(overWire(wire), methodOf) as Record<string, unknown>;
  const sent = reviveFields(picked, shape);
  for (const [key, value] of Object.entries(data))
    if (
      typeof value === "function" ||
      (shape[key] && isHelperGroup(shape[key].type))
    )
      sent[key] = value;
  // the other functions aren't: only their answers
  for (const path of Object.keys(answered)) {
    const table = answers[path];
    put(
      sent,
      path.split("."),
      table && withName(path, lookup(path, table, methodOf)),
    );
  }
  const unknown = unknownReads(data, shape, reads);
  // a list a function gave has fields too
  for (const [path, type] of Object.entries(answered))
    for (const { given } of callsOf(data, path, calls)?.objects.values() ?? [])
      for (const value of given)
        unknown.push(...unknownIn(value, type, `${path}()`, reads));
  for (const { holder, name, type } of reads.methods)
    for (const { given } of calls
      .get(holder)
      ?.get(name)
      ?.calls.objects.values() ?? [])
      for (const value of given)
        if (type.kind === "function" && type.result)
          unknown.push(...unknownIn(value, type.result, `${name}()`, reads));
  return { data: sent, unknown: [...new Set(unknown)] };
}

/** What the browser has instead of the function (answers.ts in its runtime). */
function lookup(
  path: string,
  table: Record<string, unknown[]>,
  methodOf: MethodOf,
) {
  return (...args: unknown[]): unknown => {
    const key = keyOf(args);
    // a new list each time, like in the browser
    if (Object.hasOwn(table, key)) return openRefs(table[key]?.[0], methodOf);
    throw new Error(
      `React calls ${path}(${key.slice(1, -1)}), and the EJS page didn't`,
    );
  };
}

/** Set `path` in a copy of each object on the way; undefined: not there. */
function put(
  object: Record<string, unknown>,
  [key, ...rest]: readonly string[],
  value: unknown,
): void {
  if (key === undefined) return;
  if (rest.length === 0) {
    object[key] = value;
    return;
  }
  const inner = object[key];
  if (typeof inner !== "object" || inner === null) {
    if (value === undefined) return;
    object[key] = {};
  }
  const old = object[key] as Record<string, unknown>; // an object: see above
  const copy = sameRef(old, { ...old });
  object[key] = copy;
  put(copy, rest, value);
}

/** Fields something read that aren't in the inferred types: "task.due". */
function unknownReads(data: object, shape: Shape, reads: Reads): string[] {
  return unknownIn(data, { kind: "object", fields: shape }, "", reads);
}

function unknownIn(
  root: object,
  rootType: Inferred,
  name: string,
  reads: Reads,
): string[] {
  const out = new Set<string>();
  const seen = new Set<object>();
  const visit = (value: unknown, type: Inferred, path: string): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    type = kindOf(value, type);
    if (type.kind === "array" && Array.isArray(value))
      for (const v of value) visit(v, type.of, `${path}[]`);
    if (type.kind !== "object") return;
    const prefix = path === "" ? "" : `${path}.`;
    fields(value, type.fields, prefix, type.index ?? type.whole === true);
  };
  const fields = (
    value: object,
    known: Shape,
    prefix: string,
    any: Inferred | boolean,
  ): void => {
    if (any === false)
      for (const key of reads.get(value)?.got ?? [])
        if (!Object.hasOwn(known, key) && !(key in value) && key !== "toJSON")
          out.add(prefix + key);
    for (const [key, field] of Object.entries(known))
      visit(Reflect.get(value, key), field.type, prefix + key);
  };
  visit(root, rootType, name);
  return [...out];
}

/** The app's own helper functions, for the proof (they only use browser things). */
export function realHelpers(
  helpers: readonly AppHelper[],
): Record<string, HelperFunction> {
  const out: Record<string, HelperFunction> = {};
  for (const h of helpers) {
    if (h.package !== undefined || h.serverNames.length > 0) continue;
    try {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the project's own code, which its server runs too
      const make = new Function(
        `"use strict"; ${(h.uses ?? []).join("\n")}\nreturn (${h.source}\n);`,
      ) as () => unknown;
      const fn = make();
      if (typeof fn === "function") out[h.name] = fn as HelperFunction;
    } catch {
      continue; // not readable alone: the stand-in is used
    }
  }
  return out;
}

/** Dates travel as text: back to dates where the props say so. */
function reviveFields(
  data: Record<string, unknown>,
  shape: Shape,
  trees: Record<string, Inferred> = {},
): Record<string, unknown> {
  const out = { ...data };
  for (const [key, field] of Object.entries(shape))
    if (key in out) out[key] = revive(out[key], field.type, trees);
  return sameRef(data, out);
}

/** An object or a list: the type of the one it is. */
const kindOf = (value: unknown, type: Inferred): Inferred =>
  type.kind === "object" && type.orList && Array.isArray(value)
    ? type.orList
    : type;

function revive(
  value: unknown,
  type: Inferred,
  trees: Record<string, Inferred>,
): unknown {
  if (type.kind === "date") return openDate(value);
  if (typeof value !== "object" || value === null) return value;
  type = kindOf(value, type);
  if (type.kind === "array" && Array.isArray(value))
    return sameRef(
      value,
      value.map((v: unknown) => revive(v, type.of, trees)),
    );
  if (type.kind === "self") {
    const tree = trees[type.id];
    return tree ? revive(value, tree, trees) : value;
  }
  if (type.kind !== "object" || Array.isArray(value)) return value;
  const inner = type.id === undefined ? trees : { ...trees, [type.id]: type };
  const out = reviveFields(sameRef(value, { ...value }), type.fields, inner);
  if (type.index)
    for (const key of Object.keys(out))
      if (!Object.hasOwn(type.fields, key))
        out[key] = revive(out[key], type.index, inner);
  return out;
}
