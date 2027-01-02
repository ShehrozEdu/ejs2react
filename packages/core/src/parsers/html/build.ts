// HTML across chunks: turns the Flow skeleton + tokens into IR nodes.
//
// HTML in EJS is split into pieces: `<ul>` can sit in one text chunk and
// `</ul>` in another, and `class="btn <%= size %>"` is text, output, text.
// So the tokenizer below is a small state machine whose state survives from
// one chunk to the next. Each control-flow branch gets its own element stack:
// an element must open and close inside the same branch (UNBALANCED_HTML).

import { parseExpressionAt, type AnyNode } from "acorn";
import { decodeHTMLAttribute } from "entities";
import { allOf, asTest, templateLiteral } from "../../ir/expressions";
import type { Attr, AttrPart, Loc, Node } from "../../ir/types";
import type { NodeOf } from "../../ir/walk";
import type { Issue } from "../../issue";
import { err, ok, type Result } from "../../result";
import type { Flow } from "../ejs/blocks";
import type { EjsToken } from "../ejs/tokenize";
import { parseIncludeCall } from "../include";
import type { Locator } from "../locate";
import { mergeShapes } from "./shapes";

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
/** Content is text until the matching end tag (no child elements). */
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
/** Elements whose end tag may be left out. */
const OPTIONAL_END = new Set([
  "li",
  "p",
  "dt",
  "dd",
  "option",
  "optgroup",
  "tr",
  "td",
  "th",
  "thead",
  "tbody",
  "tfoot",
  "colgroup",
  "html",
  "head",
  "body",
  "rp",
  "rt",
]);
/** Opening the key closes these elements if they're on top of the stack. */
const AUTO_CLOSE: Record<string, readonly string[]> = {
  // a link can't be in a link: `<a class="nav"><a href="/cart">`
  a: ["a"],
  li: ["li"],
  dt: ["dt", "dd"],
  dd: ["dt", "dd"],
  option: ["option"],
  optgroup: ["option", "optgroup"],
  tr: ["td", "th", "tr"],
  td: ["td", "th"],
  th: ["td", "th"],
  thead: ["tbody", "tfoot", "tr", "td", "th"],
  tbody: ["thead", "tfoot", "tr", "td", "th"],
  tfoot: ["thead", "tbody", "tr", "td", "th"],
};
/** Block elements that close an open `<p>`. */
const CLOSES_P = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

/** Their closing tag does nothing either when none of them is open. */
const DOCUMENT_ENDS: ReadonlySet<string> = new Set(["body", "html"]);
const IGNORED_ENDS: ReadonlySet<string> = new Set([
  "a",
  "b",
  "button",
  "em",
  "form",
  "i",
  "label",
  "li",
  "small",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
]);

/**
 * Block elements browsers treat alike when one is closed too often (ignored)
 * or not at all (closed with the element around it). Others have rules of
 * their own (`</p>` alone makes a paragraph, a `<b>` goes on in the next
 * element): those stay an error.
 */
const PLAIN_BLOCKS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "details",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "header",
  "main",
  "nav",
  "ol",
  "section",
  "ul",
]);

/** Like those, when what closes is one of them: these don't go on after it. */
const CLOSED_WITH: ReadonlySet<string> = new Set([
  ...PLAIN_BLOCKS,
  "button",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "label",
  "span",
]);
const FORM: ReadonlySet<string> = new Set(["form"]);
const PARAGRAPH: ReadonlySet<string> = new Set(["p"]);
/** A `</form>` in one of these doesn't see the form around it. */
const FORM_ENDS_AT: ReadonlySet<string> = new Set([
  "caption",
  "foreignObject",
  "table",
  "td",
  "template",
  "th",
]);

type State =
  | "data"
  | "tagName"
  | "endTagName"
  | "afterEndTagName"
  | "beforeAttrName"
  | "attrName"
  | "afterAttrName"
  | "beforeAttrValue"
  | "attrValueDouble"
  | "attrValueSingle"
  | "attrValueUnquoted"
  | "selfClosing"
  | "comment"
  | "bogus"
  | "rawText";

type Element = NodeOf<"element">;
type OutputToken = Extract<EjsToken, { kind: "output" }>;
type IfFlow = Extract<Flow, { kind: "if" }>;
type LoopFlow = Extract<Flow, { kind: "loop" }>;
/** Stands for output number n in an attribute's name while it's read. */
const nameMark = (n: number): string => `\uE000${n}\uE001`;
const NAME_MARK = /\uE000(\d+)\uE001/;
/** The names React takes as they are; `class` and others it renames. */
const PLAIN_NAME = /^(data|aria)-/i;
const isLetter = (c: string | undefined): boolean =>
  c !== undefined && /[A-Za-z]/.test(c);
const isSpace = (c: string): boolean => /\s/.test(c);

/** Told about each mistake that was read as a browser reads it. */
type Repair = (issue: Issue) => void;

/** Inside an if, a loop, or a partial: what's outside may explain a mistake. */
type Inside = {
  /** Told about mistakes that are one whatever is outside. */
  report: Repair;
  /** The elements open around it; undefined: not known (a partial). */
  outside: ReadonlySet<string> | undefined;
};

export function buildTree(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  locate: Locator,
  repair?: Repair,
  /** A partial: only told about mistakes that can't be the page's affair. */
  report: Repair = () => undefined,
): Result<Node[], Issue> {
  const named = namedTag(tokens);
  if (named) {
    // one tree per name, and an if where they differ
    const [first, second] = named.names.map((name, i) =>
      buildTree(
        flows,
        tokens.map((t, at) =>
          named.at.has(at)
            ? {
                kind: "text",
                value: `${named.at.get(at) ?? ""}${name}`,
                loc: t.loc,
              }
            : named.at.has(at + 1) && t.kind === "text"
              ? { ...t, value: t.value.replace(/<\/?$/, "") }
              : t,
        ),
        locate,
        i === 0 ? repair : repair && (() => undefined), // said once
        i === 0 ? report : undefined,
      ),
    );
    if (!first || !second || !first.ok) return first ?? ok([]);
    if (!second.ok) return second;
    return ok(
      mergeShapes(
        `${named.code} === ${JSON.stringify(named.names[0])}`,
        first.value,
        second.value,
        true,
      ),
    );
  }
  if (!repair)
    return buildSequence(flows, tokens, locate, false, true, {
      inside: { report, outside: undefined },
    });
  const read = (answers: Answers): Attempt => {
    const repairs: Issue[] = [];
    const tree = buildSequence(flows, tokens, locate, false, true, {
      repair: (issue) => repairs.push(issue),
      answers,
    });
    return { tree, repairs };
  };
  const result = inShapes(flows, tokens, locate, read);
  const said = new Set<string>();
  for (const issue of result.repairs) {
    const text = `${issue.message} ${issue.loc?.start ?? ""}`;
    if (!said.has(text)) repair(issue);
    said.add(text);
  }
  return result.tree;
}

/**
 * `const tag = url ? 'a' : 'div'` and `<<%= tag %> …>…</<%= tag %>>`: the
 * variable, its two names and the tokens that print it in a tag, each with
 * the `<` or `</` before it.
 */
function namedTag(
  tokens: readonly EjsToken[],
):
  | { code: string; names: [string, string]; at: Map<number, string> }
  | undefined {
  for (const [i, t] of tokens.entries()) {
    const before = tokens[i - 1];
    if (t.kind !== "output" || before?.kind !== "text") continue;
    if (!before.value.endsWith("<")) continue;
    const code = t.code.trim();
    const [a, b, ...rest] = ternaryTexts(written(t, tokens)) ?? [];
    if (a === undefined || b === undefined || rest.length > 0) return undefined;
    if (!/^[A-Za-z_$][\w$]*$/.test(code)) return undefined;
    if (![a, b].every((name) => /^[a-z][a-z0-9]*$/.test(name)))
      return undefined;
    const at = new Map<number, string>();
    for (const [j, other] of tokens.entries()) {
      const left = tokens[j - 1];
      const [open] = (left?.kind === "text" && /<\/?$/.exec(left.value)) || [];
      if (
        other.kind === "output" &&
        other.code.trim() === code &&
        open !== undefined
      )
        at.set(j, open);
    }
    return { code, names: [a, b], at };
  }
  return undefined;
}

/** An `if` read as if we knew which way it goes (see shapes.ts). */
type Answers = ReadonlyMap<Flow, boolean>;
type Attempt = { tree: Result<Node[], Issue>; repairs: Issue[] };
/** The most shapes a page is read in: five ifs, or an else-if chain of 32. */
const MAX_SHAPES = 32;

/**
 * The page's own ifs that open an element for others to close, or close one.
 * Of an if with an answer, the ones in that branch: `else if` is an if there.
 */
function openIfs(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  locate: Locator,
  answers: Answers,
): { flow: IfFlow; issue: Issue }[] {
  return flows.flatMap((flow) => {
    if (flow.kind !== "if") return [];
    const answer = answers.get(flow);
    if (answer !== undefined)
      return openIfs(
        answer ? flow.then : (flow.else ?? []),
        tokens,
        locate,
        answers,
      );
    for (const branch of [flow.then, flow.else ?? []]) {
      const alone = buildSequence(branch, tokens, locate, false, false);
      if (!alone.ok && alone.error.code === "UNBALANCED_HTML")
        return [{ flow, issue: alone.error }];
    }
    return [];
  });
}

/** Read it; if that fails, for each way the ifs in it can go. */
function inShapes(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  locate: Locator,
  read: (answers: Answers) => Attempt,
): Attempt {
  const once = read(new Map());
  if (once.tree.ok || once.tree.error.code !== "UNBALANCED_HTML") return once;
  const shapes = { left: MAX_SHAPES };
  const both = bothShapes(
    (answers) => openIfs(flows, tokens, locate, answers)[0],
    new Map(),
    read,
    shapes,
  );
  // another mistake, in a shape that's fine itself: that one says more
  return both && (both.tree.ok || both.tree.error.code !== "UNBALANCED_HTML")
    ? both
    : once;
}

/** Read the page for each way these ifs can go, and put the trees together. */
function bothShapes(
  next: (answers: Answers) => { flow: IfFlow; issue: Issue } | undefined,
  answers: Answers,
  read: (answers: Answers) => Attempt,
  shapes: { left: number },
): Attempt | undefined {
  const open = next(answers);
  if (!open) return shapes.left-- > 0 ? read(answers) : undefined;
  const { flow, issue } = open;
  const yes = bothShapes(next, new Map(answers).set(flow, true), read, shapes);
  if (!yes?.tree.ok) return yes;
  const no = bothShapes(next, new Map(answers).set(flow, false), read, shapes);
  if (!no?.tree.ok) return no;
  return {
    tree: ok(mergeShapes(flow.test, yes.tree.value, no.tree.value)),
    repairs: [
      {
        code: "REPAIRED_HTML",
        message: `An element opens or closes in \`if (${flow.test})\` and not outside it. The page has two shapes, and the React page has both. Check whether a closing tag is missing here.`,
        loc: issue.loc ?? flow.loc,
      },
      ...yes.repairs,
      ...no.repairs,
    ],
  };
}

function buildSequence(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  locate: Locator,
  inSvg: boolean,
  isRoot: boolean,
  how: {
    /** Only for the top level: elsewhere the end tag may belong outside. */
    repair?: Repair;
    inside?: Inside;
    answers?: Answers;
  } = {},
): Result<Node[], Issue> {
  const { repair, inside, answers } = how;
  const b = new SequenceBuilder(tokens, locate, inSvg, repair, inside);
  const fed = feed(b, flows, tokens, answers);
  return fed.ok ? b.finish(isRoot) : fed;
}

/** Give the builder these pieces, in order. */
function feed(
  b: SequenceBuilder,
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  answers?: Answers,
): Result<undefined, Issue> {
  for (const f of flows) {
    switch (f.kind) {
      case "chunk": {
        const t = tokens[f.token];
        if (t?.kind === "text") b.text(t.value, t.loc.start);
        else if (t?.kind === "output") b.output(t);
        break;
      }
      case "if": {
        // `<input <% if (on) { %>checked<% } %>>` or `class="<% if… %>"`
        if (startsWithSpace([f], tokens)) b.endTagName();
        if (b.inTag()) {
          b.conditionalAttrs(f);
          break;
        }
        if (b.inAttrValue()) {
          b.conditionalValue(f);
          break;
        }
        if (!b.beforeBlock(f.loc)) break;
        const answer = answers?.get(f);
        if (answer !== undefined) {
          const branch = answer ? f.then : (f.else ?? []);
          const fed = feed(b, branch, tokens, answers);
          if (!fed.ok) return fed;
          break;
        }
        const then = b.block(f.then);
        if (!then.ok) return then;
        const node: Node = {
          kind: "if",
          test: f.test,
          then: then.value,
          loc: f.loc,
        };
        if (f.else) {
          const alt = b.block(f.else);
          if (!alt.ok) return alt;
          node.else = alt.value;
        }
        b.append(node);
        break;
      }
      case "loop": {
        if (b.isBetweenAttrs()) {
          b.loopAttrs(f);
          break;
        }
        if (!b.beforeBlock(f.loc)) break;
        const body = b.block(f.body);
        if (!body.ok) return body;
        const node: Node = {
          kind: "loop",
          list: f.list,
          item: f.item,
          body: body.value,
          loc: f.loc,
        };
        if (f.index !== undefined) node.index = f.index;
        if (f.iterates) node.iterates = true;
        b.append(node);
        break;
      }
      case "code":
        if (b.beforeBlock(f.loc))
          b.append({ kind: "code", code: f.code, loc: f.loc });
        break;
      default: {
        const never: never = f;
        return never;
      }
    }
    if (b.error) return err(b.error);
  }
  return ok(undefined);
}

class SequenceBuilder {
  error: Issue | undefined;

  private readonly root: Node[] = [];
  private readonly stack: Element[] = [];
  private state: State = "data";

  private text_ = ""; // pending text in data / raw-text state
  private textStart = 0;
  private name = ""; // tag name or attribute name being read
  private tagStart = 0;
  private attrs: Attr[] = [];
  private attrName = "";
  private attrStart = 0;
  private attrParts: AttrPart[] | null = null; // null = no `=` (boolean attr)
  private attrText = "";
  /** Output in the name of the attribute being read. */
  private nameParts: string[] = [];
  /** Attributes with output in their name → `[name]: value`. */
  private readonly entries = new Map<Attr, string>();
  private rawTag = "";
  /** An if just wrote attributes: what follows must not continue the last one. */
  private afterIf = false;

  /** Open when </body> came: closed at the end, and reported already. */
  private readonly ended = new Set<Node>();
  /** `body` and `html`, once their end tags came. */
  private readonly closed = new Set<string>();

  constructor(
    private readonly tokens: readonly EjsToken[],
    private readonly locate: Locator,
    private readonly svgBase: boolean,
    private readonly repair?: Repair,
    private readonly inside?: Inside,
  ) {}

  inSvg(): boolean {
    return this.svgBase || this.stack.some((e) => e.tag === "svg");
  }

  /** Between the attributes of an open tag, where a whole attribute can go. */
  inTag(): boolean {
    return this.state === "beforeAttrName" || this.state === "afterAttrName";
  }

  /**
   * `<dd<% if (late) { %> class="late"<% } %>>`: the tag name is complete when
   * everything that can follow it starts with a space (or is empty). The
   * caller checks that.
   */
  endTagName(): void {
    if (this.state === "tagName") this.state = "beforeAttrName";
  }

  inAttrValue(): boolean {
    return (
      this.state === "beforeAttrValue" ||
      this.state === "attrValueDouble" ||
      this.state === "attrValueSingle" ||
      this.state === "attrValueUnquoted"
    );
  }

  /**
   * An if/else between the attributes of a tag. Each branch is read like the
   * tag itself, so it can hold attributes with output in them and more ifs;
   * its attributes get the branch's condition.
   */
  conditionalAttrs(f: IfFlow): void {
    const branches = [
      [f.then, f.test],
      [f.else ?? [], `!(${f.test})`],
    ] as const;
    const attrs: Attr[] = [];
    let open = false;
    for (const [flows, test] of branches) {
      const inner = new SequenceBuilder(this.tokens, this.locate, this.inSvg());
      inner.state = "beforeAttrName";
      const fed = feed(inner, flows, this.tokens);
      if (!fed.ok) {
        this.error ??= fed.error;
        return;
      }
      const read = inner.attributesOnly();
      if (!read) {
        this.unsupportedIf(f.loc);
        return;
      }
      open ||= read.open;
      for (const a of read.attrs)
        attrs.push({
          ...a,
          when: allOf(a.when === undefined ? [test] : [test, a.when]),
        });
    }
    this.addConditionalAttrs(attrs, f.loc.start);
    this.afterIf = open;
  }

  isBetweenAttrs(): boolean {
    return this.state === "beforeAttrName" || this.state === "afterAttrName";
  }

  /**
   * A loop between the attributes of a tag, that writes data-… attributes:
   * `<% keys.forEach(k => { %> data-<%= k.id %>="<%= k.name %>" <% }) %>`.
   */
  loopAttrs(f: LoopFlow): void {
    const inner = new SequenceBuilder(this.tokens, this.locate, this.inSvg());
    inner.state = "beforeAttrName";
    const fed = feed(inner, f.body, this.tokens);
    if (!fed.ok) {
      this.error ??= fed.error;
      return;
    }
    const read = inner.attributesOnly();
    const entries = read?.attrs.map((a) =>
      a.when === undefined ? inner.entryOf(a) : undefined,
    );
    if (!read || read.open || !entries?.length || entries.includes(undefined)) {
      this.fail(
        "UNSUPPORTED_EJS_POSITION",
        'A loop inside an HTML tag can only write whole data-… or aria-… attributes, like `data-<%= key %>="<%= value %>"`. Other loops there can\'t become JSX yet.',
        f.loc,
      );
      return;
    }
    const list = f.iterates ? `Array.from(${f.list})` : `(${f.list})`;
    const item = f.index === undefined ? f.item : `${f.item}, ${f.index}`;
    const each = `map((${item}) => ({ ${entries.join(", ")} }))`;
    if (this.state === "afterAttrName") this.endAttr(f.loc.start);
    this.state = "beforeAttrName";
    this.attrs.push({
      name: read.attrs.map((a) => a.name).join(" "),
      value: null,
      // HTML keeps the first of two with one name, an object the last
      spread: `Object.assign({}, ...${list}.${each}.reverse())`,
      loc: f.loc,
    });
  }

  /** An attribute as `name: value` in an object, if React renames nothing. */
  private entryOf(a: Attr): string | undefined {
    const known = this.entries.get(a);
    if (known !== undefined) return known;
    return PLAIN_NAME.test(a.name) && a.spread === undefined
      ? `${JSON.stringify(a.name)}: ${templateLiteral(a.value ?? [])}`
      : undefined;
  }

  /** What a branch inside a tag held, if that was only whole attributes. */
  private attributesOnly(): { attrs: Attr[]; open: boolean } | undefined {
    // `checked` or `id=a` at the very end: the text after the if could go on
    const open =
      this.afterIf ||
      this.state === "attrName" ||
      this.state === "attrValueUnquoted";
    if (open && !this.afterIf) this.endAttr(this.attrStart);
    else if (this.state === "afterAttrName") this.endAttr(this.attrStart);
    else if (this.state !== "beforeAttrName") return undefined;
    // a `>` in the branch ended the tag
    if (this.root.length > 0 || this.stack.length > 0) return undefined;
    if (this.attrs.some((a) => /["'<=]/.test(a.name))) return undefined;
    return { attrs: this.attrs, open };
  }

  /** An if/else inside an attribute value becomes a ternary. */
  conditionalValue(f: IfFlow): void {
    const ends =
      this.state === "attrValueDouble"
        ? /"/
        : this.state === "attrValueSingle"
          ? /'/
          : /["'\s>]/;
    const code = this.valueOf(f, ends);
    if (code === undefined) {
      this.unsupportedIf(f.loc);
      return;
    }
    if (this.state === "beforeAttrValue") this.state = "attrValueUnquoted";
    this.pushPart({ kind: "expr", code, escaped: true });
  }

  /**
   * if (a) X else if (b) Y  →  a ? "X" : b ? "Y" : ""
   * Undefined when a branch holds anything but text, output and ifs, or text
   * that ends the attribute.
   */
  private valueOf(f: IfFlow, ends: RegExp): string | undefined {
    const branch = (flows: readonly Flow[]): string | undefined => {
      const parts: AttrPart[] = [];
      for (const x of flows) {
        if (x.kind === "if") {
          const code = this.valueOf(x, ends);
          if (code === undefined) return undefined;
          parts.push({ kind: "expr", code, escaped: true });
          continue;
        }
        const t = x.kind === "chunk" ? this.tokens[x.token] : undefined;
        if (t?.kind === "text" && !ends.test(t.value))
          parts.push({
            kind: "text",
            // between class names, a line break is as good as a space
            value:
              this.attrName.toLowerCase() === "class"
                ? t.value.replace(/\s+/g, " ")
                : t.value,
          });
        else if (t?.kind === "output" && !includeNode(t))
          parts.push({
            kind: "expr",
            code: t.code.trim(),
            escaped: t.escaped,
          });
        else return undefined;
      }
      const [only] = parts;
      if (parts.every((p) => p.kind === "text"))
        return JSON.stringify(
          decodeHTMLAttribute(parts.map((p) => p.value).join("")),
        );
      if (
        parts.length === 1 &&
        flows[0]?.kind === "if" &&
        only?.kind === "expr"
      )
        return only.code;
      return templateLiteral(parts);
    };
    const yes = branch(f.then);
    const no = branch(f.else ?? []);
    return yes === undefined || no === undefined
      ? undefined
      : `${asTest(f.test)} ? ${yes} : ${no}`;
  }

  private unsupportedIf(loc: Loc): void {
    this.fail(
      "UNSUPPORTED_EJS_POSITION",
      'An if inside an HTML tag can only hold whole attributes, like `<% if (on) { %>title="<%= x %>"<% } %>`, or text inside one attribute value. Loops, tags and parts of attributes there can\'t become JSX yet.',
      loc,
    );
  }

  private addConditionalAttrs(attrs: readonly Attr[], at: number): void {
    if (this.state === "afterAttrName") this.endAttr(at);
    this.attrs.push(...attrs);
    this.state = "beforeAttrName";
  }

  // ── input ────────────────────────────────────────────────────────────────

  text(value: string, base: number): void {
    if (this.afterIf && value !== "") {
      this.afterIf = false;
      if (!/^[\s/>]/.test(value)) {
        this.unsupportedIf(this.locate(base, base + 1));
        return;
      }
    }
    for (let i = 0; i < value.length && !this.error; i++) {
      const c = value.charAt(i);
      const at = base + i;
      switch (this.state) {
        case "data":
          if (c === "<") {
            const next = value[i + 1];
            if (value.startsWith("<!--", i)) {
              this.flushText(at);
              this.state = "comment";
              i += 3;
              continue;
            }
            if (next === "!" || next === "?") {
              this.flushText(at); // <!DOCTYPE …>: dropped, React adds its own
              this.state = "bogus";
              continue;
            }
            if (next === "/" && isLetter(value[i + 2])) {
              this.flushText(at);
              this.startTag(at, "endTagName");
              i += 1;
              continue;
            }
            if (value.startsWith("</>", i)) {
              i += 2; // a browser drops it
              break;
            }
            if (isLetter(next)) {
              this.flushText(at);
              this.startTag(at, "tagName");
              continue;
            }
          }
          this.addText(c, at);
          break;
        case "tagName":
          if (isSpace(c)) this.state = "beforeAttrName";
          else if (c === "/") this.state = "selfClosing";
          else if (c === ">") this.openTag(at + 1, false);
          else this.name += c;
          break;
        case "endTagName":
          if (c === ">") this.closeTag(at + 1);
          else if (isSpace(c)) this.state = "afterEndTagName";
          else this.name += c;
          break;
        case "afterEndTagName":
          if (c === ">") this.closeTag(at + 1);
          break;
        case "beforeAttrName":
          if (isSpace(c)) break;
          if (c === "/") this.state = "selfClosing";
          else if (c === ">") this.openTag(at + 1, false);
          else this.startAttr(c, at);
          break;
        case "attrName":
          if (isSpace(c)) this.state = "afterAttrName";
          else if (c === "=") this.startValue();
          else if (c === ">") {
            this.endAttr(at);
            this.openTag(at + 1, false);
          } else if (c === "/") {
            this.endAttr(at);
            this.state = "selfClosing";
          } else this.attrName += c;
          break;
        case "afterAttrName":
          if (isSpace(c)) break;
          if (c === "=") this.startValue();
          else {
            this.endAttr(at);
            if (c === ">") this.openTag(at + 1, false);
            else if (c === "/") this.state = "selfClosing";
            else this.startAttr(c, at);
          }
          break;
        case "beforeAttrValue":
          if (isSpace(c)) break;
          if (c === '"') this.state = "attrValueDouble";
          else if (c === "'") this.state = "attrValueSingle";
          else if (c === ">") {
            this.endAttr(at);
            this.openTag(at + 1, false);
          } else {
            this.attrText += c;
            this.state = "attrValueUnquoted";
          }
          break;
        case "attrValueDouble":
        case "attrValueSingle":
          if (c === (this.state === "attrValueDouble" ? '"' : "'")) {
            this.endAttr(at + 1);
            this.state = "beforeAttrName";
          } else this.attrText += c;
          break;
        case "attrValueUnquoted":
          if (isSpace(c)) {
            this.endAttr(at);
            this.state = "beforeAttrName";
          } else if (c === ">") {
            this.endAttr(at);
            this.openTag(at + 1, false);
          } else this.attrText += c;
          break;
        case "selfClosing":
          if (c === ">") this.openTag(at + 1, true);
          else {
            this.state = "beforeAttrName";
            i -= 1; // look at this character again
          }
          break;
        case "comment":
          if (value.startsWith("-->", i)) {
            this.state = "data"; // HTML comments are dropped (JSX can't render them)
            i += 2;
          }
          break;
        case "bogus":
          if (c === ">") this.state = "data";
          break;
        case "rawText": {
          const close = `</${this.rawTag}`;
          const after = value[i + close.length];
          if (
            value.slice(i, i + close.length).toLowerCase() === close &&
            (after === undefined ||
              after === ">" ||
              after === "/" ||
              isSpace(after))
          ) {
            this.flushText(at);
            this.startTag(at, "afterEndTagName");
            this.name = this.rawTag;
            i += close.length - 1;
          } else this.addText(c, at);
          break;
        }
        default: {
          const never: never = this.state;
          return never;
        }
      }
    }
  }

  output(t: OutputToken): void {
    if (ternaryTexts(t)?.every((x) => /^(\s|$)/.test(x))) this.endTagName();
    if (this.afterIf) {
      this.unsupportedIf(t.loc);
      return;
    }
    const expr: AttrPart = {
      kind: "expr",
      code: t.code.trim(),
      escaped: t.escaped,
    };
    switch (this.state) {
      case "data":
        if (this.text_.endsWith("<")) {
          this.fail(
            "UNSUPPORTED_EJS_POSITION",
            "A tag name written by EJS (like `<<%= tag %>>`) can't become JSX yet.",
            t.loc,
          );
          return;
        }
        this.flushText(t.loc.start);
        this.append(
          includeNode(t) ?? {
            kind: "expr",
            code: t.code.trim(),
            escaped: t.escaped,
            loc: t.loc,
          },
        );
        return;
      case "rawText":
        // <title>, <script>, <textarea> hold text only: a partial can't be a
        // component there
        if (includeNode(t)) {
          this.fail(
            "UNSUPPORTED_EJS_POSITION",
            `A partial inside <${this.rawTag}> can't be converted: <${this.rawTag}> only holds text. Print a value there instead.`,
            t.loc,
          );
          return;
        }
        this.flushText(t.loc.start);
        this.append({
          kind: "expr",
          code: t.code.trim(),
          escaped: t.escaped,
          loc: t.loc,
        });
        return;
      case "beforeAttrValue":
      case "attrValueUnquoted":
        this.state = "attrValueUnquoted";
        this.pushPart({ ...expr, unquoted: true });
        return;
      case "attrValueDouble":
      case "attrValueSingle":
        this.pushPart(expr);
        return;
      case "comment":
      case "bogus":
        return; // inside an HTML comment: dropped with the comment
      case "beforeAttrName":
      case "afterAttrName": {
        // `<option <%= sel ? "selected" : "" %>>`
        const attrs = ternaryAttrs(written(t, this.tokens));
        if (attrs) {
          this.addConditionalAttrs(attrs, t.loc.start);
          return;
        }
        this.fail(
          "UNSUPPORTED_EJS_POSITION",
          'EJS output between attributes must be a ternary of fixed attributes, like <%= on ? "checked" : "" %>. Other attributes written by EJS can\'t become JSX yet.',
          t.loc,
        );
        return;
      }
      case "attrName":
        // `data-<%= key %>="…"`
        if (PLAIN_NAME.test(this.attrName)) {
          this.attrName += nameMark(this.nameParts.length);
          this.nameParts.push(expr.code);
          return;
        }
        this.fail(
          "UNSUPPORTED_EJS_POSITION",
          "An attribute's name can only come from EJS after data- or aria-, like `data-<%= key %>=\"x\"`. Others can't become JSX yet.",
          t.loc,
        );
        return;
      case "tagName":
      case "endTagName":
      case "afterEndTagName":
      case "selfClosing":
        this.fail(
          "UNSUPPORTED_EJS_POSITION",
          'EJS output inside a tag must be inside an attribute value, like class="<%= x %>". Tag names and whole attributes from EJS can\'t become JSX yet.',
          t.loc,
        );
        return;
      default: {
        const never: never = this.state;
        return never;
      }
    }
  }

  /** The nodes of a branch or a loop body, read on their own. */
  block(flows: readonly Flow[]): Result<Node[], Issue> {
    if (this.state !== "rawText") {
      const report = this.repair ?? this.inside?.report;
      const svg = this.inSvg();
      if (!report)
        return buildSequence(flows, this.tokens, this.locate, svg, false);
      const around = this.inside ? this.inside.outside : new Set<string>();
      const outside =
        around && new Set([...around, ...this.stack.map((e) => e.tag)]);
      const { tree, repairs } = inShapes(
        flows,
        this.tokens,
        this.locate,
        (answers) => {
          const repairs: Issue[] = [];
          const inside = {
            report: (issue: Issue) => repairs.push(issue),
            outside,
          };
          const tree = buildSequence(
            flows,
            this.tokens,
            this.locate,
            svg,
            false,
            { inside, answers },
          );
          return { tree, repairs };
        },
      );
      if (tree.ok) repairs.forEach(report);
      return tree;
    }
    // inside <script>: text, and it can't close the element
    const inner = new SequenceBuilder(this.tokens, this.locate, false);
    inner.state = "rawText";
    inner.rawTag = this.rawTag;
    const fed = feed(inner, flows, this.tokens);
    if (!fed.ok) return fed;
    if (inner.leftText())
      return err({
        code: "UNBALANCED_HTML",
        message: `</${this.rawTag}> is inside an if/loop block, but <${this.rawTag}> opens outside it.`,
        loc: this.locate(inner.tagStart, inner.tagStart),
      });
    inner.flushText(inner.textStart + inner.text_.length);
    return ok(inner.root);
  }

  /** Whether a `</script>` ended the text this builder started in. */
  private leftText(): boolean {
    return this.state !== "rawText";
  }

  /** Called before an if / loop / code block. Blocks must sit between tags. */
  beforeBlock(loc: Loc): boolean {
    if (this.state === "data" || this.state === "rawText") {
      this.flushText(loc.start);
      return true;
    }
    this.fail(
      "UNSUPPORTED_EJS_POSITION",
      "A loop or a scriptlet inside an HTML tag can't be converted yet. Use an attribute value instead.",
      loc,
    );
    return false;
  }

  append(node: Node): void {
    const parent = this.stack.at(-1);
    (parent ? parent.children : this.root).push(node);
  }

  finish(isRoot: boolean): Result<Node[], Issue> {
    if (this.error) return err(this.error);
    if (
      this.state !== "data" &&
      this.state !== "comment" &&
      this.state !== "bogus"
    ) {
      if (this.state === "rawText") {
        const open = this.stack.at(-1);
        return err({
          code: "UNBALANCED_HTML",
          message: `<${this.rawTag}> is not closed in the same block.`,
          ...(open ? { loc: open.loc } : {}),
        });
      }
      return err({
        code: isRoot ? "UNBALANCED_HTML" : "UNSUPPORTED_EJS_POSITION",
        message: isRoot
          ? "The template ends inside an HTML tag."
          : "A block ends inside an HTML tag.",
        loc: this.locate(this.tagStart, this.tagStart),
      });
    }
    this.flushText(this.textStart + this.text_.length);
    while (this.stack.length > 0) {
      const top = this.stack.pop();
      if (top && !OPTIONAL_END.has(top.tag) && !this.ended.has(top)) {
        if (
          this.repaired(
            top.tag,
            `<${top.tag}> is never closed: browsers close it at the end of the page.`,
            top.loc,
          )
        )
          continue;
        return err({
          code: "UNBALANCED_HTML",
          message: isRoot
            ? `<${top.tag}> (line ${top.loc.line}) is never closed.`
            : `<${top.tag}> (line ${top.loc.line}) opens inside an if/loop block but closes outside it. JSX needs each element to open and close in the same block.`,
          loc: top.loc,
        });
      }
    }
    return ok(this.root);
  }

  // ── tags ─────────────────────────────────────────────────────────────────

  private startTag(at: number, state: State): void {
    this.state = state;
    this.name = "";
    this.tagStart = at;
    this.attrs = [];
  }

  private tagName(raw: string): string {
    return this.inSvg() || raw === "foreignObject" ? raw : raw.toLowerCase();
  }

  private openTag(end: number, selfClosing: boolean): void {
    const tag = this.tagName(this.name);
    const lower = tag.toLowerCase();
    const loc = this.locate(this.tagStart, end);

    // `<a href="/">Home<a></li>`: the slash is missing
    const report = this.repair ?? this.inside?.report;
    if (
      report &&
      lower === "a" &&
      this.attrs.length === 0 &&
      this.stack.at(-1)?.tag === "a"
    ) {
      report({
        code: "REPAIRED_HTML",
        message:
          "`<a>` where `</a>` was most likely meant: the React page ends the link here. A browser makes empty links of it, so the old page may show a little extra space there.",
        loc,
      });
      this.stack.pop();
      this.state = "data";
      return;
    }

    // Implied end tags: `<li>a<li>b` closes the first <li>.
    const closes = AUTO_CLOSE[lower] ?? [];
    for (
      let top = this.stack.at(-1);
      top && closes.includes(top.tag);
      top = this.stack.at(-1)
    ) {
      this.stack.pop();
    }
    if (CLOSES_P.has(lower) && this.stack.at(-1)?.tag === "p") this.stack.pop();

    const el: Element = {
      kind: "element",
      tag,
      attrs: this.attrs,
      children: [],
      loc,
    };
    this.append(el);
    this.attrs = [];
    this.state = "data";

    // In HTML, `<div/>` is just `<div>`; only void and SVG elements self-close.
    if (VOID.has(lower) || (selfClosing && this.inSvg())) return;
    this.stack.push(el);
    if (RAW_TEXT.has(lower)) {
      this.state = "rawText";
      this.rawTag = lower;
    }
  }

  private closeTag(end: number): void {
    const tag = this.tagName(this.name);
    const loc = this.locate(this.tagStart, end);
    this.state = "data";
    if (VOID.has(tag.toLowerCase())) return; // `</br>` and friends: ignored

    let i = this.stack.length - 1;
    while (i >= 0 && this.stack[i]?.tag !== tag) i--;
    // </body> came already, with elements in it still open
    if (tag === "html" && this.ended.size > 0) return;
    if (i < 0) {
      if (
        tag === "p" &&
        this.repaired(
          tag,
          "</p> closes nothing: the <p> ended before it, at an element that can't be in one. Browsers make an empty paragraph here, and so does the React page.",
          loc,
          PARAGRAPH,
        )
      ) {
        this.append({ kind: "element", tag, attrs: [], children: [], loc });
        return;
      }
      if (
        this.repaired(
          tag,
          `</${tag}> closes nothing: there is one too many, or an opening <${tag}> is missing. Browsers ignore it, and so does the React page.`,
          loc,
          IGNORED_ENDS,
        )
      )
        return;
      // the footer partial wrote it already
      if (
        this.closed.has(tag) &&
        this.repaired(
          tag,
          `</${tag}> comes a second time: the page (or a partial in it) closed <${tag}> before. Browsers ignore it, and so does the React page.`,
          loc,
          DOCUMENT_ENDS,
        )
      )
        return;
      this.fail(
        "UNBALANCED_HTML",
        `</${tag}> has no matching <${tag}> in the same block. JSX needs each element to open and close in the same if/loop block (or the same file).`,
        loc,
      );
      return;
    }
    const stillOpen = this.stack
      .slice(i + 1)
      .filter((e) => !OPTIONAL_END.has(e.tag));
    const [first] = stillOpen;
    // `<form><div></form></div>`: </form> says that the form ends, but what's
    // open stays open, and in the form
    const form = this.stack[i];
    if (
      first &&
      form &&
      tag === "form" &&
      !this.stack.slice(i + 1).some((e) => FORM_ENDS_AT.has(e.tag)) &&
      this.repaired(
        tag,
        `</form> comes before the </${first.tag}> of the <${first.tag}> on line ${first.loc.line}, which opened in the form. In a browser the <${first.tag}> stays in the form, and so it does on the React page.`,
        loc,
        FORM,
      )
    ) {
      while (OPTIONAL_END.has(this.stack.at(-1)?.tag ?? "")) this.stack.pop();
      this.stack.splice(i, 1);
      return;
    }
    // `<div> </body> <script>`: the div stays open until the page's very end,
    // so what comes after </body> goes in it
    if (
      first &&
      tag === "body" &&
      stillOpen.every(
        (e) =>
          PLAIN_BLOCKS.has(e.tag) &&
          this.repaired(
            e.tag,
            `<${e.tag}> is never closed: browsers close it at the end of the page, and so does the React page.`,
            e.loc,
          ),
      )
    ) {
      for (const e of this.stack) this.ended.add(e);
      return;
    }
    if (
      first &&
      PLAIN_BLOCKS.has(tag) &&
      stillOpen.every((e) => CLOSED_WITH.has(e.tag)) &&
      this.repaired(
        first.tag,
        `<${first.tag}> is never closed: browsers close it at the </${tag}> on line ${loc.line}, and so does the React page.`,
        first.loc,
        CLOSED_WITH,
      )
    ) {
      this.stack.length = i;
      return;
    }
    if (first) {
      this.fail(
        "UNBALANCED_HTML",
        `</${tag}> closes <${tag}>, but <${first.tag}> (line ${first.loc.line}) is still open.${this.typo(tag)}`,
        loc,
      );
      return;
    }
    this.stack.length = i;
    if (DOCUMENT_ENDS.has(tag)) this.closed.add(tag);
  }

  /** `<a href="/">Home<a></li>`: the slash is missing. */
  private typo(closing: string): string {
    const last = this.stack.at(-1);
    return last &&
      last.tag !== closing &&
      last.attrs.length === 0 &&
      this.stack
        .at(-2)
        ?.children.some(
          (n) => n.kind === "element" && n !== last && n.tag === last.tag,
        )
      ? ` Line ${last.loc.line} has \`<${last.tag}>\` where \`</${last.tag}>\` was most likely meant. Fix that one character and convert again.`
      : "";
  }

  /** Whether this mistake is one browsers have a simple rule for. */
  private repaired(
    tag: string,
    message: string,
    loc: Loc,
    also?: ReadonlySet<string>,
  ): boolean {
    // in an if: only an end tag that no element around it can be closed by
    const { outside } = this.inside ?? {};
    const isNobodys =
      outside !== undefined &&
      !outside.has(tag) &&
      (also === IGNORED_ENDS || also === PARAGRAPH);
    const repair = this.repair ?? (isNobodys ? this.inside?.report : undefined);
    if (!repair || !(PLAIN_BLOCKS.has(tag) || also?.has(tag))) return false;
    repair({ code: "REPAIRED_HTML", message, loc });
    return true;
  }

  // ── attributes ───────────────────────────────────────────────────────────

  private startAttr(first: string, at: number): void {
    this.attrName = first;
    this.attrStart = at;
    this.attrParts = null;
    this.attrText = "";
    this.state = "attrName";
  }

  private startValue(): void {
    this.attrParts = [];
    this.state = "beforeAttrValue";
  }

  private pushPart(part: AttrPart): void {
    this.attrParts ??= [];
    if (this.attrText !== "") {
      this.attrParts.push({ kind: "text", value: this.attrText });
      this.attrText = "";
    }
    this.attrParts.push(part);
  }

  private endAttr(end: number): void {
    if (this.attrParts !== null && this.attrText !== "") {
      this.attrParts.push({ kind: "text", value: this.attrText });
    }
    const loc = this.locate(this.attrStart, end);
    if (this.nameParts.length === 0)
      this.attrs.push({ name: this.attrName, value: this.attrParts, loc });
    else {
      const name = this.attrName.split(NAME_MARK).map((x, i): AttrPart =>
        i % 2 === 0
          ? { kind: "text", value: x }
          : {
              kind: "expr",
              code: this.nameParts[Number(x)] ?? "",
              escaped: true,
            },
      );
      const [key, value] = [name, this.attrParts ?? []].map(templateLiteral);
      const entry = `[${key ?? ""}]: ${value ?? ""}`;
      const attr: Attr = {
        name: this.attrName.replace(new RegExp(NAME_MARK, "g"), "…"),
        value: null,
        spread: `{ ${entry} }`,
        loc,
      };
      this.entries.set(attr, entry);
      this.attrs.push(attr);
      this.nameParts = [];
    }
    this.attrText = "";
    this.attrParts = null;
  }

  // ── text ─────────────────────────────────────────────────────────────────

  private addText(c: string, at: number): void {
    if (this.text_ === "") this.textStart = at;
    this.text_ += c;
  }

  private flushText(end: number): void {
    if (this.text_ === "") return;
    this.append({
      kind: "text",
      value: this.text_,
      loc: this.locate(this.textStart, end),
    });
    this.text_ = "";
  }

  private fail(code: Issue["code"], message: string, loc: Loc): void {
    this.error ??= { code, message, loc };
  }
}

/** Whether everything these pieces can print first is a space, or nothing. */
function startsWithSpace(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
): boolean {
  const [first] = flows;
  if (!first) return true;
  if (first.kind === "if")
    return (
      startsWithSpace(first.then, tokens) &&
      startsWithSpace(first.else ?? [], tokens)
    );
  const t = first.kind === "chunk" ? tokens[first.token] : undefined;
  return t?.kind === "text" && /^(\s|$)/.test(t.value);
}

/**
 * `<% let checked = on ? "checked" : "" %> <input <%= checked %>>`: the tag as
 * if it said what the variable is. Only when it's set once.
 */
function written(t: OutputToken, tokens: readonly EjsToken[]): OutputToken {
  const name = t.code.trim();
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return t;
  const set = new RegExp(
    `(?<![\\w$.])${name.replaceAll("$", "\\$")}\\s*=(?!=)`,
  );
  const code = tokens.flatMap((x) =>
    x.kind === "scriptlet" && set.test(x.code) ? [x.code] : [],
  );
  const [only] = code;
  if (only === undefined || code.length > 1) return t;
  const value = new RegExp(
    `(?:^|[;{}\\n])\\s*(?:let|const|var)\\s+${name.replaceAll("$", "\\$")}\\s*=\\s*([^;]+?)\\s*(?:;|$)`,
  ).exec(only);
  return value?.[1] === undefined ? t : { ...t, code: value[1] };
}

/**
 * `<%= c ? "checked" : "" %>` between attributes → [checked when c].
 * Both branches must be text with attributes in it (or ""). The values may come
 * from the data: `<%- url ? `href="${url}"` : "" %>`.
 */
function ternaryAttrs(t: OutputToken): Attr[] | undefined {
  const code = t.code.trim();
  let ast;
  try {
    ast = parseExpressionAt(code, 0, { ecmaVersion: "latest" });
  } catch {
    return undefined;
  }
  // <%= "readonly" %>
  if (ast.end === code.length && ast.type === "Literal")
    return typeof ast.value === "string" && !/[&<>"']/.test(ast.value)
      ? staticAttrs(ast.value)?.map((a) => ({ ...a, loc: t.loc }))
      : undefined;
  if (ast.end !== code.length || ast.type !== "ConditionalExpression")
    return undefined;
  const test = code.slice(ast.test.start, ast.test.end);
  const out: Attr[] = [];
  const branches = [
    [ast.consequent, test],
    [ast.alternate, `!(${test})`],
  ] as const;
  for (const [branch, when] of branches) {
    const parts = textParts(branch, code);
    if (!parts) return undefined;
    const quoted = t.escaped ? escapedQuotes(parts) : undefined;
    if (quoted) {
      out.push({ ...quoted, when, loc: t.loc });
      continue;
    }
    // <%= escapes its output: a quote in it would reach the page as &#34;
    if (
      t.escaped &&
      parts.some((p) => p.kind === "expr" || /[&<>"']/.test(p.value))
    )
      return undefined;
    const attrs = fixedAttrs(parts);
    if (!attrs) return undefined;
    for (const a of attrs) out.push({ ...a, when, loc: t.loc });
  }
  return out;
}

/**
 * `<%= x ? 'data-a="' + x + '"' : '' %>`: escaped, so the tag has
 * `data-a=&#34;csv&#34;`. That's a value without quotes around it, and with
 * two quotes in it.
 */
function escapedQuotes(
  parts: readonly AttrPart[],
): Omit<Attr, "loc"> | undefined {
  const [before, value, after] = parts.filter(
    (p) => p.kind === "expr" || p.value !== "",
  );
  if (
    before?.kind !== "text" ||
    value?.kind !== "expr" ||
    after?.kind !== "text"
  )
    return undefined;
  const [, name, quote] =
    /^\s*([a-z][\w:-]*)=(["'])$/i.exec(before.value) ?? [];
  if (name === undefined || quote === undefined || after.value.trim() !== quote)
    return undefined;
  return {
    name,
    value: [
      { kind: "text", value: quote },
      { ...value, unquoted: true },
      { kind: "text", value: quote },
    ],
  };
}

/** `c ? " selected" : ""` → the two texts it can print. */
function ternaryTexts(t: OutputToken): string[] | undefined {
  try {
    const e = parseExpressionAt(t.code.trim(), 0, { ecmaVersion: "latest" });
    if (e.type !== "ConditionalExpression") return undefined;
    const texts = [e.consequent, e.alternate].flatMap((b) =>
      b.type === "Literal" && typeof b.value === "string" ? [b.value] : [],
    );
    return texts.length === 2 ? texts : undefined;
  } catch {
    return undefined;
  }
}

/** One attribute with an optional double-, single- or unquoted value. */
const STATIC_ATTR =
  /^\s*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/;

/** A string, a template literal or texts put together: text and values. */
function textParts(n: AnyNode, code: string): AttrPart[] | undefined {
  // 'href="' + url + '"'
  if (n.type === "BinaryExpression" && n.operator === "+") {
    const left = textParts(n.left, code);
    if (!left) return undefined; // it could be a sum
    return [
      ...left,
      ...(textParts(n.right, code) ?? [
        {
          kind: "expr" as const,
          code: code.slice(n.right.start, n.right.end),
          escaped: false,
        },
      ]),
    ];
  }
  if (n.type === "Literal" && typeof n.value === "string")
    return [{ kind: "text", value: n.value }];
  if (n.type !== "TemplateLiteral") return undefined;
  return n.quasis.flatMap((q, i): AttrPart[] => {
    const e = n.expressions[i];
    return [
      { kind: "text", value: q.value.cooked ?? "" },
      ...(e
        ? [
            {
              kind: "expr" as const,
              code: code.slice(e.start, e.end),
              escaped: false,
            },
          ]
        : []),
    ];
  });
}

/** `href="${url}" checked` → attributes; undefined when a name isn't fixed. */
function fixedAttrs(
  parts: readonly AttrPart[],
): Omit<Attr, "loc">[] | undefined {
  // a value stands in the text as one character no page uses
  const HOLE = "\uE000";
  const values = parts.filter((p) => p.kind === "expr");
  const text = parts.map((p) => (p.kind === "text" ? p.value : HOLE)).join("");
  const attrs = staticAttrs(text);
  if (values.length === 0) return attrs;
  let next = 0;
  return attrs?.some((a) => a.name.includes(HOLE))
    ? undefined
    : attrs?.map((a) => ({
        ...a,
        value:
          a.value?.flatMap((p): AttrPart[] =>
            p.kind === "expr"
              ? [p]
              : p.value.split(HOLE).flatMap((value, i): AttrPart[] => {
                  const hole = i > 0 ? values[next++] : undefined;
                  return [
                    ...(hole ? [hole] : []),
                    ...(value === "" ? [] : [{ kind: "text" as const, value }]),
                  ];
                }),
          ) ?? null,
      }));
}

/** `checked title="x"` → attributes without EJS in them, or undefined. */
function staticAttrs(text: string): Omit<Attr, "loc">[] | undefined {
  const out: Omit<Attr, "loc">[] = [];
  let rest = text;
  while (rest.trim() !== "") {
    const m = STATIC_ATTR.exec(rest);
    if (!m) return undefined;
    const [all, name = "", dq, sq, bare] = m;
    const value = dq ?? sq ?? bare;
    out.push({
      name,
      value: value === undefined ? null : [{ kind: "text", value }],
    });
    rest = rest.slice(all.length);
  }
  return out;
}

/** `<%- include("header", { title }) %>` → an include node. */
function includeNode(t: OutputToken): Node | undefined {
  const call = parseIncludeCall(t.code);
  if (!call) return undefined;
  const node: Node = { kind: "include", path: call.path, loc: t.loc };
  if (call.args !== undefined) node.args = call.args;
  return node;
}
