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
  return new BlockWalker(program, markers, toSource, locate).statements(
    ast.body.filter(isStatement),
  );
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
  ) {}

  statements(list: readonly Statement[]): Result<Flow[], Issue> {
    const out: Flow[] = [];
    for (const s of list) {
      const r = this.statement(s);
      if (!r.ok) return r;
      out.push(...r.value);
    }
    return ok(out);
  }

  private statement(s: Statement): Result<Flow[], Issue> {
    const marker =
      s.type === "ExpressionStatement" ? markerIndex(s.expression) : undefined;
    if (marker !== undefined) return ok([{ kind: "chunk", token: marker }]);
    if (s.type === "BlockStatement") return this.statements(s.body);
    if (s.type === "EmptyStatement") return ok([]);

    // Plain JS with no HTML inside: keep it as one code node.
    if (!this.hasMarker(s)) {
      return ok([{ kind: "code", code: this.slice(s), loc: this.loc(s) }]);
    }

    switch (s.type) {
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
      case "ForOfStatement": {
        const target =
          s.left.type === "VariableDeclaration"
            ? s.left.declarations[0]?.id
            : s.left;
        if (!target) break;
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
            UNNAMED_ITEM,
            counted.index,
            s.body,
          );
        break;
      }
      case "ExpressionStatement": {
        const each = forEachCall(s.expression);
        if (each) {
          const [item, index] = each.fn.params;
          if (!item) break;
          return this.loop(
            s,
            this.slice(each.list),
            this.slice(item),
            index?.type === "Identifier" ? index.name : undefined,
            each.fn.body as Statement,
          );
        }
        break;
      }
      default:
        break;
    }
    return err({
      code: "UNSUPPORTED_BLOCK",
      message: `This \`${describe(s)}\` contains HTML, which can't be converted yet. Supported: if/else, for…of, for…in, forEach/map, and counted for loops.`,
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
    const inner = this.statements([body]);
    if (!inner.ok) return inner;
    const node: Flow = {
      kind: "loop",
      list,
      item,
      body: inner.value,
      loc: this.loc(s),
    };
    if (index !== undefined) node.index = index;
    return ok([node]);
  }

  /** `for (let i = 0; i < xs.length; i++)` → { list: "xs", index: "i" } */
  private countedLoop(
    s: Extract<Statement, { type: "ForStatement" }>,
  ): { list: string; index: string } | undefined {
    const decl =
      s.init?.type === "VariableDeclaration" ? s.init.declarations : undefined;
    const id = decl?.length === 1 ? decl[0]?.id : undefined;
    const start = decl?.[0]?.init;
    if (
      id?.type !== "Identifier" ||
      start?.type !== "Literal" ||
      start.value !== 0
    )
      return undefined;
    const test = s.test;
    if (
      test?.type !== "BinaryExpression" ||
      test.operator !== "<" ||
      test.left.type !== "Identifier" ||
      test.left.name !== id.name ||
      test.right.type !== "MemberExpression" ||
      test.right.computed ||
      test.right.property.type !== "Identifier" ||
      test.right.property.name !== "length"
    ) {
      return undefined;
    }
    const u = s.update;
    const steps =
      (u?.type === "UpdateExpression" &&
        u.operator === "++" &&
        u.argument.type === "Identifier" &&
        u.argument.name === id.name) ||
      (u?.type === "AssignmentExpression" &&
        u.operator === "+=" &&
        u.left.type === "Identifier" &&
        u.left.name === id.name &&
        u.right.type === "Literal" &&
        u.right.value === 1);
    if (!steps) return undefined;
    return { list: this.slice(test.right.object), index: id.name };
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

type LoopFn = Extract<
  AnyNode,
  { type: "FunctionExpression" | "ArrowFunctionExpression" }
>;

/** `users.forEach(function (u, i) { … })` or `.map(u => { … })` */
function forEachCall(
  e: Expression,
): { list: Expression; fn: LoopFn } | undefined {
  if (e.type !== "CallExpression") return undefined;
  const call: CallExpression = e;
  const callee = call.callee;
  const fn = call.arguments[0];
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier" ||
    !["forEach", "map"].includes(callee.property.name) ||
    callee.object.type === "Super" ||
    (fn?.type !== "FunctionExpression" &&
      fn?.type !== "ArrowFunctionExpression") ||
    fn.body.type !== "BlockStatement"
  ) {
    return undefined;
  }
  return { list: callee.object, fn };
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
