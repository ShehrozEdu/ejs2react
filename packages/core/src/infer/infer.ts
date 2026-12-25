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
} from "acorn";
import { assertNever, type Node } from "../ir/types";
import { UNNAMED_ITEM } from "../parsers/ejs/blocks";
import type { Field, Inferred, Shape } from "./types";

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
  | "orString";

/** Mutable evidence about one data path. */
class Facts {
  readonly hints = new Set<Hint>();
  readonly fields = new Map<string, Facts>();
  element: Facts | undefined;
  tested = false;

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
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "entries",
]);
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

type Usage = "none" | "printed" | "attribute" | "tested" | "looped";

export type InferOptions = {
  /** Props of an included partial, so `include("card", { post })` types `post`. */
  includeShape?: (includePath: string) => Shape | undefined;
};

/** A local variable either aliases a data path (loop item) or is opaque. */
class Scope {
  private readonly vars = new Map<string, Facts | null>();
  constructor(private readonly parent?: Scope) {}

  declare(name: string, facts: Facts | null): void {
    this.vars.set(name, facts);
  }

  lookup(name: string): { found: boolean; facts: Facts | null } {
    if (this.vars.has(name))
      return { found: true, facts: this.vars.get(name) ?? null };
    return this.parent
      ? this.parent.lookup(name)
      : { found: false, facts: null };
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
   * `item` like an element of `list`.
   */
  private readonly pairs = new WeakMap<Facts, Facts>();

  constructor(private readonly options: InferOptions = {}) {}

  /** Add one template's nodes. Call several times to combine partials. */
  addNodes(nodes: readonly Node[], scope: Scope = new Scope()): void {
    for (const n of nodes) this.node(n, scope);
  }

  /** The props of the component, as data. */
  shape(): Shape {
    return resolveFields(this.roots);
  }

  private node(n: Node, scope: Scope): void {
    switch (n.kind) {
      case "element":
        for (const a of n.attrs) {
          if (a.when !== undefined) this.expression(a.when, scope, "tested");
          for (const p of a.value ?? [])
            if (p.kind === "expr") this.expression(p.code, scope, "attribute");
        }
        this.addNodes(n.children, scope);
        return;
      case "text":
        return;
      case "expr":
        this.expression(n.code, scope, "printed");
        return;
      case "if":
        this.expression(n.test, scope, "tested");
        this.addNodes(n.then, scope.child());
        if (n.else) this.addNodes(n.else, scope.child());
        return;
      case "loop": {
        const list = this.expression(n.list, scope, "looped");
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
      const field = key !== undefined ? child?.[key] : undefined;
      if (facts && field) applyInferred(facts, field.type, field.optional);
    }
  }

  /** Analyze one JS expression; returns the facts of the value it produces. */
  private expression(
    code: string,
    scope: Scope,
    usage: Usage,
  ): Facts | undefined {
    let ast: Expression;
    try {
      ast = parseExpressionAt(code, 0, OPTIONS);
    } catch {
      return undefined; // not parseable alone: nothing to learn from it
    }
    const sources = this.values(ast, scope);
    for (const f of sources) applyUsage(f, usage);
    return sources[0];
  }

  /**
   * Analyze `n` and return every data path its value can come from:
   * `a || b` and `a ?? b` are a or b, `a && b` is b (a is only tested),
   * `c ? a : b` is a or b. So `<%= name || "anon" %>` prints `name`.
   */
  private values(n: AnyNode, scope: Scope): Facts[] {
    switch (n.type) {
      case "LogicalExpression": {
        const left = this.values(n.left, scope);
        for (const f of left) f.tested = true;
        const right = this.values(n.right, scope);
        return n.operator === "&&" ? right : [...left, ...right];
      }
      case "ConditionalExpression": {
        const test = this.use(n.test, scope);
        if (test) test.tested = true;
        return [
          ...this.values(n.consequent, scope),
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

  /** Plain scriptlet code: declares locals for the rest of this block. */
  private code(code: string, scope: Scope): void {
    let program;
    try {
      program = parse(code, { ...OPTIONS, sourceType: "script" });
    } catch {
      return;
    }
    for (const s of program.body) {
      if (s.type === "VariableDeclaration") {
        for (const d of s.declarations) {
          if (d.init) this.use(d.init, scope);
          for (const name of patternNames(d.id)) scope.declare(name, null);
        }
      } else if (s.type === "FunctionDeclaration") {
        scope.declare(s.id.name, null);
        this.fn(s, scope);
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
        const item = facts ? this.pairs.get(facts) : undefined;
        p.elements.forEach((el, i) => {
          if (el) this.bind(el, i === 1 && item ? item : null, scope);
        });
        return;
      }
      default:
        for (const n of patternNames(p)) scope.declare(n, null);
    }
  }

  /** Analyze a function; returns the facts of an arrow's expression body. */
  private fn(
    f: Extract<AnyNode, { params: Pattern[] }>,
    scope: Scope,
    param0?: Facts | null,
  ): Facts | undefined {
    const inner = scope.child();
    f.params.forEach((p, i) => {
      this.bind(p, i === 0 && param0 !== undefined ? param0 : null, inner);
    });
    return this.use(f.body, inner);
  }

  /** The core walk: records facts and returns the facts for `n`'s value. */
  private use(n: AnyNode, scope: Scope): Facts | undefined {
    switch (n.type) {
      case "Identifier": {
        const local = scope.lookup(n.name);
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
        if (key.type !== "PrivateIdentifier") this.use(key, scope);
        if (key.type === "Literal" && typeof key.value === "number")
          return obj?.items();
        if (key.type === "Identifier" && scope.lookup(key.name).found)
          return obj?.items();
        return undefined;
      }
      case "ChainExpression":
        return this.use(n.expression, scope);
      case "CallExpression": {
        const callee = n.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier"
        ) {
          const method = callee.property.name;
          const obj =
            callee.object.type === "Super"
              ? undefined
              : this.use(callee.object, scope);
          const [first, ...rest] = n.arguments;
          if (
            callee.object.type === "Identifier" &&
            callee.object.name === "Math" &&
            !scope.lookup("Math").found
          ) {
            for (const a of n.arguments)
              this.use(a, scope)?.hints.add("number");
            return undefined;
          }
          if (obj && STRING_METHODS.has(method)) obj.hints.add("string");
          if (obj && NUMBER_METHODS.has(method)) obj.hints.add("number");
          if (obj && DATE_METHODS.has(method)) obj.hints.add("date");
          if (obj && method === "entries" && n.arguments.length === 0) {
            const pairs = new Facts();
            this.pairs.set(pairs.items(), obj.items());
            return pairs;
          }
          if (obj && ARRAY_METHODS.has(method)) obj.items();
          if (
            CALLBACK_METHODS.has(method) &&
            (first?.type === "ArrowFunctionExpression" ||
              first?.type === "FunctionExpression")
          ) {
            const result = this.fn(first, scope, obj ? obj.items() : null);
            // filter/find/some/every use the callback's result as a test
            if (result && PREDICATE_METHODS.has(method)) result.tested = true;
            for (const a of rest) this.use(a, scope);
          } else {
            for (const a of n.arguments) this.use(a, scope);
          }
          return method === "find" ? obj?.items() : undefined;
        }
        const fn =
          callee.type === "Super" ? undefined : this.use(callee, scope);
        fn?.hints.add("function");
        for (const a of n.arguments) this.use(a, scope);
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
        if (["===", "!==", "==", "!="].includes(n.operator)) {
          compareWith(left, n.right);
          compareWith(right, n.left);
          // typeof x === "string", either way round
          const checked =
            typeofString(n.left, n.right) ?? typeofString(n.right, n.left);
          if (checked) this.use(checked, scope)?.hints.add("orString");
        }
        return undefined;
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
        for (const a of n.arguments) {
          const f = this.use(a, scope);
          if (isDate) f?.hints.add("date");
        }
        return undefined;
      }
      case "UnaryExpression": {
        const arg = this.use(n.argument, scope);
        if (arg && (n.operator === "!" || n.operator === "typeof"))
          arg.tested = true;
        if (arg && (n.operator === "-" || n.operator === "+"))
          arg.hints.add("number");
        return undefined;
      }
      case "ConditionalExpression":
        this.values(n, scope);
        return undefined;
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
        for (const d of n.declarations) {
          if (d.init) this.use(d.init, scope);
          for (const name of patternNames(d.id)) scope.declare(name, null);
        }
        return undefined;
      case "ForOfStatement":
      case "ForInStatement": {
        const inner = scope.child();
        const list = this.use(n.right, scope);
        const target =
          n.left.type === "VariableDeclaration"
            ? n.left.declarations[0]?.id
            : n.left;
        if (target)
          this.bind(
            target,
            n.type === "ForOfStatement" && list ? list.items() : null,
            inner,
          );
        this.use(n.body, inner);
        return undefined;
      }
      case "BlockStatement": {
        const inner = scope.child();
        for (const s of n.body) this.use(s, inner);
        return undefined;
      }
      case "Property":
        if (n.computed) this.use(n.key, scope);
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
      return;
    default:
      assertNever(usage);
  }
}

/** Record a known type (from a partial's props) as facts on a data path. */
function applyInferred(f: Facts, t: Inferred, optional: boolean): void {
  if (optional) f.tested = true;
  switch (t.kind) {
    case "unknown":
      return;
    case "string":
    case "number":
    case "boolean":
    case "printable":
    case "function":
    case "date":
      f.hints.add(t.kind);
      return;
    case "array":
      applyInferred(f.items(), t.of, false);
      return;
    case "object":
      f.hints.add("object");
      if (t.orString) f.hints.add("orString");
      for (const [key, field] of Object.entries(t.fields)) {
        applyInferred(f.field(key), field.type, field.optional);
      }
      return;
    default:
      assertNever(t);
  }
}

/** `typeof x` compared with `"string"`: returns x. */
function typeofString(side: AnyNode, other: AnyNode): AnyNode | undefined {
  return side.type === "UnaryExpression" &&
    side.operator === "typeof" &&
    other.type === "Literal" &&
    other.value === "string"
    ? side.argument
    : undefined;
}

/** `x === "a"` → x is a string. */
function compareWith(f: Facts | undefined, other: AnyNode): void {
  if (!f || other.type !== "Literal") return;
  if (other.value === null) f.tested = true;
  else if (typeof other.value === "string") f.hints.add("string");
  else if (typeof other.value === "number") f.hints.add("number");
  else if (typeof other.value === "boolean") f.hints.add("boolean");
}

function resolve(f: Facts): Inferred {
  const h = f.hints;
  if (h.has("function")) return { kind: "function" };
  if (f.fields.size > 0)
    return h.has("orString")
      ? { kind: "object", fields: resolveFields(f.fields), orString: true }
      : { kind: "object", fields: resolveFields(f.fields) };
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
    };
  }
  if (h.has("date"))
    // also printed or used as text: an ISO string that `new Date()` parses
    return h.has("printable") || h.has("string")
      ? { kind: "string" }
      : { kind: "date" };
  if (h.has("number")) return { kind: "number" };
  if (h.has("string")) return { kind: "string" };
  if (h.has("boolean")) return { kind: "boolean" };
  if (h.has("printable")) return { kind: "printable" };
  if (f.tested) return { kind: "boolean" };
  return { kind: "unknown" };
}

function resolveFields(map: ReadonlyMap<string, Facts>): Shape {
  const shape: Shape = {};
  for (const [name, f] of map) {
    const type = resolve(f);
    const field: Field = {
      type,
      optional: f.tested && type.kind !== "boolean",
    };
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
