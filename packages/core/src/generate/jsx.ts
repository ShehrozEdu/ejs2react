// IR → JSX source (a string printer, ADR-006). Prettier formats it afterwards,
// so this file only has to be *correct*, not pretty.

import { propName } from "./own-props";
import { parse, parseExpressionAt, type Expression } from "acorn";
import { decodeHTML } from "entities";
import { jsxEntities } from "./jsx-entities";
import { assertNever, type Node } from "../ir/types";
import type { NodeOf } from "../ir/walk";
import type { Issue } from "../issue";
import { fixedText } from "../html/browser-tree";
import { layoutOf, PRESERVE_WHITESPACE } from "../html/elements";
import { escapeTemplate, orEmpty } from "../ir/expressions";
import { printAttribute, sameNames } from "./attributes";
import { asExpression, changesAfterUse } from "./order";
import { initsOf, printed, type Inits } from "./printed";

export type Helper =
  "styleToObject" | "escapeHtml" | "inlineHandlers" | "imageHandlers";

/** Where an included partial lives as a component. */
export type IncludeTarget = {
  name: string;
  importPath: string;
  /** The names of its props, when known. */
  takes?: ReadonlySet<string>;
  /**
   * Whether the partial starts / ends with layout (a block element). An
   * inline partial (`<span>…</span>`) keeps the space after it; unknown
   * partials count as layout (they usually render whole lines).
   */
  edges?: Edges;
  /** The partial's source starts / ends with whitespace (a last line break). */
  spaces?: Edges;
  /** It may show nothing (a message that isn't always there). */
  mayBeEmpty?: boolean;
};

/** Does a template start / end with whitespace? For `IncludeTarget.spaces`. */
export function edgeSpaces(nodes: readonly Node[]): Edges {
  const blank = (n: Node | undefined, at: RegExp): boolean =>
    n?.kind === "text" && at.test(n.value);
  return { start: blank(nodes[0], /^\s/), end: blank(nodes.at(-1), /\s$/) };
}

/** Can it render to nothing you'd see? For `IncludeTarget.mayBeEmpty`. */
export function mayBeEmpty(
  nodes: readonly Node[],
  includes?: IncludeEdges,
): boolean {
  const empty = (list: readonly Node[]): boolean => mayBeEmpty(list, includes);
  return nodes.every((n) => {
    switch (n.kind) {
      case "element":
        return isUndrawn(n);
      case "text":
        return /^\s*$/.test(n.value);
      case "expr":
        return false;
      case "if":
        return empty(n.then) || empty(n.else ?? []);
      case "loop":
      case "code":
        return true;
      case "include":
        return includes?.(n.path)?.mayBeEmpty ?? false;
      default:
        return assertNever(n);
    }
  });
}

/** A template's own edges, for `IncludeTarget.edges`. */
export function layoutEdges(
  nodes: readonly Node[],
  /** The same for the partials in it. */
  includes?: IncludeEdges,
): Edges {
  return {
    start: edgeIsLayout(nodes, "start", includes),
    end: edgeIsLayout(nodes, "end", includes),
  };
}

/** The edges of an included partial, when known. */
export type IncludeEdges = (
  path: string,
) => Pick<IncludeTarget, "edges" | "spaces" | "mayBeEmpty"> | undefined;

type Ctx = { inSvg: boolean; preserve: boolean };
const ROOT: Ctx = { inSvg: false, preserve: false };

/**
 * Is the content just outside a list's start/end "layout" (where line-break
 * whitespace is invisible)? True at an element's edges. For an if branch it
 * depends on the if's own neighbors; between loop iterations it never is.
 */
type Edges = { start: boolean; end: boolean };
const ELEMENT_EDGES: Edges = { start: true, end: true };
const LOOP_EDGES: Edges = { start: false, end: false };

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

/** `JSON.stringify(x)` is undefined when x is; `.replace(…)` on it fails then. */
function mayGiveNothing(code: string): boolean {
  let call: Expression;
  try {
    call = parseExpressionAt(code, 0, { ecmaVersion: "latest" });
  } catch {
    return false;
  }
  return (
    call.type === "CallExpression" &&
    call.callee.type === "MemberExpression" &&
    call.callee.object.type === "Identifier" &&
    !/^(Object|Array|Template|Binary)Expression$|^(Template)?Literal$/.test(
      call.arguments[0]?.type ?? "",
    )
  );
}

/** Marks wrappers we add around raw HTML; the verifier unwraps them. */
export const RAW_WRAPPER_ATTR = "data-ejs2react-raw";

/**
 * Raw HTML output (`<%- x %>`, `{{{x}}}`), setup question 7 (ADR-042):
 * "trust" prints it as is, "sanitize" runs it through DOMPurify, "todo"
 * prints it as is with a TODO comment in the code.
 */
export type RawHtml = "trust" | "sanitize" | "todo";

export class JsxPrinter {
  readonly warnings: Issue[] = [];
  readonly helpers = new Set<Helper>();
  /** include path → component, in first-use order */
  readonly includes = new Map<string, IncludeTarget>();
  usesFragment = false;
  /** The code calls DOMPurify (rawHtml "sanitize"). */
  usesSanitizer = false;

  constructor(
    private readonly resolveInclude: (path: string) => IncludeTarget,
    private readonly rawHtml: RawHtml = "trust",
  ) {}

  /** Names for our own functions, where the template has one called that. */
  renamed: Partial<Record<Helper, string>> = {};

  /** Our own function `h`, which the component now needs: its name there. */
  private own(h: Helper): string {
    this.helpers.add(h);
    return this.renamed[h] ?? h;
  }

  /** Scriptlets that must run where they are in the page (order.ts). */
  private readonly inPlace = new Set<Node>();
  /** Does this node leave something in the JSX? */
  private readonly shows = (n: Node): boolean =>
    n.kind !== "code" || this.inPlace.has(n);

  /** What the template's own variables hold, for what they print. */
  private inits: Inits = new Map();

  private readonly includeEdges: IncludeEdges = (path) =>
    this.resolveInclude(path);

  /** The component body: statements to hoist, plus the JSX to return. */
  body(nodes: readonly Node[]): { statements: string[]; jsx: string } {
    // It may be a partial, and only the page knows what's next to it: every
    // space that could show stays. Those at its very edges are the page's
    // (`withPartialSpaces`).
    this.inits = initsOf(nodes);
    const inner = withoutEdgeSpaces(nodes);
    const cleaned = clean(inner, ROOT, LOOP_EDGES, this.includeEdges);
    const statements = this.hoisted(cleaned);
    return {
      statements,
      jsx: this.single(cleaned, ROOT, LOOP_EDGES) ?? "null",
    };
  }

  // ── lists of nodes ───────────────────────────────────────────────────────

  /** JSX children for a list of (already cleaned) nodes. */
  private children(nodes: readonly Node[], ctx: Ctx, edges: Edges): string {
    return nodes
      .map((n, i) => {
        const prev = nodes[i - 1];
        // (after a space, another one wouldn't show)
        const afterSpace = prev?.kind === "text" && /\s$/.test(prev.value);
        return this.child(n, ctx, {
          start:
            afterSpace ||
            touchesLayout(
              nodes.slice(0, i).reverse(),
              "end",
              edges.start,
              this.includeEdges,
            ),
          end: touchesLayout(
            nodes.slice(i + 1),
            "start",
            edges.end,
            this.includeEdges,
          ),
        });
      })
      .join("");
  }

  private child(n: Node, ctx: Ctx, edges: Edges): string {
    switch (n.kind) {
      case "element":
        return this.element(n, ctx, undefined, edges);
      case "text":
        return ctx.preserve
          ? `{${JSON.stringify(decodeHTML(n.value))}}`
          : escapeJsxText(jsxEntities(n.value));
      case "expr":
        return n.escaped
          ? `{${printed(n.code, this.inits)}}`
          : this.rawWrapper(n);
      case "if":
        return `{${this.ternary(n, ctx, edges)}}`;
      case "loop":
        return `{${this.loop(n, ctx)}}`;
      case "include":
        return this.include(n);
      case "code":
        // hoisted into the enclosing function (see `hoisted`)
        return this.inPlace.has(n) ? `{void (${asExpression(n.code)})}` : "";
      default:
        return assertNever(n);
    }
  }

  /**
   * One expression for a list of nodes: a lone element/ternary/map as-is,
   * anything else in a fragment. `undefined` when there's nothing to render.
   */
  private single(
    nodes: readonly Node[],
    ctx: Ctx,
    edges: Edges,
  ): string | undefined {
    const visible = nodes.filter(this.shows);
    const [only] = visible;
    if (only === undefined) return undefined;
    if (visible.length === 1) {
      if (only.kind === "element")
        return this.element(only, ctx, undefined, edges);
      if (only.kind === "if") return this.ternary(only, ctx, edges);
      if (only.kind === "loop") return this.loop(only, ctx);
      if (only.kind === "include") return this.include(only);
    }
    return `<>${this.children(visible, ctx, edges)}</>`;
  }

  /** Code nodes reachable through elements (not through if/loop) in `nodes`. */
  private hoisted(nodes: readonly Node[]): string[] {
    for (const n of changesAfterUse(nodes)) this.inPlace.add(n);
    return this.hoistedIn(nodes);
  }

  private hoistedIn(nodes: readonly Node[]): string[] {
    const out: string[] = [];
    for (const n of nodes) {
      if (n.kind === "code") {
        if (this.inPlace.has(n)) continue;
        out.push(typedLookup(n.code.trim().replace(/;?$/, ";")));
        if (!/^(const|let|var)\s/.test(n.code.trim())) {
          this.warnings.push({
            code: "KEPT_CODE",
            message: `Kept this scriptlet as plain JavaScript: \`${n.code.trim()}\`. Check that it still makes sense inside a component.`,
            loc: n.loc,
          });
        }
      } else if (n.kind === "element") {
        out.push(...this.hoistedIn(n.children));
      }
    }
    return out;
  }

  /** A branch or loop body as an expression, with hoisted code in an IIFE. */
  private branch(nodes: readonly Node[], ctx: Ctx, edges: Edges): string {
    const cleaned = clean(nodes, ctx, edges, this.includeEdges);
    const statements = this.hoisted(cleaned);
    const value = this.single(cleaned, ctx, edges) ?? "null";
    if (statements.length === 0) return value;
    return `(() => { ${statements.join("\n")}\nreturn ${value}; })()`;
  }

  // ── control flow ─────────────────────────────────────────────────────────

  /** `if` → `test ? then : else`. Never `&&`: `0 && …` would print "0". */
  private ternary(n: NodeOf<"if">, ctx: Ctx, edges: Edges): string {
    const then = this.branch(n.then, ctx, edges);
    const otherwise = n.else ? this.branch(n.else, ctx, edges) : "null";
    return `${paren(n.test)} ? ${then} : ${otherwise}`;
  }

  /** loop → `list.map((item, index) => …)` with a `key` on the root. */
  private loop(n: NodeOf<"loop">, ctx: Ctx): string {
    const index = n.index ?? freeName("index", n);
    const cleaned = clean(n.body, ctx, LOOP_EDGES, this.includeEdges);
    const statements = this.hoisted(cleaned);
    const visible = cleaned.filter(this.shows);
    const [only] = visible;

    let value: string;
    if (visible.length === 1 && only?.kind === "element") {
      value = this.element(only, ctx, `key={${index}}`);
    } else if (visible.length === 0) {
      value = "null";
    } else {
      this.usesFragment = true;
      value = `<Fragment key={${index}}>${this.children(visible, ctx, LOOP_EDGES)}</Fragment>`;
    }
    const params = `(${n.item}, ${index})`;
    const body =
      statements.length === 0
        ? `(${value})`
        : `{ ${statements.join("\n")}\nreturn (${value}); }`;
    return `${listOf(n)}.map(${params} => ${body})`;
  }

  // ── elements ─────────────────────────────────────────────────────────────

  private element(
    n: NodeOf<"element">,
    outer: Ctx,
    extraAttr?: string,
    /** What it touches: the spaces inside an inline element may show. */
    around: Edges = LOOP_EDGES,
  ): string {
    const tag = n.tag;
    const lower = tag.toLowerCase();
    const inSvg = outer.inSvg || lower === "svg";
    const ctx: Ctx = {
      inSvg,
      preserve:
        outer.preserve ||
        PRESERVE_WHITESPACE.has(lower) ||
        n.spacing?.pre === true,
    };

    const typeAttr = n.attrs.find((a) => a.name.toLowerCase() === "type");
    const [typePart] = typeAttr?.value ?? [];
    const inputType =
      typeAttr?.value?.length === 1 && typePart?.kind === "text"
        ? typePart.value.trim().toLowerCase()
        : undefined;
    const handlers: string[] = [];
    const attrs = sameNames(n.attrs)
      .map((a) =>
        printAttribute(a, {
          tag: lower,
          ...(inputType !== undefined ? { inputType } : {}),
          inSvg,
          inits: this.inits,
          warn: (issue) => this.warnings.push(issue),
          needHelper: (h) => this.own(h),
          inlineHandler: (name, code, unless) => {
            const one = `${JSON.stringify(name)}: ${code}`;
            handlers.push(
              unless === undefined ? one : `...(${unless} ? {} : { ${one} })`,
            );
          },
        }),
      )
      .filter((a) => a !== "");
    if (extraAttr) attrs.unshift(extraAttr);
    if (handlers.length > 0) {
      const inline = this.own("inlineHandlers");
      const failing =
        lower === "img" &&
        ["src", "onerror"].every((name) =>
          n.attrs.some((a) => a.name.toLowerCase() === name),
        );
      const set = failing ? this.own("imageHandlers") : inline;
      attrs.push(`ref={${set}({ ${handlers.join(", ")} })}`);
    }

    let children = n.children;

    // <script>/<style>: content is raw text; React needs it as innerHTML.
    if (lower === "script" || lower === "style") {
      if (children.length > 0)
        attrs.push(
          `dangerouslySetInnerHTML={{ __html: ${this.rawTextLiteral(children)} }}`,
        );
      children = [];
    }
    // <textarea>text</textarea> → defaultValue
    if (lower === "textarea") {
      if (children.length > 0)
        attrs.push(`defaultValue={${this.textLiteral(children)}}`);
      children = [];
    }
    // <title> must have a single string child in React.
    if (lower === "title" && children.length > 0) {
      const [first] = children;
      const lone = children.length === 1 ? first : undefined;
      if (lone?.kind === "expr" && lone.escaped) {
        return `<title${spaced(attrs)}>{${lone.code}}</title>`;
      }
      if (lone?.kind !== "text") {
        return `<title${spaced(attrs)}>{${this.textLiteral(children)}}</title>`;
      }
    }

    const edges =
      !inSvg && layoutOfElement(n) === "inline" ? around : ELEMENT_EDGES;
    const cleaned = clean(children, ctx, edges, this.includeEdges);
    const visible = cleaned.filter(this.shows);
    // A lone raw output becomes this element's innerHTML.
    const [only] = visible;
    if (visible.length === 1 && only?.kind === "expr" && !only.escaped) {
      this.rawWarning(only);
      attrs.push(this.innerHtml(only.code));
      return `<${tag}${spaced(attrs)} />`;
    }

    if (VOID.has(lower) || visible.length === 0)
      return `<${tag}${spaced(attrs)} />`;
    return `<${tag}${spaced(attrs)}>${this.children(cleaned, ctx, edges)}</${tag}>`;
  }

  private rawWrapper(n: NodeOf<"expr">): string {
    this.rawWarning(n);
    // contents: laid out as if only what's in it were there (in a flex row)
    return `<span ${RAW_WRAPPER_ATTR}="" style={{ display: "contents" }} ${this.innerHtml(n.code)} />`;
  }

  /** dangerouslySetInnerHTML for raw output, the way `rawHtml` says. */
  private innerHtml(code: string): string {
    switch (this.rawHtml) {
      case "trust":
        return `dangerouslySetInnerHTML={{ __html: ${code} }}`;
      case "sanitize":
        this.usesSanitizer = true;
        // String(… ?? ""): EJS prints nothing for null/undefined
        return `dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(String(${code} ?? "")) }}`;
      case "todo":
        // a line comment inside the tag: Prettier keeps it on its own line
        return `\n// TODO(ejs2react): raw HTML. Sanitize it (DOMPurify), or keep it if it's trusted.\ndangerouslySetInnerHTML={{ __html: ${code} }}`;
      default: {
        const never: never = this.rawHtml;
        return never;
      }
    }
  }

  private rawWarning(n: NodeOf<"expr">): void {
    this.warnings.push({
      code: "RAW_HTML",
      message:
        this.rawHtml === "sanitize"
          ? `\`<%- ${n.code} %>\` prints raw HTML: it's sanitized with DOMPurify, which removes scripts and event handlers in it.`
          : `\`<%- ${n.code} %>\` prints raw HTML; it became dangerouslySetInnerHTML. Make sure the value is trusted or sanitize it (for example with DOMPurify).`,
      loc: n.loc,
    });
  }

  /** Children of <script>/<style> → a template literal (text kept as-is). */
  private rawTextLiteral(children: readonly Node[]): string {
    return this.textTemplate(children, escapeTemplate, (c) => {
      if (!c.escaped)
        return /^JSON\.stringify\(/.test(c.code) && !mayGiveNothing(c.code)
          ? c.code
          : orEmpty(c.code);
      return `${this.own("escapeHtml")}(${c.code})`;
    });
  }

  /** Children of <textarea>/<title> → a string expression (entities decoded). */
  private textLiteral(children: readonly Node[]): string {
    return this.textTemplate(
      children,
      (text) => escapeTemplate(decodeHTML(text)),
      (c) => orEmpty(c.code),
    );
  }

  /** Nodes that make text, not elements → a template literal. */
  private textTemplate(
    nodes: readonly Node[],
    text: (value: string) => string,
    output: (n: NodeOf<"expr">) => string,
  ): string {
    // a branch or a loop body: its own scriptlets go with it
    const block = (body: readonly Node[]): { code: string; value: string } => ({
      code: this.hoisted(body).join("\n"),
      value: this.textTemplate(body, text, output),
    });
    const parts = nodes.map((n): string => {
      switch (n.kind) {
        case "text":
          return text(n.value);
        case "expr":
          return `\${${output(n)}}`;
        case "if": {
          const branch = (body: readonly Node[] | undefined): string => {
            if (!body) return '""';
            const { code, value } = block(body);
            return code === ""
              ? value
              : `(() => { ${code}\nreturn ${value}; })()`;
          };
          return `\${${paren(n.test)} ? ${branch(n.then)} : ${branch(n.else)}}`;
        }
        case "loop": {
          const { code, value } = block(n.body);
          const params = n.index ? `(${n.item}, ${n.index})` : `(${n.item})`;
          const body = code === "" ? value : `{ ${code}\nreturn ${value}; }`;
          return `\${${listOf(n)}.map(${params} => ${body}).join("")}`;
        }
        case "code": // hoisted, mostly
          return this.inPlace.has(n) ? `\${(${asExpression(n.code)}, "")}` : "";
        case "element":
        case "include":
          return "";
        default:
          return assertNever(n);
      }
    });
    return `\`${parts.join("")}\``;
  }

  // ── includes ─────────────────────────────────────────────────────────────

  /**
   * `include("header", { title })` → `<Header {...props} title={title} />`.
   * EJS gives a partial all of the parent's data plus the extra args, so the
   * parent's props are spread first.
   */
  private include(n: NodeOf<"include">): string {
    let target = this.includes.get(n.path);
    if (!target) {
      target = this.resolveInclude(n.path);
      this.includes.set(n.path, target);
    }
    return `<${target.name} {...props}${n.args ? ` ${includeArgs(n.args, target.takes)}` : ""} />`;
  }
}

/**
 * `{ title: "Home", user }` → `title="Home" user={user}` (else a spread).
 * `takes`: the partial's props; one it doesn't use would be a type error.
 */
function includeArgs(args: string, takes?: ReadonlySet<string>): string {
  try {
    const e = parseExpressionAt(args, 0, { ecmaVersion: "latest" });
    if (e.type !== "ObjectExpression") return `{...(${args})}`;
    return e.properties
      .map((p) => {
        if (p.type === "SpreadElement")
          return `{...${args.slice(p.argument.start, p.argument.end)}}`;
        const key =
          p.key.type === "Identifier"
            ? p.key.name
            : p.key.type === "Literal"
              ? String(p.key.value)
              : undefined;
        if (
          p.computed ||
          p.kind !== "init" ||
          p.method ||
          key === undefined ||
          !/^[A-Za-z_$][\w$-]*$/.test(key)
        ) {
          return `{...{ ${args.slice(p.start, p.end)} }}`;
        }
        if (takes && !takes.has(key)) return "";
        const value = args.slice(p.value.start, p.value.end);
        if (
          p.value.type === "Literal" &&
          typeof p.value.value === "string" &&
          !/["\\\n]/.test(p.value.value)
        ) {
          return `${propName(key)}="${p.value.value}"`;
        }
        return `${propName(key)}={${value}}`;
      })
      .filter((arg) => arg !== "")
      .join(" ");
  } catch {
    return `{...(${args})}`;
  }
}

// ── whitespace ─────────────────────────────────────────────────────────────

type Side = "start" | "end";

const layoutOfElement = (n: NodeOf<"element">): ReturnType<typeof layoutOf> =>
  layoutOf(
    n.tag.toLowerCase(),
    fixedText(n.attrs, "class"),
    fixedText(n.attrs, "style"),
    n.spacing?.display,
  );

/**
 * Is a neighbor "layout" on the side that touches the whitespace, so that
 * line-break whitespace there is invisible? Block elements are; text and
 * output aren't. An if/loop is layout only when what it renders at that edge
 * is (a loop of <li>s: yes; `<% tags.forEach(t => { %><a>…` or an if that
 * shows a <span>: no, the space between is visible). Includes and scriptlets
 * count as layout (partials usually render whole lines).
 */
function isLayout(n: Node, side: Side, includes?: IncludeEdges): boolean {
  switch (n.kind) {
    case "element":
      return ["block", "none"].includes(layoutOfElement(n));
    case "text":
    case "expr":
      return false;
    case "include": {
      const edges = includes?.(n.path)?.edges;
      return edges ? edges[side] : true;
    }
    case "code":
      return true;
    case "loop":
      return edgeIsLayout(n.body, side, includes);
    case "if":
      return (
        edgeIsLayout(n.then, side, includes) &&
        edgeIsLayout(n.else ?? [], side, includes)
      );
    default:
      return assertNever(n);
  }
}

/**
 * Is what a text touches on one side layout, whatever the page shows? An
 * `if` without an else, or a loop, may show nothing: then it's what comes
 * after it.
 */
function touchesLayout(
  neighbors: readonly Node[],
  side: Side,
  edge: boolean,
  includes?: IncludeEdges,
): boolean {
  for (const [i, n] of neighbors.entries()) {
    if (i > 0 && n.kind === "text" && /^\s*$/.test(n.value)) continue;
    if (!isLayout(n, side, includes)) return false;
    // a list may be empty: then it's what comes after it
    if (n.kind === "code" || n.kind === "loop" || isUndrawn(n)) continue;
    if (n.kind === "include" && includes?.(n.path)?.mayBeEmpty) continue;
    if (n.kind !== "if" || (n.then.length > 0 && n.else?.some(shown)))
      return true;
  }
  return edge;
}

/** `<script>`, `<style>`: the texts around it meet as if it weren't there. */
const isUndrawn = (n: Node): boolean =>
  n.kind === "element" && layoutOf(n.tag.toLowerCase(), "", "") === "none";

const shown = (n: Node): boolean =>
  n.kind !== "code" && !(n.kind === "text" && /^\s*$/.test(n.value));

/** The first (or last) node that renders something decides; nothing is layout. */
function edgeIsLayout(
  nodes: readonly Node[],
  side: Side,
  includes?: IncludeEdges,
): boolean {
  const ordered = side === "start" ? nodes : [...nodes].reverse();
  for (const m of ordered) {
    if (
      m.kind === "code" ||
      isUndrawn(m) ||
      (m.kind === "text" && /^\s*$/.test(m.value))
    )
      continue;
    return isLayout(m, side, includes);
  }
  return true;
}

/**
 * Whitespace the browser wouldn't show is dropped, the rest collapses to one
 * space (ADR-020). Whitespace with a line break next to a layout neighbor
 * (or at the start/end of a child list) is dropped, like JSX itself does.
 */
function clean(
  nodes: readonly Node[],
  ctx: Ctx,
  edges: Edges = ELEMENT_EDGES,
  includes?: IncludeEdges,
): Node[] {
  if (ctx.preserve) return [...nodes];
  const out: Node[] = [];
  nodes = withPartialSpaces(nodes, includes);
  nodes.forEach((n, i) => {
    if (n.kind !== "text") {
      out.push(n);
      return;
    }
    // the previous node touches this text with its end, the next with its start
    const before = nodes.slice(0, i).reverse();
    const dropStart = touchesLayout(before, "end", edges.start, includes);
    const dropEnd = touchesLayout(
      nodes.slice(i + 1),
      "start",
      edges.end,
      includes,
    );
    let value = n.value;
    if (/^\s*$/.test(value)) {
      if (!(value.includes("\n") && (dropStart || dropEnd)))
        out.push({ ...n, value: " " });
      return;
    }
    value = value.replace(/^\s+/, (ws) =>
      ws.includes("\n") && dropStart ? "" : " ",
    );
    value = value.replace(/\s+$/, (ws) =>
      ws.includes("\n") && dropEnd ? "" : " ",
    );
    out.push({ ...n, value: value.replace(/\s+/g, " ") });
  });
  return ctx.inSvg ? out : oneSpaceAroundTitle(out);
}

/** What's in a <head>: never on the screen. */
const IN_HEAD = new Set(["title", "meta", "link", "base", "style", "script"]);

/**
 * `<meta>⏎<title>⏎<meta>⏎`: of those spaces one can show, so one stays, the
 * last. With a text before a <title>, React's server forgets the marker
 * between that text and the next: the browser reads one text, and React draws
 * the whole page again (Next.js, react-dom 19.3).
 */
function oneSpaceAroundTitle(nodes: readonly Node[]): Node[] {
  // from the first thing that shows, a space has its own place
  const end = nodes.findIndex((n) =>
    n.kind === "text"
      ? n.value.trim() !== ""
      : n.kind !== "element" || !IN_HEAD.has(n.tag.toLowerCase()),
  );
  const head = end < 0 ? nodes.length : end;
  return nodes.filter((n, i) => {
    if (n.kind !== "text" || i >= head) return true;
    let hasTitle = false;
    for (const next of nodes.slice(i + 1)) {
      if (next.kind === "text") return !(hasTitle && /^\s/.test(next.value));
      if (next.kind !== "element") return true;
      const tag = next.tag.toLowerCase();
      if (!IN_HEAD.has(tag)) return true;
      hasTitle ||= tag === "title";
    }
    return true;
  });
}

/** Without the line breaks before the first and after the last node. */
function withoutEdgeSpaces(nodes: readonly Node[]): Node[] {
  const trim = (n: Node, spaces: RegExp): Node =>
    n.kind === "text" && spaces.exec(n.value)?.[0].includes("\n")
      ? { ...n, value: n.value.replace(spaces, "") }
      : n;
  return nodes
    .map((n, i) => (i === 0 ? trim(n, /^\s+/) : n))
    .map((n, i) => (i === nodes.length - 1 ? trim(n, /\s+$/) : n))
    .filter((n) => n.kind !== "text" || n.value !== "");
}

/**
 * A partial's component drops the whitespace at its own edges, but in the
 * page it may be visible (`<input>⏎<button>`): put it next to the include,
 * where `clean` can see both neighbors.
 */
function withPartialSpaces(
  nodes: readonly Node[],
  includes: IncludeEdges | undefined,
): Node[] {
  const out: Node[] = [];
  let pending = ""; // the space after the last include
  for (const n of nodes) {
    const spaces =
      n.kind === "include" ? includes?.(n.path)?.spaces : undefined;
    const before = pending + (spaces?.start ? "\n" : "");
    pending = spaces?.end ? "\n" : "";
    const last = out.at(-1);
    if (before !== "" && n.kind === "text") {
      out.push({ ...n, value: before + n.value });
      continue;
    }
    if (before !== "") {
      if (last?.kind === "text")
        out[out.length - 1] = { ...last, value: last.value + before };
      else out.push({ kind: "text", value: before, loc: n.loc });
    }
    out.push(n);
  }
  const end = nodes.at(-1);
  if (pending !== "" && end)
    out.push({ kind: "text", value: pending, loc: end.loc });
  return out;
}

/** JSX text can't contain `{ } < >`; entities are fine (JSX decodes them). */
function escapeJsxText(s: string): string {
  return s.replace(
    /[{}<>]/g,
    (c) => ({ "{": "&#123;", "}": "&#125;", "<": "&lt;", ">": "&gt;" })[c] ?? c,
  );
}

// ── small helpers ──────────────────────────────────────────────────────────

function spaced(attrs: readonly string[]): string {
  return attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
}

/** Wrap an expression in parens unless it's a plain name or member chain. */
function paren(code: string): string {
  const c = code.trim();
  return /^[\w$.]+$/.test(c) ? c : `(${c})`;
}

/** The loop's list, as something with a `.map`. */
function listOf(n: NodeOf<"loop">): string {
  // a string has no .map, and EJS's for…of goes through one
  return mayBeString(n) ? `Array.from(${n.list})` : paren(n.list);
}

/**
 * Can a `for…of` get a string here? Not when a field is read from its items
 * (`user.name`), or when the list is made in place (`xs.filter(…)`).
 */
function mayBeString(n: NodeOf<"loop">): boolean {
  if (!n.iterates || !/^[\w$.?]+$/.test(n.list) || !/^[\w$]+$/.test(n.item))
    return false;
  const item = n.item.replace(/\$/g, "\\$");
  const fields = JSON.stringify(n.body).matchAll(
    new RegExp(`(?<![\\w$.])${item}\\s*\\??\\.\\s*([\\w$]+)`, "g"),
  );
  return [...fields].every(([, name]) => name && name in String.prototype);
}

/** `index`, `index2`, … — a name the loop body doesn't use itself. */
function freeName(base: string, loop: NodeOf<"loop">): string {
  const used = JSON.stringify(loop.body) + loop.item + loop.list;
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}${i}`;
    if (!new RegExp(`\\b${name}\\b`).test(used)) return name;
  }
}

export const ESCAPE_HTML_SOURCE = `/** Escapes like EJS's <%= %> (added by ejs2react). */
function escapeHtml(value: unknown): string {
  const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&#34;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, (c) => map[c] ?? c);
}`;

/**
 * `const labels = { shipped: "Shipped", … };` → typed `Record<string, string>`,
 * so the template's `labels[o.status]` (any string key) compiles. Only when
 * every value is a string (or every one a number); anything else as written.
 */
function typedLookup(code: string): string {
  let program;
  try {
    program = parse(code, { ecmaVersion: "latest", sourceType: "script" });
  } catch {
    return code;
  }
  const [decl] = program.body;
  if (program.body.length !== 1 || decl?.type !== "VariableDeclaration")
    return code;
  const [d] = decl.declarations;
  if (
    decl.declarations.length !== 1 ||
    d?.id.type !== "Identifier" ||
    d.init?.type !== "ObjectExpression" ||
    d.init.properties.length === 0
  )
    return code;
  const kinds = new Set(
    d.init.properties.map((p) =>
      p.type === "Property" && !p.computed && p.value.type === "Literal"
        ? typeof p.value.value
        : "other",
    ),
  );
  const [kind] = kinds;
  if (kinds.size !== 1 || (kind !== "string" && kind !== "number")) return code;
  const init = code.slice(d.init.start, d.init.end);
  return `${decl.kind} ${d.id.name}: Record<string, ${kind}> = ${init};`;
}
