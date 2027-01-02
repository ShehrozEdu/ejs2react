// Test-data maker: build sample props from the inferred types so that the
// verifier exercises every branch: empty and non-empty lists, true and false,
// present and missing optional values, and strings with HTML characters.

import { assertNever } from "../ir/types";
import type { Inferred, Shape } from "../infer/types";

export type Dataset = { name: string; data: Record<string, unknown> };

/**
 * Parsed JSON → datasets: one object ("data"), or an array of objects
 * ("data[0]", "data[1]"…). Anything else: undefined.
 */
export function datasetsFromJson(parsed: unknown): Dataset[] | undefined {
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const datasets: Dataset[] = [];
  for (const [i, item] of list.entries()) {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      return undefined;
    datasets.push({
      name: list.length === 1 ? "data" : `data[${i}]`,
      // a non-array object from JSON: string keys, unknown values
      data: item as Record<string, unknown>,
    });
  }
  return datasets.length > 0 ? datasets : undefined;
}

/**
 * - full: three of everything, all different, with characters that break naive escaping
 * - empty: nothing at the top level: `[]`, `false`, 0, missing optionals
 * - single: one of each
 * - all false: everything is there, but every boolean is false and number 0
 * - empty lists: everything is there, but lists inside objects have no items
 *
 * - words 1, 2…: like full, but a value the page compares (`status ===
 *   "paid"`) is one of those words, each of them once
 *
 * "empty" can't reach inside an object: `order.paid` was true in the first
 * three, so `<% if (order.paid) %>` never took its else branch.
 */
const MODES = ["full", "empty", "single", "all false", "empty lists"] as const;
/** "mixed": each value its own way, see `mixedDataset`. */
type Mode = (typeof MODES)[number] | "mixed";
/** The most sets of words: more says little new, and takes long. */
const MAX_WORDS = 24;
/** The most partials chosen by name: each of them is shown once. */
const MAX_CHOICES = 200;

/** The trees around a value: the type each name stands for, and how deep we are. */
type Trees = ReadonlyMap<string, { type: Inferred; depth: number }>;
/**
 * What's around a value: its trees, which item of a list it's in, and
 * whether it's inside an object (not a prop of the page itself).
 */
type Around = {
  trees: Trees;
  nth: number;
  inside?: boolean;
  /** Which of the words a value is compared with to use. */
  word?: number;
  /** "mixed": numbers from 0 to 1, by chance (the same ones every run). */
  chance?: () => number;
};
const NOTHING: Around = { trees: new Map(), nth: 0 };
/** A tree in the test data: the root, its children and theirs. */
const TREE_DEPTH = 3;

/** A string that breaks naive escaping: `&`, `<`, `>`, `'` and `"`. */
export const TRICKY_STRING = `Tom & "Jerry" <b>'s</b>`;

/**
 * One dataset per mode; one that says nothing new is left out.
 * `quotes: false`: no quotes in the texts, for a page that prints one raw
 * inside an attribute. `spaces: false`: for one with no quotes around it.
 */
export function makeDatasets(
  shape: Shape,
  options: DataOptions = {},
): Dataset[] {
  const seen = new Set<string>();
  const words = Math.max(
    Math.min(MAX_WORDS, mostWords(shape)),
    Math.min(MAX_CHOICES, mostWords(shape, true)),
  );
  const sets: { name: string; mode: Mode; around: Around }[] = [
    ...MODES.map((mode) => ({ name: mode, mode, around: NOTHING })),
    ...Array.from({ length: words }, (_, word) => ({
      name: `words ${word + 1}`,
      mode: "full" as const,
      around: { ...NOTHING, word },
    })),
  ];
  return sets.flatMap(({ name, mode, around }, i) => {
    const data = makeData(shape, mode, around, options);
    const text = JSON.stringify(data, (_, v: unknown) =>
      v === undefined ? "(undefined)" : typeof v === "function" ? "(f)" : v,
    );
    if (i >= 3 && seen.has(text)) return [];
    seen.add(text);
    return [{ name, data }];
  });
}

export type DataOptions = {
  quotes?: boolean;
  spaces?: boolean;
  /** What the app itself always gives: it's used as it is. */
  constants?: Readonly<Record<string, unknown>>;
};

function makeData(
  shape: Shape,
  mode: Mode,
  around: Around,
  options: DataOptions,
): Record<string, unknown> {
  return finish(makeShape(shape, mode, around), shape, options);
}

/** What goes for all test data of this page. */
function finish(
  made: Record<string, unknown>,
  shape: Shape,
  { quotes = true, spaces = true, constants = {} }: DataOptions,
): Record<string, unknown> {
  const without = [...(quotes ? [] : [/['"]/g]), ...(spaces ? [] : [/ /g])];
  const data = without.length
    ? (simpler(made, without) as typeof made) // the same shape
    : made;
  for (const [name, value] of Object.entries(constants))
    if (Object.hasOwn(shape, name)) data[name] = copyOf(value);
  return data;
}

/**
 * Every value its own way: this boolean true and that one false, one list
 * empty and another not. `<% if (entry.ready && !entry.empty) %>` is never
 * entered when all booleans are the same. The same seed gives the same data.
 */
export function mixedDataset(
  shape: Shape,
  seed: number,
  options: DataOptions = {},
): Dataset {
  const chance = chances(seed);
  return {
    name: `mixed ${seed}`,
    data: makeData(shape, "mixed", { ...NOTHING, chance }, options),
  };
}

/**
 * The same data with one thing in it made anew. Data that gets far into a page
 * gets further this way, where all new data mostly breaks the template.
 */
export function changedDataset(
  shape: Shape,
  from: Dataset,
  seed: number,
  options: DataOptions = {},
): Dataset {
  const chance = chances(seed);
  const around: Around = { ...NOTHING, chance };
  const change = (value: unknown, t: Inferred, key: string): unknown => {
    const made = (): unknown => makeValue(t, "mixed", key, around);
    if (typeof value !== "object" || value === null || chance() < 0.15)
      return made();
    if (Array.isArray(value)) {
      const list = t.kind === "object" ? t.orList : t;
      const at = Math.floor(chance() * value.length);
      if (list?.kind !== "array" || value.length === 0) return made();
      return value.map((v: unknown, i) =>
        i === at ? change(v, list.of, `${key}${i + 1}`) : v,
      );
    }
    if (t.kind !== "object") return made();
    return changeIn(value, t.fields) ?? made();
  };
  const changeIn = (
    object: object,
    fields: Shape,
  ): Record<string, unknown> | undefined => {
    const keys = Object.keys(fields);
    const key = keys[Math.floor(chance() * keys.length)];
    const field = key === undefined ? undefined : fields[key];
    if (key === undefined || !field) return undefined;
    const before: unknown = Reflect.get(object, key);
    const gone = before !== undefined && chance() < goneBy(field);
    return {
      ...object,
      [key]: gone ? undefined : change(before, field.type, key),
    };
  };
  return {
    name: `mixed ${seed}`,
    data: finish(
      changeIn(from.data, shape) ?? { ...from.data },
      shape,
      options,
    ),
  };
}

/** Mulberry32: numbers from 0 to 1 that look random. */
function chances(seed: number): () => number {
  let state = seed * 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A page may sort what it gets: each dataset has its own. */
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOf);
  if (value instanceof Set) return new Set(value);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, copyOf(v)]),
  );
}

/** The longest list of words one value is compared with. */
function mostWords(shape: Shape, partials = false): number {
  const of = (t: Inferred): number => {
    switch (t.kind) {
      case "string":
        if (partials) return (t.oneOf?.length ?? 0) * (t.every ?? 1);
        return Math.max(t.values?.length ?? 0, t.json ? of(t.json) : 0);
      case "number":
      case "printable":
        return partials ? 0 : (t.values?.length ?? 0);
      case "array":
        return of(t.of);
      case "function":
        return t.result ? of(t.result) : 0;
      case "object":
        return Math.max(
          mostWords(t.fields, partials),
          t.index ? of(t.index) : 0,
          t.orList ? of(t.orList) : 0,
        );
      case "unknown":
      case "boolean":
      case "date":
      case "self":
        return 0;
      default:
        return assertNever(t);
    }
  };
  return Math.max(0, ...Object.values(shape).map((f) => of(f.type)));
}

/** The made-up texts without these characters. */
function simpler(value: unknown, without: readonly RegExp[]): unknown {
  if (typeof value === "string")
    return value.includes(TRICKY_STRING)
      ? without.reduce(
          (text, characters) => text.replace(characters, ""),
          value,
        )
      : value;
  // what the app's functions give too
  if (typeof value === "function") {
    const fn = value as (...args: unknown[]) => unknown;
    return (...args: unknown[]) => simpler(fn(...args), without);
  }
  if (Array.isArray(value)) return value.map((v) => simpler(v, without));
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, simpler(v, without)]),
    );
  return value;
}

function makeShape(
  shape: Shape,
  mode: Mode,
  around: Around = NOTHING,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(shape)) {
    const { chance } = around;
    if (chance && field.nullable && chance() < 0.3) {
      out[key] = null;
      continue;
    }
    if (chance && chance() < goneBy(field)) {
      out[key] = undefined;
      continue;
    }
    // compared with null (`x !== null`): "empty" takes the null branch
    if (field.nullable && mode === "empty") {
      out[key] = null;
      continue;
    }
    // Optional values are `undefined` in "empty"/"single": tests the missing
    // path. The key stays present, because EJS evaluates templates inside
    // `with (locals)`, where an absent key is a ReferenceError (Express apps
    // pass `user: undefined` the same way).
    if (field.optional && (mode === "empty" || mode === "single")) {
      out[key] = undefined;
      continue;
    }
    out[key] = makeValue(field.type, mode, key, around);
  }
  return out;
}

/**
 * How often "mixed" leaves it out. Also what the template seems to need: a
 * menu that reads `user.name` may be in an `if (user)` of another file. When
 * it does need it, EJS fails, and that data isn't used.
 */
const goneBy = ({ type, optional }: Shape[string]): number =>
  optional
    ? 0.3
    : // `const videos = <%- JSON.stringify(videos) %>` is broken without it
      type.kind === "function" || ("whole" in type && type.whole)
      ? 0
      : 0.06;

/** Names of fields, for `item[field.name]`: what it's read from has them. */
const KEYS = ["key1", "key2"] as const;

/** `date.toLocaleString(t("meta.dateLocale"))` fails on any other text. */
const NAMES_LOCALE = /locale$/i;
const LOCALES = ["de-DE", "en-US", "fr-FR"] as const;

function makeText(mode: Mode, key: string, nth: number): string {
  if (NAMES_LOCALE.test(key))
    return mode === "full" ? pick(LOCALES, nth) : LOCALES[1];
  return mode === "empty"
    ? ""
    : mode === "full"
      ? `${pick(["", "A ", "Z "], nth)}${TRICKY_STRING}`
      : key;
}

/**
 * Items of a full list differ, and the first is neither the lowest nor the
 * highest: a page that sorts or reverses at the wrong moment looks wrong.
 */
const FULL_LIST = 3;
function pick<T>(values: readonly [T, T, T], nth: number): T {
  return values[nth % FULL_LIST] ?? values[0];
}

/** How many partials an item of this list can name (at least one item each). */
function choices(item: Inferred): number {
  if (item.kind === "string") return item.oneOf?.length ?? 0;
  if (item.kind !== "object") return 0;
  return Math.max(
    0,
    ...Object.values(item.fields).map((f) =>
      f.type.kind === "string" ? (f.type.oneOf?.length ?? 0) : 0,
    ),
  );
}

/** What "mixed" does in its own way; undefined: as in the other modes. */
function byChance(
  t: Inferred,
  key: string,
  around: Around,
  chance: () => number,
): { value: unknown } | undefined {
  const one = <T>(list: readonly T[]): T | undefined =>
    list[Math.floor(chance() * list.length)];
  switch (t.kind) {
    case "boolean":
      // `if (item.label)` is all that's known: there or not, and then a text
      return {
        value: t.tested ? one(["", undefined, key, key]) : chance() < 0.5,
      };
    case "number":
      if (t.values && chance() < 0.7) return { value: one(t.values) };
      return { value: Math.min(one([0, 1, 2, 7, 42]) ?? 1, t.most ?? 42) };
    case "string":
      if (t.oneOf) return { value: one(t.oneOf) };
      if (t.json || t.locale) return undefined;
      if (t.values && chance() < 0.8) return { value: one(t.values) };
      if (t.asIs && chance() < 0.4) return { value: chance() < 0.5 };
      break;
    case "printable":
      if (t.values && chance() < 0.8) return { value: one(t.values) };
      if (t.asIs && chance() < 0.4) return { value: chance() < 0.5 };
      break;
    case "array": {
      const tree = t.of.kind === "self" ? around.trees.get(t.of.id) : undefined;
      if (tree && tree.depth >= TREE_DEPTH) return { value: [] };
      const some = one([0, 1, 1, 2, 3]) ?? 1;
      const count = some && Math.max(some, Math.min(t.least ?? 0, 20));
      return {
        value: Array.from({ length: count }, (_, nth) =>
          makeValue(t.of, "mixed", `${key}${nth + 1}`, { ...around, nth }),
        ),
      };
    }
    case "object": {
      if (t.orList && chance() < 0.5)
        return { value: makeValue(t.orList, "mixed", key, around) };
      if (t.orString && chance() < 0.3) return { value: key };
      const { index, ...rest } = t;
      if (!index) return undefined;
      // `Object.keys(counts).forEach(…)`: it has some
      const inside = { ...around, inside: true };
      const more = KEYS.flatMap((name, nth) =>
        chance() < 0.3
          ? []
          : [[name, makeValue(index, "mixed", name, { ...inside, nth })]],
      );
      return {
        value: {
          ...(Object.fromEntries(more) as Record<string, unknown>),
          ...(makeValue(rest, "mixed", key, around) as object), // an object
        },
      };
    }
    case "function": {
      // the same answer each time it's asked, like a real one
      const { result } = t;
      if (!result || ["string", "printable", "unknown"].includes(result.kind))
        return undefined;
      const seed = chance() * 1e6;
      return {
        value: () =>
          makeValue(result, "mixed", key, { ...around, chance: chances(seed) }),
      };
    }
    case "unknown":
    case "date":
    case "self":
      return undefined;
    default:
      return assertNever(t);
  }
  if (NAMES_LOCALE.test(key)) return undefined;
  if (t.key && chance() < 0.7) return { value: one(KEYS) };
  const text = chance();
  return { value: text < 0.15 ? "" : text < 0.4 ? TRICKY_STRING : key };
}

function makeValue(
  t: Inferred,
  mode: Mode,
  key: string,
  around: Around = NOTHING,
): unknown {
  if (around.chance) {
    const made = byChance(t, key, around, around.chance);
    if (made) return made.value;
  }
  // items of one list get different words
  if (around.word !== undefined && "values" in t && t.values)
    return t.values[(around.word + around.nth) % t.values.length];
  switch (t.kind) {
    case "self": {
      const tree = around.trees.get(t.id);
      return tree && tree.depth < TREE_DEPTH
        ? makeValue(tree.type, mode, key, around)
        : undefined;
    }
    case "string":
      // each list item names the next partial, so all of them are rendered
      if (t.oneOf) {
        const turn = Math.floor((around.word ?? 0) / (t.every ?? 1));
        return t.oneOf[(turn + around.nth) % t.oneOf.length];
      }
      if (t.json)
        return JSON.stringify(
          // most JSON kept as text is a list
          t.json.kind === "unknown" ? [] : makeValue(t.json, mode, key, around),
        );
      if (t.locale)
        return mode === "full" ? pick(LOCALES, around.nth) : LOCALES[1];
      if (t.asIs && mode === "all false") return false;
      return makeText(mode, key, around.nth);
    case "printable":
      if (t.asIs && mode === "all false") return false;
      return makeText(mode, key, around.nth);
    case "unknown":
      return makeText(mode, key, around.nth);
    case "number":
      return mode === "empty" || mode === "all false"
        ? 0
        : mode === "full"
          ? t.most === undefined
            ? pick([42, 7, 99], around.nth)
            : pick([t.most - 1, 1, t.most], around.nth)
          : 1;
    case "boolean":
      return mode !== "empty" && mode !== "all false";
    case "date":
      return new Date(
        mode === "empty"
          ? 0
          : mode === "full"
            ? Date.UTC(2024, 2, pick([9, 2, 20], around.nth), 14, 5)
            : Date.UTC(2023, 11, 31),
      );
    case "function": {
      // `if (can("edit"))`, `price("a") > 5`: both ways
      if (
        t.result?.kind === "boolean" ||
        t.result?.kind === "number" ||
        // (one that gives other texts too names it: t("meta.locale"))
        (t.result?.kind === "string" &&
          t.result.locale &&
          (t.calls?.texts?.length ?? 0) < 2) ||
        (around.word !== undefined && t.result && "values" in t.result)
      ) {
        const result = makeValue(t.result, mode, key, around);
        return () => result;
      }
      // a list, an object, a date: a new one each time, like most functions
      const { result } = t;
      if (result && ["array", "object", "date"].includes(result.kind))
        return () => makeValue(result, mode, key, around);
      // Helpers: echo the arguments so their output shows up in the HTML.
      // Data only inside another word: a function may hide what it's given,
      // and the page then hasn't shown it (ADR-070).
      const letter = t.takesData ? "f" : "";
      return (...args: unknown[]) =>
        args.length === 1 &&
        typeof args[0] === "string" &&
        NAMES_LOCALE.test(args[0])
          ? LOCALES[0]
          : args
              .map((a) =>
                typeof a === "string" ||
                typeof a === "number" ||
                typeof a === "boolean"
                  ? String(a)
                  : JSON.stringify(a),
              )
              .map((text) => `${letter}${text}${letter}`)
              .join(" ");
    }
    case "array": {
      // a tree ends somewhere: its leaves have no children
      const tree = t.of.kind === "self" ? around.trees.get(t.of.id) : undefined;
      if (tree && tree.depth >= TREE_DEPTH) return [];
      const count =
        mode === "empty" || (mode === "empty lists" && around.inside)
          ? 0
          : mode === "full"
            ? Math.max(FULL_LIST, choices(t.of), Math.min(t.least ?? 0, 20))
            : 1;
      const items = Array.from({ length: count }, (_, i) =>
        makeValue(t.of, mode, `${key}${i + 1}`, { ...around, nth: i }),
      );
      // string | object items: the full list has both, so both branches run
      if (mode === "full" && t.of.kind === "object" && t.of.orString)
        items.push(TRICKY_STRING);
      return items;
    }
    case "object":
      // string | object: "single" takes the string branch
      if (t.orString && mode === "single") return key;
      return makeShape(
        t.fields,
        mode === "empty" ? "single" : mode,
        t.id === undefined
          ? { ...around, inside: true }
          : {
              ...around,
              inside: true,
              trees: new Map(around.trees).set(t.id, {
                type: t,
                depth: (around.trees.get(t.id)?.depth ?? 0) + 1,
              }),
            },
      );
    default:
      return assertNever(t);
  }
}
