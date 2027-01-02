// The last type errors of a component that already renders right.
//
// A template has no types: `if (user.address)`, and three lines further, in a
// callback, `user.address.city`. The page works, and strict TypeScript still
// says no. Here such places get a `!` ("it's there"), or `as any` where that
// isn't enough. Both are gone once the code is compiled: the JavaScript, and
// so what was proven, stays the same. That is checked too.

import { readFileSync, writeFileSync } from "node:fs";
import type { Issue } from "@ejs2react/core";
import { format } from "prettier";
import ts from "typescript";
import { typecheckFiles } from "./typecheck";

/** `labels[x]`: `labels` has no such key, as far as TypeScript knows. */
const NO_SUCH_KEY = 7053;
/** `style={{ enableBackground: … }}`: the object may not have that key. */
const EXTRA_KEY = 2353;
/** `let names = []`: a list of what? TypeScript wants to be told. */
const ANY_LIST = 7034;
/** `list.map((v) => …)`, and `list` is any. */
const ANY_PARAMETER = 7006;
/** "Expected 2 arguments, but got 1." */
const WRONG_COUNT = 2554;
/** "… is possibly null / undefined": a `!` says it isn't. */
const MAY_BE_MISSING = new Set([2531, 2532, 2533, 18047, 18048, 18049]);
/** One fix can bring up the next one, further in the same expression. */
const MAX_ROUNDS = 6;

type Edit = { start: number; end: number; before: string; after: string };

export type Relaxed = {
  /** Errors that are still there. */
  issues: Issue[];
  /** Files that changed → how often `as any` was needed. */
  changed: Map<string, number>;
};

/**
 * Type-check these files and repair, on disk, what can be. A file that keeps
 * an error is put back as it was: that error is what the report shows.
 */
export async function relaxTypes(paths: readonly string[]): Promise<Relaxed> {
  const first = typecheckFiles(paths);
  const before = new Map<string, string>();
  const casts = new Map<string, number>();
  let issues = first;
  let all = true; // whether `issues` is about every file
  for (let round = 0; round < MAX_ROUNDS && issues.length > 0; round++) {
    const edited: string[] = [];
    for (const [file, found] of byFile(issues)) {
      const source = readFileSync(file, "utf8");
      const edits = outermost(editsFor(source, found));
      if (edits.length === 0) continue;
      if (!before.has(file)) before.set(file, source);
      const any = edits.filter((e) => / as any|: any/.test(e.after)).length;
      casts.set(file, (casts.get(file) ?? 0) + any);
      writeFileSync(file, apply(source, edits));
      edited.push(file);
    }
    if (edited.length === 0) break;
    // errors in files without an edit stay; those files need no second look
    issues = [
      ...issues.filter((i) => !i.file || !edited.includes(i.file)),
      ...typecheckFiles(paths, edited),
    ];
    all = false;
  }
  // `!` and `any` only loosen a file, also for the files that use it: this
  // makes sure of it
  if (!all) issues = typecheckFiles(paths);
  // Put back what didn't work out, until the rest is right without it
  const changed = new Map<string, number>();
  const failed = new Set(byFile(issues).keys());
  for (const [file, source] of before) {
    const now = readFileSync(file, "utf8");
    if (failed.has(file) || !(await sameJavaScript(source, now))) {
      writeFileSync(file, source);
      continue;
    }
    writeFileSync(file, await format(now, { parser: "typescript" }));
    changed.set(file, casts.get(file) ?? 0);
  }
  // TypeScript writes every path with "/"; the caller gets its own back
  const own = new Map(paths.map((p) => [p.replaceAll("\\", "/"), p]));
  return {
    issues: first.filter((i) => i.file === undefined || !changed.has(i.file)),
    changed: new Map([...changed].map(([p, n]) => [own.get(p) ?? p, n])),
  };
}

function byFile(issues: readonly Issue[]): Map<string, Issue[]> {
  const out = new Map<string, Issue[]>();
  for (const i of issues)
    if (i.file !== undefined && i.loc)
      out.set(i.file, [...(out.get(i.file) ?? []), i]);
  return out;
}

function editsFor(source: string, issues: readonly Issue[]): Edit[] {
  const file = ts.createSourceFile(
    "component.tsx",
    source,
    ts.ScriptTarget.Latest,
    true, // set each node's parent
    ts.ScriptKind.TSX,
  );
  return issues.flatMap((issue): Edit[] => {
    const code = Number(/^TS(\d+)/.exec(issue.message)?.[1]);
    if (!issue.loc) return [];
    const at = nodeAt(file, issue.loc.start, issue.loc.end);
    if (code === ANY_LIST && at && ts.isVariableDeclaration(at.parent))
      return at.parent.type
        ? []
        : [
            {
              start: at.getStart(file),
              end: at.getEnd(),
              before: "",
              after: ": any[]",
            },
          ];
    // (v) => …: of what type?
    if (code === ANY_PARAMETER && at) {
      const p = ts.isParameter(at) ? at : at.parent;
      return ts.isParameter(p) ? [typedParameter(p, file)] : [];
    }
    // helper(x), and its code names two parameters: the call is fine
    if (code === WRONG_COUNT && at) {
      const call = callAround(at);
      if (call) {
        const [start, end] = [
          call.expression.getStart(file),
          call.expression.getEnd(),
        ];
        return [{ start, end, before: "(", after: " as any)" }];
      }
    }
    // said again where it's used: the line above sees to it
    if (code === 7005) return [];
    const target =
      at && ts.isElementAccessExpression(at) && code === NO_SUCH_KEY
        ? at.expression
        : at &&
            code === EXTRA_KEY &&
            ts.isObjectLiteralExpression(at.parent.parent)
          ? at.parent.parent
          : at && valueOf(at);
    if (!target) return [];
    const [start, end] = [target.getStart(file), target.getEnd()];
    if (MAY_BE_MISSING.has(code) && target === at)
      return ts.isLeftHandSideExpression(target)
        ? [{ start, end, before: "", after: "!" }]
        : [{ start, end, before: "(", after: ")!" }];
    return [{ start, end, before: "(", after: " as any)" }];
  });
}

/** `(v) =>` and `v =>` → `(v: any) =>`. */
function typedParameter(p: ts.ParameterDeclaration, file: ts.SourceFile): Edit {
  const [start, end] = [p.getStart(file), p.getEnd()];
  const bare =
    ts.isArrowFunction(p.parent) && p.parent.getStart(file) === start;
  return bare
    ? { start, end, before: "(", after: ": any)" }
    : { start, end, before: "", after: ": any" };
}

/** The call an error about its arguments is in. */
function callAround(n: ts.Node): ts.CallExpression | undefined {
  for (let at = n; !ts.isSourceFile(at); at = at.parent)
    if (ts.isCallExpression(at)) return at;
  return undefined;
}

/** The node the error is on: the largest one with exactly this place. */
function nodeAt(
  file: ts.SourceFile,
  start: number,
  end: number,
): ts.Node | undefined {
  let found: ts.Node | undefined;
  const visit = (n: ts.Node): void => {
    if (n.getStart(file) > start || n.getEnd() < end) return;
    if (!found && n.getStart(file) === start && n.getEnd() === end) found = n;
    if (!found) ts.forEachChild(n, visit);
  };
  visit(file);
  return found;
}

/** The value to give another type; undefined: this isn't about a value. */
function valueOf(n: ts.Node): ts.Expression | undefined {
  const { parent } = n;
  // {x} between two tags
  if (ts.isJsxExpression(n)) return n.expression;
  // { ...x }: the error is on all of it
  if (ts.isSpreadAssignment(n)) return n.expression;
  // Math.max(...xs)
  if (ts.isSpreadElement(n)) return n.expression;
  // <Card {...props} />: the error is on `Card`
  if (ts.isJsxOpeningLikeElement(parent) && parent.tagName === n)
    return parent.attributes.properties.find(ts.isJsxSpreadAttribute)
      ?.expression;
  // <Card title={x} />: the error is on `title`
  if (ts.isJsxAttribute(parent) && parent.name === n)
    return parent.initializer && ts.isJsxExpression(parent.initializer)
      ? parent.initializer.expression
      : undefined;
  // { title: x }, const a: string = x
  if (
    (ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent)) &&
    parent.name === n
  )
    return parent.initializer;
  // x.name, where x has no `name`
  if (ts.isPropertyAccessExpression(parent) && parent.name === n)
    return parent.expression;
  if (!ts.isExpression(n) || ts.isJsxOpeningLikeElement(n)) return undefined;
  // the left of `a = b`: b is what doesn't fit
  if (
    ts.isBinaryExpression(parent) &&
    parent.left === n &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  )
    return parent.right;
  // a === "x", which TypeScript thinks can't be: one side is enough
  if (
    ts.isBinaryExpression(n) &&
    n.operatorToken.kind >= ts.SyntaxKind.FirstBinaryOperator &&
    n.operatorToken.kind <= ts.SyntaxKind.LastBinaryOperator
  )
    return n.left;
  return n;
}

/** One edit per place, and none inside another: the next round sees to those. */
function outermost(edits: readonly Edit[]): Edit[] {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Edit[] = [];
  for (const e of sorted) {
    const last = out.at(-1);
    if (!last || e.start >= last.end) out.push(e);
  }
  return out;
}

function apply(source: string, edits: readonly Edit[]): string {
  let out = source;
  for (const e of [...edits].reverse())
    out = `${out.slice(0, e.start)}${e.before}${out.slice(e.start, e.end)}${e.after}${out.slice(e.end)}`;
  return out;
}

/** Without their types, are these the same program? */
async function sameJavaScript(a: string, b: string): Promise<boolean> {
  const plain = (code: string): Promise<string> =>
    format(
      ts.transpileModule(code, {
        fileName: "component.tsx",
        compilerOptions: {
          target: ts.ScriptTarget.ESNext,
          jsx: ts.JsxEmit.ReactJSX,
        },
      }).outputText,
      { parser: "babel" },
    );
  return (await plain(a)) === (await plain(b));
}
