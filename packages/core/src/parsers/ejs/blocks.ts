// Block structure: find out which text sits inside which `if` / loop.
//
// The trick (ADR-019): replace every text/output chunk with a marker call
// `__chunk(i);`, join it with the scriptlet code into one JS program, parse that
// with acorn, and walk the AST. Wherever a marker sits, that chunk belongs.
//
//   <% if (a) { %>yes<% } %>   →   if (a) {\n__chunk(1);\n}

import {
  parse,
  type AnyNode,
  type CallExpression,
  type Expression,
  type Program,
  type Statement,
} from "acorn";
import type { Loc } from "../../ir/types";
import type { Issue } from "../../issue";
import { err, ok, type Result } from "../../result";
import { createLocator, type Locator } from "../locate";
import type { EjsToken } from "./tokenize";

/** The control-flow skeleton. Chunks point back into the token list. */
export type Flow =
  | { kind: "chunk"; token: number }
  | { kind: "if"; test: string; then: Flow[]; else?: Flow[]; loc: Loc }
  | {
      kind: "loop";
      list: string;
      item: string;
      index?: string;
      /** A `for…of`: the list may be anything it can go through, like a string. */
      iterates?: true;
      body: Flow[];
      loc: Loc;
    }
  | { kind: "code"; code: string; loc: Loc };

/** Item name for `for (let i = 0; i < xs.length; i++)`, which has none. */
export const UNNAMED_ITEM = "__item";

const MARKER = "__chunk";

type Segment = { progStart: number; progEnd: number; srcStart: number };

export function buildBlocks(
  source: string,
  tokens: readonly EjsToken[],
): Result<Flow[], Issue> {
  const locate = createLocator(source);

  // 1. Build the marker program and remember where each piece came from.
  let program = "";
  const segments: Segment[] = [];
  const markers: number[] = []; // program offsets of marker calls
  tokens.forEach((t, i) => {
    const progStart = program.length;
    if (t.kind === "scriptlet") {
      program += t.code;
      segments.push({
        progStart,
        progEnd: program.length,
        srcStart: t.codeStart,
      });
    } else {
      program += `${MARKER}(${i});`;
      markers.push(progStart);
      segments.push({
        progStart,
        progEnd: program.length,
        srcStart: t.loc.start,
      });
    }
    program += "\n";
  });

  const toSource = (p: number): number => {
    const seg = segments.find((s) => p >= s.progStart && p <= s.progEnd);
    return seg
      ? seg.srcStart + Math.min(p - seg.progStart, seg.progEnd - seg.progStart)
      : source.length;
  };

  // 2. Parse it. acorn throws on bad syntax; core returns errors as values.
  let ast: Program;
  try {
    ast = parse(program, {
      ecmaVersion: "latest",
      sourceType: "script",
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
    });
  } catch (e: unknown) {
    const pos =
      e instanceof SyntaxError && "pos" in e && typeof e.pos === "number"
        ? e.pos
        : 0;
    const message =
      e instanceof Error ? e.message.replace(/ \(\d+:\d+\)$/, "") : String(e);
    const at = toSource(pos);
    return err({
      code: "JS_SYNTAX_ERROR",
      message: `JavaScript error in the template: ${message}`,
      loc: locate(at, at),
    });
  }

  // 3. Walk the statements back into a Flow tree.
  // `sourceType: "script"` means no import/export can appear; the filter
  // tells TypeScript so (the body type also allows module declarations).
  const printed = tokens.flatMap((t) => (t.kind === "output" ? [t] : []));
  /** The code after this point: what scriptlets do and what's printed. */
  const codeAfter = (p: number): string =>
    [
      program.slice(p),
      ...printed.flatMap((t) => (t.loc.start >= toSource(p) ? [t.code] : [])),
    ].join("\n");
  return new BlockWalker(
    program,
    markers,
    toSource,
    locate,
    codeAfter,
  ).statements(ast.body.filter(isStatement));
}

/** A type predicate: `true` means TypeScript may treat `n` as a Statement. */
function isStatement(n: Program["body"][number]): n is Statement {
  return !n.type.startsWith("Import") && !n.type.startsWith("Export");
}

class BlockWalker {
  constructor(
    private readonly program: string,
    private readonly markers: readonly number[],
    private readonly toSource: (p: number) => number,
    private readonly locate: Locator,
    private readonly codeAfter: (p: number) => string,
  ) {}

  /**
   * What ends a round of the template loop we're in: `continue` (for…of,
   * for…in, for) or `return` (a forEach callback). Undefined outside loops.
   */
  private jump: Jump | undefined;
  /** The statements of the loop we're in, without those in a block of their own. */
  private direct: readonly Statement[] = [];
  /** What ends the loop we're in, when its `break`s are all like that. */
  private stops: string[] = [];
  /** Nothing in the round comes after the statements we're reading. */
  private last = true;
  /**
   * The template's own functions that write HTML: `const row = (x) => { %>…`.
   * Each call becomes what the function writes, with its parameters set.
   */
  private readonly writers = new Map<string, HtmlWriter>();
  /** Those we're inside of: one that calls itself can't be written out. */
  private readonly writing = new Set<string>();

  statements(list: readonly Statement[]): Result<Flow[], Issue> {
    const out: Flow[] = [];
    // a function can be called above where it's declared
    for (const s of list)
      if (s.type === "FunctionDeclaration" && this.hasMarker(s))
        this.writers.set(s.id.name, s);
    for (const [i, s] of list.entries()) {
      const early = this.leavesEarly(s, list.slice(i + 1));
      if (early) {
        if (!early.ok) return early;
        out.push(early.value);
        return ok(out); // the statements after it went into the if
      }
      const outer = this.last;
      this.last &&= i === list.length - 1;
      const r = this.statement(s);
      this.last = outer;
      if (!r.ok) return r;
      out.push(...r.value);
    }
    return ok(out);
  }

  /**
   * `if (x) continue; rest` → `if (x) {} else { rest }`: a loop becomes a
   * `.map` callback, where `continue` isn't allowed and `return` would have
   * to give JSX. Undefined when `s` isn't such an if.
   */
  private leavesEarly(
    s: Statement,
    rest: readonly Statement[],
  ): Result<Flow, Issue> | undefined {
    if (!this.jump || s.type !== "IfStatement") return undefined;
    const stop = this.stopsAt(s);
    const then = stop ?? beforeJump(s.consequent, this.jump);
    const alt = s.alternate ? beforeJump(s.alternate, this.jump) : undefined;
    if (!then && !alt) return undefined;
    // the jump also skips what comes after the block we're in: can't say that
    if (!this.last) return this.cannotLeave(s, this.jump);
    const branch = (
      before: readonly Statement[] | undefined,
      whole: Statement | null | undefined,
    ) => this.statements(before ?? [...inside(whole), ...rest]);
    const a = branch(then, s.consequent);
    if (!a.ok) return a;
    const b = branch(alt, s.alternate);
    if (!b.ok) return b;
    return ok({
      kind: "if",
      test: this.slice(s.test),
      then: a.value,
      else: b.value,
      loc: this.loc(s),
    });
  }

  /**
   * `if (i > 3) { …; break; }`: as `continue`, in a list that goes up to there.
   * The list is made before its rows, so only the loop's own variables (and
   * the page's) can decide it.
   */
  private stopsAt(
    s: Extract<Statement, { type: "IfStatement" }>,
  ): Statement[] | undefined {
    const list = inside(s.consequent);
    const last = list.at(-1);
    if (last?.type !== "BreakStatement" || last.label || s.alternate)
      return undefined;
    if (!this.direct.includes(s) || hasEffects(s.test)) return undefined;
    const test = this.slice(s.test);
    if (setInside(this.direct).some((name) => uses(test, name)))
      return undefined;
    this.stops.push(test);
    return list.slice(0, -1);
  }

  private statement(s: Statement): Result<Flow[], Issue> {
    const marker =
      s.type === "ExpressionStatement" ? markerIndex(s.expression) : undefined;
    if (marker !== undefined) return ok([{ kind: "chunk", token: marker }]);
    if (s.type === "BlockStatement") return this.statements(s.body);
    if (s.type === "EmptyStatement") return ok([]);

    // Plain JS with no HTML inside: keep it as one code node.
    if (!this.writesHtml(s)) {
      const jumps = this.jump ? jumpOut(s, this.jump) : undefined;
      if (jumps) return this.cannotLeave(s, jumps);
      return ok([{ kind: "code", code: this.slice(s), loc: this.loc(s) }]);
    }

    switch (s.type) {
      case "FunctionDeclaration":
        return ok([]); // `statements` has it
      case "VariableDeclaration": {
        const [d, another] = s.declarations;
        if (
          s.kind !== "const" ||
          another ||
          d?.id.type !== "Identifier" ||
          (d.init?.type !== "ArrowFunctionExpression" &&
            d.init?.type !== "FunctionExpression") ||
          this.writers.has(d.id.name)
        )
          break;
        this.writers.set(d.id.name, d.init);
        return ok([]);
      }
      case "IfStatement": {
        const then = this.statements([s.consequent]);
        if (!then.ok) return then;
        const node: Flow = {
          kind: "if",
          test: this.slice(s.test),
          then: then.value,
          loc: this.loc(s),
        };
        if (s.alternate) {
          const alt = this.statements([s.alternate]);
          if (!alt.ok) return alt;
          node.else = alt.value;
        }
        return ok([node]);
      }
      case "SwitchStatement": {
        const chain = this.switchChain(s);
        if (chain) return chain;
        break;
      }
      case "ForOfStatement": {
        const target =
          s.left.type === "VariableDeclaration"
            ? s.left.declarations[0]?.id
            : s.left;
        if (!target) break;
        // for (const [i, x] of xs.entries()) → loop over xs, item x, index i
        // (an iterator has no .map, so it can't stay as written)
        const list = entriesOf(s.right);
        if (
          list &&
          target.type === "ArrayPattern" &&
          target.elements.length === 2
        ) {
          const [index, item] = target.elements;
          if (item && (!index || index.type === "Identifier"))
            return this.loop(
              s,
              this.slice(list),
              this.slice(item),
              index?.name,
              s.body,
            );
        }
        return this.loop(
          s,
          this.slice(s.right),
          this.slice(target),
          undefined,
          s.body,
        );
      }
      case "ForInStatement": {
        const target =
          s.left.type === "VariableDeclaration"
            ? s.left.declarations[0]?.id
            : s.left;
        if (!target) break;
        return this.loop(
          s,
          `Object.keys(${this.slice(s.right)})`,
          this.slice(target),
          undefined,
          s.body,
        );
      }
      case "ForStatement": {
        const counted = this.countedLoop(s);
        if (counted)
          return this.loop(
            s,
            counted.list,
            counted.item,
            counted.index,
            s.body,
          );
        break;
      }
      case "ExpressionStatement": {
        const written = this.written(s, s.expression);
        if (written) return written;
        const each = forEachCall(s.expression, this.writers);
        if (each) {
          const [item, index] = each.fn.params;
          if (!item) break;
          return this.loop(
            s,
            this.slice(each.list),
            this.slice(item),
            index?.type === "Identifier" ? index.name : undefined,
            bodyOf(each.fn),
          );
        }
        break;
      }
      default:
        break;
    }
    return err({
      code: "UNSUPPORTED_BLOCK",
      message: `This \`${describe(s)}\` contains HTML, which can't be converted yet. Supported: if/else, switch (each case ending in break), for…of, for…in, forEach/map, and counted for loops.`,
      loc: this.loc(s),
    });
  }

  /**
   * `row(user, 'big')` → a loop over one thing, `{ user, size: 'big' }`: its
   * body is what `row` writes, and its item sets the parameters. Undefined
   * when it isn't a call of such a function, or one we can't write out.
   */
  private written(
    s: Statement,
    e: Expression,
  ): Result<Flow[], Issue> | undefined {
    if (e.type !== "CallExpression" || e.callee.type !== "Identifier")
      return undefined;
    const { name } = e.callee;
    const fn = this.writers.get(name);
    if (!fn || this.writing.has(name)) return undefined;
    const given: string[] = [];
    const taken: string[] = [];
    for (const [i, p] of fn.params.entries()) {
      const id = p.type === "AssignmentPattern" ? p.left : p;
      const arg = e.arguments[i];
      if (id.type !== "Identifier" || arg?.type === "SpreadElement")
        return undefined;
      taken.push(this.slice(p));
      if (!arg) continue;
      const value = this.slice(arg);
      given.push(value === id.name ? value : `${id.name}: ${value}`);
    }
    this.writing.add(name);
    const out = this.loop(
      s,
      taken.length > 0 ? `[{ ${given.join(", ")} }]` : "[null]",
      taken.length > 0 ? `{ ${taken.join(", ")} }` : UNNAMED_ITEM,
      undefined,
      bodyOf(fn),
    );
    this.writing.delete(name);
    return out;
  }

  private cannotLeave(s: Statement, jump: string): Result<never, Issue> {
    return err({
      code: "UNSUPPORTED_BLOCK",
      message: `This \`${jump}\` leaves a loop that contains HTML, which can't be converted here. Supported: \`if (…) ${this.jump ?? jump};\` directly in the loop's body. Or filter the list before the loop.`,
      loc: this.loc(s),
    });
  }

  private loop(
    s: Statement,
    list: string,
    item: string,
    index: string | undefined,
    body: Statement,
  ): Result<Flow[], Issue> {
    const outer = this.jump;
    const outerLast = this.last;
    const outerStops = this.stops;
    const outerDirect = this.direct;
    this.stops = [];
    this.direct = inside(body);
    this.jump = s.type === "ExpressionStatement" ? "return" : "continue";
    this.last = true;
    const inner = this.statements(inside(body));
    this.jump = outer;
    this.last = outerLast;
    const { stops } = this;
    this.stops = outerStops;
    this.direct = outerDirect;
    if (!inner.ok) return inner;
    if (stops.length > 0) {
      // up to the first row that says stop, and that row
      const params = [item, ...(index === undefined ? [] : [index])].join(", ");
      const rows = s.type === "ForOfStatement" ? `[...${list}]` : list;
      const stop = stops.map((t) => `(${t})`).join(" || ");
      list = `${rows}.filter((_, upTo) => !${rows}.slice(0, upTo).some((${params}) => ${stop}))`;
    }
    const node: Flow = {
      kind: "loop",
      list,
      item,
      body: inner.value,
      loc: this.loc(s),
    };
    if (index !== undefined) node.index = index;
    if (s.type === "ForOfStatement") node.iterates = true;
    return ok([node]);
  }

  /**
   * A for loop that counts up by one, and whose body leaves the counter alone:
   * - `for (let i = 0; i < xs.length; i++)` → loop over xs, index i
   * - `for (let i = 1; i <= 5; i++)` → loop over [1, 2, 3, 4, 5], item i
   * - `for (let p = 1; p <= total; p++)` → loop over Array.from(…), item p
   * - `for (let i = xs.length - 1; i >= 0; i--)`: the same, counting down
   */
  private countedLoop(
    s: Extract<Statement, { type: "ForStatement" }>,
  ): { list: string; item: string; index?: string } | undefined {
    const down =
      s.test?.type === "BinaryExpression" &&
      (s.test.operator === ">" || s.test.operator === ">=");
    const decl =
      s.init?.type === "VariableDeclaration" ? s.init.declarations : undefined;
    // `for (; i <= last; i++)`: on from where i is, if nothing reads it after
    const own =
      !s.init && !this.jump && s.update ? counter(s.update) : undefined;
    const goesOn =
      own && !uses(this.codeAfter(s.end), own.name) ? own : undefined;
    const id = goesOn ?? (decl?.length === 1 ? decl[0]?.id : undefined);
    const start = goesOn ?? decl?.[0]?.init;
    const both = down ? undefined : bothEnds(s.test);
    const test = both?.[0] ?? s.test;
    const step =
      id?.type === "Identifier" ? stepOf(s.update, id.name, down) : undefined;
    if (
      id?.type !== "Identifier" ||
      !start ||
      test?.type !== "BinaryExpression" ||
      (!down && test.operator !== "<" && test.operator !== "<=") ||
      test.left.type !== "Identifier" ||
      test.left.name !== id.name ||
      (both &&
        (both[1].left.type !== "Identifier" ||
          both[1].left.name !== id.name ||
          both[1].operator !== test.operator ||
          !isPlainValue(both[1].right) ||
          !isPlainValue(test.right))) ||
      step === undefined ||
      changes(s.body, id.name)
    )
      return undefined;
    const end = test.right;
    if (step !== 1)
      return both || !isPlainValue(start) || !isPlainValue(end)
        ? undefined
        : { list: this.countBy(step, start, end, test, down), item: id.name };

    // over an array's indexes
    if (
      !both &&
      test.operator === "<" &&
      start.type === "Literal" &&
      start.value === 0 &&
      end.type === "MemberExpression" &&
      !end.computed &&
      end.property.type === "Identifier" &&
      end.property.name === "length"
    )
      return {
        list: this.slice(end.object),
        item: UNNAMED_ITEM,
        index: id.name,
      };

    // over a range of numbers
    if (!isPlainValue(start) || !isPlainValue(end)) return undefined;
    if (down) return { list: this.countDown(start, end, test), item: id.name };
    const inclusive = test.operator === "<=";
    const from = numberLiteral(start);
    const to = numberLiteral(end);
    if (
      !both &&
      from !== undefined &&
      to !== undefined &&
      Number.isInteger(from)
    ) {
      const count = inclusive
        ? Math.floor(to - from) + 1
        : Math.ceil(to - from);
      if (count <= MAX_LISTED)
        return {
          list: `[${Array.from({ length: Math.max(0, count) }, (_, n) => from + n).join(", ")}]`,
          item: id.name,
        };
    }
    // i = a … i <= b runs floor(b - a) + 1 times: Array.from's length floors
    // b - a + 1 itself. i < b runs ceil(b - a) times.
    const a = this.term(start);
    const b = both
      ? `Math.min(${this.slice(end)}, ${this.slice(both[1].right)})`
      : this.term(end);
    const length = inclusive ? `${b} - ${a} + 1` : `Math.ceil(${b} - ${a})`;
    return {
      list: `Array.from({ length: ${length} }, (_, n) => ${a} + n)`,
      item: id.name,
    };
  }

  /** An expression to add or subtract: `(p - 1)`, `total`. */
  private term(e: Expression): string {
    return e.type === "BinaryExpression" ? `(${this.slice(e)})` : this.slice(e);
  }

  /** `y = a; y >= b; y -= 10`: a, a - 10, … down to b. */
  private countBy(
    step: number,
    start: Expression,
    end: Expression,
    test: { operator: string },
    down: boolean,
  ): string {
    const a = this.term(start);
    const b = this.term(end);
    const steps = `(${down ? `${a} - ${b}` : `${b} - ${a}`}) / ${step}`;
    const length = test.operator.endsWith("=")
      ? `${steps} + 1`
      : `Math.ceil(${steps})`;
    return `Array.from({ length: ${length} }, (_, n) => ${a} ${down ? "-" : "+"} n * ${step})`;
  }

  /** `i = a; i >= b; i--`: a, a - 1, … b. */
  private countDown(
    start: Expression,
    end: Expression,
    test: { operator: string },
  ): string {
    const a = this.term(start);
    const b = this.term(end);
    const inclusive = test.operator === ">=";
    // from the last one to the first: as many as there are
    const all =
      inclusive &&
      numberLiteral(end) === 0 &&
      start.type === "BinaryExpression" &&
      start.operator === "-" &&
      start.left.type !== "PrivateIdentifier" &&
      numberLiteral(start.right) === 1
        ? this.slice(start.left)
        : undefined;
    const length =
      all ?? (inclusive ? `${a} - ${b} + 1` : `Math.ceil(${a} - ${b})`);
    return `Array.from({ length: ${length} }, (_, n) => ${this.slice(start)} - n)`;
  }

  /**
   * `switch (x) { case 'a': … break; case 'b': case 'c': … break; default: … }`
   * → if (x === 'a') … else if (x === 'b' || x === 'c') … else …
   * Only a plain chain: every case ends with `break` (or is the last),
   * no other break inside, default last, and x has no side effects
   * (it's evaluated once per case). Anything else: undefined (refused).
   */
  private switchChain(
    s: Extract<Statement, { type: "SwitchStatement" }>,
  ): Result<Flow[], Issue> | undefined {
    if (!isPlainValue(s.discriminant)) return undefined;
    const x = this.slice(s.discriminant);
    const arms: { tests: string[]; body: Statement[] }[] = [];
    let elseBody: Statement[] | undefined;
    // labels waiting for a body: `case 'b': case 'c': …` share one
    let pending: string[] = [];
    for (const [i, c] of s.cases.entries()) {
      const last = i === s.cases.length - 1;
      if (!c.test) {
        // default: last, and on its own
        if (!last || pending.length > 0) return undefined;
        elseBody = withoutBreak(c.consequent, last);
        if (!elseBody || containsBreak(elseBody)) return undefined;
        continue;
      }
      pending.push(this.slice(c.test));
      if (c.consequent.length === 0 && !last) continue;
      const body = withoutBreak(c.consequent, last);
      if (!body || containsBreak(body)) return undefined;
      arms.push({ tests: pending, body });
      pending = [];
    }
    if (arms.length === 0) return undefined;

    // build it from the end: the last arm's else is the default
    let tail: Flow[] | undefined;
    if (elseBody) {
      const r = this.statements(elseBody);
      if (!r.ok) return r;
      tail = r.value;
    }
    for (const arm of [...arms].reverse()) {
      const then = this.statements(arm.body);
      if (!then.ok) return then;
      const node: Flow = {
        kind: "if",
        test: arm.tests.map((t) => `${x} === ${t}`).join(" || "),
        then: then.value,
        loc: this.loc(s),
      };
      if (tail) node.else = tail;
      tail = [node];
    }
    return ok(tail ?? []);
  }

  /** It has HTML in it, or calls a function that writes some. */
  private writesHtml(n: AnyNode): boolean {
    return (
      this.hasMarker(n) ||
      (this.writers.size > 0 && mentionsAny(n, this.writers))
    );
  }

  private hasMarker(n: AnyNode): boolean {
    return this.markers.some((m) => m >= n.start && m < n.end);
  }

  private slice(n: AnyNode): string {
    return this.program.slice(n.start, n.end);
  }

  private loc(n: AnyNode): Loc {
    return this.locate(this.toSource(n.start), this.toSource(n.end));
  }
}

type Jump = "continue" | "return";

type HtmlWriter = Extract<
  AnyNode,
  {
    type:
      "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression";
  }
>;

/** A function's statements; `x => row(x)` has one. */
function bodyOf(fn: HtmlWriter): Statement {
  const { body } = fn;
  return body.type === "BlockStatement"
    ? body
    : {
        type: "ExpressionStatement",
        expression: body,
        start: body.start,
        end: body.end,
      };
}

/** Does this code use one of these names? */
function mentionsAny(
  node: unknown,
  names: ReadonlyMap<string, unknown>,
): boolean {
  if (Array.isArray(node)) return node.some((n) => mentionsAny(n, names));
  if (typeof node !== "object" || node === null) return false;
  if ("type" in node) {
    const n = node as AnyNode; // an acorn node: it has a `type`
    if (n.type === "Identifier") return names.has(n.name);
    // `item.row` and `{ row: 1 }` are other names
    if (n.type === "MemberExpression" && !n.computed)
      return mentionsAny(n.object, names);
    if (n.type === "Property" && !n.computed)
      return mentionsAny(n.value, names);
  }
  return Object.values(node).some((v) => mentionsAny(v, names));
}

/** A block's statements; a lone statement as a list of one. */
function inside(s: Statement | null | undefined): Statement[] {
  if (!s) return [];
  return s.type === "BlockStatement" ? s.body : [s];
}

/** `{ a; b; continue; }` → [a, b]; undefined when it doesn't end that way. */
function beforeJump(s: Statement, jump: Jump): Statement[] | undefined {
  const list = inside(s);
  const last = list.at(-1);
  const leaves =
    jump === "continue"
      ? last?.type === "ContinueStatement" && !last.label
      : last?.type === "ReturnStatement" && !last.argument;
  return leaves ? list.slice(0, -1) : undefined;
}

/**
 * A `break`, `continue` or `return` in plain code that leaves the template
 * loop around it (not one that belongs to a loop or function of its own).
 */
function jumpOut(node: unknown, jump: Jump): string | undefined {
  const visit = (n: unknown, ownLoop: boolean): string | undefined => {
    if (Array.isArray(n)) {
      for (const x of n) {
        const found = visit(x, ownLoop);
        if (found) return found;
      }
      return undefined;
    }
    if (typeof n !== "object" || n === null) return undefined;
    if ("type" in n && typeof n.type === "string") {
      if (/Function/.test(n.type)) return undefined;
      if (n.type === "ReturnStatement" && jump === "return") return "return";
      if (n.type === "BreakStatement" && !ownLoop) return "break";
      if (n.type === "ContinueStatement" && !ownLoop) return "continue";
      if (/^(For|While|DoWhile|Switch)/.test(n.type)) ownLoop = true;
    }
    return visit(Object.values(n), ownLoop);
  };
  return visit(node, false);
}

/** `__chunk(3)` → 3 */
function markerIndex(e: Expression): number | undefined {
  if (
    e.type === "CallExpression" &&
    e.callee.type === "Identifier" &&
    e.callee.name === MARKER &&
    e.arguments[0]?.type === "Literal" &&
    typeof e.arguments[0].value === "number"
  ) {
    return e.arguments[0].value;
  }
  return undefined;
}

/** `users.forEach(function (u, i) { … })` or `.map(u => { … })` */
function forEachCall(
  e: Expression,
  writers: ReadonlyMap<string, HtmlWriter>,
): { list: Expression; fn: HtmlWriter } | undefined {
  if (e.type !== "CallExpression") return undefined;
  const call: CallExpression = e;
  const callee = call.callee;
  const arg = call.arguments[0];
  // users.forEach(row)
  const fn = arg?.type === "Identifier" ? writers.get(arg.name) : arg;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier" ||
    !["forEach", "map"].includes(callee.property.name) ||
    callee.object.type === "Super" ||
    (fn?.type !== "FunctionExpression" &&
      fn?.type !== "FunctionDeclaration" &&
      fn?.type !== "ArrowFunctionExpression")
  ) {
    return undefined;
  }
  return { list: callee.object, fn };
}

/**
 * A case body without its closing `break`. A body that doesn't end with
 * one falls through into the next case: undefined (unless it's the last).
 */
function withoutBreak(
  list: readonly Statement[],
  last: boolean,
): Statement[] | undefined {
  const end = list.at(-1);
  if (end?.type === "BreakStatement" && !end.label) return list.slice(0, -1);
  return last ? [...list] : undefined;
}

/** A `break` anywhere inside (a nested loop's own break counts too: refused). */
function containsBreak(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(containsBreak);
  if (typeof node !== "object" || node === null) return false;
  if ("type" in node && node.type === "BreakStatement") return true;
  return Object.values(node).some(containsBreak);
}

/** `xs.entries()` → xs */
function entriesOf(e: Expression): Expression | undefined {
  return e.type === "CallExpression" &&
    e.arguments.length === 0 &&
    e.callee.type === "MemberExpression" &&
    !e.callee.computed &&
    e.callee.property.type === "Identifier" &&
    e.callee.property.name === "entries" &&
    e.callee.object.type !== "Super"
    ? e.callee.object
    : undefined;
}

/** Ranges up to this many numbers are written out: `[1, 2, 3, 4, 5]`. */
const MAX_LISTED = 20;

/** `i++`, `++i`, `i += 1` → 1; `i += 10` → 10 (whole numbers only) */
function stepOf(
  u: Expression | null | undefined,
  name: string,
  down: boolean,
): number | undefined {
  if (
    u?.type === "UpdateExpression" &&
    u.operator === (down ? "--" : "++") &&
    u.argument.type === "Identifier" &&
    u.argument.name === name
  )
    return 1;
  return u?.type === "AssignmentExpression" &&
    u.operator === (down ? "-=" : "+=") &&
    u.left.type === "Identifier" &&
    u.left.name === name &&
    u.right.type === "Literal" &&
    typeof u.right.value === "number" &&
    Number.isInteger(u.right.value) &&
    u.right.value > 0
    ? u.right.value
    : undefined;
}

type Comparison = Extract<Expression, { type: "BinaryExpression" }>;

/** `i <= a && i <= b` → both comparisons */
function bothEnds(
  e: Expression | null | undefined,
): [Comparison, Comparison] | undefined {
  return e?.type === "LogicalExpression" &&
    e.operator === "&&" &&
    e.left.type === "BinaryExpression" &&
    e.right.type === "BinaryExpression"
    ? [e.left, e.right]
    : undefined;
}

/** `i` in `i++` */
function counter(
  u: Expression,
): Extract<Expression, { type: "Identifier" }> | undefined {
  return u.type === "UpdateExpression" && u.argument.type === "Identifier"
    ? u.argument
    : undefined;
}

const uses = (code: string, name: string): boolean =>
  new RegExp(`(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`).test(code);

/** Changing something, or asking a function: not to be done twice. */
function hasEffects(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasEffects);
  if (typeof node !== "object" || node === null) return false;
  if (
    "type" in node &&
    /^(Assignment|Update|Call|New|Await|Yield)Expression$/.test(
      String(node.type),
    )
  )
    return true;
  return Object.values(node).some(hasEffects);
}

/** The names these statements declare or give a value. */
function setInside(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(setInside);
  if (typeof node !== "object" || node === null) return [];
  const own: string[] = [];
  if ("type" in node) {
    const n = node as AnyNode; // an acorn node: it has a `type`
    const target =
      n.type === "VariableDeclarator"
        ? n.id
        : n.type === "AssignmentExpression"
          ? n.left
          : n.type === "UpdateExpression"
            ? n.argument
            : undefined;
    if (target) own.push(...namesIn(target));
  }
  return [...own, ...Object.values(node).flatMap(setInside)];
}

/** Every identifier in a pattern (or a path: `a.b` gives both). */
function namesIn(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(namesIn);
  if (typeof node !== "object" || node === null) return [];
  if ("type" in node && node.type === "Identifier" && "name" in node)
    return [String(node.name)];
  return Object.values(node).flatMap(namesIn);
}

/** Does any assignment or ++/-- in this subtree change `name`? */
function changes(node: unknown, name: string): boolean {
  if (Array.isArray(node)) return node.some((n) => changes(n, name));
  if (typeof node !== "object" || node === null) return false;
  if ("type" in node) {
    const n = node as AnyNode; // an acorn node: it has a `type`
    if (
      (n.type === "UpdateExpression" &&
        n.argument.type === "Identifier" &&
        n.argument.name === name) ||
      (n.type === "AssignmentExpression" &&
        n.left.type === "Identifier" &&
        n.left.name === name)
    )
      return true;
  }
  return Object.values(node).some((v) => changes(v, name));
}

/** A value with no side effects: 5, -1, total, page.count, a - 1… (no calls). */
function isPlainValue(e: Expression): boolean {
  switch (e.type) {
    case "Literal":
      return typeof e.value === "number";
    case "Identifier":
      return true;
    case "MemberExpression":
      return (
        e.object.type !== "Super" &&
        isPlainValue(e.object) &&
        (!e.computed ||
          (e.property.type !== "PrivateIdentifier" && isPlainValue(e.property)))
      );
    case "UnaryExpression":
      return (
        (e.operator === "-" || e.operator === "+") && isPlainValue(e.argument)
      );
    case "BinaryExpression":
      return (
        ["+", "-", "*", "/"].includes(e.operator) &&
        e.left.type !== "PrivateIdentifier" &&
        isPlainValue(e.left) &&
        isPlainValue(e.right)
      );
    case "CallExpression":
      // Number(page), Math.min(a, b)
      return (
        /^(Number|parseInt|Math\.(min|max|floor|ceil|round))$/.test(
          calleeName(e.callee),
        ) &&
        e.arguments.every((a) => a.type !== "SpreadElement" && isPlainValue(a))
      );
    default:
      return false;
  }
}

/** `Number`, `Math.min`; "" for anything else */
function calleeName(e: AnyNode): string {
  if (e.type === "Identifier") return e.name;
  return e.type === "MemberExpression" &&
    !e.computed &&
    e.object.type === "Identifier" &&
    e.property.type === "Identifier"
    ? `${e.object.name}.${e.property.name}`
    : "";
}

/** 5 → 5, -1 → -1, anything else → undefined */
function numberLiteral(e: Expression): number | undefined {
  if (e.type === "Literal" && typeof e.value === "number") return e.value;
  if (
    e.type === "UnaryExpression" &&
    e.operator === "-" &&
    e.argument.type === "Literal" &&
    typeof e.argument.value === "number"
  )
    return -e.argument.value;
  return undefined;
}

function describe(s: Statement): string {
  switch (s.type) {
    case "WhileStatement":
      return "while";
    case "DoWhileStatement":
      return "do…while";
    case "SwitchStatement":
      return "switch";
    case "FunctionDeclaration":
      return "function";
    case "TryStatement":
      return "try";
    case "ForStatement":
      return "for";
    default:
      return s.type;
  }
}
