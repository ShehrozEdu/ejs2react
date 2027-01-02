import type { Loc } from "./ir/types";

/**
 * Every problem core can report has a fixed code, so the CLI, the report and
 * tests can match on it. New codes are added by the task that first needs them.
 */
export type IssueCode =
  // ── parse errors (the template can't be converted) ──
  /** An EJS tag (`<%`, `<%=`, `<%-`) is never closed with `%>`. */
  | "UNCLOSED_TAG"
  /** An HTML element opens in one control-flow branch and closes outside it. */
  | "UNBALANCED_HTML"
  /** The JavaScript inside the scriptlets doesn't parse. */
  | "JS_SYNTAX_ERROR"
  /** A block (while, switch, function…) wraps HTML; no JSX form for it yet. */
  | "UNSUPPORTED_BLOCK"
  /** EJS where JSX can't follow: a tag name, an attribute name, inside <script>… */
  | "UNSUPPORTED_EJS_POSITION"
  /** `include("x")` points at a file that doesn't exist. */
  | "INCLUDE_NOT_FOUND"
  // ── generator warnings (converted, but a human should look) ──
  /** `<%- %>` raw HTML became dangerouslySetInnerHTML. */
  | "RAW_HTML"
  /** An inline `onclick="…"` handler was dropped (React can't take strings). */
  | "INLINE_EVENT_HANDLER"
  /** An element closed once too often, or not at all: done as a browser does it. */
  | "REPAIRED_HTML"
  /** `href="<%- x %>"`: a quote in x isn't escaped in the old page. */
  | "RAW_ATTRIBUTE"
  /** A `key` or `ref` attribute: React uses those names itself and never renders them. */
  | "RESERVED_ATTRIBUTE"
  /** A scriptlet with no HTML inside was kept as plain code. */
  | "KEPT_CODE"
  /** A value got the type `any`: strict TypeScript doesn't accept how it's used. */
  | "LOOSE_TYPE"
  /** With some data the server serves the old page (ADR-079). */
  | "SERVED_AS_EJS"
  /** App mode: attributes on <html>/<body> can't be rendered by a component. */
  | "DOCUMENT_ATTRIBUTES"
  /** App mode: an inline <script> won't run when React renders it in the browser. */
  | "LEGACY_SCRIPT"
  /** The generated TSX didn't parse (a bug, or an expression we can't handle). */
  | "GENERATE_FAILED"
  // ── verifier ──
  /** The original EJS template threw while rendering. */
  | "EJS_RENDER_FAILED"
  /** The generated component failed to compile or threw while rendering. */
  | "REACT_RENDER_FAILED"
  /** Something (a helper) reads a field that isn't in the page's props. */
  | "UNDETECTED_FIELD"
  /** An element where HTML doesn't allow it: a browser moves it, React doesn't. */
  | "INVALID_NESTING"
  /** `tsc` found a type error in the generated TSX (cli). */
  | "TYPE_ERROR"
  /** Checking a hand-written component: no data given, and none can be inferred. */
  | "NEEDS_DATA"
  /** The AI fixer's model couldn't be reached, or gave no usable reply. */
  | "AI_FAILED";

/** A problem found in a template. Returned as a value, never thrown. */
export type Issue = {
  code: IssueCode;
  /** Human-readable explanation, shown in the CLI and the migration report. */
  message: string;
  /** Where in the template. Optional: some problems have no position. */
  loc?: Loc;
  /** Which template, when more than one is involved (page + partials). */
  file?: string;
};
