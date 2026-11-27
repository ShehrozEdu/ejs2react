// HTML across chunks: turns the Flow skeleton + tokens into IR nodes.
//
// HTML in EJS is split into pieces: `<ul>` can sit in one text chunk and
// `</ul>` in another, and `class="btn <%= size %>"` is text, output, text.
// So the tokenizer below is a small state machine whose state survives from
// one chunk to the next. Each control-flow branch gets its own element stack:
// an element must open and close inside the same branch (UNBALANCED_HTML).

import { parseExpressionAt } from "acorn";
import type { Attr, AttrPart, Loc, Node } from "../../ir/types";
import type { NodeOf } from "../../ir/walk";
import type { Issue } from "../../issue";
import { err, ok, type Result } from "../../result";
import type { Flow } from "../ejs/blocks";
import type { EjsToken } from "../ejs/tokenize";
import type { Locator } from "../locate";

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
  "div",
  "dl",
  "fieldset",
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

const isLetter = (c: string | undefined): boolean =>
  c !== undefined && /[A-Za-z]/.test(c);
const isSpace = (c: string): boolean => /\s/.test(c);

export function buildTree(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  locate: Locator,
): Result<Node[], Issue> {
  return buildSequence(flows, tokens, locate, false, true);
}

function buildSequence(
  flows: readonly Flow[],
  tokens: readonly EjsToken[],
  locate: Locator,
  inSvg: boolean,
  isRoot: boolean,
): Result<Node[], Issue> {
  const b = new SequenceBuilder(locate, inSvg);
  for (const f of flows) {
    switch (f.kind) {
      case "chunk": {
        const t = tokens[f.token];
        if (t?.kind === "text") b.text(t.value, t.loc.start);
        else if (t?.kind === "output") b.output(t);
        break;
      }
      case "if": {
        const placed = b.beforeBlock(f.loc);
        if (!placed) break;
        const then = buildSequence(f.then, tokens, locate, b.inSvg(), false);
        if (!then.ok) return then;
        const node: Node = {
          kind: "if",
          test: f.test,
          then: then.value,
          loc: f.loc,
        };
        if (f.else) {
          const alt = buildSequence(f.else, tokens, locate, b.inSvg(), false);
          if (!alt.ok) return alt;
          node.else = alt.value;
        }
        b.append(node);
        break;
      }
      case "loop": {
        if (!b.beforeBlock(f.loc)) break;
        const body = buildSequence(f.body, tokens, locate, b.inSvg(), false);
        if (!body.ok) return body;
        const node: Node = {
          kind: "loop",
          list: f.list,
          item: f.item,
          body: body.value,
          loc: f.loc,
        };
        if (f.index !== undefined) node.index = f.index;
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
  return b.finish(isRoot);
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
  private rawTag = "";

  constructor(
    private readonly locate: Locator,
    private readonly svgBase: boolean,
  ) {}

  inSvg(): boolean {
    return this.svgBase || this.stack.some((e) => e.tag === "svg");
  }

  // ── input ────────────────────────────────────────────────────────────────

  text(value: string, base: number): void {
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
    const expr: AttrPart = {
      kind: "expr",
      code: t.code.trim(),
      escaped: t.escaped,
    };
    switch (this.state) {
      case "data":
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
        this.flushText(t.loc.start);
        this.append({
          kind: "expr",
          code: t.code.trim(),
          escaped: t.escaped,
          loc: t.loc,
        });
        return;
      case "beforeAttrValue":
        this.state = "attrValueUnquoted";
        this.pushPart(expr);
        return;
      case "attrValueDouble":
      case "attrValueSingle":
      case "attrValueUnquoted":
        this.pushPart(expr);
        return;
      case "comment":
      case "bogus":
        return; // inside an HTML comment: dropped with the comment
      case "tagName":
      case "endTagName":
      case "afterEndTagName":
      case "beforeAttrName":
      case "attrName":
      case "afterAttrName":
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

  /** Called before an if / loop / code block. Blocks must sit between tags. */
  beforeBlock(loc: Loc): boolean {
    if (this.state === "data") {
      this.flushText(loc.start);
      return true;
    }
    this.fail(
      "UNSUPPORTED_EJS_POSITION",
      this.state === "rawText"
        ? `A scriptlet inside <${this.rawTag}> can't be converted yet.`
        : "A scriptlet inside an HTML tag (for example `<option <% if (on) { %>selected<% } %>>`) can't be converted yet. Use an attribute value instead.",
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
      if (top && !OPTIONAL_END.has(top.tag)) {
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
    if (i < 0) {
      this.fail(
        "UNBALANCED_HTML",
        `</${tag}> has no matching <${tag}> in the same block. JSX needs each element to open and close in the same if/loop block (or the same file).`,
        loc,
      );
      return;
    }
    const stillOpen = this.stack
      .slice(i + 1)
      .find((e) => !OPTIONAL_END.has(e.tag));
    if (stillOpen) {
      this.fail(
        "UNBALANCED_HTML",
        `</${tag}> closes <${tag}>, but <${stillOpen.tag}> (line ${stillOpen.loc.line}) is still open.`,
        loc,
      );
      return;
    }
    this.stack.length = i;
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
    this.attrs.push({
      name: this.attrName,
      value: this.attrParts,
      loc: this.locate(this.attrStart, end),
    });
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

/** `<%- include("header", { title }) %>` → an include node. */
function includeNode(t: OutputToken): Node | undefined {
  const code = t.code.trim();
  if (!code.startsWith("include")) return undefined;
  try {
    const e = parseExpressionAt(code, 0, { ecmaVersion: "latest" });
    if (code.slice(e.end).trim() !== "") return undefined;
    if (
      e.type !== "CallExpression" ||
      e.callee.type !== "Identifier" ||
      e.callee.name !== "include"
    ) {
      return undefined;
    }
    const [path, args] = e.arguments;
    if (path?.type !== "Literal" || typeof path.value !== "string")
      return undefined;
    const node: Node = { kind: "include", path: path.value, loc: t.loc };
    if (args) node.args = code.slice(args.start, args.end);
    return node;
  } catch {
    return undefined; // not valid JS on its own: leave it as a normal output
  }
}
