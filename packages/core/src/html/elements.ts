// Facts about HTML elements, shared by the generator and the verifier's
// normalizer, so both treat whitespace and boolean attributes the same way.

/**
 * Elements laid out as blocks by default. Whitespace next to them (or at the
 * start/end inside them) is never rendered, so it can be dropped safely.
 */
export const BLOCK_ELEMENTS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "br",
  "caption",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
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
  "head",
  "header",
  "hgroup",
  "hr",
  "html",
  "li",
  "link",
  "main",
  "menu",
  "meta",
  "nav",
  "ol",
  "optgroup",
  "option",
  "p",
  "pre",
  "script",
  "section",
  "style",
  "summary",
  "table",
  "tbody",
  "td",
  "template",
  "tfoot",
  "th",
  "thead",
  "title",
  "tr",
  "ul",
  "base",
  "noscript",
  "source",
  "track",
]);

/** Elements whose text keeps its exact whitespace. */
export const PRESERVE_WHITESPACE: ReadonlySet<string> = new Set([
  "pre",
  "textarea",
  "script",
  "style",
  "listing",
  "plaintext",
]);

/** Where React refuses `javascript:` and writes an error in its place. */
const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  "action",
  "formaction",
  "href",
  "src",
  "xlink:href",
]);

/** `javascript:void(0)`, as a browser reads it: spaces and case don't matter. */
export const isScriptUrl = (name: string, value: string): boolean =>
  URL_ATTRIBUTES.has(name) &&
  /^javascript:/i.test(value.replace(/[\0-\x20]/g, ""));

/** Attributes whose presence is the value (`disabled`, `checked`…). */
export const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disablepictureinpicture",
  "disableremoteplayback",
  "disabled",
  "formnovalidate",
  "hidden",
  "inert",
  "ismap",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
]);

/** Attributes that say "true" or "false" (React types them as booleans). */
export const TRUE_OR_FALSE = new Set([
  "aria-atomic",
  "aria-busy",
  "aria-checked",
  "aria-disabled",
  "aria-expanded",
  "aria-hidden",
  "aria-modal",
  "aria-multiline",
  "aria-multiselectable",
  "aria-pressed",
  "aria-readonly",
  "aria-required",
  "aria-selected",
  "contenteditable",
  "draggable",
  "spellcheck",
]);

/** ARIA attributes that hold a number (React types them so). */
export const NUMERIC_ARIA = new Set([
  "aria-valuemax",
  "aria-valuemin",
  "aria-valuenow",
  "aria-level",
  "aria-colcount",
  "aria-colindex",
  "aria-colspan",
  "aria-posinset",
  "aria-rowcount",
  "aria-rowindex",
  "aria-rowspan",
  "aria-setsize",
]);

/**
 * `inline-flex`, `sm:inline-block` (Tailwind), `d-md-inline`, `list-inline-item`
 * (Bootstrap), `inline-form`: a space too many never shows, one too few does.
 */
const INLINE_CLASS = /(?:^|[\s:_-])inline(?=[\s_-]|$)/;

/**
 * Is it laid out as a block? Its class or style may say it's in the line
 * after all: `<div class="inline-flex">`. The space before it is visible then.
 */
export function isBlock(
  tag: string,
  className: string,
  style: string,
): boolean {
  return (
    BLOCK_ELEMENTS.has(tag) &&
    !INLINE_CLASS.test(className) &&
    !/display\s*:\s*inline/i.test(style)
  );
}

/** Never drawn: the text around it meets as if it weren't there. */
const NOT_DRAWN: ReadonlySet<string> = new Set([
  "base",
  "link",
  "meta",
  "noscript",
  "script",
  "source",
  "style",
  "template",
  "title",
  "track",
]);

/** In the line of text, as one box: spaces at its inner edges don't show. */
const BOXES: ReadonlySet<string> = new Set([
  "audio",
  "button",
  "canvas",
  "embed",
  "iframe",
  "img",
  "input",
  "math",
  "meter",
  "object",
  "progress",
  "select",
  "svg",
  "textarea",
  "video",
]);
const BOX_CLASS =
  /(?:^|\s)(?:[\w-]+:)*(?:d-(?:\w+-)?)?inline-(?:block|flex|grid|table)(?=\s|$)/;

/** How an element takes part in the text around it. */
export function layoutOf(
  tag: string,
  className: string,
  style: string,
  /** What the app's CSS says (html/css.ts). */
  display?: "inline" | "box",
): "block" | "box" | "inline" | "none" {
  if (NOT_DRAWN.has(tag)) return "none";
  if (display) return BOXES.has(tag) ? "box" : display;
  if (isBlock(tag, className, style)) return "block";
  return BOXES.has(tag) ||
    BOX_CLASS.test(className) ||
    /display\s*:\s*inline-/i.test(style)
    ? "box"
    : "inline";
}

/**
 * Can React write an attribute with this name? Others only come from a
 * mistake, like quotes in the middle of a value: `style="a:url(\"b c\")"`.
 */
export const isAttributeName = (name: string): boolean =>
  ATTRIBUTE_NAME.test(name);

// the very characters React allows: not an em dash, for one
const START =
  ":A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD";
const ATTRIBUTE_NAME = new RegExp(
  `^[${START}](?:[${START}\\-.0-9\\u00B7\\u203F-\\u2040]|[\\u0300-\\u036F])*$`,
);
