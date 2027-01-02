// Normalize rendered HTML so that only differences a user could see remain.
// Both sides (EJS output and React output) go through exactly the same steps:
// parse5 parses them like a browser would, then we clean up the tree.

import {
  parse,
  parseFragment,
  type DefaultTreeAdapterTypes as P5,
} from "parse5";
import {
  layoutOf,
  isAttributeName,
  isScriptUrl,
  BOOLEAN_ATTRIBUTES,
  PRESERVE_WHITESPACE,
} from "../html/elements";
import { spacingOf, type Spacing, type SpacingRules } from "../html/css";
import { RAW_WRAPPER_ATTR } from "../generate/jsx";

export type NormNode =
  | {
      type: "element";
      tag: string;
      attrs: [name: string, value: string][];
      children: NormNode[];
    }
  | { type: "text"; value: string };

/** Full documents when either side has <html>/<head>/<body>, else fragments. */
export function isDocument(html: string): boolean {
  return /<(!doctype|html|head|body)[\s>]/i.test(html);
}

export type NormalizeOptions = {
  /**
   * Drop attributes of <html>, <head> and <body>. App mode renders pages
   * without the document shell and reports those attributes separately
   * (DOCUMENT_ATTRIBUTES), so they aren't a difference to prove.
   */
  ignoreShellAttributes?: boolean;
  /**
   * Leave out these elements, at any depth, before whitespace is cleaned (so
   * `a <script></script> b` still reads "a b"). The browser check compares
   * <title> and stylesheets on their own and doesn't compare scripts.
   */
  dropTags?: ReadonlySet<string>;
  /**
   * Which <title> counts when there are more. A browser shows the first
   * (the default). React 19 puts each new one before the others, so in the
   * React app it's the last (ADR-068).
   */
  title?: "first" | "last";
  /** What the app's CSS says about spaces. */
  spacing?: SpacingRules;
};

const NO_RULES: SpacingRules = new Map();

export function normalizeHtml(
  html: string,
  asDocument = isDocument(html),
  options: NormalizeOptions = {},
): NormNode[] {
  const root = asDocument ? parse(html) : parseFragment(html);
  const parsed = oneTitle(convert(root.childNodes), options.title ?? "first");
  const converted = options.ignoreShellAttributes
    ? parsed.map(startToHead)
    : parsed;
  const tree = asyncToHead(
    options.dropTags ? dropTags(converted, options.dropTags) : converted,
    asDocument,
    options.spacing ?? NO_RULES,
  );
  return options.ignoreShellAttributes ? withoutShellAttributes(tree) : tree;
}

/**
 * `<script async src>` runs whenever it has loaded, so its place on the page
 * says nothing. React 19 puts it in the <head>.
 */
function asyncToHead(
  nodes: NormNode[],
  asDocument: boolean,
  rules: SpacingRules,
): NormNode[] {
  const found: NormNode[] = [];
  const without = (list: readonly NormNode[]): NormNode[] =>
    list.flatMap((n): NormNode[] => {
      if (n.type !== "element" || n.tag === "head") return [n];
      if (headKind(n) === "async script") {
        found.push(n);
        return [];
      }
      return [{ ...n, children: without(n.children) }];
    });
  const rest = without(nodes);
  if (found.length === 0) return cleaned(nodes, rules);
  if (!asDocument) return cleaned([...found, ...rest], rules);
  return cleaned(
    rest.map((html) =>
      html.type === "element" && html.tag === "html"
        ? {
            ...html,
            children: html.children.map((n) =>
              n.type === "element" && n.tag === "head"
                ? { ...n, children: [...n.children, ...found] }
                : n,
            ),
          }
        : html,
    ),
    rules,
  );
}

/** Keep the <title> the page shows. (One inside an <svg> is a tooltip.) */
function oneTitle(nodes: NormNode[], which: "first" | "last"): NormNode[] {
  const titles: NormNode[] = [];
  const find = (list: readonly NormNode[]): void => {
    for (const n of list) {
      if (n.type !== "element" || n.tag === "svg") continue;
      if (n.tag === "title") titles.push(n);
      else find(n.children);
    }
  };
  find(nodes);
  if (titles.length < 2) return nodes;
  const shown = which === "first" ? titles[0] : titles.at(-1);
  const keep = (list: readonly NormNode[]): NormNode[] =>
    list.flatMap((n): NormNode[] => {
      if (n.type !== "element" || n.tag === "svg") return [n];
      if (n.tag === "title") return n === shown ? [n] : [];
      return [{ ...n, children: keep(n.children) }];
    });
  return keep(nodes);
}

function dropTags(
  nodes: readonly NormNode[],
  tags: ReadonlySet<string>,
): NormNode[] {
  return nodes.flatMap((n): NormNode[] =>
    n.type !== "element"
      ? [n]
      : tags.has(n.tag)
        ? []
        : [{ ...n, children: dropTags(n.children, tags) }],
  );
}

const SHELL = new Set(["html", "head", "body"]);

function withoutShellAttributes(nodes: NormNode[]): NormNode[] {
  return nodes.map((n) =>
    n.type === "element" && SHELL.has(n.tag)
      ? { ...n, attrs: [], children: withoutShellAttributes(n.children) }
      : n,
  );
}

/** What the parser puts in <head> when a page has no <head> or <body> tag. */
const HEAD_CONTENT = new Set([
  "base",
  "link",
  "meta",
  "noscript",
  "script",
  "style",
  "title",
]);

/**
 * App mode renders a page without <head> and <body>, so for the parser a
 * script at the very start of the body is still in the head. In the app it's
 * one place either way: put it there on both sides, in the same order.
 */
function startToHead(html: NormNode): NormNode {
  if (html.type !== "element" || html.tag !== "html") return html;
  const isBlank = (n: NormNode) => n.type === "text" && n.value.trim() === "";
  const body = html.children.find(
    (n) => n.type === "element" && n.tag === "body",
  );
  if (body?.type !== "element") return html;
  const visible = body.children.findIndex(
    (n) => !isBlank(n) && !(n.type === "element" && HEAD_CONTENT.has(n.tag)),
  );
  const end = visible < 0 ? body.children.length : visible;
  const start = body.children.slice(0, end).filter((n) => !isBlank(n));
  if (start.length === 0) return html;
  return {
    ...html,
    children: html.children.map((n) =>
      n === body
        ? { ...body, children: body.children.slice(end) }
        : n.type === "element" && n.tag === "head"
          ? { ...n, children: [...n.children, ...start] }
          : n,
    ),
  };
}

/** parse5 tree → NormNode, dropping comments/doctypes, unwrapping raw wrappers. */
function convert(nodes: readonly P5.ChildNode[]): NormNode[] {
  const out: NormNode[] = [];
  for (const n of nodes) {
    if (n.nodeName === "#text" && "value" in n) {
      out.push({ type: "text", value: n.value });
    } else if ("tagName" in n) {
      const kids = "content" in n ? n.content.childNodes : n.childNodes;
      if (n.attrs.some((a) => a.name === RAW_WRAPPER_ATTR)) {
        out.push(...convert(kids)); // our own <span> around raw HTML: not real
        continue;
      }
      const children = convert(kids);
      // `<a>` typed for `</a>`: a browser makes links with nothing in them
      if (
        n.tagName === "a" &&
        n.attrs.length === 0 &&
        children.every((c) => c.type === "text" && c.value.trim() === "")
      ) {
        out.push(...children);
        continue;
      }
      out.push({
        type: "element",
        tag: n.tagName,
        attrs: normalizeAttrs(n.tagName, n.attrs),
        children,
      });
    }
    // comments and doctypes: React never renders them
  }
  return out;
}

/** SVG: spaces around the word mean nothing. */
const ONE_WORD =
  /^(clip-rule|fill-rule|stroke-linecap|stroke-linejoin|text-anchor)$/;
const BUTTON_INPUTS = new Set(["submit", "reset", "button"]);

function normalizeAttrs(
  tag: string,
  attrs: readonly { name: string; value: string }[],
): [string, string][] {
  const out: [string, string][] = [];
  const type = attrs
    .find((a) => a.name.toLowerCase() === "type")
    ?.value.toLowerCase();
  for (const { name, value } of attrs) {
    // Alpine's `@click` is short for `x-on:click` (see html/alpine.ts)
    const lower = name.toLowerCase().replace(/^@/, "x-on:");
    // made by quotes in the wrong place, and React can't write it (reported)
    if (value === "" && !isAttributeName(lower) && !lower.startsWith("#"))
      continue;
    if (/^on/.test(lower)) continue; // inline handlers: never rendered by React (flagged instead)
    // the same for these (see printAttribute), but not for React's refusal
    if (tag === "select" && lower === "value") continue;
    if (isScriptUrl(lower, value) && !value.includes("React has blocked"))
      continue;
    // React leaves out an empty defaultValue; an empty text field looks the
    // same either way. On a button, value="" is an empty label: keep it.
    if (
      tag === "input" &&
      lower === "value" &&
      value === "" &&
      !BUTTON_INPUTS.has(type ?? "")
    )
      continue;
    // React 19 leaves out an empty src (and href, except on <a>); a browser
    // loads nothing for either, so src="" and no src look the same.
    if (value === "" && (lower === "src" || (lower === "href" && tag !== "a")))
      continue;
    // an empty number means the default, and React leaves these four out
    if (value === "" && /^(cols|rows|size|span)$/.test(lower)) continue;
    if (BOOLEAN_ATTRIBUTES.has(lower)) out.push([lower, ""]);
    else if (lower === "class")
      out.push([lower, value.split(/\s+/).filter(Boolean).sort().join(" ")]);
    else if (lower === "style") {
      const style = normalizeStyle(value);
      if (style !== "") out.push([lower, style]);
    } else if (ONE_WORD.test(lower)) out.push([lower, value.trim()]);
    else out.push([lower, value]);
  }
  return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * "font-size:12px;color: red;" and "font-size: 12px; color: red" are equal.
 * A browser ignores `gap: ;`, and React leaves it out. (`--x: ;` does set --x.)
 */
function normalizeStyle(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(";")
    .map((d) => {
      const i = d.indexOf(":");
      if (i < 0) return "";
      const name = d.slice(0, i).trim().toLowerCase();
      const value = d
        .slice(i + 1)
        .trim()
        .replace(/\s+/g, " ");
      return value === "" && !name.startsWith("--") ? "" : `${name}: ${value}`;
    })
    .filter((d) => d !== "")
    .join("; ");
}

/**
 * A browser adds <tbody> to a table only when it has rows, so an EJS loop
 * with no items leaves none, while React code (which must write <tbody>, or
 * React warns) leaves an empty one. An empty, attribute-less <tbody> shows
 * nothing, so it isn't a difference (ADR-033).
 */
const isEmptyTbody = (n: NormNode): boolean =>
  n.type === "element" &&
  n.tag === "tbody" &&
  n.attrs.length === 0 &&
  n.children.length === 0;

const attributeOf =
  (n: Extract<NormNode, { type: "element" }>) =>
  (name: string): string =>
    n.attrs.find(([key]) => key === name)?.[1] ?? "";

/** The line of text being read, through any inline elements it runs in. */
type Line = {
  /** At its start, or right after a space: another one doesn't show. */
  space: boolean;
  /** The text that space is in: it goes when the line ends there. */
  last: Extract<NormNode, { type: "text" }> | undefined;
};
const newLine = (): Line => ({ space: true, last: undefined });
function endLine(line: Line): void {
  if (line.last) line.last.value = line.last.value.trimEnd();
  Object.assign(line, newLine());
}

/** (not `\s`: a no-break space always shows) */
const SPACES = /[ \t\r\n\f]+/g;
/** Inside <svg> only these hold text in a line. */
const SVG_TEXT = new Set(["a", "tspan", "textpath"]);

function cleaned(nodes: readonly NormNode[], rules: SpacingRules): NormNode[] {
  const line = newLine();
  const out = cleanChildren(nodes, line, rules);
  endLine(line);
  return withoutEmptyTexts(out);
}

/**
 * Merge neighboring text, and keep the spaces a browser shows, where it shows
 * them: one between words, in the element it comes first in. None at the
 * start and the end of a line. `<a>one </a><b>two</b>` has one, in the link.
 */
function cleanChildren(
  nodes: readonly NormNode[],
  line: Line,
  rules: SpacingRules,
  preserve = false,
  inSvg = false,
): NormNode[] {
  const merged: NormNode[] = [];
  for (const n of nodes) {
    const last = merged.at(-1);
    if (n.type === "text" && last?.type === "text") last.value += n.value;
    else merged.push({ ...n });
  }
  return merged.map((n): NormNode => {
    if (n.type === "text") {
      if (!preserve) {
        n.value = n.value.replace(SPACES, " ");
        if (line.space && n.value.startsWith(" ")) n.value = n.value.slice(1);
      }
      if (n.value !== "") {
        line.space = !preserve && n.value.endsWith(" ");
        line.last = line.space ? n : undefined;
      }
      return n;
    }
    const attr = attributeOf(n);
    const spacing: Spacing = inSvg ? {} : spacingOf(rules, n.tag, attr);
    const layout = inSvg
      ? SVG_TEXT.has(n.tag.toLowerCase())
        ? "inline"
        : "block"
      : layoutOf(n.tag, attr("class"), attr("style"), spacing.display);
    if (layout === "block") endLine(line);
    const inner = layout === "inline" ? line : newLine();
    const children = cleanChildren(
      n.children,
      inner,
      rules,
      preserve || PRESERVE_WHITESPACE.has(n.tag) || spacing.pre === true,
      inSvg || n.tag === "svg",
    );
    if (layout !== "inline") endLine(inner);
    if (layout === "box")
      Object.assign(line, { space: false, last: undefined });
    return {
      ...n,
      children:
        n.tag === "head"
          ? orderHead(withoutEmptyTexts(children))
          : n.tag === "table"
            ? withoutEmptyTexts(children).filter((c) => !isEmptyTbody(c))
            : children,
    };
  });
}

function withoutEmptyTexts(nodes: readonly NormNode[]): NormNode[] {
  return nodes.flatMap((n): NormNode[] =>
    n.type === "text"
      ? n.value === ""
        ? []
        : [n]
      : [{ ...n, children: withoutEmptyTexts(n.children) }],
  );
}

/**
 * React 19's server renderer adds `<link rel="preload" as="image">` for every
 * `<img>`: a loading hint, not page content. Remove the ones in the React
 * tree that the EJS tree doesn't have itself.
 */
export function dropInjectedPreloads(
  react: readonly NormNode[],
  ejs: readonly NormNode[],
  rules: SpacingRules = NO_RULES,
): NormNode[] {
  const own = new Map<string, number>();
  const visit = (nodes: readonly NormNode[]) => {
    for (const n of nodes) {
      if (n.type !== "element") continue;
      if (isImagePreload(n)) {
        const key = JSON.stringify(n.attrs);
        own.set(key, (own.get(key) ?? 0) + 1);
      }
      visit(n.children);
    }
  };
  visit(ejs);
  const strip = (nodes: readonly NormNode[]): NormNode[] =>
    nodes.flatMap((n): NormNode[] => {
      if (n.type !== "element") return [n];
      if (isImagePreload(n)) {
        const key = JSON.stringify(n.attrs);
        const left = own.get(key) ?? 0;
        if (left > 0) own.set(key, left - 1);
        else return [];
      }
      return [{ ...n, children: strip(n.children) }];
    });
  // Removing a node can leave two texts side by side, so clean again
  // (cleaning an already clean tree changes nothing).
  return cleaned(strip(react), rules);
}

function isImagePreload(n: Extract<NormNode, { type: "element" }>): boolean {
  const attr = (name: string) => n.attrs.find(([k]) => k === name)?.[1];
  return (
    n.tag === "link" && attr("rel") === "preload" && attr("as") === "image"
  );
}

/** Rank of each <head> child kind, in the order React 19 emits them. */
const HEAD_ORDER = [
  "charset",
  "viewport",
  "meta",
  "title",
  "base",
  "image preload",
  "preload",
  "other link",
  "link",
  "style",
  "script",
  "async script",
];

function headKind(n: NormNode): string {
  if (n.type !== "element") return "";
  const attr = (name: string) => n.attrs.find(([k]) => k === name)?.[1];
  if (n.tag === "meta" && attr("charset") !== undefined) return "charset";
  if (n.tag === "meta" && attr("name") === "viewport") return "viewport";
  if (n.tag === "script" && attr("async") !== undefined && attr("src"))
    return "async script";
  if (n.tag === "link" && attr("rel") === "preload")
    return attr("as") === "image" ? "image preload" : "preload";
  if (n.tag === "link" && !/\bstylesheet\b/i.test(attr("rel") ?? ""))
    return "other link"; // an icon
  return n.tag;
}

/**
 * React 19 manages <head> itself: it emits the charset, the viewport, other
 * <meta>s, <title> and <link>s like an icon before stylesheets and scripts,
 * whatever order the JSX used. Head order doesn't change the page, except stylesheet/script
 * order, which a *stable* sort keeps. An async script runs whenever it has
 * loaded, so its place says nothing. Neither does the order of preloads:
 * they only say what to fetch early.
 */
function orderHead(children: NormNode[]): NormNode[] {
  const rank = (n: NormNode): number => {
    const i = HEAD_ORDER.indexOf(headKind(n));
    return i < 0 ? HEAD_ORDER.length : i;
  };
  const hint = (n: NormNode): string =>
    headKind(n).endsWith("preload") ? JSON.stringify(n) : "";
  return children
    .map((n, i) => ({ n, i, hint: hint(n) }))
    .sort(
      (a, b) =>
        rank(a.n) - rank(b.n) ||
        (a.hint < b.hint ? -1 : a.hint > b.hint ? 1 : 0) ||
        a.i - b.i,
    )
    .map(({ n }) => n);
}
