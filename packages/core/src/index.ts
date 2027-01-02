// Public entry point of @ejs2react/core.
// Everything the CLI and the playground may use is re-exported from here.

export const VERSION = "0.0.0";

export { assertNever } from "./ir/types";
export { unwrapDocument, type Unwrapped } from "./ir/document";
export type { Attr, AttrPart, Loc, Node } from "./ir/types";
export { err, ok } from "./result";
export type { Result } from "./result";
export type { Issue, IssueCode } from "./issue";
export { parseTemplate } from "./parsers/parse";
export { debugPrint } from "./ir/debug";
export { visit, walk, childLists } from "./ir/walk";
export type { NodeKind, NodeOf, Visitor } from "./ir/walk";
export { inferProps, PropsInference } from "./infer/infer";
export type { HelperSource } from "./infer/infer";
export { isHelperGroup, opaqueFields, printedFields } from "./infer/types";
export {
  layoutName,
  layoutPath,
  type Frame,
  type Taken,
} from "./parsers/layout";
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
export type { IncludeTarget, RawHtml } from "./generate/jsx";
export { verify } from "./verify/verify";
export type {
  DatasetResult,
  HelperFunction,
  SendPage,
  VerifyInput,
  VerifyReport,
} from "./verify/verify";
export type { Missed } from "./verify/reach";
export { renderEjs } from "./verify/render-ejs";
export { renderHandlebars } from "./verify/render-hbs";
export {
  isHandlebars,
  parseHandlebars,
  partialNames,
} from "./parsers/hbs/parse";
export type { TemplateFiles } from "./verify/render-ejs";
export { majorOf, REACT_19, renderReact } from "./verify/render-react";
export type { ReactRuntime } from "./verify/render-react";
export type { ComponentModules, ReactRender } from "./verify/render-react";
export { normalizeHtml } from "./verify/normalize";
export type { NormNode } from "./verify/normalize";
export { diffTrees, formatDiff } from "./verify/diff";
export type { DomDiff } from "./verify/diff";
export { makeDatasets, TRICKY_STRING } from "./testdata/make";
export type { Dataset } from "./testdata/make";
export {
  dirname,
  joinPath,
  normalizePath,
  resolveIncludePath,
  resolvePartialPath,
} from "./paths";
export { convertTemplate } from "./convert";
export type {
  ConvertedFile,
  ConvertInput,
  ConvertResult,
  FieldTexts,
  WrittenTexts,
  GivenTexts,
  LoadTemplate,
} from "./convert";
export { combineShapes } from "./infer/types";
export { shapeOfData, shapeOfValue } from "./infer/from-data";
export { sealProps, unsealed, type SealedCalls } from "./infer/seal";
export { datasetsFromJson } from "./testdata/make";
export { fixWithAi, parseAnswer } from "./ai/fix";
export type {
  AiAttempt,
  AiData,
  AiFixInput,
  AiFixResult,
  AiProvider,
  ChatMessage,
} from "./ai/fix";
export { collectTemplates, verifyComponent } from "./verify-component";
export type { ComponentCheck, VerifyComponentInput } from "./verify-component";
export { relativePath } from "./paths";
