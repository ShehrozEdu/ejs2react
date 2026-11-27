// Public entry point of @ejs2react/core.
// Everything the CLI and the playground may use is re-exported from here.

export const VERSION = "0.0.0";

export { assertNever } from "./ir/types";
export type { Attr, AttrPart, Loc, Node } from "./ir/types";
export { err, ok } from "./result";
export type { Result } from "./result";
export type { Issue, IssueCode } from "./issue";
export { parseTemplate } from "./parsers/parse";
export { debugPrint } from "./ir/debug";
export { visit, walk, childLists } from "./ir/walk";
export type { NodeKind, NodeOf, Visitor } from "./ir/walk";
export { inferProps, PropsInference } from "./infer/infer";
export {
  mergeInferred,
  mergeShapes,
  printShape,
  printType,
} from "./infer/types";
export type { Field, Inferred, Shape } from "./infer/types";
export {
  componentName,
  EMITTERS,
  generateComponent,
} from "./generate/component";
export type {
  ComponentParts,
  Emitter,
  GeneratedComponent,
  GenerateOptions,
  ReactVersion,
} from "./generate/component";
export type { IncludeTarget } from "./generate/jsx";
