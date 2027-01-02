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
    /** Keys whose value was printed as `true` or `false`. */
    this.printed = new Set();
    /** The object itself was printed: a date, a list. */
    this.shown = false;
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

/**
 * What a function in the data answered, by its arguments as JSON
 * (ADR-062): `t("login.title")` → "Sign in".
 */
class Calls {
  constructor() {
    this.answers = new Map();
    /** Lists and objects it gave (ADR-064): key → { json, given }. */
    this.objects = new Map();
    /** Why the browser can't look these up; undefined: it can. */
    this.problem = undefined;
  }

  add(key, answer) {
    if (key === undefined) this.problem ??= "it's given an object";
    else if (isPlainList(answer) || answer instanceof Date)
      this.addObject(key, answer);
    else if (!isText(answer)) this.problem ??= "it answers with an object";
    else if (this.answers.has(key) && !Object.is(this.answers.get(key), answer))
      this.problem ??= "it answers differently each time";
    else this.answers.set(key, answer);
    if (this.answers.has(key) && this.objects.has(key))
      this.problem ??= "it answers differently each time";
  }

  /** Most functions make a new list each time: the same one, as JSON. */
  addObject(key, answer) {
    let json;
    try {
      json = JSON.stringify(answer);
    } catch {
      this.problem ??= "it answers with an object that isn't JSON";
      return;
    }
    const before = this.objects.get(key);
    if (!before) this.objects.set(key, { json, given: new Set([answer]) });
    else if (before.json === json) before.given.add(answer);
    else this.problem ??= "it answers differently each time";
  }
}

/** A list or a plain object: not a class of the app's, a date, a promise. */
function isPlainList(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    (Array.isArray(value) || isPlain(value))
  );
}

/** Something JSON carries as it is (undefined: see `takeAnswers`). */
function isText(value) {
  return (
    value === undefined ||
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    Number.isFinite(value)
  );
}

/**
 * A function that reads a database gives new objects each time. Called twice
 * with the same arguments, the browser has one of them: the first.
 */
function first(ref) {
  while (ref.same) ref = ref.same;
  return ref;
}

/** Two copies of what is one object in the browser; true: that was news. */
function unite(a, b) {
  const [x, y] = [COPIES.get(a), COPIES.get(b)].map((r) => r && first(r));
  if (!y || x === y) return false;
  if (!x) COPIES.set(a, y);
  else if (x.n < y.n) y.same = x;
  else x.same = y;
  return x !== undefined;
}

/**
 * What was read from each object. `refs`: the objects the page gave to a
 * server-only function, each with a number (ADR-078).
 */
class ReadLog extends WeakMap {
  refs = new Map();
  numbers = [];
  /** Functions objects brought along, as sent: see `methodOf` (ADR-079). */
  methods = [];
  /** What they were asked: raw object → name → { calls }. */
  calls = new WeakMap();

  refOf(raw) {
    let ref = this.refs.get(raw);
    if (!ref) {
      ref = { n: this.numbers.push(raw) - 1, same: undefined };
      this.refs.set(raw, ref);
    }
    return ref.n;
  }

  /** The number the browser has for object `n`. */
  sent(n) {
    return first(this.refs.get(this.numbers[n])).n;
  }
}

/** Wraps data so that reads are remembered: raw object → what was read. */
class Tracker {
  /** `answered`: [object, name] of each function that stays on the server. */
  constructor(answered = [], methods = [], paths = []) {
    this.answered = answered;
    /** …and what they're called: "t", "i18n.t". */
    this.paths = paths;
    this.named = new WeakMap(); // such a function, as the page has it → its name
    /** Names of functions that any object may bring along. */
    this.methods = new Set(methods);
    this.reads = new ReadLog();
    this.calls = this.reads.calls; // raw object → name → { fn, proxy, calls }
    this.proxies = new WeakMap(); // raw → proxy: the same object stays one object
    this.own = new WeakSet(); // our proxies
    this.raws = new WeakMap(); // proxy → raw
    this.last = undefined; // what was read last
    this.printed = new Set(); // every text and number EJS printed
  }

  /**
   * EJS is about to print this. React prints nothing for `true`, and a date
   * or a list in another way: remember which field it came from.
   */
  print(value) {
    if (typeof value === "string" || typeof value === "number")
      this.printed.add(String(value));
    if (typeof value === "boolean") {
      const { last } = this;
      if (last?.value === value) last.reads.printed.add(last.key);
    } else if (value !== null && typeof value === "object") {
      const raw = this.raws.get(value) ?? value;
      let reads = this.reads.get(raw);
      if (!reads) this.reads.set(raw, (reads = new Reads()));
      reads.shown = true;
    }
  }

  /**
   * The same function, but its answers are remembered. A proxy, so what's on
   * the function itself (`dayjs.utc`) is still there.
   */
  watch(raw, name, fn, bound) {
    let known = this.calls.get(raw);
    if (!known) this.calls.set(raw, (known = new Map()));
    const before = known.get(name);
    if (before?.fn === fn) return before.proxy;
    const calls = before?.calls ?? new Calls();
    const stays =
      this.methods.has(name) ||
      this.answered.some(([on, key]) => on === raw && key === name);
    const proxy = new Proxy(bound, {
      apply: (target, self, args) => {
        // before the call: it may change its arguments
        const key = stays ? this.keyOf(args) : undefined;
        // The browser never runs this one, so what it reads isn't what the
        // page reads: it gets the objects themselves.
        const answer = stays
          ? Reflect.apply(
              target,
              this.raws.get(self) ?? self,
              args.map((a) => this.unwrap(a)),
            )
          : Reflect.apply(target, self, args);
        if (stays) calls.add(key, answer);
        // what the page reads of a list is all that may be sent
        return isPlainList(answer) ? this.wrap(answer) : answer;
      },
    });
    known.set(name, { fn, proxy, calls });
    this.raws.set(proxy, bound);
    const at = this.answered.findIndex(
      ([on, key]) => on === raw && key === name,
    );
    if (at >= 0) this.named.set(proxy, this.paths[at]);
    return proxy;
  }

  /** Without our proxies, also in a list the template made. */
  unwrap(value) {
    // fields(plugin, t): what it asks t isn't what the page asks
    if (typeof value === "function") return this.raws.get(value) ?? value;
    if (value === null || typeof value !== "object") return value;
    const raw = this.raws.get(value);
    if (raw) return raw;
    if (!isPlainList(value)) return value;
    const entries = Object.entries(value);
    const inner = entries.map(([, v]) => this.unwrap(v));
    if (inner.every((v, i) => v === entries[i][1])) return value;
    return Array.isArray(value)
      ? inner
      : Object.fromEntries(entries.map(([k], i) => [k, inner[i]]));
  }

  /**
   * Arguments as the browser would write them (JSON.stringify), or undefined
   * when it can't: a function, or a class of the app's. An object from the
   * data is a number here: the browser only has the fields the page reads,
   * and the same number on them.
   */
  keyOf(args) {
    try {
      return JSON.stringify(args.map((a) => this.argument(a)));
    } catch {
      return undefined;
    }
  }

  argument(value) {
    if (value === undefined || value === null) return value;
    if (["string", "number", "boolean"].includes(typeof value)) return value;
    const named = typeof value === "function" && this.named.get(value);
    if (named) return { [NAMED]: named };
    if (typeof value !== "object") throw new UntypedError();
    // a date, a database id: the page has it as text
    const raw = this.raws.get(value);
    const data = raw ?? value; // the page itself doesn't read its toJSON
    if (typeof data.toJSON === "function") {
      const json = data.toJSON();
      if (json === null || typeof json !== "object") return json;
    }
    if (raw) return { [REF]: this.reads.refOf(raw) };
    // written in the template: { count: 2 }
    if (Array.isArray(value)) return value.map((v) => this.argument(v));
    if (!isPlain(value)) throw new UntypedError();
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, this.argument(v)]),
    );
  }

  wrap(raw) {
    if (raw === null || typeof raw !== "object") return raw;
    // `set.has(x)` is a function here like any other: its answers are sent
    const asks = raw instanceof Set || raw instanceof Map;
    if (this.own.has(raw) || (isAtom(raw) && !asks)) return raw;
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
        if (typeof key === "string") {
          reads.got.add(key);
          this.last = { reads, key, value };
        }
        // a class's method needs its own object (a private field, a model)
        if (typeof value === "function") {
          const bound = simple ? value : value.bind(raw);
          return typeof key !== "string" ||
            Array.isArray(raw) ||
            value === Object.prototype[key]
            ? bound
            : this.watch(raw, key, value, bound);
        }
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
    this.raws.set(proxy, raw);
    return proxy;
  }
}

/**
 * Render an EJS template and remember what it reads.
 * - `files.load(path)`: a template's source
 * - `files.resolve(name, from)`: the path `include(name)` in `from` means
 * - `files.layout(name)`: the path `layout(name)` means (ejs-mate only)
 * - `files.frame`: the layout express-ejs-layouts puts the page in
 * - `files.answered`: functions that stay on the server ("t", "i18n.t")
 * - `files.methods`: and those that objects bring along, by name ("cover")
 * Throws what the template throws.
 */
function readBy(ejs, entry, files, data, options = {}) {
  const tracker = new Tracker(
    (files.answered ?? []).map((path) => holderOf(data, path)),
    files.methods,
    files.answered,
  );
  // EJS hands every value it prints to this function
  const escape = options.escape ?? options.escapeFunction ?? ejs.escapeXML;
  const printed = escape && {
    escape: (value) => {
      tracker.print(value);
      return escape(value);
    },
  };
  const run = (path, scope) =>
    ejs.compile(files.load(path), {
      ...options,
      ...printed,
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
  if (files.frame) own.contentFor = (name) => `${MARK}${name}${MARK}`;
  let html = render(entry);
  for (let i = 0; asked !== undefined && i < 10; i++) {
    const path = files.layout(asked);
    asked = undefined;
    own.body = html;
    html = render(path);
  }
  if (files.frame) {
    delete own.contentFor;
    Object.assign(own, layoutLocals(html, files.frame.takes));
    html = render(files.frame.path);
  }
  const { reads, calls, printed: texts } = tracker;
  return { html, reads, calls, printed: texts };
}

// What express-ejs-layouts gives a layout (the same as in the proof:
// packages/core/src/parsers/layout.ts)
const MARK = "&&<>&&";
const TAKEN = {
  script: /<script[\s\S]*?>[\s\S]*?<\/script>/g,
  style: /<style[\s\S]*?>[\s\S]*?<\/style>|<link[\s\S]*?>(?:<\/link>)?/g,
  meta: /<meta[\s\S]*?>/g,
};

function layoutLocals(html, takes = []) {
  const out = {};
  let body = html;
  for (const what of takes) {
    out[what] = (body.match(TAKEN[what]) ?? []).join("\n");
    body = body.replace(TAKEN[what], "");
  }
  const parts = body.split(/\r?\n?&&<>&&(.+?)&&<>&&\r?\n?/);
  out.body = parts[0];
  for (let i = 1; i < parts.length; i += 2) out[parts[i]] = parts[i + 1];
  out.defineContent = (name) => out[name] ?? "";
  return out;
}

/** A value whose text React would print differently: see `asPrinted`. */
class PrintedError extends Error {}

/** It names a partial the page doesn't know: only EJS can show that one. */
class ChoiceError extends Error {}

/** An object where ejs2react doesn't know which fields the page reads. */
class UntypedError extends Error {
  /** Where: ["settings", "theme"]. */
  path = [];
}

/** A function whose answers can't be sent: the page has to stay EJS. */
class AnswerError extends UntypedError {}

/** …because the old page doesn't show what went in (ADR-070). */
class HiddenError extends AnswerError {}

/**
 * The answers the page got from its server-only functions, for the browser
 * to look up. Only what this page asked, for this request; never the function.
 * - `wanted`: "t" or "i18n.t" → what the page does with its answers
 * - `calls`, `reads`, `html`, `printed`: from `readBy`
 * - `seals`: the placeholders the data got (`sealFields`)
 * The browser gets { t: { '["login.title"]': ["Sign in"] } }. An answer sits
 * in a list, so that undefined ([]) isn't taken for null.
 */
function takeAnswers(data, wanted, { calls, reads, html, printed }, seals) {
  const page = { html, printed };
  const texts = {}; // path → key → [answer]
  const lists = {}; // path → key → copies of what it gave
  const types = { ...wanted };
  const names = {}; // for the message
  const take = (path, name, type, known) => {
    if (!known) return; // not used this time
    const { answers, objects, problem } = known;
    names[path] = name;
    if (problem) throw new AnswerError(`${name}(): ${problem}`);
    texts[path] = [...answers].map(([key, answer]) => [
      key,
      takeText(name, type, answer, seals),
    ]);
    lists[path] = [...objects].map(([key, { given }]) => [
      key,
      takeObject(name, type, given, reads, seals),
    ]);
  };
  for (const [path, type] of Object.entries(wanted))
    take(path, path, type, callsOf(data, path, calls));
  // what they gave may bring functions along too: the list grows meanwhile
  for (const { holder, name, type, n } of reads.methods) {
    types[`#${n}`] = {
      ...(type.result ?? { kind: "unknown" }),
      ...goesIn(type),
    };
    take(`#${n}`, name, types[`#${n}`], calls.get(holder)?.get(name)?.calls);
  }
  // Only now is it known which values have a placeholder: an answer of one
  // function may be what another is asked with
  for (const all of [texts, lists])
    for (const [path, found] of Object.entries(all))
      all[path] = found.flatMap(([key, answer]) =>
        sealKeys(key, names[path], types[path], seals, page).map((k) => [
          k,
          answer,
        ]),
      );
  // Two objects may turn out to be one for the browser, and then so may the
  // arguments they're in: again, until nothing new comes up
  const key = (k) =>
    k.replace(
      /"ejs2react:ref":(\d+)/g,
      (_, n) => `"ejs2react:ref":${reads.sent(Number(n))}`,
    );
  const joined = new Map();
  const numbered = [...reads.refs.values(), ...reads.methods];
  for (let before = -1, now = 0; before !== now;) {
    before = now;
    joined.clear();
    for (const [path, found] of Object.entries(lists)) {
      const at = methodPath(path, reads);
      const byKey = joined.get(at) ?? new Map();
      joined.set(at, byKey);
      for (const [k, copies] of found)
        byKey.set(key(k), [...(byKey.get(key(k)) ?? []), ...copies]);
    }
    for (const byKey of joined.values())
      for (const [k, copies] of byKey) byKey.set(k, [copies.reduce(both)]);
    now = numbered.filter((r) => r.same).length;
  }
  for (const method of reads.methods) method.sent[METHOD] = first(method).n;
  const out = {};
  for (const path of Object.keys(texts)) {
    const table = (out[methodPath(path, reads)] ??= {});
    for (const [k, answer] of texts[path]) {
      const at = key(k);
      if (Object.hasOwn(table, at) && !Object.is(table[at][0], answer[0]))
        throw new AnswerError(
          `${names[path]}(): it answers differently each time`,
        );
      table[at] = answer;
    }
  }
  for (const [path, byKey] of joined)
    for (const [k, answer] of byKey) {
      if (Object.hasOwn(out[path], k))
        throw new AnswerError(
          `${names[path]}(): it answers differently each time`,
        );
      out[path][k] = answer;
    }
  return out;
}

/** "#5", or the number of the one it turned out to be; "t" stays "t". */
function methodPath(path, reads) {
  return path.startsWith("#")
    ? `#${first(reads.methods[Number(path.slice(1))]).n}`
    : path;
}

const goesIn = ({ shownAt, texts, near }) => ({
  ...(shownAt?.length ? { shownAt } : {}),
  ...(texts ? { texts } : {}),
  ...(near ? { near } : {}),
});

/** An answer that's one value, in a list; [] is undefined. */
function takeText(path, type, answer, seals) {
  if (answer === undefined) return [];
  if (type.sealed === true || (type.sealed && seals.unshown(answer)))
    return [seals.of(answer)];
  seals.note(answer, type);
  // the browser has it, as an answer: it may go into the next function
  if (answer !== null) seals.sent.add(wireJson(answer));
  // EJS prints true as "true", React prints nothing. Fine when the page
  // only tests it; "unknown": it may do either.
  if (typeof answer === "boolean" && type.kind !== "boolean") {
    if (type.kind !== "printable" || type.used)
      throw new AnswerError(
        `${path}(): it answers true or false, and the page prints that`,
      );
    return [String(answer)];
  }
  return [answer];
}

/**
 * Placeholders for values the page only hands to a function here (ADR-070):
 * the browser looks the answer up with one, and never gets the value. The
 * same value has the same one, for this request only.
 */
class Seals {
  /** `page`: what the old page showed this visitor. */
  constructor(page) {
    this.page = page;
    this.known = new Map();
    /** Values the browser has as they are, as JSON. */
    this.raw = new Set();
    /** …and of those, what the page's own code compares. */
    this.sent = new Set();
    /** …and those the page's own code needs, as names of fields. */
    this.keys = new Set();
  }

  /** The browser gets this one as it is. */
  note(value, type) {
    if (type.raw || (value !== null && typeof value !== "object"))
      this.raw.add(wireJson(value));
    if (type.raw === "sent") this.sent.add(wireJson(value));
    if (type.key) this.keys.add(wireJson(value));
  }

  /** Is it nowhere in the old page, not even inside a word? */
  unshown(value) {
    if (typeof value !== "string" && typeof value !== "number") return false;
    const text = String(value);
    const { html } = this.page;
    return (
      text !== "" && !html.includes(text) && !html.includes(escapeText(text))
    );
  }

  /** What's empty stays: the page may test whether it's there. */
  of(value) {
    const json = value ? wireJson(value) : "null";
    if (json === "null") return value;
    let seal = this.known.get(json);
    if (seal === undefined) {
      seal = `ejs2react:hidden:${this.known.size + 1}`;
      this.known.set(json, seal);
    }
    return seal;
  }
}

const wireJson = (value) => JSON.stringify(toWire(value));

/** Put them in the data `pickFields` gave, where the types say `sealed`. */
function sealFields(picked, fields, seals, trees = {}) {
  for (const [key, field] of Object.entries(fields))
    if (Object.hasOwn(picked, key))
      picked[key] = sealValue(picked[key], field.type, seals, trees);
  return picked;
}

function sealValue(value, type, seals, trees) {
  // "unshown": the page prints it, but not for this visitor
  if (type.sealed === true || (type.sealed && seals.unshown(value))) {
    // the page took it for a text or a number, and it isn't
    if (value !== null && typeof value === "object") {
      if (COPIES.has(value)) return value; // it has a number instead
      throw new UntypedError();
    }
    return seals.of(value);
  }
  seals.note(value, type);
  if (value === null || typeof value !== "object" || type.whole) return value;
  type = kindOf(value, type);
  if (type.kind === "self")
    return trees[type.id]
      ? sealValue(value, trees[type.id], seals, trees)
      : value;
  if (type.kind === "array")
    return Array.isArray(value)
      ? sameRef(
          value,
          value.map((v) => sealValue(v, type.of, seals, trees)),
        )
      : value;
  if (type.kind !== "object") return value;
  if (type.index)
    for (const [key, v] of Object.entries(value))
      if (!Object.hasOwn(type.fields, key)) seals.note(v, type.index);
  if (type.id) trees = { ...trees, [type.id]: type };
  return sealFields(value, type.fields, seals, trees);
}

/**
 * A call's arguments as the browser has them (or may have them). Data that isn't sealed must be
 * something the old page showed this visitor: `gravatar(user.email)` prints
 * a hash, and the address may not leave the server for it.
 */
function sealKeys(key, path, type, seals, page) {
  if (!type.sealedAt && !type.shownAt) return [key];
  const args = JSON.parse(key);
  const sealedAt = new Set(type.sealedAt);
  let keys = [args];
  for (const i of new Set([...sealedAt, ...(type.shownAt ?? [])])) {
    if (i >= args.length || isRef(args[i])) continue;
    const json = JSON.stringify(args[i]);
    // The browser asks with the placeholder when the page's data has one for
    // this value, and with the value when it has that (or both)
    const only = !type.shownAt?.includes(i);
    const hidden = sealedAt.has(i) && (only || seals.known.has(json));
    // …as it does when the template says it itself (`x || "/none.png"`)
    // …or reads a field of that name with it (`item[field.name]`)
    // …or compares it: then it's in the page's data in any case
    const own =
      type.texts?.[i]?.includes(json) ||
      seals.keys.has(json) ||
      seals.sent.has(json);
    // a number may be worked out (`i + 1`), and be a hidden one by chance
    const chance = typeof args[i] === "number" && type.dataAt?.includes(i);
    const open = own || (!only && (!hidden || chance || seals.raw.has(json)));
    if (
      open &&
      !own &&
      !isShown(args[i], page) &&
      !isNextToShown(args[i], type.near?.[i], page)
    )
      throw new HiddenError(`${path}(): it's given data the page doesn't show`);
    if (!hidden) continue;
    const sealed = seals.of(args[i]);
    keys = keys.flatMap((k) =>
      open ? [k, k.with(i, sealed)] : [k.with(i, sealed)],
    );
  }
  return keys.map((k) => JSON.stringify(k));
}

const ESCAPED = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&#34;",
  "'": "&#39;",
};

const escapeText = (text) => text.replace(/[&<>"']/g, (c) => ESCAPED[c]);

/** Is all of it in the HTML: printed there, or as a word of its own? */
function isShown(value, page) {
  if (value === null || value === undefined || value === "") return true;
  // yes or no: the page sends what it tests in an if, too
  if (typeof value === "boolean") return true;
  // its number says nothing, nor does the name of a function
  if (isRef(value) || Object.hasOwn(Object(value), NAMED)) return true;
  if (typeof value === "object")
    return Object.values(value).every((v) => isShown(v, page));
  const text = String(value);
  const escaped = escapeText(text);
  const { html, printed } = page;
  // name="<%= p.type %>Preset": EJS printed it, so the visitor has it
  if (printed.has(text) && html.includes(escaped)) return true;
  return hasWord(html, escaped) || (escaped !== text && hasWord(html, text));
}

/** `pageUrl(page - 1)`: the page showed `page`, so this says nothing new. */
function isNextToShown(value, near, page) {
  return (
    Number.isFinite(value) &&
    near !== undefined &&
    near.some((added) => isShown(value - added, page))
  );
}

function hasWord(html, word) {
  const inWord = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  for (let i = html.indexOf(word); i >= 0; i = html.indexOf(word, i + 1))
    if (!inWord(html[i - 1]) && !inWord(html[i + word.length])) return true;
  return false;
}

/** "i18n.t" → [the i18n object, "t"] */
function holderOf(data, path) {
  const keys = path.split(".");
  const name = keys.pop();
  return [keys.reduce((at, key) => at?.[key], data), name];
}

/** What a function in the data ("i18n.t") was asked, or undefined: nothing. */
function callsOf(data, path, calls) {
  const [holder, name] = holderOf(data, path);
  return holder !== null && typeof holder === "object"
    ? calls?.get(holder)?.get(name)?.calls
    : undefined;
}

/**
 * A list a function gave, each time: like the page's data, only the fields
 * it read.
 */
function takeObject(path, type, given, reads, seals) {
  const known = ["array", "object", "date"].includes(type.kind);
  if (!known && !type.whole && !type.tested)
    throw new AnswerError(`${path}(): it answers with an object`);
  try {
    // the same list, given twice: the page may have read more of one of them
    return [...given]
      .map((v) => pick(v, type, reads, { [DATES]: true }))
      .map((v) => sealValue(v, type, seals, {}));
  } catch (e) {
    if (!(e instanceof UntypedError)) throw e;
    throw new AnswerError(
      `${path}(): it answers with an object whose fields ejs2react couldn't work out${e.path.length > 0 ? ` (${e.path.join(".")})` : ""}`,
    );
  }
}

/** Two copies of one value; what wasn't read is null, [], {} or left out. */
function both(a, b) {
  if (a === null || a === undefined) return b;
  if (typeof a !== "object" || typeof b !== "object" || b === null) return a;
  if (a instanceof Date) return a;
  if (METHODS.has(a) && METHODS.has(b)) {
    // both answer for what is one object in the browser
    const [x, y] = [a, b].map((m) => first(METHODS.get(m)));
    if (x !== y) y.same = x;
    return a;
  }
  unite(a, b);
  if (Array.isArray(a))
    return a.length === 0
      ? sameRef(a, b)
      : sameRef(
          a,
          a.map((v, i) => (i in b ? both(v, b[i]) : v)),
        );
  const out = sameRef(a, { ...a });
  for (const [k, v] of Object.entries(b))
    out[k] = Object.hasOwn(a, k) ? both(a[k], v) : v;
  return out;
}

/** Asked about, or passed over, but never read: that it's there, no more. */
function placeholder(value, reads) {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return mark([], value, reads);
  return value !== null && typeof value === "object" && !isAtom(value)
    ? mark({}, value, reads)
    : null;
}

/**
 * Copies of objects the page gave to a server-only function → their number
 * (ADR-078). `toWire` writes it next to the fields, so that the browser can
 * ask for "the answer for object 3". It says nothing about what's in it.
 */
const COPIES = new WeakMap();

function mark(copy, raw, reads) {
  const ref = reads?.refs?.get(raw);
  if (ref !== undefined) COPIES.set(copy, ref);
  return copy;
}

/** A copy of a copy is still that object. */
function sameRef(from, to) {
  if (COPIES.has(from)) COPIES.set(to, COPIES.get(from));
  return to;
}

const REF = "ejs2react:ref";
/** A function among the arguments: `fields(plugin, t)`. */
const NAMED = "ejs2react:named";
const isRef = (value) =>
  value !== null && typeof value === "object" && Object.hasOwn(value, REF);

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
  return mark(out, value, reads);
}

function put(out, value, key, type, reads, trees) {
  const v = value[key];
  if (v === undefined) return;
  const read = reads?.get(value);
  if (type.kind === "function" && type.method && typeof v === "function") {
    if (read?.got.has(key)) out[key] = methodOf(value, key, type, reads);
  } else if (!reads || read?.got.has(key))
    out[key] = at(key, () => pickOne(v, type, key, reads, trees, read));
  else if (read?.asked.has(key) && type.kind !== "function")
    out[key] = placeholder(v, reads);
}

/**
 * A function of an object in the page's data, or in an answer:
 * `item.plugin.cover(item)`. The browser gets a number for it, and what it
 * answered is under that number in the answers ("#3").
 */
function methodOf(holder, name, type, reads) {
  const sent = {};
  const method = {
    sent,
    holder,
    name,
    type,
    n: reads.methods.length,
    same: undefined,
  };
  // each object once, however often the page has it
  const before = reads.methods.find(
    (m) => m.holder === holder && m.name === name && m.type === type,
  );
  if (before) return before.sent;
  reads.methods.push(method);
  METHODS.set(sent, method);
  return sent;
}
const METHODS = new WeakMap();

/** Do it, and if it's refused, say in which field. */
function at(key, make) {
  try {
    return make();
  } catch (e) {
    if (e instanceof UntypedError) e.path.unshift(key);
    throw e;
  }
}

/** One field, or one item of a list: its value or its text. */
function pickOne(value, type, key, reads, trees, read) {
  return asPrinted(value, type, key, read, reads)
    ? String(value)
    : pick(value, type, reads, trees);
}

/**
 * Is the text EJS prints for this value what the browser needs (ADR-071)?
 * `src="<%= logo %>"` with `logo: true` is src="true"; React would leave the
 * attribute out. When the page needs both the value and its text, React can't
 * have it right: this request gets the EJS page.
 */
function asPrinted(value, type, key, read, reads) {
  if (type.asIs && typeof value === "boolean") return false;
  if (
    !reactDiffers(value) ||
    !(type.kind === "string" || type.kind === "number" || type.used)
  )
    return false;
  // it's there, and so is its text: a test says the same of both
  if (type.text && value && String(value)) return true;
  if (read?.printed.has(key) || reads?.get(value)?.shown)
    throw new PrintedError(key);
  return false;
}

/** A list with one text in it (connect-flash) looks the same in both. */
function reactDiffers(value) {
  return Array.isArray(value)
    ? value.length > 1 || value.some((v) => typeof v !== "string")
    : typeof value === "boolean" || value instanceof Date;
}

/** An object or a list (`orList`): the type of the one it is. */
const kindOf = (value, type) =>
  type.orList && Array.isArray(value) ? type.orList : type;

function pick(value, type, reads, trees) {
  if (value === null || value === undefined) return value;
  type = kindOf(value, type);
  if (type.whole) return wholeOf(value, reads);
  switch (type.kind) {
    case "self": // a tree: the object around it with this id, again
      return trees[type.id]
        ? pick(value, trees[type.id], reads, trees)
        : plain(value);
    case "object":
      if (type.id) trees = { ...trees, [type.id]: type };
      // string | object: a string
      if (typeof value !== "object") return plain(value, reads);
      // A list where the page reads fields: {} would be wrong, or a crash
      if (Array.isArray(value)) throw new UntypedError();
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
            out[key] = placeholder(value[key], reads) ?? null;
        }
        return mark(out, value, reads);
      }
      return pickFields(value, type.fields, reads, trees);
    case "array":
      return Array.isArray(value)
        ? items(value, reads, (v, i) =>
            pickOne(v, type.of, String(i), reads, trees, reads?.get(value)),
          )
        : plain(value, reads);
    case "printable":
      // The page only prints it, so the text EJS prints is all it needs. As
      // JSON, React would show `true` as nothing, ["a", "b"] as "ab" and a
      // date as 2024-03-09T14:05:00.000Z.
      return !type.used &&
        !type.asIs &&
        type.opaque === undefined &&
        printsDifferently(value)
        ? String(value)
        : plain(value, reads);
    case "date":
      // the browser knows which fields of the page's data are dates, not
      // those of an answer
      return trees?.[DATES] && value instanceof Date && !isNoDate(value)
        ? { [DATE]: value.toISOString() }
        : plain(value, reads);
    case "function":
      // Helpers can't travel as JSON (see the report). One the page only asks
      // about (`typeof plugin.scan === "function"`): that it's there.
      return typeof value === "function" && type.asked
        ? { [FUNCTION]: true }
        : undefined;
    case "boolean":
      // the page only asks whether it's there: that's all it gets
      return type.tested && ["object", "function"].includes(typeof value)
        ? true
        : plain(value, reads);
    case "string":
      if (
        type.partial &&
        typeof value === "string" &&
        !type.oneOf.includes(value) &&
        // `if (field.type === 'custom')`: the page does something else then
        !type.values?.includes(value)
      )
        throw new ChoiceError(value);
      return plain(value, reads);
    case "unknown":
      // only given to a server-only function: its number will do
      if (reads?.refs?.has(value))
        return mark(Array.isArray(value) ? [] : {}, value, reads);
      return plain(value, reads);
    default:
      return plain(value, reads);
  }
}

/**
 * `<%- JSON.stringify(x) %>`: the page prints all of x, so all of it goes, as
 * JSON.stringify makes it here (an app may have changed that, with
 * BigInt.prototype.toJSON). But only what it did read: in
 * `JSON.stringify(xs.filter((x) => x.open))`, nothing of the others but `open`.
 */
function wholeOf(value, reads) {
  const json = () => {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  };
  if (!reads || value === null || typeof value !== "object" || isAtom(value))
    return json();
  const read = reads.get(value);
  if (!read) return placeholder(value, reads);
  if (typeof value.toJSON === "function" && read.got.has("toJSON"))
    return json();
  if (Array.isArray(value))
    return items(value, reads, (v) => wholeOf(v, reads));
  const out = {};
  for (const key of Object.keys(value)) {
    const v = read.got.has(key)
      ? wholeOf(value[key], reads)
      : read.asked.has(key)
        ? placeholder(value[key], reads)
        : undefined;
    if (v !== undefined) out[key] = v;
  }
  return mark(out, value, reads);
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
  if (!read) return mark([], list, reads);
  return mark(
    list.map((v, i) => {
      const item = read.got.has(String(i)) ? each(v, i) : placeholder(v, reads);
      return item === undefined ? null : item;
    }),
    list,
    reads,
  );
}

/** new Date("nonsense"): the page prints "Invalid Date". */
function isNoDate(value) {
  return value instanceof Date && Number.isNaN(value.getTime());
}

/**
 * The page's data as JSON has it. Some values JSON can't carry (a BigInt from
 * a database) or turns into null (NaN, Infinity, an invalid date). They go as
 * { "ejs2react:value": "…" }, and the browser makes them again (answers.ts).
 */
function toWire(value) {
  const marked = new WeakSet();
  const json = JSON.stringify(value, function (key, v) {
    const raw = this[key]; // before its own toJSON
    if (COPIES.has(raw) && !marked.has(this)) {
      const withRef = { [REF]: first(COPIES.get(raw)).n, value: raw };
      marked.add(withRef);
      return withRef;
    }
    if (typeof raw === "bigint") return { [WIRE]: `${raw}n` };
    if (typeof raw === "number" && !Number.isFinite(raw))
      return { [WIRE]: String(raw) };
    return isNoDate(raw) ? { [WIRE]: "Invalid Date" } : v;
  });
  return json === undefined ? undefined : JSON.parse(json);
}
const WIRE = "ejs2react:value";
const FUNCTION = "ejs2react:function";
const METHOD = "ejs2react:method";
const DATE = "ejs2react:date";
/** In `trees`: this is an answer. */
const DATES = Symbol("dates");

/**
 * Every object the answers are looked up with must have been sent, or the
 * browser wouldn't find its answer: then this request gets the EJS page.
 * Both as `toWire` gives them.
 */
function checkRefs(data, answers) {
  const sent = new Set();
  const visit = (value) => {
    if (value === null || typeof value !== "object") return;
    if (isRef(value)) sent.add(value[REF]);
    for (const v of Object.values(value)) visit(v);
  };
  visit(data);
  visit(answers);
  for (const [path, table] of Object.entries(answers))
    for (const key of Object.keys(table))
      for (const [, ref] of key.matchAll(/"ejs2react:ref":(\d+)/g))
        if (!sent.has(Number(ref)))
          throw new AnswerError(
            `${path}(): it's given an object the page doesn't send`,
          );
}

/** A value with no object in it, as JSON sends it (a Date, an ObjectId: text). */
function plain(value, reads) {
  // JSON would leave it out, and the page take it for missing
  if (typeof value === "function") throw new UntypedError();
  if (value === null || typeof value !== "object") return value;
  if (isNoDate(value)) return value;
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

module.exports = {
  ChoiceError,
  PrintedError,
  readBy,
  pickFields,
  sealFields,
  Seals,
  takeAnswers,
  callsOf,
  toWire,
  checkRefs,
  UntypedError,
  AnswerError,
  HiddenError,
};
