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
  type HelperFunction,
  type Inferred,
  type SendPage,
  type Shape,
} from "@ejs2react/core";
import type { AppHelper } from "./helpers";
import { runtimeDir } from "./runtime";

type Reads = WeakMap<object, { got: ReadonlySet<string> }>;
type ReadsModule = {
  readBy: (
    engine: unknown,
    entry: string,
    files: {
      load: (path: string) => string;
      resolve: (name: string, from: string) => string;
      layout?: (name: string) => string;
    },
    data: object,
  ) => { reads: Reads };
  pickFields: (
    data: object,
    props: Shape,
    reads: Reads,
  ) => Record<string, unknown>;
};

const require = createRequire(import.meta.url);
const ejs: unknown = require("ejs");
const { readBy, pickFields } = require(
  join(runtimeDir(), "server", "ejs2react-reads.cjs"),
) as ReadsModule;

export const sendPage: SendPage = ({ entry, files, data, props }) => {
  const shape = props ?? shapeOfData([data]);
  const { reads } = readBy(
    ejs,
    entry,
    {
      load: (path) => {
        const source = files[path];
        if (source === undefined) throw new Error(`${path}: not found`);
        return source;
      },
      resolve: (name, from) => resolveIncludePath(from, name),
      ...(layoutName(files[entry] ?? "") === undefined
        ? {}
        : {
            layout: (name: string) =>
              layoutPath(entry, name, (p) => files[p] !== undefined) ?? name,
          }),
    },
    data,
  );
  const picked = JSON.parse(
    JSON.stringify(pickFields(data, shape, reads)),
  ) as Record<string, unknown>;
  const sent = reviveFields(picked, shape);
  // helpers are in the browser already
  for (const [key, value] of Object.entries(data))
    if (
      typeof value === "function" ||
      (shape[key] && isHelperGroup(shape[key].type))
    )
      sent[key] = value;
  return { data: sent, unknown: unknownReads(data, shape, reads) };
};

/** Fields something read that aren't in the inferred types: "task.due". */
function unknownReads(data: object, shape: Shape, reads: Reads): string[] {
  const out = new Set<string>();
  const seen = new Set<object>();
  const visit = (value: unknown, type: Inferred, path: string): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    if (type.kind === "array" && Array.isArray(value))
      for (const v of value) visit(v, type.of, `${path}[]`);
    if (type.kind !== "object") return;
    fields(value, type.fields, `${path}.`, type.index ?? type.whole === true);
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
  fields(data, shape, "", false);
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
  return out;
}

function revive(
  value: unknown,
  type: Inferred,
  trees: Record<string, Inferred>,
): unknown {
  if (type.kind === "date")
    return typeof value === "string" ? new Date(value) : value;
  if (typeof value !== "object" || value === null) return value;
  if (type.kind === "array" && Array.isArray(value))
    return value.map((v: unknown) => revive(v, type.of, trees));
  if (type.kind === "self") {
    const tree = trees[type.id];
    return tree ? revive(value, tree, trees) : value;
  }
  if (type.kind !== "object" || Array.isArray(value)) return value;
  const inner = type.id === undefined ? trees : { ...trees, [type.id]: type };
  const out = reviveFields({ ...value }, type.fields, inner);
  if (type.index)
    for (const key of Object.keys(out))
      if (!Object.hasOwn(type.fields, key))
        out[key] = revive(out[key], type.index, inner);
  return out;
}
