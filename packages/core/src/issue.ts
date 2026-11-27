import type { Loc } from "./ir/types";

/**
 * Every problem core can report has a fixed code, so the CLI, the report and
 * tests can match on it. New codes are added by the task that first needs them.
 */
export type IssueCode =
  /** An EJS tag (`<%`, `<%=`, `<%-`) is never closed with `%>`. */
  | "UNCLOSED_TAG"
  /** An HTML element opens in one control-flow branch and closes outside it. */
  | "UNBALANCED_HTML";

/** A problem found in a template. Returned as a value, never thrown. */
export type Issue = {
  code: IssueCode;
  /** Human-readable explanation, shown in the CLI and the migration report. */
  message: string;
  /** Where in the template. Optional: some problems have no position. */
  loc?: Loc;
};
