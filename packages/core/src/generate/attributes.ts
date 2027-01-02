// HTML attributes → JSX props.
//   class → className, for → htmlFor, style="a: b" → style={{ a: "b" }}, …

import { parseExpressionAt, type Expression } from "acorn";
import { decodeHTMLAttribute } from "entities";
import { jsxEntities } from "./jsx-entities";
import { asTest, orEmpty, templateLiteral } from "../ir/expressions";
import type { Attr, AttrPart } from "../ir/types";
import type { Issue } from "../issue";
import { NUMERIC_ARIA, TRUE_OR_FALSE } from "../html/elements";
import {
  BOOLEAN_ATTRIBUTES,
  isAttributeName,
  isScriptUrl,
} from "../html/elements";
import {
  isTypedAttribute,
  isTypedSvgAttribute,
  svgName,
} from "./known-attributes";
import { printed, type Inits } from "./printed";

/** HTML names whose React prop name differs (lowercase HTML → React). */
const RENAMED: Readonly<Record<string, string>> = {
  class: "className",
  for: "htmlFor",
  "accept-charset": "acceptCharset",
  accesskey: "accessKey",
  allowfullscreen: "allowFullScreen",
  autocapitalize: "autoCapitalize",
  autocomplete: "autoComplete",
  autocorrect: "autoCorrect",
  autofocus: "autoFocus",
  autoplay: "autoPlay",
  autosave: "autoSave",
  cellpadding: "cellPadding",
  cellspacing: "cellSpacing",
  charset: "charSet",
  colspan: "colSpan",
  contenteditable: "contentEditable",
  contextmenu: "contextMenu",
  controlslist: "controlsList",
  crossorigin: "crossOrigin",
  datetime: "dateTime",
  disablepictureinpicture: "disablePictureInPicture",
  disableremoteplayback: "disableRemotePlayback",
  enctype: "encType",
  enterkeyhint: "enterKeyHint",
  fetchpriority: "fetchPriority",
  formaction: "formAction",
  formenctype: "formEncType",
  formmethod: "formMethod",
  formnovalidate: "formNoValidate",
  formtarget: "formTarget",
  frameborder: "frameBorder",
  hreflang: "hrefLang",
  "http-equiv": "httpEquiv",
  imagesizes: "imageSizes",
  imagesrcset: "imageSrcSet",
  inputmode: "inputMode",
  itemid: "itemID",
  itemprop: "itemProp",
  itemref: "itemRef",
  itemscope: "itemScope",
  itemtype: "itemType",
  marginheight: "marginHeight",
  marginwidth: "marginWidth",
  maxlength: "maxLength",
  minlength: "minLength",
  nomodule: "noModule",
  novalidate: "noValidate",
  playsinline: "playsInline",
  popovertarget: "popoverTarget",
  popovertargetaction: "popoverTargetAction",
  radiogroup: "radioGroup",
  readonly: "readOnly",
  referrerpolicy: "referrerPolicy",
  rowspan: "rowSpan",
  spellcheck: "spellCheck",
  srcdoc: "srcDoc",
  srclang: "srcLang",
  srcset: "srcSet",
  tabindex: "tabIndex",
  usemap: "useMap",
  "xlink:actuate": "xlinkActuate",
  "xlink:arcrole": "xlinkArcrole",
  "xlink:href": "xlinkHref",
  "xlink:role": "xlinkRole",
  "xlink:show": "xlinkShow",
  "xlink:title": "xlinkTitle",
  "xlink:type": "xlinkType",
  "xml:base": "xmlBase",
  "xml:lang": "xmlLang",
  "xml:space": "xmlSpace",
  "xmlns:xlink": "xmlnsXlink",
};

/** Form fields: React wants `defaultValue` / `defaultChecked` for initial values. */
const UNCONTROLLED: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    input: { value: "defaultValue", checked: "defaultChecked" },
  };

// no dot: `x-show.transition="…"` isn't JSX
const JSX_NAME = /^[A-Za-z_][\w-]*(:[\w-]+)?$/;

export type AttrContext = {
  tag: string;
  /** The element's static `type` attribute, lowercased (for <input>). */
  inputType?: string;
  inSvg: boolean;
  /** What the template's own variables hold. */
  inits: Inits;
  warn: (issue: Issue) => void;
  /** …and the name it has in this component. */
  needHelper: (name: "styleToObject") => string;
  /**
   * An inline handler (`onclick="…"`): its name and its code as a JS
   * expression (a string). The element puts them back with a ref.
   */
  /** `unless`: a condition, true when React writes the attribute itself. */
  inlineHandler: (name: string, code: string, unless?: string) => void;
};

/**
 * An element's attributes, those with the same name together. HTML uses the
 * first one that's there; JSX can't have two at all:
 * `<% if (a) { %>class="x"<% } else { %>class="y"<% } %>` is one className.
 */
export function sameNames(attrs: readonly Attr[]): [Attr, ...Attr[]][] {
  const groups = new Map<string, [Attr, ...Attr[]]>();
  for (const a of attrs) {
    // names from the data: nobody knows yet which are the same
    const name = a.spread ?? a.name.toLowerCase();
    const group = groups.get(name);
    if (!group) groups.set(name, [a]);
    // one that's always there hides the ones after it
    else if (group.at(-1)?.when !== undefined) group.push(a);
  }
  return [...groups.values()];
}

/** `a ? "x" : b ? "y" : undefined`: the first attribute that's there. */
function firstThere(
  group: readonly Attr[],
  valueOf: (a: Attr) => string,
): string {
  const [a, ...rest] = group;
  if (!a) return "undefined";
  const value = valueOf(a);
  if (a.when === undefined) return value;
  const [next] = rest;
  // the else of the same if: no second test
  const others =
    next?.when === `!(${a.when})` ? valueOf(next) : firstThere(rest, valueOf);
  return `${asTest(a.when)} ? ${value} : ${others}`;
}

/** A whole value as a JS expression: a string. */
function attributeText({ value }: Attr): string {
  const [only, ...more] = value ?? [];
  if (!only) return '""';
  if (more.length > 0) return templateLiteral([only, ...more]);
  return only.kind === "text"
    ? JSON.stringify(decodeHTMLAttribute(only.value))
    : `String(${only.code})`;
}

/** Attributes with one name → JSX attribute source (or "" when dropped). */
export function printAttribute(
  group: readonly [Attr, ...Attr[]],
  ctx: AttrContext,
): string {
  const [a] = group;
  if (a.spread !== undefined)
    return a.when === undefined
      ? `{...${a.spread}}`
      : `{...(${asTest(a.when)} ? ${a.spread} : {})}`;
  const lower = a.name.toLowerCase();

  if (/^on[a-z]+$/.test(lower)) {
    ctx.warn({
      code: "INLINE_EVENT_HANDLER",
      message: `Kept the inline handler ${a.name}="${a.value ? partsText(a.value) : ""}": a ref puts it back on the element, and the browser runs it as before. Consider rewriting it as a React prop (onClick={…}).`,
      loc: a.loc,
    });
    ctx.inlineHandler(lower, firstThere(group, attributeText));
    return "";
  }

  // kept the same way: what React would do with it isn't what a browser does
  const scriptUrl = group.every(({ value }) => {
    const [first] = value ?? [];
    return (
      first?.kind === "text" &&
      isScriptUrl(lower, decodeHTMLAttribute(first.value))
    );
  });
  if (scriptUrl || (lower === "value" && ctx.tag === "select")) {
    ctx.warn({
      code: "INLINE_EVENT_HANDLER",
      message: scriptUrl
        ? `Kept ${a.name}="${partsText(a.value ?? [])}": React refuses such a link, so a ref puts it back on the element, and the browser runs it as before. Consider a <button> with an onClick.`
        : `Kept value="${partsText(a.value ?? [])}" on a <select>: in HTML it does nothing, so the first option stays chosen, as on the old page. To choose the right one, use defaultValue.`,
      loc: a.loc,
    });
    ctx.inlineHandler(lower, firstThere(group, attributeText));
    return "";
  }

  // href={ok ? url : "javascript:void(0)"}: the same for that one side
  const [only, ...others] = a.value ?? [];
  const sides =
    group.length === 1 &&
    !a.when &&
    others.length === 0 &&
    only?.kind === "expr"
      ? scriptSides(lower, only.code)
      : undefined;
  if (sides) {
    ctx.warn({
      code: "INLINE_EVENT_HANDLER",
      message: `Kept the ${sides.link} in ${a.name}: React refuses such a link, so a ref puts it back on the element, and the browser runs it as before. Consider a <button> with an onClick.`,
      loc: a.loc,
    });
    ctx.inlineHandler(lower, sides.link, sides.unless);
    return printAttribute(
      [
        {
          ...a,
          value: [{ kind: "expr", code: sides.rest, escaped: true }],
          when: sides.unless,
        },
      ],
      ctx,
    );
  }

  // `@click` is a framework's own: the proof says that React can't write it
  if (!isAttributeName(a.name) && !a.value?.length && !/^[@#]/.test(a.name)) {
    ctx.warn({
      code: "REPAIRED_HTML",
      message: `Left out \`${a.name}\`: a browser reads it as an attribute, because of the quotes before it. It has no meaning, and React can't write it. Check the quotes in this tag.`,
      loc: a.loc,
    });
    return "";
  }

  if (lower === "key" || lower === "ref") {
    ctx.warn({
      code: "RESERVED_ATTRIBUTE",
      message: `Dropped the attribute ${a.name}="${a.value ? partsText(a.value) : ""}": React uses "${lower}" itself and never puts it in the HTML. Rename it (e.g. data-${lower}) in the template if the page needs it.`,
      loc: a.loc,
    });
    return "";
  }

  const name = propName(a.name, ctx);

  const direct = ctx.inSvg
    ? isTypedSvgAttribute(name)
    : isTypedAttribute(ctx.tag, name);

  // Boolean attributes: presence means true, whatever the value says.
  if (BOOLEAN_ATTRIBUTES.has(lower)) {
    const always = group.some((x) => x.when === undefined);
    const there = group.map((x) => asBoolean(x.when ?? "true")).join(" || ");
    if (!direct) return spread(name, always ? "true" : there);
    return always ? name : `${name}={${there}}`;
  }

  const print = ({ value }: Attr): string =>
    lower === "style" && value !== null
      ? styleValue(value, ctx)
      : NUMERIC_PROPS.has(name)
        ? numericValue(name, value ?? [], ctx.inits)
        : printValue(value ?? [], name, ctx.inits);
  // Only there when the condition holds: React leaves out `undefined` props.
  const printed =
    a.when === undefined
      ? print(a)
      : `{${firstThere(group, (x) => inExpression(print(x)))}}`;
  return JSX_NAME.test(name) && direct
    ? `${name}=${printed}`
    : spread(name, unbrace(printed));
}

/** A name JSX or React's types don't take: `{...{ "@click": "…" }}`. */
function spread(name: string, value: string): string {
  return `{...{ ${JSON.stringify(name)}: ${value} }}`;
}

/**
 * Inputs whose value is a label or data, not something the user edits. React
 * (in the browser) doesn't apply `defaultValue` to submit/reset buttons, so a
 * `value="Save"` must stay `value`. Hidden inputs never change either.
 */
const FIXED_VALUE_INPUTS = new Set([
  "submit",
  "reset",
  "button",
  "image",
  "hidden",
]);

function propName(name: string, ctx: AttrContext): string {
  const lower = name.toLowerCase();
  const fixed =
    ctx.tag === "input" &&
    lower === "value" &&
    FIXED_VALUE_INPUTS.has(ctx.inputType ?? "");
  const uncontrolled = fixed ? undefined : UNCONTROLLED[ctx.tag]?.[lower];
  if (uncontrolled) return uncontrolled;
  const renamed = RENAMED[lower];
  if (renamed) return renamed;
  if (lower.startsWith("data-") || lower.startsWith("aria-")) return lower;
  // SVG presentation attributes: stroke-width → strokeWidth
  if (ctx.inSvg && name.includes("-") && !lower.startsWith("x-"))
    return lower.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return ctx.inSvg ? svgName(name) : lower;
}

/** React types these props as numbers, so `tabindex="1"` must become `{1}`. */
const NUMERIC_PROPS = new Set([
  "tabIndex",
  "colSpan",
  "rowSpan",
  "maxLength",
  "minLength",
  "size",
  "cols",
  "rows",
  "span",
  "start",
  "high",
  "low",
  "optimum",
  "border",
  "marginHeight",
  "marginWidth",
  ...NUMERIC_ARIA,
]);

/** The same as HTML writes them: the value is a number (for the types). */
export const isNumericAttribute = (name: string): boolean =>
  NUMERIC_PROPS.has(RENAMED[name] ?? name);

/** `x` or `a.b.c`: nothing that is surely text already. */
const PATH = /^[\w$]+(\??\.[\w$]+)*$/;

function numericValue(
  name: string,
  parts: readonly AttrPart[],
  inits: Inits,
): string {
  const [only] = parts;
  if (
    parts.length === 1 &&
    only?.kind === "text" &&
    /^-?\d+(\.\d+)?$/.test(only.value.trim())
  ) {
    return `{${only.value.trim()}}`;
  }
  // inferred as a number already, or a helper's result: as it is
  if (NUMERIC_ARIA.has(name))
    return only?.kind === "expr" && parts.length === 1
      ? `{${only.code}}`
      : printValue(parts, name, inits);
  if (parts.length === 1 && only?.kind === "expr")
    // (as it is: missing prints nothing and "60px" is 60, Number() says NaN)
    return PATH.test(only.code)
      ? `{(${only.code} ?? "") as number}`
      : `{Number(${only.code})}`;
  return printValue(parts, name, inits);
}

/**
 * `title="<%= x %>"`: EJS prints `title=""` for null and undefined, React
 * leaves the attribute out. In aria-* and data-*, React prints true and
 * false like EJS does.
 */
function wholeValue(code: string, name: string, inits: Inits): string {
  if (TRUE_OR_FALSE.has(name.toLowerCase())) return code;
  const text = /^(aria|data)-/.test(name) ? code : printed(code, inits);
  return text === code ? orEmpty(code) : text;
}

/** Typed as a few words: `stroke-linecap="round "` means "round". */
const ONE_WORD = new Set([
  "clipRule",
  "fillRule",
  "strokeLinecap",
  "strokeLinejoin",
  "textAnchor",
]);

/** An attribute value as JSX: `"static"`, `{expr}` or {`a ${b}`}. */
function printValue(
  parts: readonly AttrPart[],
  name: string,
  inits: Inits,
): string {
  const [only] = parts;
  if (parts.length === 0) return '""';
  if (parts.length === 1 && only?.kind === "text") {
    // JSX attribute strings decode entities but can't hold a raw `"`.
    const value = ONE_WORD.has(name) ? only.value.trim() : only.value;
    return `"${jsxEntities(value, true).replace(/"/g, "&quot;")}"`;
  }
  // `c[1]` may be missing or a number: as text, like EJS prints it
  if (parts.length === 1 && only?.kind === "expr" && !/\]$/.test(only.code))
    return `{${wholeValue(only.code, name, inits)}}`;
  return `{${templateLiteral(parts)}}`;
}

const BOOLEAN_OPERATORS = new Set([
  "===",
  "!==",
  "==",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
  "in",
  "instanceof",
]);

/**
 * A condition as a boolean prop value. `a === b` and `!x` already are
 * booleans; anything else (`user`, `items.length`) gets `Boolean(…)`, so
 * the prop type-checks whatever the value's type is.
 */
function asBoolean(code: string): string {
  try {
    const ast = parseExpressionAt(code, 0, { ecmaVersion: "latest" });
    if (ast.end === code.length && isBooleanExpression(ast)) return code;
  } catch {
    // not parseable alone: wrap it
  }
  return `Boolean(${code})`;
}

function isBooleanExpression(n: ReturnType<typeof parseExpressionAt>): boolean {
  switch (n.type) {
    case "BinaryExpression":
      return BOOLEAN_OPERATORS.has(n.operator);
    case "UnaryExpression":
      return n.operator === "!";
    case "Literal":
      return typeof n.value === "boolean";
    case "LogicalExpression":
      return isBooleanExpression(n.left) && isBooleanExpression(n.right);
    default:
      return false;
  }
}

/** A printed attribute value as part of a JS expression: no JSX entities. */
function inExpression(printed: string): string {
  return printed.startsWith('"')
    ? JSON.stringify(decodeHTMLAttribute(printed.slice(1, -1)))
    : unbrace(printed);
}

function unbrace(printed: string): string {
  return printed.startsWith("{") ? printed.slice(1, -1) : printed;
}

function partsText(parts: readonly AttrPart[]): string {
  return parts
    .map((p) => (p.kind === "text" ? p.value : `<%= ${p.code} %>`))
    .join("");
}

// ── style ──────────────────────────────────────────────────────────────────

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;

function styleValue(parts: readonly AttrPart[], ctx: AttrContext): string {
  if (parts.every((p) => p.kind === "text")) {
    const css = decodeHTMLAttribute(
      parts.map((p) => p.value).join(""), // `every` narrowed parts to text parts
    ).replace(CSS_COMMENT, "");
    const entries = Object.entries(styleToObject(css)).map(
      ([k, v]) =>
        `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)}`,
    );
    return `{{ ${entries.join(", ")} }}`;
  }
  return `{${ctx.needHelper("styleToObject")}(${templateLiteral(parts)})}`;
}

/**
 * `"font-size: 12px; color: red"` → `{ fontSize: "12px", color: "red" }`.
 * The same code is emitted into generated files that need it at runtime
 * (see STYLE_TO_OBJECT_SOURCE), so keep them in sync.
 */
export function styleToObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    // an empty --x is a value of its own; React only writes it as " "
    if (prop === "" || (value === "" && !prop.startsWith("--"))) continue;
    const key = prop.startsWith("--")
      ? prop
      : prop
          .toLowerCase()
          .replace(/^-ms-/, "ms-")
          .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key] = value || " ";
  }
  return out;
}

/**
 * The runtime side of inline handlers: a ref callback that sets them as real
 * attributes, so the browser compiles and runs them exactly like the old page
 * did (`this` is the element, `this.form` works). React itself only takes
 * functions for events. Server rendering (and `verify`) never runs refs.
 */
/** `ok ? url : "javascript:void(0)"`: the link, and what's left without it. */
function scriptSides(
  name: string,
  code: string,
): { link: string; unless: string; rest: string } | undefined {
  if (!/javascript:/i.test(code)) return undefined;
  let e: Expression;
  try {
    e = parseExpressionAt(code, 0, { ecmaVersion: "latest" });
  } catch {
    return undefined;
  }
  if (e.type !== "ConditionalExpression") return undefined;
  const of = (n: Expression): string => code.slice(n.start, n.end);
  const isLink = (n: Expression): boolean =>
    n.type === "Literal" &&
    typeof n.value === "string" &&
    isScriptUrl(name, n.value);
  const [yes, no] = [isLink(e.consequent), isLink(e.alternate)];
  if (yes === no) return undefined;
  const test = of(e.test);
  return yes
    ? {
        link: of(e.consequent),
        unless: `!(${test})`,
        rest: of(e.alternate),
      }
    : {
        link: of(e.alternate),
        unless: test,
        rest: of(e.consequent),
      };
}

export const INLINE_HANDLERS_SOURCE = `/** Puts inline handlers (onclick="…") back on the element, so the browser runs them as before (added by ejs2react). */
function inlineHandlers(handlers: Record<string, string | undefined>) {
  return (element: Element | null) => {
    if (!element) return;
    for (const [name, code] of Object.entries(handlers)) {
      if (code === undefined) element.removeAttribute(name);
      else element.setAttribute(name, code);
    }
  };
}`;

export const IMAGE_HANDLERS_SOURCE = `/** The same for an image with onerror: also when it failed before React was ready, or its src is "" (React leaves that out). */
function imageHandlers(handlers: Record<string, string | undefined>) {
  const set = inlineHandlers(handlers);
  return (element: HTMLImageElement | null) => {
    set(element);
    if (element?.complete) element.decode().catch(() => element.dispatchEvent(new Event("error")));
  };
}`;

export const STYLE_TO_OBJECT_SOURCE = `/** Turns a CSS string into a React style object (added by ejs2react). */
function styleToObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    // an empty --x is a value of its own; React only writes it as " "
    if (prop === "" || (value === "" && !prop.startsWith("--"))) continue;
    const key = prop.startsWith("--")
      ? prop
      : prop.toLowerCase().replace(/^-ms-/, "ms-").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key] = value || " ";
  }
  return out;
}`;

/**
 * `<body class="app">` in app mode: the document has its own <body>, so the
 * page sets the attribute on it, and takes it off when it's gone.
 */
export const DOCUMENT_ATTRIBUTES_SOURCE = `
type DocumentAttributes = Record<string, string | undefined>;

/** Sets a page's own attributes on <html> and <body> while it's shown. */
function useDocumentAttributes(html: DocumentAttributes, body: DocumentAttributes) {
  useLayoutEffect(() => {
    const undo: (() => void)[] = [];
    const set = (element: HTMLElement, attributes: DocumentAttributes) => {
      for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined) continue;
        const before = element.getAttribute(name);
        element.setAttribute(name, value);
        undo.push(() => {
          if (before === null) element.removeAttribute(name);
          else element.setAttribute(name, before);
        });
      }
    };
    set(document.documentElement, html);
    set(document.body, body);
    return () => {
      for (const u of undo.reverse()) u();
    };
  });
}
`;

/** The call that sets them ("" when there are none). */
export function printShellAttributes(
  attributes: readonly { tag: "html" | "body"; attr: Attr }[],
): string {
  if (attributes.length === 0) return "";
  const text = (attr: Attr): string => {
    const parts = attr.value ?? [];
    return parts.every((p) => p.kind === "text")
      ? JSON.stringify(decodeHTMLAttribute(parts.map((p) => p.value).join("")))
      : templateLiteral(parts);
  };
  const object = (tag: "html" | "body"): string =>
    `{ ${sameNames(attributes.filter((a) => a.tag === tag).map((a) => a.attr))
      .map(
        (group) =>
          `${JSON.stringify(group[0].name)}: ${firstThere(group, text)}`,
      )
      .join(", ")} }`;
  return `useDocumentAttributes(${object("html")}, ${object("body")});`;
}
