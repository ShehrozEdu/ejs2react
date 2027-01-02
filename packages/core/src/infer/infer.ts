// Infer the component's props from how the template uses its data.
//
// 1. Walk every JS expression in the IR (outputs, attribute values, if tests,
//    loop lists, plain code) with acorn.
// 2. Record *facts* on data paths: `users` is looped over, `users[].name` is
//    printed, `count > 0` means `count` is a number, `if (user)` tests `user`.
// 3. Resolve the facts into `Inferred` types (see ./types.ts).

import {
  parse,
  parseExpressionAt,
  type AnyNode,
  type Expression,
  type Pattern,
  type Program,
  type VariableDeclarator,
} from "acorn";
import { isNumericAttribute } from "../generate/attributes";
import { TRUE_OR_FALSE } from "../html/elements";
import { assertNever, type Node } from "../ir/types";
import { UNNAMED_ITEM } from "../parsers/ejs/blocks";
import {
  asOpaque,
  asWhole,
  bothChoices,
  bothNames,
  mergeCalls,
  type Calls,
  type Field,
  bothOpen,
  openByType,
  type Given,
  type Inferred,
  type Open,
  type Shape,
} from "./types";

type Hint =
  | "string"
  | "number"
  | "boolean"
  | "printable"
  | "function"
  | "array"
  | "object"
  | "date"
  | "lengthy"
  /** `typeof x === "string"`: x may be a string (and an object, if it has fields). */
  | "orString"
  /** `x !== null`: x may be null. */
  | "null"
  /** `x !== null`, not `!=`: no value is null, never undefined. */
  | "strictNull"
  /** Passed to a helper (`formatPrice(x)`): string | number, if nothing else says. */
  | "argument"
  /** `x.includes(y)`: a list or a string; a list, if nothing else says. */
  | "includes"
  /** `x[0]`: a list, or a text if it's printed too (`time[0]`: "0"). */
  | "indexed"
  /** Printed whole: `<%- JSON.stringify(x) %>`. */
  | "whole";

/** Reads that only show the value: `<%= x %>`, `<%= x || "none" %>`. */
const PRINTED = new WeakSet<AnyNode>();
/** …or compare it with a text or a number of the template's own. */
const COMPARED = new WeakSet<AnyNode>();
/** …or only ask whether it's there: `if (x)`, `a || x ? … : …`. */
const TESTED = new WeakSet<AnyNode>();
/** …or read a field of it by a name from the data, which `index` is about. */
const BY_KEY = new WeakSet<AnyNode>();
/** `const a = b; const b = c; …`: more of those in a row isn't a real page. */
const MAX_HOPS = 10;
/** Reads printed where React shows nothing for `true`: `<p><%= x %></p>`. */
const AS_TEXT = new WeakSet<AnyNode>();
/** `value="<%= x %>"`, `data-on`, `aria-hidden`: React writes "true" there too. */
const WRITES_BOOLEANS = /^(value|data-.+|aria-.+)$/;

/** How many values have a number (see `Facts.number`). */
let numbered = 0;

/** Mutable evidence about one data path. */
class Facts {
  readonly hints = new Set<Hint>();
  readonly fields = new Map<string, Facts>();
  element: Facts | undefined;
  /** The values read with a computed key: `counts[c.slug]`. */
  index: Facts | undefined;
  /** Its type refers to itself, by this name (a tree). */
  id: string | undefined;
  /** It names a partial: the names there are. */
  oneOf: readonly string[] | undefined;
  /** …and no others: it isn't only a word for the test data. */
  partial = false;
  every: number | undefined;
  /** A number: higher makes no sense (`"☆".repeat(5 - rating)`). */
  most: number | undefined;
  /** The language of a date or a number: `toLocaleString(x)`. */
  locale = false;
  /** Given to a function that can't be read: its name. */
  opaque: string | undefined;
  /** Text read with `JSON.parse(x)`: what it holds. */
  json: Facts | undefined;
  /** A list: how many items it has at least (`xs[1]`: 2). */
  least = 0;
  /** It's this text, written in the template: `options("width")`. */
  text: string | undefined;
  /** It's one of these, written in the template: `['light', 'dark'].map(mode => …)`. */
  texts: readonly string[] | undefined;
  /** It's what this object's computed keys give (see `index`). */
  readBy: Facts | undefined;
  /** It's a function: what the page does with what it gives. */
  result: Facts | undefined;
  /** It's a function: something from the data goes in. */
  takesData = false;
  tested = false;
  /** A partial prints it, where React shows nothing for `true`. */
  asText = false;
  /** Compared with another value (`a === b`), or either of them is printed. */
  compared = false;
  /** Used for more than printing and testing it: only the value itself does. */
  exact = false;
  /** Read from (`x.name`) outside any check of x: it must be there. */
  unguarded = false;
  /** What the template compares it with: `status === "paid"`. */
  readonly values = new Set<string | number>();
  /** Written in the template: `const links = [{ text: user.name }]`. */
  literal = false;
  /** An item the template writes itself: the fields it gives it. */
  readonly written = new Set<string>();
  /** Every place that reads it, and those that need no more of it than… */
  readonly reads = new Set<AnyNode>();
  /** …whether it's there, a field of it, or to hand it to a function. */
  readonly settled = new Set<AnyNode>();
  /** …or, if it's an object, to one that isn't known by a path. */
  readonly handed = new Set<AnyNode>();
  /** Tells it from every other value handed to a function. */
  number: number | undefined;
  /** The functions it's handed to: "fmt:0#7" (see `Given`). */
  readonly given = new Set<string>();
  /** A partial does something else with it. */
  open: Open | undefined;
  /** `item[field.name]`: the name of a field the page reads. */
  isKey = false;
  /** It's a function: what goes in, by position. */
  calls: Calls | undefined;
  /** It's a function: it reads an object it's given with computed keys. */
  readsAny = false;

  anyKey(): Facts {
    this.hints.add("object");
    this.index ??= new Facts();
    this.index.readBy = this;
    return this.index;
  }

  field(name: string): Facts {
    let f = this.fields.get(name);
    if (!f) {
      f = new Facts();
      this.fields.set(name, f);
    }
    return f;
  }

  items(): Facts {
    this.hints.add("array");
    this.element ??= new Facts();
    return this.element;
  }
}

/** Names the template can use without them being data. */
const GLOBALS = new Set([
  "Math",
  "JSON",
  "Date",
  "String",
  "Number",
  "Boolean",
  "Array",
  "Object",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "encodeURIComponent",
  "decodeURIComponent",
  "encodeURI",
  "decodeURI",
  "console",
  "undefined",
  "NaN",
  "Infinity",
  "Intl",
  "RegExp",
  "Symbol",
  "Map",
  "Set",
  "Error",
  "Promise",
  "URL",
  "URLSearchParams",
  "include",
  "locals",
  "__item",
]);

const STRING_METHODS = new Set([
  "toUpperCase",
  "toLowerCase",
  "trim",
  "trimStart",
  "trimEnd",
  "split",
  "replace",
  "replaceAll",
  "startsWith",
  "endsWith",
  "padStart",
  "padEnd",
  "charAt",
  "charCodeAt",
  "substring",
  "substr",
  "localeCompare",
  "normalize",
  "match",
]);
const ARRAY_METHODS = new Set([
  "map",
  "forEach",
  "filter",
  "find",
  "findIndex",
  "some",
  "every",
  "reduce",
  "join",
  "sort",
  "reverse",
  "flatMap",
  "flat",
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "entries",
  "slice",
  "concat",
  "toSorted",
  "toReversed",
]);
/** Array methods that return (a part of) the same list: same element type. */
const SAME_LIST_METHODS = new Set([
  "filter",
  "slice",
  "sort",
  "reverse",
  "concat",
  "toSorted",
  "toReversed",
]);
/** …and of these, those that don't look at what's in it. */
const SAME_ITEMS_METHODS = new Set(["slice", "reverse", "toReversed"]);
/** Array methods whose callback's first parameter is one element. */
const CALLBACK_METHODS = new Set([
  "map",
  "forEach",
  "filter",
  "find",
  "findIndex",
  "some",
  "every",
  "flatMap",
]);
/** Methods every value of some built-in kind has: not the data's own function. */
const BUILT_IN_METHODS = new Set(
  [
    Array,
    String,
    Number,
    Boolean,
    Date,
    Object,
    Map,
    Set,
    RegExp,
    Promise,
    Function,
  ].flatMap((c) => Object.getOwnPropertyNames(c.prototype)),
);
// A Set or a Map in the data: `online.has(user.name)` is asked on the server
// (ADR-070), JSON can't hold either
BUILT_IN_METHODS.delete("has");
BUILT_IN_METHODS.delete("get");
const NUMBER_METHODS = new Set(["toFixed", "toPrecision"]);
const DATE_METHODS = new Set([
  "getFullYear",
  "getMonth",
  "getDate",
  "getDay",
  "getHours",
  "getMinutes",
  "getSeconds",
  "getTime",
  "toISOString",
  "toDateString",
  "toTimeString",
  "toUTCString",
  "toLocaleDateString",
  "toLocaleTimeString",
]);
const PREDICATE_METHODS = new Set([
  "filter",
  "find",
  "findIndex",
  "some",
  "every",
]);

/** Test data for a part of an attribute's name: no spaces, no quotes. */
const NAME_PARTS = ["ID", "sort-key", "x2"];

/** Functions that need nothing from an object they're given. */
const HARMLESS = new Set([
  "String",
  "Number",
  "Boolean",
  "isNaN",
  "isFinite",
  "parseInt",
  "parseFloat",
  "encodeURIComponent",
  "encodeURI",
  "include",
  "Array.isArray",
  "Object.keys",
  "Object.assign",
  "console.log",
]);

/** A helper function's source, so what it reads from its arguments counts. */
export type HelperSource = {
  /** A function: an expression or a declaration. */
  source: string;
  /** Declarations it uses (constants, other functions). */
  uses?: readonly string[];
  /** It stays on the server: what it does with a value, the page doesn't. */
  server?: boolean;
};

type FunctionNode = Extract<AnyNode, { params: Pattern[] }>;

/** A function whose code is known, and the scope it was declared in. */
type Known = {
  fn: FunctionNode;
  scope: Scope;
  server?: boolean;
  /** One of the app's, not of the template's own. */
  helper?: true;
};

type Usage = "none" | "printed" | "attribute" | "tested" | "looped";

export type InferOptions = {
  /** Props of an included partial, so `include("card", { post })` types `post`. */
  includeShape?: (includePath: string) => Shape | undefined;
  /** This template's own name when `includePath` is itself (a tree partial). */
  selfInclude?: (includePath: string) => string | undefined;
  /** The app's helpers (app.locals) whose code can be read. */
  helpers?: Readonly<Record<string, HelperSource>>;
};

/** A local variable either aliases a data path (loop item) or is opaque. */
class Scope {
  private readonly vars = new Map<string, Facts | null>();
  private readonly functions = new Map<string, Known>();
  private readonly inits = new Map<string, AnyNode>();
  /** Values checked on the way here (`if (user) { … }`): reading them is safe. */
  private readonly guards: ReadonlySet<Facts>;
  constructor(
    private readonly parent?: Scope,
    guards: readonly Facts[] = [],
    /** A helper's own file: a name it doesn't declare isn't a prop. */
    private readonly closed = false,
  ) {
    this.guards = new Set(guards);
  }

  guarded(f: Facts): boolean {
    return this.guards.has(f) || (this.parent?.guarded(f) ?? false);
  }

  /** A child scope where `checked` are known to be there. */
  guardedBy(checked: readonly Facts[]): Scope {
    return new Scope(this, checked);
  }

  declare(name: string, facts: Facts | null): void {
    this.vars.set(name, facts);
    this.inits.delete(name);
    this.functions.delete(name);
  }

  /** `let xs = []; xs = data.list`: from here on it stands for that. */
  assign(name: string, facts: Facts): void {
    if (!this.vars.has(name)) this.parent?.assign(name, facts);
    else if (!this.functions.has(name)) {
      const now = this.vars.get(name);
      if (now === null || now?.literal) this.vars.set(name, facts);
    }
  }

  /** `const all = { a: x }`: what was written there. */
  wrote(name: string, init: AnyNode): void {
    this.inits.set(name, init);
  }

  writtenAs(name: string): { init: AnyNode; scope: Scope } | undefined {
    const init = this.inits.get(name);
    if (init) return { init, scope: this };
    return this.vars.has(name) ? undefined : this.parent?.writtenAs(name);
  }

  declareFunction(name: string, fn: FunctionNode): void {
    this.vars.set(name, null);
    this.functions.set(name, { fn, scope: this });
  }

  /** The function a name stands for, if its code is known. */
  functionNamed(name: string): Known | undefined {
    if (this.vars.has(name)) return this.functions.get(name);
    return this.parent?.functionNamed(name);
  }

  lookup(name: string): { found: boolean; facts: Facts | null } {
    if (this.vars.has(name))
      return { found: true, facts: this.vars.get(name) ?? null };
    return this.parent
      ? this.parent.lookup(name)
      : { found: this.closed && !GLOBALS.has(name), facts: null };
  }

  child(): Scope {
    return new Scope(this);
  }
}

const OPTIONS = {
  ecmaVersion: "latest",
  allowReturnOutsideFunction: true,
} as const;

export class PropsInference {
  private readonly roots = new Map<string, Facts>();
  /**
   * `list.entries()` yields `[index, item]` pairs. A pair's facts map to
   * the list's element, so `for (const [i, item] of list.entries())` types
   * `item` like an element of `list`. `Object.entries(x)` yields
   * `[key, value]` the same way.
   */
  private readonly pairs = new WeakMap<Facts, { key?: Facts; value: Facts }>();
  /** `new Map(xs.map(x => [x.id, x]))`: what it holds. */
  private readonly maps = new WeakMap<Facts, Facts>();
  /** Names that hold an object's key (`for (const k in x)`): x[k] reads any key. */
  private readonly keys = new WeakSet<Facts>();
  /**
   * Values that hold the same kind of thing: `a === b`, `a ?? b`, `a || b`.
   * Before resolving, each side gets the other's scalar hints, so
   * `c.slug === category` makes category a string like c.slug.
   */
  private readonly same: [Facts, Facts][] = [];

  /**
   * A partial that includes itself with `{ node: child }`: child is another
   * `node`, so both get one set of facts (and the type refers to itself).
   */
  private readonly selves: { child: Facts; prop: string; id: string }[] = [];

  /**
   * `[{ label: "x" }, ...rows]`, `{ options: rows }`: what the page reads of
   * the first's items, it reads of the second's.
   */
  private readonly flows: { place: Facts; from: Facts }[] = [];

  /** `presets[x] || presets.default`: the field is a value of the table too. */
  private readonly twins: { value: Facts; field: Facts }[] = [];

  /** `colors[mode]`, mode one of two texts: what's read of it is read of both. */
  private readonly oneOfFields: { read: Facts; fields: Facts[] }[] = [];

  private readonly helpers = new Map<string, Known | undefined>();
  /** Functions being read right now: one that calls itself is read once. */
  private readonly reading = new Set<FunctionNode>();

  /** Reading attributes whose names come from the data (`Attr.spread`). */
  private inSpread = false;
  /** Reading a function that stays on the server. */
  private onServer = false;
  /** Reading a helper of the app: it may stay on the server after all. */
  private inHelper = false;

  constructor(private readonly options: InferOptions = {}) {}

  /** The function called `name` here: the template's own, or a helper. */
  private known(name: string, scope: Scope): Known | undefined {
    if (scope.lookup(name).found) return scope.functionNamed(name);
    if (!this.helpers.has(name)) this.helpers.set(name, this.helper(name));
    return this.helpers.get(name);
  }

  private helper(name: string): Known | undefined {
    const helpers = this.options.helpers;
    if (!helpers || !Object.hasOwn(helpers, name)) return undefined;
    const helper = helpers[name];
    if (!helper) return undefined;
    const scope = new Scope(undefined, [], true);
    for (const use of helper.uses ?? []) this.code(use, scope);
    try {
      const fn = parseExpressionAt(`(${helper.source})`, 0, OPTIONS);
      return isFunctionNode(fn)
        ? { fn, scope, server: helper.server === true, helper: true }
        : undefined;
    } catch {
      return undefined; // a method (`{ t(key) {…} }`): not readable alone
    }
  }

  /**
   * A call of the data's own function (`t("title")`): notes whether data goes
   * in, and returns the facts of what it gives.
   */
  private resultOf(
    fn: Facts,
    args: readonly AnyNode[],
    /** For each argument: "fmt:0#7" when it's a value of the data as it is. */
    refs: readonly (string | undefined)[] = [],
  ): Facts {
    if (!args.every(isConstant)) fn.takesData = true;
    const at = args.map((arg, i) => ({ i, arg, ref: refs[i] }));
    const near = at.flatMap(({ i, arg }) => {
      const added = addedTo(arg);
      return added === undefined ? [] : [`${i}:${added}`];
    });
    const texts = at.flatMap(({ i, arg, ref }) =>
      (arg.type === "Literal"
        ? [arg.value]
        : ref === undefined
          ? []
          : (valueOrText(arg)?.texts ?? [])
      ).map((text) => `${i}:${JSON.stringify(text)}`),
    );
    fn.calls = mergeCalls(fn.calls, {
      ...(near.length > 0 ? { near } : {}),
      ...(texts.length > 0 ? { texts } : {}),
      refs: at.flatMap((a) => a.ref ?? []),
      // a text has a placeholder too
      constant: at.flatMap((a) =>
        isConstant(a.arg) && a.arg.type !== "Literal" ? [a.i] : [],
      ),
      data: at.flatMap((a) =>
        a.ref === undefined && !isConstant(a.arg) && !this.isUncalled(a.arg)
          ? [a.i]
          : [],
      ),
      ...(args.some((a) => a.type === "SpreadElement") ? { spread: true } : {}),
    });
    fn.result ??= new Facts();
    return fn.result;
  }

  /** `toLocaleString(x)`, also `[x]` and `x || "en"`. */
  private isLocale(n: AnyNode, scope: Scope): void {
    const nodes =
      n.type === "ArrayExpression" ? n.elements.filter((e) => e !== null) : [n];
    for (const node of nodes)
      if (node.type !== "SpreadElement")
        for (const f of this.values(node, scope)) f.locale = true;
  }

  /** The same, and its code isn't known: it may read all it's given. */
  private called(
    fn: Facts,
    args: readonly AnyNode[],
    name: string | undefined,
    scope: Scope,
    callee: AnyNode,
  ): Facts {
    // t("hi", { name: user.name }): it gets user.name as it is
    for (const arg of args)
      for (const value of literalValues(arg)) {
        const facts = this.use(value, scope);
        facts?.hints.add("argument");
        if (facts) facts.opaque = bothNames(facts.opaque, name);
      }
    const path = dataPath(callee, scope);
    const refs = args.map((arg, i) => {
      const n = valueOrText(arg)?.node;
      if (!n) return undefined;
      const facts = this.use(n, scope);
      // badge.text(item), badge from `plugin || null`: one that an object
      // brings along, which stays on the server and only gets its number
      if (path === undefined && callee.type === "MemberExpression")
        facts?.handed.add(n);
      if (!facts || path === undefined) return undefined;
      facts.number ??= ++numbered;
      const ref = `${path}:${i}#${facts.number}`;
      facts.given.add(ref);
      settle(facts, n);
      return ref;
    });
    return this.resultOf(fn, args, refs);
  }

  /**
   * The same, when its code is known and can move to the browser. What the
   * page reads of the result is also what the function gives: the test data
   * has a stand-in for it too.
   */
  private resultOfKnown(
    fn: Facts | undefined,
    known: Known,
    nodes: readonly AnyNode[],
    args: readonly (Facts | undefined)[],
  ): Facts | undefined {
    const first = fn?.result === undefined;
    const result = fn && this.resultOf(fn, nodes);
    const objects = args.map((f) => ({
      f,
      before: new Set(f?.reads),
      index: f?.index,
      opaque: f?.opaque,
    }));
    const given = this.callKnown(
      known,
      nodes.map((n, i) => args[i] ?? textOf(n)),
      nodes,
    );
    if (fn)
      for (const { f, before, index, opaque } of objects) {
        const any = [...(f?.reads ?? [])].filter(
          (n) => !before.has(n) && !f?.settled.has(n) && !f?.handed.has(n),
        );
        // CACHE.get(plugin): it gives the object itself to something else
        const gives = f !== undefined && f.opaque !== opaque;
        if (!f?.hints.has("object") || (any.length === 0 && !gives)) continue;
        fn.readsAny = true;
        f.opaque = opaque;
        f.index = index; // the helper's own affair, on the server
        for (const n of any) f.handed.add(n);
      }
    if (fn && given && first) fn.result = given;
    return given ?? result;
  }

  /**
   * A call of a function whose code is known: what it reads from its
   * parameters, it reads from these arguments. Returns what it gives back.
   */
  private callKnown(
    { fn, scope, server, helper }: Known,
    args: readonly (Facts | undefined)[],
    nodes: readonly AnyNode[] = [],
  ): Facts | undefined {
    this.calledOwn.add(fn);
    if (this.reading.has(fn)) return undefined;
    this.reading.add(fn);
    const uncalled = this.uncalled;
    this.uncalled = new Set(
      fn.params.flatMap((p, i) => {
        const arg = nodes[i];
        return !args[i] && arg && this.isUncalled(arg) ? patternNames(p) : [];
      }),
    );
    const before = this.onServer;
    const inHelper = this.inHelper;
    this.onServer ||= server === true;
    this.inHelper ||= helper === true;
    const result = this.fn(fn, scope, ...args.map((a) => a ?? null));
    // what's done with the answer is noted where it's called
    if (nodes.length > 0) settleReturned(result, fn);
    this.uncalled = uncalled;
    this.onServer = before;
    this.inHelper = inHelper;
    this.reading.delete(fn);
    return result;
  }

  /** Add one template's nodes. Call several times to combine partials. */
  addNodes(nodes: readonly Node[], scope: Scope = new Scope()): void {
    // JavaScript knows a `function` above the line that declares it too
    for (const n of nodes)
      if (n.kind === "code" && n.code.includes("function"))
        for (const s of statementsOf(n.code))
          if (s.type === "FunctionDeclaration")
            scope.declareFunction(s.id.name, s);
    for (const n of nodes) this.node(n, scope);
  }

  /** The props of the component, as data. */
  shape(): Shape {
    // one that's never called by its name gets values nobody saw
    for (const { fn, scope } of this.declared)
      if (!this.calledOwn.has(fn) || this.passed.has(fn)) this.fn(fn, scope);
    this.declared.length = 0;
    for (const { child, prop, id } of this.selves) {
      const root = this.roots.get(prop);
      if (!root) continue;
      root.id ??= id;
      if (root === child) continue;
      absorb(root, child);
      for (const f of this.roots.values()) redirect(f, child, root);
    }
    this.selves.length = 0;
    for (const { read, fields } of this.oneOfFields)
      for (const field of fields) absorb(field, read);
    this.oneOfFields.length = 0;
    for (const { value, field } of this.twins) {
      absorb(value, field);
      for (const f of this.roots.values()) redirect(f, field, value);
    }
    this.twins.length = 0;
    this.followFlows();
    this.shareHints();
    return resolveFields(this.roots);
  }

  private shareHints(): void {
    for (let changed = true, rounds = 0; changed && rounds < 10; rounds++) {
      changed = false;
      for (const [a, b] of this.same) {
        a.compared = b.compared = true;
        a.asText = b.asText = true; // who knows where the other one is printed
        for (const h of SCALAR_HINTS) {
          if (a.hints.has(h) && !b.hints.has(h)) {
            b.hints.add(h);
            changed = true;
          }
          if (b.hints.has(h) && !a.hints.has(h)) {
            a.hints.add(h);
            changed = true;
          }
        }
      }
    }
  }

  private node(n: Node, scope: Scope): void {
    switch (n.kind) {
      case "element":
        for (const a of n.attrs) {
          // `<% if (user) { %>href="<%= user.url %>"<% } %>`: read when it's there
          const inner =
            a.when === undefined
              ? scope
              : scope.guardedBy(this.condition(a.when, scope));
          if (a.spread !== undefined) {
            this.inSpread = true;
            // our own `x ?? ""` doesn't say that x may be missing
            this.expression(a.spread.replaceAll(' ?? ""', ""), inner, "none");
            this.inSpread = false;
          }
          for (const p of a.value ?? [])
            if (p.kind === "expr") {
              const name = a.name.toLowerCase();
              if (TRUE_OR_FALSE.has(name) && a.value?.length === 1) {
                this.expression(p.code, inner, "none")?.hints.add("boolean");
                continue;
              }
              const facts = this.expression(
                p.code,
                inner,
                "attribute",
                a.value?.length !== 1 || WRITES_BOOLEANS.test(name),
              );
              if (isNumericAttribute(name) && a.value?.length === 1)
                facts?.hints.add("number");
            }
        }
        this.addNodes(n.children, scope);
        return;
      case "text":
        return;
      case "expr":
        this.expression(n.code, scope, "printed");
        return;
      case "if": {
        if (n.choice) {
          const named = this.expression(n.choice.value, scope, "none");
          if (named) {
            named.oneOf = bothChoices(
              named.partial ? named.oneOf : undefined,
              n.choice.options,
            );
            named.partial = true;
            named.every ??= n.choice.every;
          }
        }
        const checked = this.condition(n.test, scope);
        this.addNodes(n.then, scope.guardedBy(checked));
        if (n.else) this.addNodes(n.else, scope.child());
        return;
      }
      case "loop": {
        const list =
          this.ownList(n.list, scope) ??
          this.expression(n.list, scope, "looped");
        const inner = scope.child();
        this.bindPattern(n.item, list?.items() ?? null, inner);
        if (n.index) inner.declare(n.index, null);
        this.addNodes(n.body, inner);
        return;
      }
      case "include":
        if (n.args) this.includeArgs(n.path, n.args, scope);
        return;
      case "code":
        this.code(n.code, scope);
        return;
      default:
        assertNever(n);
    }
  }

  /**
   * `include("card", { post: p })`: whatever the partial needs from its
   * `post` prop, the parent's `p` must provide.
   */
  private includeArgs(path: string, args: string, scope: Scope): void {
    let ast: Expression;
    try {
      ast = parseExpressionAt(args, 0, OPTIONS);
    } catch {
      return;
    }
    if (ast.type !== "ObjectExpression") {
      this.use(ast, scope);
      return;
    }
    const self = this.options.selfInclude?.(path);
    const child = this.options.includeShape?.(path);
    const named = new Set(
      ast.properties.flatMap((p) =>
        p.type === "Property" && !p.computed && p.key.type === "Identifier"
          ? [p.key.name]
          : [],
      ),
    );
    for (const prop of ast.properties) {
      if (prop.type === "SpreadElement") {
        // `{ ...post }` (a Handlebars partial inside {{#each}}): `post` has
        // every field the partial reads that isn't passed by name
        const facts = this.use(prop.argument, scope);
        const rest = Object.fromEntries(
          Object.entries(child ?? {}).filter(([k]) => !named.has(k)),
        );
        if (facts && Object.keys(rest).length > 0)
          applyInferred(facts, { kind: "object", fields: rest }, false);
        continue;
      }
      const facts = this.use(prop.value, scope);
      const key =
        !prop.computed && prop.key.type === "Identifier"
          ? prop.key.name
          : undefined;
      if (facts && key !== undefined && self !== undefined)
        this.selves.push({ child: facts, prop: key, id: treeName(self, key) });
      const field = key !== undefined ? child?.[key] : undefined;
      if (child && key !== undefined && !field) settle(facts, prop.value); // unused
      if (facts && field) {
        applyInferred(facts, field.type, field.optional);
        settle(facts, prop.value);
      }
    }
  }

  /** Analyze one JS expression; returns the facts of the value it produces. */
  private expression(
    code: string,
    scope: Scope,
    usage: Usage,
    writesBooleans = false,
  ): Facts | undefined {
    let ast: Expression;
    try {
      ast = parseExpressionAt(code, 0, OPTIONS);
    } catch {
      return undefined; // not parseable alone: nothing to learn from it
    }
    const printed = usage === "printed" || usage === "attribute";
    const sources = this.values(ast, scope);
    if (printed && !scope.lookup("JSON").found)
      for (const n of stringified(ast)) this.showsAll(n, scope);
    for (const f of sources) applyUsage(f, usage);
    if (usage === "looped") settle(sources[0], ast);
    if (printed)
      for (const n of printedReads(ast)) {
        PRINTED.add(n);
        if (!writesBooleans) AS_TEXT.add(n);
      }
    return sources[0];
  }

  /** What each read stood for; more than one in a function that's called twice. */
  private readonly factsOf = new WeakMap<AnyNode, Set<Facts>>();

  /** `n` is printed whole: so is the data in it. */
  private showsAll(n: AnyNode, scope: Scope, hops = 0): void {
    for (const read of wholeReads(n)) {
      for (const f of this.factsOf.get(read) ?? []) markWhole(f);
      const made =
        read.type === "Identifier" ? scope.writtenAs(read.name) : undefined;
      if (made && hops < MAX_HOPS)
        this.showsAll(made.init, made.scope, hops + 1);
    }
  }

  /** An `if` test: marks what it checks as tested, and returns it. */
  private condition(code: string, scope: Scope): Facts[] {
    let ast: Expression;
    try {
      ast = parseExpressionAt(code, 0, OPTIONS);
    } catch {
      return [];
    }
    for (const n of testedReads(ast)) TESTED.add(n);
    return this.testedIn(ast, scope);
  }

  /**
   * The values a condition checks, so the branch it guards can read them:
   * `user` in `if (user)`, both in `user && user.name`, x in `x !== null`.
   */
  private testedIn(n: AnyNode, scope: Scope): Facts[] {
    switch (n.type) {
      case "LogicalExpression":
        if (n.operator === "&&") {
          const left = this.testedIn(n.left, scope);
          return [...left, ...this.testedIn(n.right, scope.guardedBy(left))];
        }
        for (const f of this.values(n, scope)) f.tested = true;
        return [];
      case "Identifier":
      case "MemberExpression":
      case "ChainExpression": {
        const f = this.use(n, scope);
        if (!f) return [];
        f.tested = true;
        settle(f, n);
        return [f];
      }
      case "BinaryExpression": {
        this.use(n, scope);
        if (n.operator !== "!==" && n.operator !== "!=") return [];
        const other = isNullish(n.right)
          ? n.left
          : isNullish(n.left)
            ? n.right
            : undefined;
        const f =
          other && other.type !== "PrivateIdentifier"
            ? this.use(other, scope)
            : undefined;
        return f ? [f] : [];
      }
      default:
        for (const f of this.values(n, scope)) f.tested = true;
        return [];
    }
  }

  /**
   * Analyze `n` and return every data path its value can come from:
   * `a || b` and `a ?? b` are a or b, `a && b` is b (a is only tested),
   * `c ? a : b` is a or b. So `<%= name || "anon" %>` prints `name`.
   */
  private values(n: AnyNode, scope: Scope): Facts[] {
    switch (n.type) {
      case "LogicalExpression": {
        if (n.operator === "&&") {
          // `a && b`: a is checked, then b is read where a is known to be there
          const left = this.testedIn(n.left, scope);
          return this.values(n.right, scope.guardedBy(left));
        }
        const left = this.values(n.left, scope);
        for (const f of left) f.tested = true;
        const right = this.values(n.right, scope);
        // `presets[look.colors] || presets.default`: a preset, either way
        const [value] = left;
        const [field] = right;
        if (value?.readBy && field && left.length === 1 && right.length === 1)
          if ([...value.readBy.fields.values()].includes(field)) {
            this.twins.push({ value, field });
            return left;
          }
        // `a ?? b`, `a || b`: either one is the value, so the same kind
        for (const l of left) {
          for (const r of right) this.same.push([l, r]);
          // `tags || []`: a list
          if (n.right.type === "ArrayExpression") l.hints.add("array");
          // `size || 24`: a number
          if (n.right.type === "Literal" && typeof n.right.value === "number")
            l.hints.add("number");
        }
        return [...left, ...right];
      }
      case "ConditionalExpression": {
        const checked = this.testedIn(n.test, scope);
        return [
          ...this.values(n.consequent, scope.guardedBy(checked)),
          ...this.values(n.alternate, scope),
        ];
      }
      case "ChainExpression":
        return this.values(n.expression, scope);
      default: {
        const f = this.use(n, scope);
        return f ? [f] : [];
      }
    }
  }

  /**
   * `const x = <data>`: x stands for that data (`const n = user.name`,
   * `const shown = posts.filter(…)`), so what the template does with x types
   * the data. Anything else (destructuring, computed values) is opaque.
   */
  /** Variables with `new URLSearchParams()` in them. */
  private readonly searchParams = new Set<string>();

  /**
   * Parameters with no value yet: a function is read where it's declared, and
   * again where it's called, with what goes in there.
   */
  private uncalled: ReadonlySet<string> = new Set();
  /** The template's own functions, and those that were called by name… */
  private readonly declared: { fn: FunctionNode; scope: Scope }[] = [];
  private readonly calledOwn = new Set<FunctionNode>();
  /** …or also handed to something: who knows what it calls them with. */
  private readonly passed = new Set<FunctionNode>();
  private readonly callees = new WeakSet<AnyNode>();

  private declareOwn(fn: FunctionNode, scope: Scope): void {
    this.declared.push({ fn, scope });
    const before = this.uncalled;
    this.uncalled = new Set(fn.params.flatMap(patternNames));
    this.fn(fn, scope);
    this.uncalled = before;
  }

  /** Is something in it a parameter with no value yet? */
  private isUncalled(n: AnyNode): boolean {
    return n.type === "Identifier"
      ? this.uncalled.has(n.name)
      : n.type === "MemberExpression" && !n.computed
        ? this.isUncalled(n.object)
        : children(n).some((child) => this.isUncalled(child));
  }

  private declare(d: VariableDeclarator, scope: Scope): void {
    if (d.id.type === "Identifier" && d.init && isFunctionNode(d.init)) {
      scope.declareFunction(d.id.name, d.init);
      this.declareOwn(d.init, scope);
      return;
    }
    let facts = d.init ? this.eitherOf(d.init, scope) : undefined;
    // let total = 0: what's added to it is a number
    if (d.init?.type === "Literal" && typeof d.init.value === "number") {
      facts = new Facts();
      facts.hints.add("number");
    }
    if (
      d.id.type === "Identifier" &&
      d.init?.type === "NewExpression" &&
      d.init.callee.type === "Identifier" &&
      d.init.callee.name === "URLSearchParams"
    )
      this.searchParams.add(d.id.name);
    if (d.init) facts ??= this.literalList(d.init, scope);
    // what's done with x is noted on the data itself
    if (d.init && d.id.type === "Identifier") settle(facts, d.init);
    if (d.id.type === "Identifier") {
      scope.declare(d.id.name, facts ?? null);
      if (d.init) scope.wrote(d.id.name, d.init);
    } else for (const name of patternNames(d.id)) scope.declare(name, null);
  }

  /**
   * `const rows = plugin.rows.length ? plugin.rows : names.map(asRow)`: what's
   * done with rows, is done with either.
   */
  private eitherOf(n: AnyNode, scope: Scope): Facts | undefined {
    if (n.type !== "ConditionalExpression") return this.use(n, scope);
    const fields = [...new Set(this.values(n, scope))];
    if (fields.length < 2) return fields[0];
    const read = new Facts();
    for (const f of fields) settle(f, n);
    this.oneOfFields.push({ read, fields });
    return read;
  }

  /**
   * `[{ text: user.name }, { text: "Edit" }]`: a list the template writes
   * itself. What the page or a partial does with its items' `text` says what
   * `user.name` is. `[]` is one too: `push` fills it.
   */
  private literalList(n: AnyNode, scope: Scope): Facts | undefined {
    // [a ? { … } : null, …].filter(Boolean)
    if (
      n.type === "CallExpression" &&
      n.callee.type === "MemberExpression" &&
      !n.callee.computed &&
      n.callee.property.type === "Identifier" &&
      n.callee.property.name === "filter" &&
      n.callee.object.type !== "Super" &&
      n.arguments.length === 1 &&
      n.arguments[0]?.type === "Identifier" &&
      n.arguments[0].name === "Boolean"
    )
      return this.literalList(n.callee.object, scope);
    if (n.type !== "ArrayExpression") return undefined;
    const texts = n.elements.map((e) =>
      e?.type === "Literal" && typeof e.value === "string"
        ? e.value
        : undefined,
    );
    if (texts.length > 0 && texts.every((t) => t !== undefined)) {
      const list = this.newList();
      list.items().texts = texts;
      return list;
    }
    const items = n.elements.filter((e) => e?.type !== "SpreadElement");
    if (items.length === 0 && n.elements.length > 0) return undefined;
    if (!items.every((e) => e !== null && itemsOf(e))) return undefined;
    const list = this.newList();
    const add = (e: AnyNode, inside: Scope): void => {
      if (e.type === "SpreadElement") {
        const rows = this.use(e.argument, inside);
        settle(rows, e.argument);
        if (rows) this.flow(list, rows);
        return;
      }
      if (e.type === "ObjectExpression") this.literalItem(list, e, inside);
      else if (e.type === "ConditionalExpression") {
        add(e.consequent, inside.guardedBy(this.testedIn(e.test, inside)));
        add(e.alternate, inside);
      } else if (e.type === "LogicalExpression")
        add(e.right, inside.guardedBy(this.testedIn(e.left, inside)));
    };
    for (const e of n.elements) if (e) add(e, scope);
    return list;
  }

  /** A loop over `[{ user, size: 'big' }]`, written in the template. */
  private ownList(code: string, scope: Scope): Facts | undefined {
    if (!/^\[\s*\{/.test(code)) return undefined;
    try {
      return this.literalList(parseExpressionAt(code, 0, OPTIONS), scope);
    } catch {
      return undefined;
    }
  }

  private newList(): Facts {
    const list = new Facts();
    list.literal = true;
    list.hints.add("array");
    return list;
  }

  private literalItem(
    list: Facts,
    item: Extract<AnyNode, { type: "ObjectExpression" }>,
    scope: Scope,
  ): void {
    for (const p of item.properties)
      if (
        p.type === "Property" &&
        !p.computed &&
        p.key.type === "Identifier" &&
        !isFunctionNode(p.value)
      ) {
        const { fields, written } = list.items();
        const key = p.key.name;
        written.add(key);
        const own = fields.get(key);
        // { key, rows: [] }: a list in the list
        const inner = own ? undefined : this.literalList(p.value, scope);
        if (inner) {
          fields.set(key, inner);
          continue;
        }
        const values = this.values(p.value, scope);
        this.into(own, values, (f) => fields.set(key, f));
        // what's done with the field is noted on the value itself
        if (values[0] && fields.get(key) === values[0])
          settle(values[0], p.value);
      }
  }

  /**
   * A place in a list the template fills gets a value. The first one that
   * comes straight from the data stands for the place itself: what's read of
   * `day.rows[0].title` is read of the post that was pushed.
   */
  private into(
    place: Facts | undefined,
    values: readonly Facts[],
    put: (f: Facts) => void,
  ): void {
    const [first, ...rest] = values;
    if (!first) return;
    if (!place && rest.length === 0) {
      put(first);
      return;
    }
    const at = place ?? new Facts();
    if (!place) put(at);
    for (const value of values) this.flow(at, value);
  }

  private flow(place: Facts, from: Facts): void {
    this.same.push([place, from]);
    this.flows.push({ place, from });
  }

  /** The same for the items and fields in them, once all of it is read. */
  private followFlows(): void {
    const seen = new Map<Facts, Set<Facts>>();
    const into = (place: Facts, from: Facts): void => {
      const before = seen.get(place) ?? new Set<Facts>();
      if (place === from || before.has(from)) return;
      if (place.hints.has("whole")) markWhole(from);
      seen.set(place, before.add(from));
      if (place.element && from.hints.has("array")) {
        this.same.push([place.element, from.items()]);
        into(place.element, from.items());
      }
      for (const [name, f] of place.fields) {
        const own = from.fields.get(name);
        if (!own && (place.written.has(name) || from.written.size > 0))
          continue;
        const field = own ?? from.field(name);
        this.same.push([f, field]);
        into(f, field);
      }
    };
    for (const { place, from } of this.flows) into(place, from);
    this.flows.length = 0;
  }

  /** Plain scriptlet code: declares locals for the rest of this block. */
  private code(code: string, scope: Scope): void {
    for (const s of statementsOf(code)) {
      if (s.type === "VariableDeclaration") {
        for (const d of s.declarations) this.declare(d, scope);
      } else if (s.type === "FunctionDeclaration") {
        scope.declareFunction(s.id.name, s);
        this.declareOwn(s, scope);
      } else {
        this.use(s, scope);
      }
    }
  }

  private bindPattern(
    pattern: string,
    facts: Facts | null,
    scope: Scope,
  ): void {
    if (pattern === UNNAMED_ITEM) return;
    let param: Pattern | undefined;
    try {
      const e = parseExpressionAt(`(${pattern}) => 0`, 0, OPTIONS);
      param = e.type === "ArrowFunctionExpression" ? e.params[0] : undefined;
    } catch {
      return;
    }
    if (param) this.bind(param, facts, scope);
  }

  private bind(p: Pattern, facts: Facts | null, scope: Scope): void {
    switch (p.type) {
      case "Identifier":
        scope.declare(p.name, facts);
        return;
      case "ObjectPattern":
        for (const prop of p.properties) {
          if (prop.type === "RestElement") {
            for (const n of patternNames(prop.argument)) scope.declare(n, null);
          } else if (!prop.computed && prop.key.type === "Identifier") {
            this.bind(
              prop.value,
              facts ? facts.field(prop.key.name) : null,
              scope,
            );
          }
        }
        return;
      case "AssignmentPattern":
        this.bind(p.left, facts, scope);
        return;
      case "ArrayPattern": {
        // `[i, item]` over `list.entries()`: item is a list element
        const pair = facts ? this.pairs.get(facts) : undefined;
        p.elements.forEach((el, i) => {
          const known = i === 0 ? pair?.key : i === 1 ? pair?.value : undefined;
          if (el) this.bind(el, known ?? null, scope);
        });
        return;
      }
      default:
        for (const n of patternNames(p)) scope.declare(n, null);
    }
  }

  /** A callback: binds its parameters (data where known); returns what it returns. */
  private fn(
    f: FunctionNode,
    scope: Scope,
    ...known: (Facts | null)[]
  ): Facts | undefined {
    const inner = scope.child();
    f.params.forEach((p, i) => {
      this.bind(p, known[i] ?? null, inner);
    });
    // x => [x.id, x]: a key and a value, for a Map or Object.fromEntries
    if (f.body.type === "ArrayExpression" && f.body.elements.length === 2) {
      const [key, value] = f.body.elements;
      if (key && value && value.type !== "SpreadElement") {
        this.use(key, inner)?.hints.add("argument");
        const held =
          value.type === "ObjectExpression"
            ? this.literalObject(value, inner)
            : this.use(value, inner);
        settle(held, value);
        if (!held) return undefined;
        const pair = new Facts();
        this.pairs.set(pair, { value: held });
        return pair;
      }
    }
    if (f.body.type === "ObjectExpression")
      return this.literalObject(f.body, inner);
    const gives = this.use(f.body, inner);
    if (gives || f.body.type !== "ConditionalExpression") return gives;
    // e => e.image ? url(e.image) : e.cover: what's done with it, is with both
    const sides = this.values(f.body, inner);
    if (sides.length < 2) return undefined;
    const either = new Facts();
    for (const side of sides) this.flow(either, side);
    return either;
  }

  /**
   * `plugins.map(p => ({ id: p.id, settings: p.settings || [] }))`: what's
   * read of `x.settings` is read of the plugin's.
   */
  private literalObject(
    n: Extract<AnyNode, { type: "ObjectExpression" }>,
    scope: Scope,
  ): Facts | undefined {
    const list = this.newList();
    this.use(n, scope); // functions in it, computed keys
    this.literalItem(list, n, scope);
    return list.element;
  }

  /** The facts of a name that holds an object's key. */
  private newKey(): Facts {
    const key = new Facts();
    this.keys.add(key);
    return key;
  }

  /**
   * `Object.entries(x)`, `Object.values(x)`, `Object.keys(x)`: a list of what
   * they give, so what the template does with a value types x's values.
   */
  private objectTable(
    object: AnyNode,
    method: string,
    call: Extract<AnyNode, { type: "CallExpression" }>,
    scope: Scope,
  ): Facts | undefined {
    const [arg] = call.arguments;
    if (
      object.type !== "Identifier" ||
      object.name !== "Object" ||
      scope.lookup("Object").found ||
      !["entries", "values", "keys"].includes(method) ||
      !arg
    )
      return undefined;
    const table = this.tableOf(arg, scope);
    const list = new Facts();
    if (method === "keys") {
      table?.anyKey();
      list.element = this.newKey();
      list.hints.add("array");
    } else if (method === "values") {
      list.hints.add("array");
      if (table) list.element = table.anyKey();
    } else if (table) {
      this.pairs.set(list.items(), {
        key: this.newKey(),
        value: table.anyKey(),
      });
    }
    return list;
  }

  /**
   * The object `Object.entries(x)` walks over. In `{ ...a, ...b }` it's all
   * that a and b have, so what's done with a value types the values of both.
   */
  private tableOf(n: AnyNode, scope: Scope): Facts | undefined {
    if (
      n.type !== "ObjectExpression" ||
      !n.properties.some((p) => p.type === "SpreadElement")
    )
      return this.use(n, scope);
    const table = new Facts();
    for (const p of n.properties) {
      if (p.type !== "SpreadElement") {
        this.use(p, scope);
        continue;
      }
      // { ...(x || {}) }: either one
      for (const from of this.values(p.argument, scope))
        this.same.push([table.anyKey(), from.anyKey()]);
    }
    return table;
  }

  /** Records facts, and returns the facts for `n`'s value. */
  private use(n: AnyNode, scope: Scope): Facts | undefined {
    const f = this.walk(n, scope);
    if (n.type === "Identifier" || n.type === "MemberExpression")
      f?.reads.add(n);
    if (f) this.factsOf.set(n, (this.factsOf.get(n) ?? new Set()).add(f));
    if (this.onServer) settle(f, n);
    return f;
  }

  /** The list in `[...x]`; `new Set(x)` only leaves the doubles out. */
  private copied(n: AnyNode, scope: Scope): Facts | undefined {
    const [list] = n.type === "NewExpression" ? n.arguments : [];
    const from =
      n.type === "NewExpression" &&
      n.callee.type === "Identifier" &&
      n.callee.name === "Set" &&
      list &&
      list.type !== "SpreadElement"
        ? list
        : n;
    const facts = this.use(from, scope);
    settle(facts, from);
    return facts;
  }

  private walk(n: AnyNode, scope: Scope): Facts | undefined {
    if (n.type === "IfStatement" || n.type === "ConditionalExpression")
      for (const read of testedReads(n.test)) TESTED.add(read);
    switch (n.type) {
      case "Identifier": {
        const local = scope.lookup(n.name);
        const own = scope.functionNamed(n.name);
        if (own && !this.callees.has(n)) this.passed.add(own.fn);
        if (local.found) return local.facts ?? undefined;
        if (GLOBALS.has(n.name)) return undefined;
        let root = this.roots.get(n.name);
        if (!root) {
          root = new Facts();
          this.roots.set(n.name, root);
        }
        return root;
      }
      case "MemberExpression": {
        // `locals.title` is the same as `title`
        if (
          n.object.type === "Identifier" &&
          n.object.name === "locals" &&
          !scope.lookup("locals").found &&
          !n.computed &&
          n.property.type === "Identifier"
        ) {
          return this.use(n.property, scope);
        }
        const obj =
          n.object.type === "Super" ? undefined : this.use(n.object, scope);
        if (!n.computed || n.property.type === "Literal") settle(obj, n.object);
        // `user.name` outside any check of user: user must be there
        if (obj && !n.optional && !scope.guarded(obj)) obj.unguarded = true;
        if (!n.computed && n.property.type === "Identifier") {
          if (!obj) return undefined;
          if (n.property.name === "length") {
            obj.hints.add("lengthy");
            return undefined;
          }
          obj.hints.add("object");
          return obj.field(n.property.name);
        }
        const key = n.property;
        if (key.type === "Literal" && typeof key.value === "string")
          return obj?.field(key.value);
        // obj[key]: the key expression is analyzed too (it may read data)
        const keyFacts =
          key.type !== "PrivateIdentifier" ? this.use(key, scope) : undefined;
        if (key.type === "Literal" && typeof key.value === "number") {
          if (!obj) return undefined;
          obj.least = Math.max(obj.least, key.value + 1);
          obj.hints.add("indexed");
          return (obj.element ??= new Facts());
        }
        // stats[key], key from Object.keys(stats) or for…in: any key
        if (keyFacts && this.keys.has(keyFacts)) return obj?.anyKey();
        // names[id], id from a list or a value in the data: a lookup table,
        // unless it's used as a list too. A counter (`i`) is a number.
        if (key.type === "Identifier") {
          const { found, facts } = scope.lookup(key.name);
          if (facts?.text !== undefined) return obj?.field(facts.text);
          if (facts?.texts) {
            if (!obj) return undefined;
            obj.hints.add("object");
            const read = new Facts();
            const fields = facts.texts.map((t) => obj.field(t));
            this.oneOfFields.push({ read, fields });
            return read;
          }
          if (!facts && this.uncalled.has(key.name)) return undefined;
          const counts = !facts || facts.hints.has("number");
          // item[name] after item.title: a field of it, not a place in a list
          const isObject =
            !facts && obj?.hints.has("object") && !obj.hints.has("array");
          if (found && isObject) {
            BY_KEY.add(n.object);
            return obj?.anyKey();
          }
          if (found && (counts || obj?.hints.has("array"))) return obj?.items();
        }
        // days[days.length - 1], xs[i + 1]: an item
        if (obj && key.type === "BinaryExpression" && isPosition(key, obj))
          return obj.items();
        // texts[error], texts written in the template: error is a key
        if (!obj) keyFacts?.hints.add("argument");
        if (!obj || obj.hints.has("array") || obj.hints.has("indexed"))
          return undefined;
        // counts[c.slug]: a lookup table, keyed by data
        keyFacts?.hints.add("printable");
        if (keyFacts && !this.inHelper) keyFacts.isKey = true;
        BY_KEY.add(n.object);
        return obj.anyKey();
      }
      case "ChainExpression":
        return this.use(n.expression, scope);
      case "CallExpression": {
        const callee = n.callee;
        this.callees.add(callee);
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier"
        ) {
          const method = callee.property.name;
          // params.set("page", x): TypeScript wants a text
          if (
            callee.object.type === "Identifier" &&
            this.searchParams.has(callee.object.name) &&
            (method === "set" || method === "append")
          ) {
            for (const a of n.arguments)
              this.use(a, scope)?.hints.add("string");
            return undefined;
          }
          // Math.min.apply(null, xs) / Math.max.apply(null, xs): numbers
          if (method === "apply" && isMathCall(callee.object, scope)) {
            const [, list] = n.arguments;
            for (const a of n.arguments) this.use(a, scope);
            if (list && list.type !== "SpreadElement")
              this.use(list, scope)?.items().hints.add("number");
            return undefined;
          }
          // byId.get(id), byId = new Map(xs.map(x => [x.id, x]))
          const map =
            callee.object.type === "Identifier"
              ? scope.lookup(callee.object.name).facts
              : undefined;
          const held = map ? this.maps.get(map) : undefined;
          if (held && (method === "get" || method === "has")) {
            for (const a of n.arguments)
              this.use(a, scope)?.hints.add("argument");
            return method === "get" ? held : undefined;
          }
          const table = this.objectTable(callee.object, method, n, scope);
          if (table) return table;
          // helpers.money(x): app.locals.helpers = { money: (x) => … }
          if (callee.object.type === "Identifier") {
            const known = this.known(`${callee.object.name}.${method}`, scope);
            if (known && !scope.lookup(callee.object.name).found) {
              const fn = this.use(callee, scope);
              fn?.hints.add("function");
              const args = n.arguments.map((a) => this.use(a, scope));
              for (const arg of args) arg?.hints.add("argument");
              // It stays on the server, which sends what it gives (ADR-078):
              // what it reads for that isn't the page's
              if (known.server)
                return (
                  fn && this.called(fn, n.arguments, undefined, scope, callee)
                );
              args.forEach((arg, i) => settleAt(arg, n.arguments[i]));
              return gives(n, this.resultOfKnown(fn, known, n.arguments, args));
            }
          }
          const obj =
            callee.object.type === "Super"
              ? undefined
              : this.use(callee.object, scope);
          // `total.toFixed(2)` outside any check of total: it must be there
          // (not `(a || b).trim()`: either one will do)
          if (
            obj &&
            !callee.optional &&
            (callee.object.type === "Identifier" ||
              callee.object.type === "MemberExpression") &&
            !scope.guarded(obj)
          )
            obj.unguarded = true;
          const [first, ...rest] = n.arguments;
          if (obj?.literal && (method === "push" || method === "unshift")) {
            for (const a of n.arguments)
              if (a.type === "ObjectExpression")
                this.literalItem(obj, a, scope);
              else if (a.type === "ArrayExpression") {
                // rows.push([left, right]): a list in the list
                const row = (obj.element ??= this.newList());
                for (const e of a.elements)
                  if (e && e.type !== "SpreadElement")
                    this.into(row.element, this.values(e, scope), (f) => {
                      row.element = f;
                    });
              } else if (a.type !== "SpreadElement")
                this.into(obj.element, this.values(a, scope), (f) => {
                  obj.element = f;
                });
            return undefined;
          }
          if (
            callee.object.type === "Identifier" &&
            callee.object.name === "Math" &&
            !scope.lookup("Math").found
          ) {
            for (const a of n.arguments) {
              // Math.min(...xs): xs holds numbers
              if (a.type === "SpreadElement")
                this.use(a.argument, scope)?.items().hints.add("number");
              else this.use(a, scope)?.hints.add("number");
            }
            return undefined;
          }
          // JSON.parse(x), JSON.parse(x || "[]"): x is text that holds JSON
          if (
            callee.object.type === "Identifier" &&
            callee.object.name === "JSON" &&
            !scope.lookup("JSON").found &&
            method === "parse" &&
            first
          ) {
            const held = new Facts();
            for (const f of this.values(first, scope)) {
              f.hints.add("string");
              if (f.json) absorb(held, f.json);
              f.json = held;
              if (first.type !== "LogicalExpression" && !scope.guarded(f))
                f.unguarded = true;
            }
            for (const a of rest) this.use(a, scope);
            return held;
          }
          // xs.reduce((sum, x) => …, 0): x is an element; a number start
          // makes the running value a number
          if (
            method === "reduce" &&
            (first?.type === "ArrowFunctionExpression" ||
              first?.type === "FunctionExpression")
          ) {
            const acc = new Facts();
            const start = rest[0];
            if (start?.type === "Literal" && typeof start.value === "number")
              acc.hints.add("number");
            for (const a of rest) this.use(a, scope);
            this.fn(first, scope, acc, obj ? obj.items() : null);
            return undefined;
          }
          if (obj && STRING_METHODS.has(method)) obj.hints.add("string");
          if (obj && method === "toString") obj.hints.add("printable");
          if (obj && NUMBER_METHODS.has(method)) obj.hints.add("number");
          if (obj && DATE_METHODS.has(method)) obj.hints.add("date");
          if (method === "repeat" && first) {
            for (const f of this.values(first, scope)) f.hints.add("number");
            // it can't be less than 0: `5 - rating` says rating is 5 at most
            const { from, minus } = countOf(first);
            for (const part of [first, ...minus])
              for (const f of this.values(part, scope)) {
                f.hints.add("number");
                f.most = Math.min(f.most ?? from, from);
              }
          }
          if (obj && method === "includes" && first) {
            obj.hints.add("includes");
            obj.element ??= new Facts();
            const arg = this.use(first, scope);
            if (arg) this.same.push([obj.element, arg]);
            compareWith(obj.element, first);
            return undefined;
          }
          if (obj && method === "entries" && n.arguments.length === 0) {
            const pairs = new Facts();
            this.pairs.set(pairs.items(), { value: obj.items() });
            return pairs;
          }
          if (method.startsWith("toLocale") && first)
            this.isLocale(first, scope);
          // slice, concat: text has them too; a list, if nothing else says
          if (obj && method === "slice")
            for (const a of n.arguments)
              this.use(a, scope)?.hints.add("number"); // slice(0, options.count)
          if (obj && (method === "slice" || method === "concat"))
            obj.hints.add("lengthy");
          else if (obj && ARRAY_METHODS.has(method)) obj.items();
          // joined into text: what's in the list can be printed
          if (obj && method === "join") obj.items().hints.add("argument");
          // xs.sort((a, b) => a.n - b.n): both are elements
          if (
            obj &&
            (method === "sort" || method === "toSorted") &&
            (first?.type === "ArrowFunctionExpression" ||
              first?.type === "FunctionExpression")
          ) {
            this.fn(first, scope, obj.items(), obj.items());
            return obj;
          }
          // rows.map(inWords), a function of the template's own
          const named =
            first?.type === "Identifier"
              ? scope.functionNamed(first.name)
              : undefined;
          if (
            CALLBACK_METHODS.has(method) &&
            (named ||
              first?.type === "ArrowFunctionExpression" ||
              first?.type === "FunctionExpression")
          ) {
            if (named && first) this.callees.add(first);
            settle(obj, callee.object);
            // ['light', 'dark'].map(mode => colors[mode])
            const item = (
              obj ?? this.literalList(callee.object, scope)
            )?.items();
            const result = named
              ? this.callKnown(named, [item])
              : first && isFunctionNode(first)
                ? this.fn(first, scope, item ?? null)
                : undefined;
            // filter/find/some/every use the callback's result as a test
            if (result && PREDICATE_METHODS.has(method)) result.tested = true;
            for (const a of rest) this.use(a, scope);
            // xs.map(x => x.price): a list of what the callback returns
            if (method === "map") {
              const mapped = new Facts();
              mapped.hints.add("array");
              if (result) mapped.element = result;
              return mapped;
            }
            // plugins.flatMap(p => p.actions || []): the actions of all
            if (method === "flatMap" && result?.hints.has("array")) {
              const fn = named?.fn ?? first;
              if (fn && isFunctionNode(fn)) settleReturned(result, fn);
              return gives(n, result);
            }
          } else {
            // registry.all(): the data has a function of its own
            const own = obj !== undefined && !BUILT_IN_METHODS.has(method);
            const ownFn = own ? this.use(callee, scope) : undefined;
            ownFn?.hints.add("function");
            // _.size(user) in a helper: a package's function
            const by =
              (!obj || own) && callee.object.type === "Identifier"
                ? `${callee.object.name}.${method}`
                : undefined;
            for (const a of n.arguments) {
              const arg = this.use(a, scope);
              if (arg && by !== undefined && !HARMLESS.has(by))
                arg.opaque = bothNames(arg.opaque, by);
            }
            if (ownFn)
              return this.called(ownFn, n.arguments, by, scope, callee);
          }
          if (method === "find") return obj?.items();
          // one item of a list (text has `at` too)
          if (obj && (method === "pop" || method === "shift"))
            return obj.items();
          if (obj && method === "at") {
            obj.hints.add("lengthy");
            return (obj.element ??= new Facts());
          }
          // rows.flat(): the lists in it, as one
          if (obj && method === "flat" && n.arguments.length === 0) {
            settle(obj, callee.object);
            const all = obj.items();
            all.hints.add("array");
            all.reads.add(n);
            return all;
          }
          // xs.filter(…), xs.slice(…): the same list, so fields read from the
          // result type xs's elements
          if (!SAME_LIST_METHODS.has(method)) return undefined;
          // what's done with the result says whether its items are used
          const [by] = n.arguments;
          if (
            SAME_ITEMS_METHODS.has(method) ||
            (by?.type === "Identifier" && by.name === "Boolean")
          )
            settle(obj, callee.object);
          obj?.reads.add(n);
          return obj;
        }
        const fn =
          callee.type === "Super" ? undefined : this.use(callee, scope);
        fn?.hints.add("function");
        // encodeURIComponent(x) needs x (TypeScript won't take undefined)
        const global =
          callee.type === "Identifier" &&
          GLOBALS.has(callee.name) &&
          !scope.lookup(callee.name).found;
        const name = callee.type === "Identifier" ? callee.name : undefined;
        const known = name !== undefined ? this.known(name, scope) : undefined;
        const args = n.arguments.map((a) => this.use(a, scope));
        for (const arg of args) {
          if (!arg) continue;
          if (!known && name !== undefined && !HARMLESS.has(name))
            arg.opaque = bothNames(arg.opaque, name);
          // a helper's argument: printed by it, most likely (the weakest guess)
          if (
            fn ||
            (global && (name === "String" || name?.startsWith("encodeURI")))
          )
            arg.hints.add("argument");
          if (global && !scope.guarded(arg)) arg.unguarded = true;
        }
        if (known) {
          if (known.server)
            return fn && this.called(fn, n.arguments, undefined, scope, callee);
          args.forEach((arg, i) => settleAt(arg, n.arguments[i]));
          return gives(n, this.resultOfKnown(fn, known, n.arguments, args));
        }
        return fn && this.called(fn, n.arguments, name, scope, callee);
      }
      case "AssignmentExpression": {
        const left = this.use(n.left, scope);
        const right = this.use(n.right, scope);
        if (/^(\+|-|\*|\/)=$/.test(n.operator) && isNumber(left, n.left))
          right?.hints.add("number"); // total += x.price
        if (n.operator === "=" && n.left.type === "Identifier" && right)
          scope.assign(n.left.name, right);
        return undefined;
      }
      case "BinaryExpression": {
        const left =
          n.left.type === "PrivateIdentifier"
            ? undefined
            : this.use(n.left, scope);
        const right = this.use(n.right, scope);
        if (
          ["-", "*", "/", "%", "**", "<", ">", "<=", ">="].includes(n.operator)
        ) {
          left?.hints.add("number");
          right?.hints.add("number");
        }
        // sum + x.price: + next to a number adds numbers
        if (n.operator === "+") {
          if (isNumber(left, n.left)) right?.hints.add("number");
          if (isNumber(right, n.right)) left?.hints.add("number");
          // ', ' + user.name: + next to text makes text
          if (isTextCode(n.left)) right?.hints.add("argument");
          if (isTextCode(n.right)) left?.hints.add("argument");
        }
        if (["===", "!==", "==", "!="].includes(n.operator)) {
          const loose = n.operator === "==" || n.operator === "!=";
          compareWith(left, n.right, loose);
          compareWith(right, n.left, loose);
          for (const [side, other] of [
            [n.left, n.right],
            [n.right, n.left],
          ] as const)
            if (other.type === "Literal" && other.value !== null)
              COMPARED.add(
                side.type === "ChainExpression" ? side.expression : side,
              );
          if (left && right) this.same.push([left, right]);
          // x !== null, typeof x === "undefined": whether it's there
          for (const [side, other] of [
            [n.left, n.right],
            [n.right, n.left],
          ] as const) {
            const asked = isNullish(other)
              ? side
              : typeofUndefined(side, other);
            if (asked) settle(this.use(asked, scope), asked);
          }
          // typeof x === "string", either way round
          const checked =
            typeofString(n.left, n.right) ?? typeofString(n.right, n.left);
          if (checked) this.use(checked, scope)?.hints.add("orString");
          // typeof plugin.scan === "function"
          const asked =
            typeofFunction(n.left, n.right) ?? typeofFunction(n.right, n.left);
          if (asked) this.use(asked, scope)?.hints.add("function");
        }
        return undefined;
      }
      case "ConditionalExpression": {
        // ui ? ui.menu() : []: the one that comes from the data
        // all ? xs.slice(0, 4) : xs.slice(0, 2): xs, whichever it is
        const [only, ...more] = this.values(n, scope);
        return more.every((f) => f === only) ? only : undefined;
      }
      case "LogicalExpression":
        // `(user || {}).name` reads user.name: the first source stands in
        return this.values(n, scope)[0];
      case "NewExpression": {
        // `new Date(created)`: created is a date (or a date string)
        const isDate =
          n.callee.type === "Identifier" &&
          n.callee.name === "Date" &&
          !scope.lookup("Date").found;
        this.use(n.callee, scope);
        // new Intl.NumberFormat(locale)
        const [language] = n.arguments;
        if (
          language &&
          n.callee.type === "MemberExpression" &&
          n.callee.object.type === "Identifier" &&
          n.callee.object.name === "Intl"
        )
          this.isLocale(language, scope);
        for (const a of n.arguments) {
          const f = this.use(a, scope);
          // new Date(year, month, 1)
          if (isDate) f?.hints.add(n.arguments.length > 1 ? "number" : "date");
          const held = f?.element && this.pairs.get(f.element)?.value;
          if (
            held &&
            n.callee.type === "Identifier" &&
            n.callee.name === "Map"
          ) {
            const map = new Facts();
            this.maps.set(map, held);
            return map;
          }
        }
        return undefined;
      }
      case "UnaryExpression": {
        const arg = this.use(n.argument, scope);
        if (arg && (n.operator === "!" || n.operator === "typeof"))
          arg.tested = true;
        if (n.operator === "!") settle(arg, n.argument);
        if (arg && (n.operator === "-" || n.operator === "+"))
          arg.hints.add("number");
        return undefined;
      }
      case "TemplateLiteral":
        for (const e of n.expressions) {
          for (const f of this.values(e, scope)) applyUsage(f, "printed");
        }
        return undefined;
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        this.fn(n, scope);
        return undefined;
      case "VariableDeclaration":
        for (const d of n.declarations) this.declare(d, scope);
        return undefined;
      case "ForOfStatement":
      case "ForInStatement": {
        const inner = scope.child();
        const list = this.use(n.right, scope);
        if (n.type === "ForOfStatement") settle(list, n.right);
        const target =
          n.left.type === "VariableDeclaration"
            ? n.left.declarations[0]?.id
            : n.left;
        if (target)
          this.bind(
            target,
            n.type === "ForOfStatement"
              ? (list?.items() ?? null)
              : this.newKey(),
            inner,
          );
        this.use(n.body, inner);
        return undefined;
      }
      case "BlockStatement": {
        // a function body: its value is what its (last top-level) return gives
        const inner = scope.child();
        let returned: Facts | undefined;
        for (const s of n.body) {
          const f = this.use(s, inner);
          if (s.type === "ReturnStatement") returned = f;
        }
        return returned;
      }
      case "ReturnStatement":
        if (n.argument?.type === "ObjectExpression")
          return this.literalObject(n.argument, scope);
        return n.argument ? this.use(n.argument, scope) : undefined;
      case "ArrayExpression":
        // [...tags], [...new Set(tags)]: a copy of the list
        if (
          n.elements.length === 1 &&
          n.elements[0]?.type === "SpreadElement"
        ) {
          const list = this.copied(n.elements[0].argument, scope);
          if (list) {
            list.items();
            list.reads.add(n);
          }
          return list;
        }
        // [['Home', '/'], [project.name, url]]: shown as text, most likely
        for (const e of n.elements)
          if (e) this.use(e, scope)?.hints.add("argument");
        return undefined;
      case "Property":
        if (n.computed) this.use(n.key, scope);
        if (n.computed && this.inSpread && n.key.type === "TemplateLiteral")
          for (const e of n.key.expressions) {
            // key.type.toLowerCase(): it's key.type that must fit in a name
            const of =
              e.type === "CallExpression" &&
              e.callee.type === "MemberExpression" &&
              e.callee.object.type !== "Super"
                ? e.callee.object
                : e;
            const named = this.use(of, scope);
            if (named) named.oneOf ??= NAME_PARTS;
          }
        this.use(n.value, scope);
        return undefined;
      case "Literal":
      case "ThisExpression":
        return undefined;
      default:
        for (const child of children(n)) this.use(child, scope);
        return undefined;
    }
  }
}

/** A text among a call's arguments. */
function textOf(n: AnyNode): Facts | undefined {
  if (n.type !== "Literal" || typeof n.value !== "string") return undefined;
  const facts = new Facts();
  facts.text = n.value;
  return facts;
}

/** This read of `f` needs no more of it than what's noted elsewhere. */
function settle(f: Facts | undefined, n: AnyNode): void {
  f?.settled.add(n.type === "ChainExpression" ? n.expression : n);
  // all ? xs : xs.slice(0, 2)
  if (n.type === "ConditionalExpression")
    for (const side of [n.consequent, n.alternate]) settle(f, side);
  // const rows = data || []
  if (n.type === "LogicalExpression" && n.operator !== "&&")
    for (const side of [n.left, n.right]) settle(f, side);
}

/** A call of a known function gives this: reading it is reading that. */
function gives(call: AnyNode, result: Facts | undefined): Facts | undefined {
  result?.reads.add(call);
  return result;
}

/** …so what it returns is settled, when its answer's reads are noted. */
function settleReturned(result: Facts | undefined, fn: FunctionNode): void {
  for (const value of result ? returned(fn.body) : [])
    for (const read of shownReads(value)) settle(result, read);
}

/** What a function may return: `x => x.name`, `{ …; return x.name; }`. */
function returned(body: AnyNode): AnyNode[] {
  if (body.type !== "BlockStatement") return [body];
  const inside = (n: AnyNode): AnyNode[] =>
    n.type === "ReturnStatement"
      ? n.argument
        ? [n.argument]
        : []
      : isFunctionNode(n)
        ? []
        : children(n).flatMap(inside);
  return children(body).flatMap(inside);
}

/** The reads a test only asks about: `if (x && !(y || z))`. */
function testedReads(n: AnyNode): AnyNode[] {
  if (n.type === "LogicalExpression")
    return [...testedReads(n.left), ...testedReads(n.right)];
  if (n.type === "UnaryExpression" && n.operator === "!")
    return testedReads(n.argument);
  return n.type === "ConditionalExpression" ? [] : shownReads(n);
}

/**
 * The reads whose whole text is in what `<%= … %>` prints: `x`, `"by " + x`,
 * `\`${x}px\``, `[x, y].join(", ")`. (`x + y` may be a sum.)
 */
function printedReads(n: AnyNode): AnyNode[] {
  switch (n.type) {
    case "TemplateLiteral":
      return n.expressions.flatMap(printedReads);
    case "BinaryExpression":
      if (n.operator !== "+" || n.left.type === "PrivateIdentifier") return [];
      return [
        ...(isTextCode(n.right) || isTextCode(n.left)
          ? printedReads(n.left)
          : []),
        ...(isTextCode(n.left) ? printedReads(n.right) : []),
      ];
    case "LogicalExpression":
      return [
        ...(n.operator === "&&" ? [] : printedReads(n.left)),
        ...printedReads(n.right),
      ];
    case "ConditionalExpression":
      return [...printedReads(n.consequent), ...printedReads(n.alternate)];
    case "CallExpression":
      return [n, ...joined(n)];
    default:
      return shownReads(n);
  }
}

/** `[x, y].filter(Boolean).join(", ")`: x and y. */
function joined(n: AnyNode, method = "join"): AnyNode[] {
  if (
    n.type !== "CallExpression" ||
    n.callee.type !== "MemberExpression" ||
    n.callee.property.type !== "Identifier" ||
    n.callee.property.name !== method
  )
    return [];
  const list = n.callee.object;
  if (list.type === "ArrayExpression")
    return list.elements.flatMap((e) => (e ? printedReads(e) : []));
  return method === "join" ? joined(list, "filter") : [];
}

/** The reads `<%= … %>` shows as they are. */
function shownReads(n: AnyNode): AnyNode[] {
  switch (n.type) {
    case "Identifier":
    case "MemberExpression":
    case "CallExpression":
      return [n];
    case "ChainExpression":
      return shownReads(n.expression);
    case "LogicalExpression":
      return [
        ...(n.operator === "&&" ? [] : shownReads(n.left)),
        ...shownReads(n.right),
      ];
    case "ConditionalExpression":
      return [...shownReads(n.consequent), ...shownReads(n.alternate)];
    default:
      return [];
  }
}

/** All of it is printed, also what the template put in it. */
function markWhole(f: Facts): void {
  if (f.hints.has("whole")) return;
  f.hints.add("whole");
  for (const inner of [...f.fields.values(), f.element, f.index])
    if (inner) markWhole(inner);
}

/** An object for a function whose code is known: what that reads counts. */
function settleAt(f: Facts | undefined, n: AnyNode | undefined): void {
  if (n) f?.handed.add(n);
}

/** `xs.length - 1`, or a sum with a number in it (a list's place). */
function isPosition(
  key: Extract<AnyNode, { type: "BinaryExpression" }>,
  list: Facts,
): boolean {
  if (!["+", "-", "*", "/", "%"].includes(key.operator)) return false;
  const sides = [key.left, key.right];
  return (
    sides.some(
      (e) =>
        e.type === "MemberExpression" &&
        e.property.type === "Identifier" &&
        e.property.name === "length",
    ) ||
    (list.hints.has("array") &&
      sides.some((e) => e.type === "Literal" && typeof e.value === "number"))
  );
}

/** `t`, `i18n.t`: the path of a function in the data, not of a local's. */
function dataPath(n: AnyNode, scope: Scope): string | undefined {
  if (n.type === "Identifier")
    return scope.lookup(n.name).found ? undefined : n.name;
  if (
    n.type !== "MemberExpression" ||
    n.computed ||
    n.property.type !== "Identifier"
  )
    return undefined;
  if (n.object.type === "Identifier" && n.object.name === "locals")
    return scope.lookup("locals").found ? undefined : n.property.name;
  const object = dataPath(n.object, scope);
  return object === undefined ? undefined : `${object}.${n.property.name}`;
}

/** An item written in the template, or one that may not be there. */
function itemsOf(n: AnyNode): boolean {
  if (n.type === "ConditionalExpression")
    return (
      (itemsOf(n.consequent) || isNullish(n.consequent)) &&
      (itemsOf(n.alternate) || isNullish(n.alternate))
    );
  if (n.type === "LogicalExpression")
    return n.operator === "&&" && itemsOf(n.right);
  return n.type === "ObjectExpression";
}

function isFunctionNode(n: AnyNode): n is FunctionNode {
  return (
    n.type === "ArrowFunctionExpression" ||
    n.type === "FunctionExpression" ||
    n.type === "FunctionDeclaration"
  );
}

/**
 * A pattern that only finds signs (`/</g`, `/<\/script/gi`), not words: what
 * it replaces is still there to read. `/"email":"[^"]*"/` takes something out.
 */
function findsSigns(n: AnyNode | undefined): boolean {
  if (n?.type !== "Literal") return false;
  const source = "regex" in n && n.regex ? n.regex.pattern : n.value;
  if (typeof source !== "string") return false;
  if (/\[[^\]]*-/.test(source)) return false; // [!-~]: everything
  return !/[\w\s.*+?^\\]/.test(
    source.replace(/\\u20(28|29)|script/gi, "").replace(/\\([^\w])/g, "$1"),
  );
}

/**
 * What a printed value shows every field of: `JSON.stringify(x)` → x, also in
 * `JSON.stringify(x) || "[]"` and `JSON.stringify(x).replace(/</g, "\\u003c")`.
 */
function stringified(n: AnyNode): AnyNode[] {
  if (n.type === "LogicalExpression" && n.right.type === "Literal")
    return n.operator === "&&" ? [] : stringified(n.left);
  if (n.type === "ConditionalExpression")
    return [n.consequent, n.alternate].flatMap(stringified);
  if (n.type === "BinaryExpression" && n.operator === "+")
    return [n.left, n.right].flatMap((side) =>
      side.type === "PrivateIdentifier" ? [] : stringified(side),
    );
  if (
    n.type === "CallExpression" &&
    n.callee.type === "MemberExpression" &&
    !n.callee.computed &&
    n.callee.property.type === "Identifier" &&
    ["replace", "replaceAll"].includes(n.callee.property.name) &&
    n.callee.object.type !== "Super" &&
    findsSigns(n.arguments[0])
  )
    return stringified(n.callee.object);
  if (
    n.type !== "CallExpression" ||
    n.callee.type !== "MemberExpression" ||
    n.callee.computed ||
    n.callee.object.type !== "Identifier" ||
    n.callee.object.name !== "JSON" ||
    n.callee.property.type !== "Identifier" ||
    n.callee.property.name !== "stringify"
  )
    return [];
  const [value, filter] = n.arguments;
  // JSON.stringify(x, ["id"]) shows less than x; (x, null, 2) shows all of it
  if (!value || (filter && !isNullish(filter))) return [];
  return [value];
}

/**
 * What is in a value that's shown whole: x in `{ a: x }`, `[x]`, `{ ...x }`,
 * `Object.values(x)`, and the x.a of `xs.map((x) => ({ a: x.a }))`. Also the
 * xs of `xs.filter(…)`: the server sends what the page read of it, so nothing
 * of the ones that are left out but what the filter looks at.
 */
function wholeReads(n: AnyNode): AnyNode[] {
  switch (n.type) {
    case "ObjectExpression":
      return n.properties.flatMap((p) =>
        wholeReads(p.type === "SpreadElement" ? p.argument : p.value),
      );
    case "ArrayExpression":
      return n.elements.flatMap((e) =>
        e ? wholeReads(e.type === "SpreadElement" ? e.argument : e) : [],
      );
    case "ChainExpression":
      return wholeReads(n.expression);
    case "ConditionalExpression":
      return [n.consequent, n.alternate].flatMap(wholeReads);
    case "LogicalExpression":
      return [...(n.operator === "&&" ? [] : [n.left]), n.right].flatMap(
        wholeReads,
      );
    case "CallExpression": {
      const { callee } = n;
      const [first] = n.arguments;
      if (callee.type !== "MemberExpression" || callee.computed) return [n];
      const name =
        callee.property.type === "Identifier" ? callee.property.name : "";
      if (
        callee.object.type === "Identifier" &&
        callee.object.name === "Object"
      )
        return first && ["fromEntries", "entries", "values"].includes(name)
          ? wholeReads(first.type === "SpreadElement" ? first.argument : first)
          : [];
      if (name === "map" || name === "flatMap")
        return first && isFunctionNode(first)
          ? returned(first.body).flatMap(wholeReads)
          : [];
      return [n];
    }
    case "Identifier":
    case "MemberExpression":
      return [n];
    default:
      return [];
  }
}

/** A scriptlet's statements; none if it can't be read alone. */
function statementsOf(code: string): Program["body"] {
  try {
    return parse(code, { ...OPTIONS, sourceType: "script" }).body;
  } catch {
    return [];
  }
}

/** Convenience: infer the props of one template. */
export function inferProps(
  nodes: readonly Node[],
  options: InferOptions = {},
): Shape {
  const inference = new PropsInference(options);
  inference.addNodes(nodes);
  return inference.shape();
}

function applyUsage(f: Facts, usage: Usage): void {
  switch (usage) {
    case "printed":
      f.hints.add("printable");
      return;
    case "attribute":
      f.hints.add("string"); // HTML attribute values are strings
      return;
    case "tested":
      f.tested = true;
      return;
    case "looped":
      f.items();
      return;
    case "none":
      f.exact = true;
      return;
    default:
      assertNever(usage);
  }
}

/** `page - 1` → -1, `list.page + 1` → 1: a number of the data's, and one more. */
function addedTo(e: AnyNode): number | undefined {
  return e.type === "BinaryExpression" &&
    (e.operator === "+" || e.operator === "-") &&
    (e.left.type === "Identifier" || e.left.type === "MemberExpression") &&
    e.right.type === "Literal" &&
    typeof e.right.value === "number"
    ? e.right.value * (e.operator === "-" ? -1 : 1)
    : undefined;
}

/** `5 - Math.round(x)` → from 5, minus x. Otherwise 5: as many as any. */
function countOf(e: AnyNode): { from: number; minus: Expression[] } {
  const inner = (x: Expression): Expression => {
    const [arg] = x.type === "CallExpression" ? x.arguments : [];
    return arg && arg.type !== "SpreadElement" ? inner(arg) : x;
  };
  if (
    e.type === "BinaryExpression" &&
    e.operator === "-" &&
    e.left.type === "Literal" &&
    typeof e.left.value === "number"
  )
    return { from: e.left.value, minus: [inner(e.right)] };
  return {
    from: 5,
    minus: e.type === "CallExpression" ? [inner(e)] : [],
  };
}

/** ("Comment", "comment") → "CommentItem"; ("Row", "node") → "RowNode". */
function treeName(component: string, prop: string): string {
  const name = prop.charAt(0).toUpperCase() + prop.slice(1);
  return name === component ? `${name}Item` : `${component}${name}`;
}

/** Everything known about `from`, added to `into`. */
function absorb(into: Facts, from: Facts, seen = new Set<Facts>()): void {
  if (into === from || seen.has(from)) return;
  seen.add(from);
  for (const h of from.hints) into.hints.add(h);
  for (const v of from.values) into.values.add(v);
  into.tested ||= from.tested;
  into.asText ||= from.asText;
  into.exact ||= from.exact;
  into.unguarded ||= from.unguarded;
  into.id ??= from.id;
  into.oneOf = bothChoices(into.oneOf, from.oneOf);
  into.partial ||= from.partial;
  into.every ??= from.every;
  into.most ??= from.most;
  into.least = Math.max(into.least, from.least);
  if (from.json) {
    if (into.json) absorb(into.json, from.json, seen);
    else into.json = from.json;
  }
  into.opaque = bothNames(into.opaque, from.opaque);
  into.locale ||= from.locale;
  into.takesData ||= from.takesData;
  for (const n of from.reads) into.reads.add(n);
  for (const n of from.settled) into.settled.add(n);
  for (const n of from.handed) into.handed.add(n);
  for (const ref of from.given) into.given.add(ref);
  into.open = bothOpen(into.open, from.open);
  into.isKey ||= from.isKey;
  into.calls = mergeCalls(into.calls, from.calls);
  if (from.result) {
    if (into.result) absorb(into.result, from.result, seen);
    else into.result = from.result;
  }
  for (const [name, f] of from.fields) {
    const own = into.fields.get(name);
    if (own) absorb(own, f, seen);
    else into.fields.set(name, f);
  }
  if (from.element) {
    if (into.element) absorb(into.element, from.element, seen);
    else into.element = from.element;
  }
  if (from.index) {
    if (into.index) absorb(into.index, from.index, seen);
    else into.index = from.index;
  }
}

/** Everywhere `f` leads to `from`, lead to `to` instead. */
function redirect(
  f: Facts,
  from: Facts,
  to: Facts,
  seen = new Set<Facts>(),
): void {
  if (seen.has(f)) return;
  seen.add(f);
  for (const [name, x] of f.fields) if (x === from) f.fields.set(name, to);
  if (f.element === from) f.element = to;
  if (f.index === from) f.index = to;
  for (const x of [...f.fields.values(), f.element, f.index])
    if (x) redirect(x, from, to, seen);
}

/** The trees around a type while it's applied: id → that object's facts. */
type Trees = ReadonlyMap<string, Facts>;

/** Record a known type (from a partial's props) as facts on a data path. */
function applyInferred(
  f: Facts,
  t: Inferred,
  optional: boolean,
  trees: Trees = new Map(),
): void {
  if (optional) f.tested = true;
  if ("whole" in t && t.whole) f.hints.add("whole");
  if ("opaque" in t) f.opaque = bothNames(f.opaque, t.opaque);
  for (const ref of t.given ?? []) f.given.add(ref);
  if (t.key) f.isKey = true;
  // a text or a number the partial uses for more than that
  const scalar = !["unknown", "object", "array", "function"].includes(t.kind);
  f.open = bothOpen(
    f.open,
    t.open ?? (scalar && !t.given ? openByType(t) : undefined),
  );
  switch (t.kind) {
    case "unknown":
      return;
    case "boolean":
      // only asked about there: what another place does with it says more
      if (t.tested) f.tested = true;
      else f.hints.add("boolean");
      return;
    case "string":
    case "number":
    case "printable":
    case "function":
    case "date":
      f.hints.add(t.kind);
      if ("values" in t) for (const v of t.values ?? []) f.values.add(v);
      if (t.kind === "function") {
        f.takesData ||= t.takesData === true;
        f.readsAny ||= t.readsAny === true;
        f.calls = mergeCalls(f.calls, t.calls);
        if (t.result)
          applyInferred((f.result ??= new Facts()), t.result, false);
      }
      if (["string", "printable"].includes(t.kind) && !("asIs" in t))
        f.asText = true;
      if (t.kind === "printable" && t.used) {
        if (t.text) f.tested = true;
        else f.compared = true;
      }
      if (t.kind === "string" && !t.text) f.exact = true;
      if (t.kind === "string" && t.oneOf) {
        f.oneOf = bothChoices(f.oneOf, t.oneOf);
        f.partial ||= t.partial === true;
        f.every ??= t.every;
      }
      if (t.kind === "number") f.most ??= t.most;
      if (t.kind === "string" && t.json)
        applyInferred((f.json ??= new Facts()), t.json, false);
      return;
    case "self":
      return; // linked by the array or object that holds it (`link`)
    case "array": {
      f.least = Math.max(f.least, t.least ?? 0);
      const tree = link(f.items(), t.of, trees);
      if (tree) f.element = tree;
      else applyInferred(f.items(), t.of, false, trees);
      return;
    }
    case "object":
      f.hints.add("object");
      if (t.id !== undefined) {
        f.id ??= t.id;
        trees = new Map(trees).set(t.id, f);
      }
      if (t.orString) f.hints.add("orString");
      if (t.orList) applyInferred(f, t.orList, false, trees);
      if (t.index) {
        const tree = link(f.anyKey(), t.index, trees);
        if (tree) f.index = tree;
        else applyInferred(f.anyKey(), t.index, false, trees);
      }
      for (const [key, field] of Object.entries(t.fields)) {
        const tree = link(f.field(key), field.type, trees);
        if (tree) f.fields.set(key, tree);
        else applyInferred(f.field(key), field.type, field.optional, trees);
        if (field.nullable) f.field(key).hints.add("null");
      }
      return;
    default:
      assertNever(t);
  }
}

/** For a "self" type: the tree it refers to, with what `f` already knew. */
function link(f: Facts, t: Inferred, trees: Trees): Facts | undefined {
  const tree = t.kind === "self" ? trees.get(t.id) : undefined;
  if (tree) absorb(tree, f);
  return tree;
}

/** Hints that pass between values of the same kind (`a === b`, `a ?? b`). */
const SCALAR_HINTS: readonly Hint[] = [
  "string",
  "number",
  "boolean",
  "printable",
  "date",
];

/** `null` or `undefined` */
function isNullish(n: AnyNode): boolean {
  return (
    (n.type === "Literal" && n.value === null) ||
    (n.type === "Identifier" && n.name === "undefined")
  );
}

/** A number literal, or a value already known to be a number. */
function isNumber(f: Facts | undefined, n: AnyNode): boolean {
  return (
    (n.type === "Literal" && typeof n.value === "number") ||
    (f?.hints.has("number") ?? false)
  );
}

/** `"a"`, `\`a${x}\``, or a sum with one of them in it. */
function isTextCode(n: AnyNode): boolean {
  return (
    (n.type === "Literal" && typeof n.value === "string") ||
    n.type === "TemplateLiteral" ||
    (n.type === "BinaryExpression" &&
      n.operator === "+" &&
      (isTextCode(n.left) || isTextCode(n.right)))
  );
}

/**
 * The template says all of it: `"title"`, `{ count: 2 }`. Any name could
 * hold something from the data, so anything else isn't.
 */
function isConstant(n: AnyNode): boolean {
  switch (n.type) {
    case "Literal":
      return true;
    case "Identifier":
      return n.name === "undefined";
    case "TemplateLiteral":
      return n.expressions.every(isConstant);
    case "UnaryExpression":
      return isConstant(n.argument);
    case "BinaryExpression":
      return isConstant(n.left) && isConstant(n.right);
    case "ArrayExpression":
      return n.elements.every((e) => e !== null && isConstant(e));
    case "ObjectExpression":
      return n.properties.every(
        (p) => p.type === "Property" && !p.computed && isConstant(p.value),
      );
    default:
      return false;
  }
}

/** The values inside `{ a: x, b: [y] }`: x and y. None for anything else. */
function literalValues(n: AnyNode): AnyNode[] {
  const inside =
    n.type === "ObjectExpression"
      ? n.properties.flatMap((p) => (p.type === "Property" ? [p.value] : []))
      : n.type === "ArrayExpression"
        ? n.elements.flatMap((e) => e ?? [])
        : [];
  return inside.flatMap((v) => {
    const deeper = literalValues(v);
    return deeper.length > 0 ? deeper : [v];
  });
}

/** `Math.min` / `Math.max` (not a local called Math). */
function isMathCall(n: AnyNode, scope: Scope): boolean {
  return (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.object.type === "Identifier" &&
    n.object.name === "Math" &&
    !scope.lookup("Math").found &&
    n.property.type === "Identifier" &&
    (n.property.name === "min" || n.property.name === "max")
  );
}

/** `typeof x` compared with `"undefined"`: returns x. */
function typeofUndefined(side: AnyNode, other: AnyNode): AnyNode | undefined {
  return side.type === "UnaryExpression" &&
    side.operator === "typeof" &&
    other.type === "Literal" &&
    other.value === "undefined"
    ? side.argument
    : undefined;
}

type Literals = (string | number | boolean | null | undefined)[];

/**
 * The one value of the data an argument is, as it is, or a text the template
 * says itself: `x`, `x || null`, `x || "/none.png"`,
 * `typeof x !== "undefined" ? x : null`.
 */
function valueOrText(
  arg: AnyNode,
): { node: AnyNode; texts: Literals } | undefined {
  switch (arg.type) {
    case "ChainExpression":
      return valueOrText(arg.expression);
    case "Identifier":
    case "MemberExpression":
      return { node: arg, texts: [] };
    case "ConditionalExpression":
      return (
        withText(arg.consequent, arg.alternate) ??
        withText(arg.alternate, arg.consequent)
      );
    case "LogicalExpression":
      return arg.operator === "&&" ? undefined : withText(arg.left, arg.right);
    default:
      return undefined;
  }
}

function withText(
  value: AnyNode,
  text: AnyNode,
): ReturnType<typeof valueOrText> {
  const found = valueOrText(value);
  if (!found) return undefined;
  if (text.type === "Identifier" && text.name === "undefined") return found;
  if (text.type !== "Literal") return undefined;
  const literal = text.value;
  return typeof literal === "object" || typeof literal === "bigint"
    ? literal === null
      ? found
      : undefined
    : { ...found, texts: [...found.texts, literal] };
}

/** `typeof x` compared with `"string"`: returns x. */
const typeofString = typeofIs("string");
/** `typeof x` compared with `"function"`: returns x. */
const typeofFunction = typeofIs("function");

function typeofIs(name: string) {
  return (side: AnyNode, other: AnyNode): AnyNode | undefined =>
    side.type === "UnaryExpression" &&
    side.operator === "typeof" &&
    other.type === "Literal" &&
    other.value === name
      ? side.argument
      : undefined;
}

/**
 * `x === "a"` → x is a string. `x !== null` → x may be null (`T | null`);
 * `x == null` and `x === undefined` → x may also be missing (optional).
 */
function compareWith(
  f: Facts | undefined,
  other: AnyNode,
  loose = false,
): void {
  if (!f) return;
  if (other.type === "Identifier" && other.name === "undefined") {
    f.tested = true;
    return;
  }
  if (other.type !== "Literal") return;
  if (other.value === null) {
    f.hints.add("null");
    if (loose) f.tested = true;
    else f.hints.add("strictNull");
  } else if (typeof other.value === "string") {
    f.hints.add("string");
    f.values.add(other.value);
  } else if (typeof other.value === "number") {
    f.hints.add("number");
    f.values.add(other.value);
  } else if (typeof other.value === "boolean") f.hints.add("boolean");
}

/** The trees being resolved right now: meeting one again is a "self". */
const resolving = new Set<Facts>();

function resolve(f: Facts): Inferred {
  if (resolving.has(f))
    return f.id === undefined
      ? { kind: "unknown" }
      : { kind: "self", id: f.id };
  resolving.add(f);
  const known = resolveKind(f);
  if (
    f.values.size > 0 &&
    (known.kind === "string" ||
      known.kind === "number" ||
      known.kind === "printable")
  )
    known.values = [...f.values];
  if (isOnlyText(f, known)) known.text = true;
  if (
    (known.kind === "printable" ? known.used : "text" in known && known.text) &&
    isPrintedAsIs(f)
  )
    Object.assign(known, { asIs: true });
  const type = f.opaque === undefined ? known : asOpaque(known, f.opaque);
  if (f.given.size > 0) type.given = [...f.given];
  if (f.isKey) type.key = true;
  const inside = hasGiven(type);
  if (f.given.size > 0 || inside) {
    const open = openness(f, type);
    if (open) type.open = open;
    // item[plugin.field]: what's done with that, may be done with any field
    if (type.kind === "object" && type.index && f.index)
      type.index = {
        ...type.index,
        open: openness(f.index, type.index) ?? "printed",
      };
  }
  resolving.delete(f);
  if (type.kind === "object" && f.id !== undefined && refersTo(type, f.id))
    type.id = f.id;
  if (f.locale && ["printable", "unknown", "boolean"].includes(type.kind))
    return {
      ...evidenceOf(type),
      kind: "string",
      locale: true,
    };
  if (f.locale && type.kind === "string") return { ...type, locale: true };
  return f.hints.has("whole") ? asWhole(type) : type;
}

/** Where its value goes, without what it is. */
const evidenceOf = (t: Inferred): Given => ({
  ...(t.given ? { given: t.given } : {}),
  ...(t.open ? { open: t.open } : {}),
  ...(t.key ? { key: true as const } : {}),
});

const ONLY_TEXT: ReadonlySet<Hint> = new Set<Hint>([
  "printable",
  "string",
  "null",
  "strictNull",
]);

/** Only printed and tested: the text EJS prints for it is all the page needs. */
function isOnlyText(
  f: Facts,
  t: Inferred,
): t is Extract<Inferred, { kind: "string" | "printable" }> {
  if (t.kind !== "string" && !(t.kind === "printable" && t.used)) return false;
  return (
    !f.exact &&
    !f.compared &&
    !f.oneOf &&
    !f.json &&
    f.values.size === 0 &&
    [...f.hints].every((h) => ONLY_TEXT.has(h))
  );
}

/** What it's used for, besides a test, its fields, or to hand it on. */
function openness(f: Facts, t: Inferred): Open | undefined {
  let open = f.open;
  if (f.hints.has("lengthy") && t.kind !== "array") open = bothOpen(open, true);
  for (const n of f.reads)
    if (
      !f.settled.has(n) &&
      !TESTED.has(n) &&
      !BY_KEY.has(n) &&
      !(t.kind === "object" && f.handed.has(n))
    )
      open = bothOpen(
        open,
        PRINTED.has(n) ? "printed" : COMPARED.has(n) ? "compared" : true,
      );
  return open;
}

/** Does something inside it go into a function? */
function hasGiven(t: Inferred): boolean {
  switch (t.kind) {
    case "array":
      return t.of.given !== undefined || hasGiven(t.of);
    case "object":
      return [
        ...Object.values(t.fields).map((x) => x.type),
        t.index,
        t.orList,
      ].some((x) => x && (x.given !== undefined || hasGiven(x)));
    default:
      return false;
  }
}

/** Is there a "self" with this id anywhere inside? */
function refersTo(t: Inferred, id: string): boolean {
  switch (t.kind) {
    case "self":
      return t.id === id;
    case "array":
      return refersTo(t.of, id);
    case "object":
      return (
        Object.values(t.fields).some((f) => refersTo(f.type, id)) ||
        (t.index !== undefined && refersTo(t.index, id)) ||
        (t.orList !== undefined && refersTo(t.orList, id))
      );
    default:
      return false;
  }
}

/** `true` and `false` too look the same in React everywhere it's printed. */
const isPrintedAsIs = (f: Facts): boolean =>
  !f.asText &&
  !f.hints.has("argument") &&
  [...f.reads].every(
    (n) =>
      (PRINTED.has(n) && !AS_TEXT.has(n)) || TESTED.has(n) || f.settled.has(n),
  );

/**
 * Every read of it only asks whether it's there, so that's all the browser
 * gets (`String(id)` in another place needs the value itself).
 */
const isOnlyAsked = (f: Facts): boolean =>
  f.given.size === 0 &&
  f.opaque === undefined &&
  !f.open &&
  !f.compared &&
  [...f.reads].every((n) => TESTED.has(n) || f.settled.has(n));

function resolveKind(f: Facts): Inferred {
  const h = f.hints;
  if (f.oneOf)
    return {
      kind: "string",
      oneOf: f.oneOf,
      ...(f.partial ? { partial: true as const } : {}),
      ...(f.every === undefined ? {} : { every: f.every }),
    };
  if (f.json) return { kind: "string", json: resolve(f.json) };
  if (h.has("function")) {
    const out: Inferred = { kind: "function" };
    const result = f.result && resolve(f.result);
    if (result && (result.kind !== "unknown" || result.whole))
      out.result = result;
    if (f.takesData) out.takesData = true;
    if (f.takesData && f.calls) out.calls = f.calls;
    if (f.readsAny) out.readsAny = true;
    if (!f.result) out.asked = true;
    return out;
  }
  if (h.has("indexed") && !h.has("array")) {
    const isText = h.has("printable") || h.has("string");
    if (isText && f.fields.size === 0 && !f.index) return { kind: "string" };
    h.add("array");
  }
  // (an object in one partial, and a list in another)
  const either = f.fields.size > 0 && f.element && h.has("array");
  const index = f.index && (either || (!h.has("array") && !h.has("lengthy")));
  // rows[id] on something that's a list after all
  if (f.index && h.has("array") && !either) absorb(f.items(), f.index);
  if (f.fields.size > 0 || index) {
    const out: Inferred = { kind: "object", fields: resolveFields(f.fields) };
    if (h.has("orString")) out.orString = true;
    if (index && f.index) out.index = resolve(f.index);
    // `data.total` in one partial, `data.map(…)` in another
    if (h.has("array") && f.element)
      out.orList = {
        kind: "array",
        of: resolve(f.element),
        ...(f.least > 0 ? { least: f.least } : {}),
      };
    return out;
  }
  if (
    h.has("lengthy") &&
    !h.has("array") &&
    (h.has("printable") || h.has("string"))
  ) {
    return { kind: "string" };
  }
  if (h.has("array") || h.has("lengthy")) {
    return {
      kind: "array",
      of: f.element ? resolve(f.element) : { kind: "unknown" },
      ...(f.least > 0 ? { least: f.least } : {}),
    };
  }
  if (h.has("date"))
    // also printed or used as text: an ISO string that `new Date()` parses
    return h.has("printable") || h.has("string")
      ? { kind: "string" }
      : { kind: "date" };
  // `range == 30 || range === ""`: it's one or the other
  const kinds = new Set([...f.values].map((v) => typeof v));
  if (kinds.size > 1) return { kind: "printable", used: true };
  if (h.has("number"))
    return f.most === undefined
      ? { kind: "number" }
      : { kind: "number", most: f.most };
  if (h.has("string")) return { kind: "string" };
  if (h.has("boolean")) return { kind: "boolean" };
  if (h.has("includes"))
    return h.has("printable")
      ? { kind: "string" }
      : {
          kind: "array",
          of: f.element ? resolve(f.element) : { kind: "unknown" },
        };
  // [user] in JSON.stringify: not a text, as it is in a list that's joined
  if (h.has("whole") && !h.has("printable") && f.values.size === 0)
    return { kind: "unknown" };
  if (h.has("printable") || h.has("argument"))
    return f.tested || f.compared || h.has("argument")
      ? { kind: "printable", used: true }
      : { kind: "printable" };
  if (f.tested)
    return isOnlyAsked(f)
      ? { kind: "boolean", tested: true }
      : { kind: "boolean" };
  return { kind: "unknown" };
}

function resolveFields(map: ReadonlyMap<string, Facts>): Shape {
  const shape: Shape = {};
  for (const [name, f] of map) {
    const type = resolve(f);
    const field: Field = {
      type,
      // tested somewhere, but read unguarded elsewhere: it must be there
      optional:
        f.tested &&
        !f.unguarded &&
        type.kind !== "boolean" &&
        !f.hints.has("strictNull"),
    };
    if (f.hints.has("null")) field.nullable = true;
    shape[name] = field;
  }
  return shape;
}

function patternNames(p: Pattern): string[] {
  switch (p.type) {
    case "Identifier":
      return [p.name];
    case "ObjectPattern":
      return p.properties.flatMap((prop) =>
        prop.type === "RestElement"
          ? patternNames(prop.argument)
          : patternNames(prop.value),
      );
    case "ArrayPattern":
      return p.elements.flatMap((e) => (e ? patternNames(e) : []));
    case "RestElement":
      return patternNames(p.argument);
    case "AssignmentPattern":
      return patternNames(p.left);
    case "MemberExpression":
      return [];
    default:
      return [];
  }
}

/** Child AST nodes of any acorn node, for the generic part of the walk. */
function children(n: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  for (const [key, value] of Object.entries(n)) {
    if (key === "loc" || key === "range") continue;
    const items: unknown[] = Array.isArray(value) ? value : [value];
    for (const v of items) {
      if (isAstNode(v)) out.push(v);
    }
  }
  return out;
}

function isAstNode(v: unknown): v is AnyNode {
  return (
    typeof v === "object" &&
    v !== null &&
    "type" in v &&
    typeof v.type === "string"
  );
}
