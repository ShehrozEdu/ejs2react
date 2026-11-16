// Public entry point of @ejs2react/core.
// Everything the CLI and the playground may use is re-exported from here.

export const VERSION = "0.0.0";

export { assertNever } from "./ir/types";
export type { Attr, AttrPart, Loc, Node } from "./ir/types";
