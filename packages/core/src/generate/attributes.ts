// HTML attributes → JSX props.
//   class → className, for → htmlFor, style="a: b" → style={{ a: "b" }}, …

import { parseExpressionAt, type Expression } from "acorn";
import { decodeHTMLAttribute } from "entities";
import type { Attr, AttrPart } from "../ir/types";
import type { Issue } from "../issue";
import { NUMERIC_ARIA, TRUE_OR_FALSE } from "../html/elements";
import { BOOLEAN_ATTRIBUTES } from "../html/elements";
import { printed } from "./printed";

/** HTML names whose React prop name differs (lowercase HTML → React). */
const RENAMED: Readonly<Record<string, string>> = {
  class: "className",
  for: "htmlFor",
  "accept-charset": "acceptCharset",
  accesskey: "accessKey",
  allowfullscreen: "allowFullScreen",
  autocapitalize: "autoCapitalize",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  autoplay: "autoPlay",
  cellpadding: "cellPadding",
  cellspacing: "cellSpacing",
  charset: "charSet",
  colspan: "colSpan",
  contenteditable: "contentEditable",
  crossorigin: "crossOrigin",
  datetime: "dateTime",
  enctype: "encType",
  enterkeyhint: "enterKeyHint",
  formaction: "formAction",
  formenctype: "formEncType",
  formmethod: "formMethod",
  formnovalidate: "formNoValidate",
  formtarget: "formTarget",
  frameborder: "frameBorder",
  "http-equiv": "httpEquiv",
  inputmode: "inputMode",
  itemprop: "itemProp",
  itemscope: "itemScope",
  itemtype: "itemType",
  marginheight: "marginHeight",
  marginwidth: "marginWidth",
  maxlength: "maxLength",
  minlength: "minLength",
  nomodule: "noModule",
  novalidate: "noValidate",
  playsinline: "playsInline",
  readonly: "readOnly",
  referrerpolicy: "referrerPolicy",
  rowspan: "rowSpan",
  spellcheck: "spellCheck",
  srcdoc: "srcDoc",
  srclang: "srcLang",
  srcset: "srcSet",
  tabindex: "tabIndex",
  usemap: "useMap",
  "xlink:href": "xlinkHref",
  "xml:lang": "xmlLang",
  "xml:space": "xmlSpace",
};

/** Form fields: React wants `defaultValue` / `defaultChecked` for initial values. */
const UNCONTROLLED: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    input: { value: "defaultValue", checked: "defaultChecked" },
    select: { value: "defaultValue" },
  };

const JSX_NAME = /^[A-Za-z_][\w.-]*(:[\w.-]+)?$/;

export type AttrContext = {
  tag: string;
  /** The element's static `type` attribute, lowercased (for <input>). */
  inputType?: string;
  inSvg: boolean;
  warn: (issue: Issue) => void;
  needHelper: (name: "styleToObject") => void;
  /**
   * An inline handler (`onclick="…"`): its name and its code as a JS
   * expression (a string). The element puts them back with a ref.
   */
  inlineHandler: (name: string, code: string) => void;
};

/** One HTML attribute → JSX attribute source (or "" when dropped). */
export function printAttribute(a: Attr, ctx: AttrContext): string {
  const lower = a.name.toLowerCase();

  if (/^on[a-z]+$/.test(lower)) {
    ctx.warn({
      code: "INLINE_EVENT_HANDLER",
      message: `Kept the inline handler ${a.name}="${a.value ? partsText(a.value) : ""}": a ref puts it back on the element, and the browser runs it as before. Consider rewriting it as a React prop (onClick={…}).`,
      loc: a.loc,
    });
    const value = a.value ?? [];
    const [only] = value;
    const code =
      value.length === 0
        ? '""'
        : value.length === 1 && only?.kind === "text"
          ? JSON.stringify(decodeHTMLAttribute(only.value))
          : value.length === 1 && only?.kind === "expr"
            ? `String(${only.code})`
            : templateLiteral(value);
    ctx.inlineHandler(
      lower,
      a.when === undefined ? code : `${a.when} ? ${code} : undefined`,
    );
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

  // Boolean attributes: presence means true, whatever the value says.
  if (BOOLEAN_ATTRIBUTES.has(lower))
    return a.when === undefined ? name : `${name}={${asBoolean(a.when)}}`;

  const value = a.value ?? [];
  let printed =
    lower === "style" && a.value !== null
      ? styleValue(a.value, ctx)
      : NUMERIC_PROPS.has(name)
        ? numericValue(name, value)
        : printValue(value, name);
  // Only there when the condition holds: React leaves out `undefined` props.
  if (a.when !== undefined)
    printed = `{${a.when} ? ${unbrace(printed)} : undefined}`;
  return JSX_NAME.test(name)
    ? `${name}=${printed}`
    : `{...{ ${JSON.stringify(name)}: ${unbrace(printed)} }}`;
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
  if (ctx.inSvg && name.includes("-"))
    return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return ctx.inSvg ? name : lower;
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
  ...NUMERIC_ARIA,
]);

function numericValue(name: string, parts: readonly AttrPart[]): string {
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
      : printValue(parts, name);
  if (parts.length === 1 && only?.kind === "expr")
    return `{Number(${only.code})}`;
  return printValue(parts, name);
}

/**
 * `title="<%= x %>"`: EJS prints `title=""` for null and undefined, React
 * leaves the attribute out. In aria-* and data-*, React prints true and
 * false like EJS does.
 */
function wholeValue(code: string, name: string): string {
  if (TRUE_OR_FALSE.has(name.toLowerCase())) return code;
  const text = /^(aria|data)-/.test(name) ? code : printed(code);
  return text === code ? orEmpty(code) : text;
}

/** An attribute value as JSX: `"static"`, `{expr}` or {`a ${b}`}. */
function printValue(parts: readonly AttrPart[], name: string): string {
  const [only] = parts;
  if (parts.length === 0) return '""';
  if (parts.length === 1 && only?.kind === "text") {
    // JSX attribute strings decode entities but can't hold a raw `"`.
    return `"${only.value.replace(/"/g, "&quot;")}"`;
  }
  // `c[1]` may be missing or a number: as text, like EJS prints it
  if (parts.length === 1 && only?.kind === "expr" && !/\]$/.test(only.code))
    return `{${wholeValue(only.code, name)}}`;
  return `{${templateLiteral(parts)}}`;
}

/**
 * Parts → a JS template literal: [text "btn ", expr size] → `btn ${size ?? ""}`.
 * EJS prints "" for undefined and null; a template literal would print
 * "undefined", hence `?? ""`.
 */
export function templateLiteral(parts: readonly AttrPart[]): string {
  const body = parts
    .map((p) =>
      p.kind === "text"
        ? escapeTemplate(decodeHTMLAttribute(p.value))
        : `\${${orEmpty(p.code)}}`,
    )
    .join("");
  return `\`${body}\``;
}

/**
 * `x ?? ""`, with parentheses unless x is a path or a simple call. Left as
 * `x` when its syntax can't be nullish (`a ? 'b' : ''`, `n + 1`, `'x'`):
 * TypeScript rejects a `??` it can see is dead (TS2869).
 */
function orEmpty(code: string): string {
  const c = code.trim();
  let node: Expression;
  try {
    node = parseExpressionAt(c, 0, { ecmaVersion: "latest" });
  } catch {
    return `(${c}) ?? ""`;
  }
  if (neverNullish(node)) return c;
  return /^[\w$.]+(\([^()]*\))?$/.test(c) ? `${c} ?? ""` : `(${c}) ?? ""`;
}

/** TypeScript's syntactic "never nullish" (the cases TS2869 flags). */
function neverNullish(e: Expression): boolean {
  switch (e.type) {
    case "Literal":
      return e.value !== null;
    case "TemplateLiteral":
    case "ArrayExpression":
    case "ObjectExpression":
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "ClassExpression":
    case "UnaryExpression":
    case "UpdateExpression":
    case "BinaryExpression":
      return true;
    case "ConditionalExpression":
      return neverNullish(e.consequent) && neverNullish(e.alternate);
    case "ParenthesizedExpression":
      return neverNullish(e.expression);
    default:
      return false;
  }
}

export function escapeTemplate(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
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

function unbrace(printed: string): string {
  return printed.startsWith("{") ? printed.slice(1, -1) : printed;
}

function partsText(parts: readonly AttrPart[]): string {
  return parts
    .map((p) => (p.kind === "text" ? p.value : `<%= ${p.code} %>`))
    .join("");
}

// ── style ──────────────────────────────────────────────────────────────────

function styleValue(parts: readonly AttrPart[], ctx: AttrContext): string {
  if (parts.every((p) => p.kind === "text")) {
    const css = decodeHTMLAttribute(
      parts.map((p) => p.value).join(""), // `every` narrowed parts to text parts
    );
    const entries = Object.entries(styleToObject(css)).map(
      ([k, v]) =>
        `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)}`,
    );
    return `{{ ${entries.join(", ")} }}`;
  }
  ctx.needHelper("styleToObject");
  return `{styleToObject(${templateLiteral(parts)})}`;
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
    if (prop === "" || value === "") continue;
    const key = prop.startsWith("--")
      ? prop
      : prop
          .toLowerCase()
          .replace(/^-ms-/, "ms-")
          .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key] = value;
  }
  return out;
}

/**
 * The runtime side of inline handlers: a ref callback that sets them as real
 * attributes, so the browser compiles and runs them exactly like the old page
 * did (`this` is the element, `this.form` works). React itself only takes
 * functions for events. Server rendering (and `verify`) never runs refs.
 */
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

export const STYLE_TO_OBJECT_SOURCE = `/** Turns a CSS string into a React style object (added by ejs2react). */
function styleToObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    if (prop === "" || value === "") continue;
    const key = prop.startsWith("--")
      ? prop
      : prop.toLowerCase().replace(/^-ms-/, "ms-").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key] = value;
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
  const object = (tag: "html" | "body"): string =>
    `{ ${attributes
      .filter((a) => a.tag === tag)
      .map(({ attr }) => {
        const parts = attr.value ?? [];
        const value = parts.every((p) => p.kind === "text")
          ? JSON.stringify(
              decodeHTMLAttribute(parts.map((p) => p.value).join("")),
            )
          : templateLiteral(parts);
        return `${JSON.stringify(attr.name)}: ${attr.when === undefined ? value : `${attr.when} ? ${value} : undefined`}`;
      })
      .join(", ")} }`;
  return `useDocumentAttributes(${object("html")}, ${object("body")});`;
}
