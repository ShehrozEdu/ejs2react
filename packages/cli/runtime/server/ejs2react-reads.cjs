"use strict";
// Added by ejs2react (ADR-052). What a page may send to the browser: only
// what the old page read for this request.
//
// `readBy` renders the original EJS template with its data wrapped, and
// remembers every field it reads (its partials and helpers too). A field
// inside `if (isAdmin)` isn't read for anyone else, so it isn't sent to
// them: the browser gets no more than the old page used.
//
// `pickFields` copies those fields, and only those that are also in the
// page's inferred type (views.json).

/** What was read from one object: values, and keys only asked about. */
class Reads {
  constructor() {
    this.got = new Set();
    this.asked = new Set();
    /** Its keys were listed (Object.keys, for…in). */
    this.listed = false;
  }
}

/** Objects used as one value: a proxy can't stand in for them. */
function isAtom(value) {
  return (
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof WeakMap ||
    value instanceof Promise ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  );
}

function isPlain(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

/** Wraps data so that reads are remembered: raw object → what was read. */
class Tracker {
  constructor() {
    this.reads = new WeakMap();
    this.proxies = new WeakMap(); // raw → proxy: the same object stays one object
    this.own = new WeakSet(); // our proxies
  }

  wrap(raw) {
    if (raw === null || typeof raw !== "object") return raw;
    if (this.own.has(raw) || isAtom(raw)) return raw;
    const known = this.proxies.get(raw);
    if (known) return known;

    const reads = new Reads();
    const simple = Array.isArray(raw) || isPlain(raw);
    // The template works on a copy: `list.sort()` in it doesn't change what
    // is sent (the React page sorts for itself).
    const copy = Array.isArray(raw)
      ? Array.from(raw)
      : Object.assign(
          Object.create(Object.getPrototypeOf(raw)),
          simple ? raw : {},
        );
    const changed = new Set();
    const source = (key) => (changed.has(key) ? copy : raw);
    const proxy = new Proxy(copy, {
      get: (_, key) => {
        if (changed.has(key)) return Reflect.get(copy, key);
        const value = Reflect.get(raw, key, raw);
        if (typeof key === "string") reads.got.add(key);
        // a class's method needs its own object (a private field, a model)
        if (typeof value === "function" && !simple) return value.bind(raw);
        return this.wrap(value);
      },
      has: (_, key) => {
        if (typeof key === "string") reads.asked.add(key);
        return Reflect.has(source(key), key);
      },
      ownKeys: () => {
        reads.listed = true;
        return Reflect.ownKeys(simple ? copy : raw);
      },
      getOwnPropertyDescriptor: (_, key) => {
        if (typeof key === "string") reads.asked.add(key);
        const d = Reflect.getOwnPropertyDescriptor(simple ? copy : raw, key);
        // the value itself only comes out through `get`
        if (d && "value" in d && !changed.has(key))
          d.value = this.wrap(d.value);
        return d && !(Array.isArray(copy) && key === "length")
          ? { ...d, configurable: true }
          : d;
      },
      set: (_, key, value) => {
        changed.add(key);
        return Reflect.set(copy, key, value);
      },
      deleteProperty: (_, key) => {
        changed.add(key);
        return Reflect.deleteProperty(copy, key);
      },
    });
    this.reads.set(raw, reads);
    this.proxies.set(raw, proxy);
    this.own.add(proxy);
    return proxy;
  }
}

/**
 * Render an EJS template and remember what it reads.
 * - `files.load(path)`: a template's source
 * - `files.resolve(name, from)`: the path `include(name)` in `from` means
 * - `files.layout(name)`: the path `layout(name)` means (ejs-mate only)
 * Throws what the template throws.
 */
function readBy(ejs, entry, files, data, options = {}) {
  const tracker = new Tracker();
  const run = (path, scope) =>
    ejs.compile(files.load(path), {
      ...options,
      filename: path,
      compileDebug: false,
      // EJS 7 copies the data first otherwise, which reads all of it
      unsafePrototypeLocals: true,
    })(scope);
  // A template runs `with (data)`, so an `include` in the data is the one it
  // calls. EJS's own copies all the data into each partial: it reads it all.
  const scopeFor = (path, get, has, keys) => {
    const set = new Map(); // names the template assigns
    const include = (name, extra) => {
      const target = files.resolve(name, path);
      const more = extra ?? {};
      return run(
        target,
        scopeFor(
          target,
          (key) => (Object.hasOwn(more, key) ? more[key] : scope[key]),
          (key) => Object.hasOwn(more, key) || key in scope,
          () => [
            ...new Set([...Reflect.ownKeys(scope), ...Reflect.ownKeys(more)]),
          ],
        ),
      );
    };
    const scope = new Proxy(
      {},
      {
        get: (_, key) =>
          key === Symbol.unscopables
            ? undefined
            : set.has(key)
              ? set.get(key)
              : key === "include"
                ? include
                : get(key),
        has: (_, key) => key === "include" || set.has(key) || has(key),
        set: (_, key, value) => {
          set.set(key, value);
          return true;
        },
        ownKeys: () => keys(),
        getOwnPropertyDescriptor: (_, key) =>
          has(key)
            ? {
                configurable: true,
                enumerable: true,
                writable: true,
                value: get(key),
              }
            : undefined,
      },
    );
    return scope;
  };
  const top = tracker.wrap(data);
  // ejs-mate: `layout('name')` in a page puts it in that layout, as `body`
  const own = {};
  let asked;
  const render = (path) =>
    run(
      path,
      scopeFor(
        path,
        (key) => (Object.hasOwn(own, key) ? own[key] : top[key]),
        (key) => Object.hasOwn(own, key) || key in data,
        () => Reflect.ownKeys(top),
      ),
    );
  if (files.layout)
    own.layout = (name) => {
      asked = name;
    };
  let html = render(entry);
  for (let i = 0; asked !== undefined && i < 10; i++) {
    const path = files.layout(asked);
    asked = undefined;
    own.body = html;
    html = render(path);
  }
  return { html, reads: tracker.reads };
}

/** An object where ejs2react doesn't know which fields the page reads. */
class UntypedError extends Error {}

/** Asked about, or passed over, but never read: that it's there, no more. */
function placeholder(value) {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return [];
  return value !== null && typeof value === "object" && !isAtom(value)
    ? {}
    : null;
}

/**
 * Copy only the fields the page reads: those in its inferred type, and, when
 * the template was watched (`reads`), those it read this time. No password
 * hashes on a user object, no app settings. Dates become ISO strings; the
 * browser revives them.
 */
function pickFields(value, fields, reads, trees = {}) {
  const out = {};
  if (value === null || typeof value !== "object") return out;
  for (const key of Object.keys(fields))
    put(out, value, key, fields[key].type, reads, trees);
  return out;
}

function put(out, value, key, type, reads, trees) {
  const v = value[key];
  if (v === undefined) return;
  const read = reads?.get(value);
  if (!reads || read?.got.has(key)) out[key] = pick(v, type, reads, trees);
  else if (read?.asked.has(key) && type.kind !== "function")
    out[key] = placeholder(v);
}

function pick(value, type, reads, trees) {
  if (value === null || value === undefined) return value;
  // <%- JSON.stringify(x) %>: the page prints all of it, so all of it goes
  if (type.whole) return value;
  switch (type.kind) {
    case "self": // a tree: the object around it with this id, again
      return trees[type.id]
        ? pick(value, trees[type.id], reads, trees)
        : plain(value);
    case "object":
      if (type.id) trees = { ...trees, [type.id]: type };
      if (typeof value !== "object") return value; // string | object: a string
      // a lookup table read with a computed key (counts[c.slug]): the page
      // may read any key
      if (type.index) {
        const out = {};
        for (const key of Object.keys(value)) {
          const field = Object.hasOwn(type.fields, key)
            ? type.fields[key].type
            : type.index;
          put(out, value, key, field, reads, trees);
          if (!Object.hasOwn(out, key) && reads?.get(value)?.listed)
            // JSON has no undefined, and drops the key: the count would be off
            out[key] = placeholder(value[key]) ?? null;
        }
        return out;
      }
      return pickFields(value, type.fields, reads, trees);
    case "array":
      return Array.isArray(value)
        ? items(value, reads, (v) => pick(v, type.of, reads, trees))
        : plain(value, reads);
    case "printable":
      // The page only prints it, so the text EJS prints is all it needs. As
      // JSON, React would show `true` as nothing, ["a", "b"] as "ab" and a
      // date as 2024-03-09T14:05:00.000Z.
      return !type.used && type.opaque === undefined && printsDifferently(value)
        ? String(value)
        : plain(value, reads);
    case "function":
      return undefined; // helpers can't travel as JSON (see the report)
    default:
      return plain(value, reads);
  }
}

function printsDifferently(value) {
  return (
    typeof value === "boolean" ||
    typeof value === "bigint" ||
    value instanceof Date ||
    Array.isArray(value)
  );
}

/** Every item keeps its place; one that wasn't read is only a placeholder. */
function items(list, reads, each) {
  if (!reads) return list.map(each);
  const read = reads.get(list);
  if (!read) return [];
  return list.map((v, i) => {
    const item = read.got.has(String(i)) ? each(v) : placeholder(v);
    return item === undefined ? null : item;
  });
}

/** A value with no object in it, as JSON sends it (a Date, an ObjectId: text). */
function plain(value, reads) {
  if (value === null || typeof value !== "object") return value;
  if (typeof value.toJSON === "function") {
    const json = value.toJSON();
    // toJSON that answers an object (a Mongoose document) has fields too
    if (json !== null && typeof json === "object") throw new UntypedError();
    return json;
  }
  if (Array.isArray(value)) return items(value, reads, (v) => plain(v, reads));
  if (Object.keys(value).length === 0) return value;
  throw new UntypedError();
}

module.exports = { readBy, pickFields, UntypedError };
