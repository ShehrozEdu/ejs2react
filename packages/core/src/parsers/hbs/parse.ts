// Handlebars → the same IR as EJS (PLAN.md Phase 4, ADR-040).
//
// Handlebars' blocks are explicit ({{#if}} … {{/if}}), so there's no need for
// the acorn trick EJS uses: this file builds the same two things EJS's
// tokenizer + block finder build, the token list and the control-flow
// skeleton (`Flow`), and hands them to the shared HTML tree builder.
//
// The real work is the expressions. Handlebars looks names up in a *context*
// that `{{#each}}` and `{{#with}}` change, so `{{name}}` inside
// `{{#each users}}` means `user.name`. Every mustache is translated to the
// JavaScript the generated component needs, with the same meaning.

import type { Loc, Node } from "../../ir/types";
import type { Issue } from "../../issue";
import { err, ok, type Result } from "../../result";
import type { Flow } from "../ejs/blocks";
import type { EjsToken } from "../ejs/tokenize";
import { buildTree } from "../html/build";
import { createLocator, type Locator } from "../locate";

export const isHandlebars = (path: string | undefined): boolean =>
  path !== undefined && /\.(hbs|handlebars)$/i.test(path);

export function parseHandlebars(source: string): Result<Node[], Issue> {
  const locate = createLocator(source);
  const lexed = lex(source, locate);
  if (!lexed.ok) return lexed;
  const parser = new HbsParser(lexed.value, locate, usedNames(source));
  const flows = parser.sequence([]);
  if (!flows.ok) return flows;
  return buildTree(flows.value.flows, parser.tokens, locate);
}

/** Partial names a template uses (`{{> header}}`), for finding its files. */
export function partialNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(/\{\{~?>\s*("[^"]+"|'[^']+'|[^\s}~]+)/g)) {
    const raw = m[1] ?? "";
    names.add(/^["']/.test(raw) ? raw.slice(1, -1) : raw);
  }
  return [...names];
}

// ── 1. Lexing: text and tags, with Handlebars' whitespace rules ────────────

type TagKind = "comment" | "mustache" | "open" | "close" | "else" | "partial";

type Item =
  | { type: "text"; value: string; start: number }
  | {
      type: "tag";
      kind: TagKind;
      /** What's between the braces, without the sigil and `~`. */
      body: string;
      /** `{{{x}}}` and `{{& x}}`: printed without escaping. */
      raw: boolean;
      /** `{{^x}}`: an inverted section, like {{#unless x}}. */
      inverted: boolean;
      start: number;
      end: number;
      bodyStart: number;
      trimBefore: boolean;
      trimAfter: boolean;
    };

type Tag = Extract<Item, { type: "tag" }>;

function lex(source: string, locate: Locator): Result<Item[], Issue> {
  const items: Item[] = [];
  let text = "";
  let textStart = 0;
  const flush = (next: number) => {
    if (text) items.push({ type: "text", value: text, start: textStart });
    text = "";
    textStart = next;
  };

  let i = 0;
  while (i < source.length) {
    const open = source.indexOf("{{", i);
    if (open < 0) {
      text += source.slice(i);
      break;
    }
    // `\{{x}}` is a literal `{{x}}`
    if (source[open - 1] === "\\") {
      text += source.slice(i, open - 1) + "{{";
      i = open + 2;
      continue;
    }
    text += source.slice(i, open);
    flush(open);

    const unclosed = (): Result<never, Issue> =>
      err({
        code: "UNCLOSED_TAG",
        message: "`{{` is never closed with `}}`.",
        loc: locate(open, open + 2),
      });

    let p = open + 2;
    const trimBefore = source[p] === "~";
    if (trimBefore) p++;

    // comments
    if (source.startsWith("!--", p) || source[p] === "!") {
      const long = source.startsWith("!--", p);
      const close = source.indexOf(long ? "--" : "}}", p + (long ? 3 : 1));
      const closeAt = long ? source.indexOf("}}", close) : close;
      if (close < 0 || closeAt < 0) return unclosed();
      const trimAfter = source[closeAt - 1] === "~";
      items.push(
        tag("comment", "", open, closeAt + 2, p, trimBefore, trimAfter),
      );
      i = closeAt + 2;
      textStart = i;
      continue;
    }

    // {{{raw}}}
    if (source[p] === "{") {
      const close = source.indexOf("}}}", p);
      if (close < 0) return unclosed();
      const trimAfter = source[close - 1] === "~";
      const body = source.slice(p + 1, trimAfter ? close - 1 : close);
      items.push({
        ...tag(
          "mustache",
          body.trim(),
          open,
          close + 3,
          p + 1,
          trimBefore,
          trimAfter,
        ),
        raw: true,
      });
      i = close + 3;
      textStart = i;
      continue;
    }

    const close = source.indexOf("}}", p);
    if (close < 0) return unclosed();
    const trimAfter = source[close - 1] === "~";
    let body = source.slice(p, trimAfter ? close - 1 : close).trim();
    let kind: TagKind = "mustache";
    let raw = false;
    let inverted = false;
    const sigil = body[0];
    if (sigil === "#") {
      kind = "open";
      body = body.slice(1).trim();
    } else if (sigil === "/") {
      kind = "close";
      body = body.slice(1).trim();
    } else if (sigil === "^") {
      body = body.slice(1).trim();
      if (body === "") kind = "else";
      else {
        kind = "open";
        inverted = true;
      }
    } else if (sigil === ">") {
      kind = "partial";
      body = body.slice(1).trim();
    } else if (sigil === "&") {
      raw = true;
      body = body.slice(1).trim();
    } else if (body === "else" || body.startsWith("else ")) {
      kind = "else";
      body = body.slice(4).trim();
    }
    items.push({
      ...tag(kind, body, open, close + 2, p, trimBefore, trimAfter),
      raw,
      inverted,
    });
    i = close + 2;
    textStart = i;
  }
  flush(source.length);
  applyWhitespace(items);
  return ok(items);
}

function tag(
  kind: TagKind,
  body: string,
  start: number,
  end: number,
  bodyStart: number,
  trimBefore: boolean,
  trimAfter: boolean,
): Tag {
  return {
    type: "tag",
    kind,
    body,
    raw: false,
    inverted: false,
    start,
    end,
    bodyStart,
    trimBefore,
    trimAfter,
  };
}

/**
 * `{{~x~}}` strips the whitespace next to it. A block, `else`, comment or
 * partial tag alone on its line takes that whole line with it (Handlebars'
 * "standalone" rule), so `{{#each}}` on its own line leaves no blank line.
 */
function applyWhitespace(items: Item[]): void {
  const textAt = (i: number) => {
    const item = items[i];
    return item?.type === "text" ? item : undefined;
  };
  items.forEach((item, i) => {
    if (item.type !== "tag") return;
    const before = textAt(i - 1);
    const after = textAt(i + 1);
    if (item.trimBefore && before) before.value = before.value.trimEnd();
    if (item.trimAfter && after) after.value = after.value.trimStart();
    if (item.kind === "mustache") return;
    // standalone: nothing but spaces between the start of its line and the
    // tag, and between the tag and the end of its line
    const startsLine =
      i === 0 ||
      (before !== undefined &&
        (i === 1 || before.value.includes("\n")) &&
        /(^|\n)[ \t]*$/.test(before.value));
    const endsLine =
      i === items.length - 1 ||
      (after !== undefined &&
        (/^[ \t]*\r?\n/.test(after.value) ||
          (i + 1 === items.length - 1 && /^[ \t]*$/.test(after.value))));
    if (!startsLine || !endsLine) return;
    if (before) before.value = before.value.replace(/[ \t]*$/, "");
    if (after) after.value = after.value.replace(/^[ \t]*(\r?\n)?/, "");
  });
}

// ── 2. Expressions: Handlebars syntax → a small AST ─────────────────────────

type HExpr =
  | {
      kind: "path";
      /** `@index`, `@root.x` */
      data: boolean;
      /** How many `../` */
      up: number;
      /** `this.a.b` → ["a", "b"]; `this` → [] */
      parts: string[];
      original: string;
    }
  | { kind: "literal"; js: string }
  | { kind: "call"; call: Call };

type Call = {
  head: HExpr;
  params: HExpr[];
  hash: [string, HExpr][];
  /** `as |item index|` */
  blockParams: string[];
};

type Lexeme =
  | { t: "open" | "close" | "eq" | "pipe" }
  | { t: "string"; value: string }
  | { t: "word"; value: string };

function lexExpr(body: string): Lexeme[] | undefined {
  const out: Lexeme[] = [];
  let i = 0;
  while (i < body.length) {
    const c = body[i] ?? "";
    if (/\s/.test(c)) {
      i++;
    } else if (c === "(" || c === ")") {
      out.push({ t: c === "(" ? "open" : "close" });
      i++;
    } else if (c === "=") {
      out.push({ t: "eq" });
      i++;
    } else if (c === "|") {
      out.push({ t: "pipe" });
      i++;
    } else if (c === '"' || c === "'") {
      const end = body.indexOf(c, i + 1);
      if (end < 0) return undefined;
      out.push({ t: "string", value: body.slice(i + 1, end) });
      i = end + 1;
    } else {
      // a path or literal: up to whitespace, a paren, `=` or `|`
      // (`[...]` segments may hold any of those)
      let j = i;
      while (j < body.length) {
        const d = body[j] ?? "";
        if (d === "[") {
          const end = body.indexOf("]", j);
          if (end < 0) return undefined;
          j = end + 1;
          continue;
        }
        if (/[\s()=|]/.test(d)) break;
        j++;
      }
      out.push({ t: "word", value: body.slice(i, j) });
      i = j;
    }
  }
  return out;
}

/** The parts of a mustache: `helper a "b" key=c as |x y|`. */
function parseCall(body: string): Call | undefined {
  const lexemes = lexExpr(body);
  if (!lexemes || lexemes.length === 0) return undefined;
  let pos = 0;
  const peek = (n = 0) => lexemes[pos + n];

  const expr = (): HExpr | undefined => {
    const l = peek();
    if (!l) return undefined;
    if (l.t === "string") {
      pos++;
      return { kind: "literal", js: JSON.stringify(l.value) };
    }
    if (l.t === "open") {
      pos++;
      const inner = call(true);
      if (!inner || peek()?.t !== "close") return undefined;
      pos++;
      return { kind: "call", call: inner };
    }
    if (l.t !== "word") return undefined;
    pos++;
    return word(l.value);
  };

  const call = (sub: boolean): Call | undefined => {
    const head = expr();
    if (!head) return undefined;
    const params: HExpr[] = [];
    const hash: [string, HExpr][] = [];
    let blockParams: string[] = [];
    while (pos < lexemes.length) {
      const l = peek();
      if (!l || (sub && l.t === "close")) break;
      if (l.t === "word" && l.value === "as" && peek(1)?.t === "pipe") {
        pos += 2;
        const names: string[] = [];
        for (let n = peek(); n && n.t === "word"; n = peek()) {
          names.push(n.value);
          pos++;
        }
        if (peek()?.t !== "pipe") return undefined;
        pos++;
        blockParams = names;
        continue;
      }
      if (l.t === "word" && peek(1)?.t === "eq") {
        pos += 2;
        const value = expr();
        if (!value) return undefined;
        hash.push([l.value, value]);
        continue;
      }
      const param = expr();
      if (!param) return undefined;
      params.push(param);
    }
    return { head, params, hash, blockParams };
  };

  const result = call(false);
  return result && pos === lexemes.length ? result : undefined;
}

/** A word: a number, true/false/null/undefined, or a path. */
function word(w: string): HExpr {
  if (/^-?\d+(\.\d+)?$/.test(w)) return { kind: "literal", js: w };
  if (["true", "false", "null", "undefined"].includes(w))
    return { kind: "literal", js: w };
  let rest = w;
  const data = rest.startsWith("@");
  if (data) rest = rest.slice(1);
  let up = 0;
  while (rest.startsWith("../")) {
    up++;
    rest = rest.slice(3);
  }
  const parts: string[] = [];
  for (const m of rest.matchAll(/\[([^\]]*)\]|[^./[\]]+/g)) {
    parts.push(m[1] ?? m[0]);
  }
  // `this.a`, `./a` and `this` are the context itself
  if (parts[0] === "this" && !w.startsWith("[")) parts.shift();
  return { kind: "path", data, up, parts, original: w };
}

// ── 3. Scopes and translation to JavaScript ─────────────────────────────────

type Frame =
  | { kind: "root" }
  /** {{#each list}}: the context is the item */
  | {
      kind: "each";
      list: string;
      item: string;
      index: string;
      indexUsed: boolean;
      params: string[];
    }
  /** {{#with x}}: the context is x */
  | { kind: "with"; base: string; params: string[] };

const IDENT = /^[A-Za-z_$][\w$]*$/;
const access = (part: string) =>
  IDENT.test(part) ? `.${part}` : `[${JSON.stringify(part)}]`;

/** Names the template's mustaches use, so loop variables never hide one. */
function usedNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const m of source.matchAll(/\{\{[^}]*\}\}/g))
    // (not @index or @root: those aren't names in the data)
    for (const w of m[0].matchAll(/(?<![@\w$])[A-Za-z_$][\w$]*/g))
      names.add(w[0]);
  return names;
}

/** "users" → "user", "categories" → "category", "data" → "dataItem". */
function singular(list: string): string {
  const last = /([A-Za-z_$][\w$]*)\W*$/.exec(list)?.[1] ?? "item";
  if (/ies$/.test(last) && last.length > 3) return `${last.slice(0, -3)}y`;
  if (/[^s]s$/.test(last)) return last.slice(0, -1);
  return `${last}Item`;
}

type Seq = { flows: Flow[]; end: Tag | undefined };

class HbsParser {
  readonly tokens: EjsToken[] = [];
  private pos = 0;
  private readonly frames: Frame[] = [{ kind: "root" }];
  private readonly taken: Set<string>;

  constructor(
    private readonly items: readonly Item[],
    private readonly locate: Locator,
    used: Set<string>,
  ) {
    this.taken = new Set(used);
    for (const item of items) {
      if (item.type !== "tag" || item.kind !== "open") continue;
      const call = parseCall(item.body);
      const list = call?.params[0];
      if (
        call?.head.kind === "path" &&
        call.head.original === "each" &&
        list?.kind === "path"
      )
        this.lists.add(list.original);
    }
  }

  /** Paths the template loops over (`{{#each items}}`): they may be lists. */
  private readonly lists = new Set<string>();

  /**
   * Handlebars' truth for a block's value. The empty-list rule (`truthy`)
   * only for values the template loops over: on anything else it would read
   * `.length` and give an object a field it doesn't have.
   */
  private test(e: HExpr, js: string): string {
    return e.kind === "path" && this.lists.has(e.original) ? truthy(js) : js;
  }

  /** Items up to one of the `stops` (an else or a close tag), as flows. */
  sequence(stops: readonly string[]): Result<Seq, Issue> {
    const flows: Flow[] = [];
    while (this.pos < this.items.length) {
      const item = this.items[this.pos];
      if (!item) break;
      if (item.type === "text") {
        this.pos++;
        if (item.value)
          flows.push(
            this.chunk({
              kind: "text",
              value: item.value,
              loc: this.locate(item.start, item.start + item.value.length),
            }),
          );
        continue;
      }
      if (item.kind === "close" || item.kind === "else") {
        if (stops.length === 0)
          return err(
            this.issue(
              item,
              "UNBALANCED_HTML",
              `\`{{${item.kind === "else" ? "else" : `/${item.body}`}}}\` has no block to ${item.kind === "else" ? "belong to" : "close"}.`,
            ),
          );
        return ok({ flows, end: item });
      }
      this.pos++;
      switch (item.kind) {
        case "comment":
          break;
        case "mustache": {
          const code = this.mustache(item);
          if (!code.ok) return code;
          flows.push(
            this.chunk({
              kind: "output",
              code: code.value,
              escaped: !item.raw,
              codeStart: item.bodyStart,
              loc: this.locate(item.start, item.end),
            }),
          );
          break;
        }
        case "partial": {
          const code = this.partial(item);
          if (!code.ok) return code;
          flows.push(
            this.chunk({
              kind: "output",
              code: code.value,
              escaped: false,
              codeStart: item.bodyStart,
              loc: this.locate(item.start, item.end),
            }),
          );
          break;
        }
        case "open": {
          const block = this.block(item);
          if (!block.ok) return block;
          flows.push(...block.value);
          break;
        }
        default:
          // close/else are handled above
          break;
      }
    }
    if (stops.length > 0)
      return err({
        code: "UNBALANCED_HTML",
        message: `\`{{#${stops[stops.length - 1] ?? ""}}}\` is never closed.`,
      });
    return ok({ flows, end: undefined });
  }

  private chunk(token: EjsToken): Flow {
    this.tokens.push(token);
    return { kind: "chunk", token: this.tokens.length - 1 };
  }

  private issue(item: Tag, code: Issue["code"], message: string): Issue {
    return { code, message, loc: this.locate(item.start, item.end) };
  }

  /** `{{name}}`, `{{helper a b}}` → JavaScript. */
  private mustache(item: Tag): Result<string, Issue> {
    const call = parseCall(item.body);
    if (!call)
      return err(
        this.issue(item, "JS_SYNTAX_ERROR", `Can't read \`{{${item.body}}}\`.`),
      );
    if (call.params.length === 0 && call.hash.length === 0)
      return this.expr(call.head, item);
    return this.helperCall(call, item);
  }

  private helperCall(call: Call, item: Tag): Result<string, Issue> {
    const head = call.head;
    if (
      head.kind !== "path" ||
      head.data ||
      head.up > 0 ||
      head.parts.length !== 1
    )
      return err(
        this.issue(
          item,
          "UNSUPPORTED_EJS_POSITION",
          `Only a helper name can be called: \`{{${item.body}}}\`.`,
        ),
      );
    const name = head.parts[0] ?? "";
    const args: string[] = [];
    for (const p of call.params) {
      const js = this.expr(p, item);
      if (!js.ok) return js;
      args.push(js.value);
    }
    if (name === "lookup" && args.length === 2)
      return ok(`${args[0] ?? ""}[${args[1] ?? ""}]`);
    if (name === "log") return ok(`""`);
    if (call.hash.length > 0) {
      const hash = this.hash(call.hash, item);
      if (!hash.ok) return hash;
      args.push(`{ hash: ${hash.value} }`);
    }
    // A helper the app registered: the component gets it as a prop, like
    // EJS helpers from app.locals.
    return ok(
      `${IDENT.test(name) ? name : `props[${JSON.stringify(name)}]`}(${args.join(", ")})`,
    );
  }

  private hash(
    pairs: readonly [string, HExpr][],
    item: Tag,
  ): Result<string, Issue> {
    const out: string[] = [];
    for (const [key, value] of pairs) {
      const js = this.expr(value, item);
      if (!js.ok) return js;
      out.push(`${IDENT.test(key) ? key : JSON.stringify(key)}: ${js.value}`);
    }
    return ok(`{ ${out.join(", ")} }`);
  }

  /** One expression, resolved against the current context. */
  private expr(e: HExpr, item: Tag): Result<string, Issue> {
    switch (e.kind) {
      case "literal":
        return ok(e.js);
      case "call":
        return this.helperCall(e.call, item);
      case "path":
        return this.path(e, item);
      default: {
        const never: never = e;
        return never;
      }
    }
  }

  private path(
    e: Extract<HExpr, { kind: "path" }>,
    item: Tag,
  ): Result<string, Issue> {
    const unsupported = (why: string) =>
      err(
        this.issue(
          item,
          "UNSUPPORTED_EJS_POSITION",
          `\`${e.original}\`: ${why}`,
        ),
      );
    if (e.data) {
      const [first, ...rest] = e.parts;
      if (first === "root") {
        const [top, ...more] = rest;
        return top === undefined
          ? ok("props")
          : ok(top + more.map(access).join(""));
      }
      const loop = this.nearestEach(e.up);
      if (!loop) return unsupported("only works inside {{#each}}.");
      if (first === "index" || first === "first" || first === "last") {
        loop.indexUsed = true;
        if (first === "index") return ok(loop.index);
        if (first === "first") return ok(`${loop.index} === 0`);
        return ok(`${loop.index} === ${loop.list}.length - 1`);
      }
      return unsupported(
        "this data variable can't be converted yet (each over an object's keys is planned).",
      );
    }

    // A block param (`as |user|`) wins over the context
    const [head, ...rest] = e.parts;
    if (e.up === 0 && head !== undefined) {
      for (let i = this.frames.length - 1; i >= 0; i--) {
        const f = this.frames[i];
        if (f?.kind === "each" && f.params.length > 0) {
          if (f.params[0] === head)
            return ok(f.item + rest.map(access).join(""));
          if (f.params[1] === head) {
            f.indexUsed = true;
            return ok(f.index + rest.map(access).join(""));
          }
        }
      }
    }
    const base = this.contextBase(e.up);
    if (base === null) return unsupported("goes above the template's data.");
    if (e.parts.length === 0) return ok(base ?? "props");
    return ok(
      base === undefined
        ? (IDENT.test(e.parts[0] ?? "")
            ? (e.parts[0] ?? "")
            : `props[${JSON.stringify(e.parts[0])}]`) +
            e.parts.slice(1).map(access).join("")
        : base + e.parts.map(access).join(""),
    );
  }

  /**
   * The JavaScript for the context `up` levels out: undefined for the
   * template's own data (bare names), null above it.
   */
  private contextBase(up: number): string | undefined | null {
    const f = this.frames[this.frames.length - 1 - up];
    if (!f) return null;
    switch (f.kind) {
      case "root":
        return undefined;
      case "each":
        return f.item;
      case "with":
        return f.base;
      default: {
        const never: never = f;
        return never;
      }
    }
  }

  private nearestEach(
    up: number,
  ): Extract<Frame, { kind: "each" }> | undefined {
    const loops = this.frames.filter(
      (f): f is Extract<Frame, { kind: "each" }> => f.kind === "each",
    );
    return loops[loops.length - 1 - up];
  }

  /** `{{> name}}`, `{{> name ctx}}`, `{{> name key=value}}` → an include call. */
  private partial(item: Tag): Result<string, Issue> {
    const call = parseCall(item.body);
    const head = call?.head;
    if (!call || (head?.kind !== "path" && head?.kind !== "literal"))
      return err(
        this.issue(
          item,
          "UNSUPPORTED_EJS_POSITION",
          `A partial with a computed name can't be converted: \`{{> ${item.body}}}\`.`,
        ),
      );
    const name =
      head.kind === "literal"
        ? (JSON.parse(head.js) as unknown)
        : head.original;
    if (typeof name !== "string")
      return err(
        this.issue(
          item,
          "UNSUPPORTED_EJS_POSITION",
          `Can't read the partial's name: \`{{> ${item.body}}}\`.`,
        ),
      );
    const spreads: string[] = [];
    // The partial's context: the one given, else the current one (inside
    // {{#each}}, the item)
    if (call.params[0]) {
      const ctx = this.expr(call.params[0], item);
      if (!ctx.ok) return ctx;
      spreads.push(`...${ctx.value}`);
    } else {
      const base = this.contextBase(0);
      if (base) spreads.push(`...${base}`);
    }
    for (const [key, value] of call.hash) {
      const js = this.expr(value, item);
      if (!js.ok) return js;
      spreads.push(
        `${IDENT.test(key) ? key : JSON.stringify(key)}: ${js.value}`,
      );
    }
    return ok(
      `include(${JSON.stringify(name)}${spreads.length > 0 ? `, { ${spreads.join(", ")} }` : ""})`,
    );
  }

  /** `{{#if}}`, `{{#unless}}`, `{{#each}}`, `{{#with}}` and `{{^x}}`. */
  private block(open: Tag): Result<Flow[], Issue> {
    const call = parseCall(open.body);
    const head = call?.head;
    if (!call || head?.kind !== "path" || head.parts.length !== 1)
      return err(
        this.issue(
          open,
          "UNSUPPORTED_BLOCK",
          `Can't read \`{{#${open.body}}}\`.`,
        ),
      );
    const name = open.inverted ? "^" : (head.parts[0] ?? "");
    const loc = this.locate(open.start, open.end);
    const condition = (index: number): Result<string, Issue> => {
      const arg = call.params[index];
      if (!arg)
        return err(
          this.issue(
            open,
            "UNSUPPORTED_BLOCK",
            `\`{{#${open.body}}}\` needs a value.`,
          ),
        );
      return this.expr(arg, open);
    };

    switch (name) {
      case "^": {
        // {{^items}}…{{/items}}: shown when items is empty
        const test = this.expr(head, open);
        if (!test.ok) return test;
        return this.ifBlock(
          `!(${this.test(head, test.value)})`,
          head.original,
          loc,
        );
      }
      case "if":
      case "unless": {
        const test = condition(0);
        if (!test.ok) return test;
        const t = this.test(call.params[0] ?? head, test.value);
        return this.ifBlock(name === "if" ? t : `!(${t})`, name, loc);
      }
      case "with": {
        const base = condition(0);
        if (!base.ok) return base;
        this.frames.push({
          kind: "with",
          base: base.value,
          params: call.blockParams,
        });
        const then = this.sequence(["with"]);
        this.frames.pop();
        if (!then.ok) return then;
        const rest = this.afterElse(then.value.end, "with");
        if (!rest.ok) return rest;
        return ok([
          {
            kind: "if",
            test: this.test(call.params[0] ?? head, base.value),
            then: then.value.flows,
            ...(rest.value ? { else: rest.value } : {}),
            loc,
          },
        ]);
      }
      case "each": {
        const list = condition(0);
        if (!list.ok) return list;
        const [itemName, indexName] = call.blockParams;
        const item = itemName ?? this.fresh(singular(list.value));
        const index = indexName ?? this.fresh("index");
        const frame: Extract<Frame, { kind: "each" }> = {
          kind: "each",
          list: list.value,
          item,
          index,
          indexUsed: indexName !== undefined,
          params: call.blockParams,
        };
        this.frames.push(frame);
        const body = this.sequence(["each"]);
        this.frames.pop();
        if (!body.ok) return body;
        const loop: Flow = {
          kind: "loop",
          list: list.value,
          item,
          ...(frame.indexUsed ? { index } : {}),
          body: body.value.flows,
          loc,
        };
        const rest = this.afterElse(body.value.end, "each");
        if (!rest.ok) return rest;
        // {{else}} in each: shown for an empty list
        return ok(
          rest.value
            ? [
                {
                  kind: "if",
                  test: truthy(list.value),
                  then: [loop],
                  else: rest.value,
                  loc,
                },
              ]
            : [loop],
        );
      }
      default:
        return err(
          this.issue(
            open,
            "UNSUPPORTED_BLOCK",
            `The block helper \`{{#${name}}}\` can't be converted yet: only if, unless, each and with. Write it as a component by hand, or hand it to an AI (--handoff / --ai).`,
          ),
        );
    }
  }

  /** if / unless / {{^x}}: then-branch, optional else (or else-if chain). */
  private ifBlock(
    test: string,
    closer: string,
    loc: Loc,
  ): Result<Flow[], Issue> {
    const then = this.sequence([closer]);
    if (!then.ok) return then;
    const rest = this.afterElse(then.value.end, closer);
    if (!rest.ok) return rest;
    return ok([
      {
        kind: "if",
        test,
        then: then.value.flows,
        ...(rest.value ? { else: rest.value } : {}),
        loc,
      },
    ]);
  }

  /**
   * After a branch: `{{/name}}` ends the block (no else); `{{else}}` reads
   * the else branch up to `{{/name}}`; `{{else if x}}` chains another if.
   */
  private afterElse(
    end: Tag | undefined,
    name: string,
  ): Result<Flow[] | undefined, Issue> {
    if (!end)
      return err({
        code: "UNBALANCED_HTML",
        message: `\`{{#${name}}}\` is never closed.`,
      });
    this.pos++;
    if (end.kind === "close") {
      if (end.body !== name)
        return err(
          this.issue(
            end,
            "UNBALANCED_HTML",
            `\`{{/${end.body}}}\` closes \`{{#${name}}}\`.`,
          ),
        );
      return ok(undefined);
    }
    if (end.body === "") {
      const rest = this.sequence([name]);
      if (!rest.ok) return rest;
      const close = rest.value.end;
      if (close?.kind !== "close")
        return err(
          this.issue(
            end,
            "UNBALANCED_HTML",
            "A second `{{else}}` in one block.",
          ),
        );
      this.pos++;
      return ok(rest.value.flows);
    }
    // {{else if x}} / {{else unless x}}: a nested block that shares our {{/name}}
    const chained = parseCall(end.body);
    const helper =
      chained?.head.kind === "path" ? chained.head.parts[0] : undefined;
    if (
      !chained ||
      (helper !== "if" && helper !== "unless") ||
      !chained.params[0]
    )
      return err(
        this.issue(
          end,
          "UNSUPPORTED_BLOCK",
          `\`{{else ${end.body}}}\` can't be converted: only \`{{else if …}}\` and \`{{else unless …}}\`.`,
        ),
      );
    const test = this.expr(chained.params[0], end);
    if (!test.ok) return test;
    const t = this.test(chained.params[0], test.value);
    return this.ifBlock(
      helper === "if" ? t : `!(${t})`,
      name,
      this.locate(end.start, end.end),
    );
  }

  private fresh(name: string): string {
    let candidate = name;
    for (let i = 2; this.taken.has(candidate); i++) candidate = `${name}${i}`;
    this.taken.add(candidate);
    return candidate;
  }
}

/**
 * Handlebars' idea of true: an empty list is false (`{{#if items}}` with []
 * shows the else branch), everything else as in JavaScript.
 */
function truthy(js: string): string {
  if (/^(true|false|null|undefined|-?\d+(\.\d+)?|"[^"]*")$/.test(js)) return js;
  const simple = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(js);
  const v = simple ? js : `(${js})`;
  return `(Array.isArray(${v}) ? ${v}.length > 0 : ${v})`;
}
