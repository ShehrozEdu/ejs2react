// Recognizing `include("path", { args })` calls, and splicing ("inlining")
// layout partials into the page that includes them (ADR-021).

import {
  parseExpressionAt,
  tokenizer,
  tokTypes,
  type ObjectExpression,
  type Token,
} from "acorn";
import { componentName } from "../generate/naming";
import type { Issue } from "../issue";
import { err, ok, type Result } from "../result";
import { dirname, relativePath, resolveIncludePath } from "../paths";
import { tokenizeEjs, type EjsToken } from "./ejs/tokenize";

export type IncludeCall = {
  path: string;
  /** Source of the second argument, if any. */
  args?: string;
  /** The second argument when it is an object literal. */
  object?: ObjectExpression;
};

/** `include('a', { b })` → { path: "a", args: "{ b }" }; anything else → undefined. */
export function parseIncludeCall(code: string): IncludeCall | undefined {
  const c = code.trim();
  if (!c.startsWith("include")) return undefined;
  try {
    const e = parseExpressionAt(c, 0, { ecmaVersion: "latest" });
    if (c.slice(e.end).trim() !== "") return undefined;
    if (
      e.type !== "CallExpression" ||
      e.callee.type !== "Identifier" ||
      e.callee.name !== "include"
    ) {
      return undefined;
    }
    const [path, args] = e.arguments;
    if (path?.type !== "Literal" || typeof path.value !== "string")
      return undefined;
    const call: IncludeCall = { path: path.value };
    if (args) {
      call.args = c.slice(args.start, args.end);
      if (args.type === "ObjectExpression") call.object = args;
    }
    return call;
  } catch {
    return undefined;
  }
}

/** Gives the source of partials that should be spliced in, else undefined. */
export type InlineSource = (templatePath: string) => string | undefined;
/** Does this partial, or one in it, use this name? */
export type Mentions = (templatePath: string, name: string) => boolean;

/**
 * Replace includes of layout partials with the partial's own tokens.
 * - Include args become locals with unique names (`headTitle`), and the
 *   partial's code is renamed to match, so they can't clash with page props.
 * - Includes *inside* the partial are rewritten relative to the page, and get
 *   the args too: EJS gives a partial all its parent has.
 */
export function inlinePartials(
  tokens: readonly EjsToken[],
  file: string,
  inline: InlineSource,
  used: Set<string> = new Set(),
  depth = 0,
  mentions: Mentions = () => true,
): Result<EjsToken[], Issue> {
  const out: EjsToken[] = [];
  for (const t of tokens) {
    const call = t.kind === "output" ? parseIncludeCall(t.code) : undefined;
    const target = call ? resolveIncludePath(file, call.path) : undefined;
    const source = target !== undefined ? inline(target) : undefined;
    if (!call || target === undefined || source === undefined) {
      out.push(t);
      continue;
    }
    if (depth > 20) {
      return err({
        code: "UNBALANCED_HTML",
        message: `Layout partials include each other too deeply (${target}).`,
        loc: t.loc,
      });
    }
    if (call.args !== undefined && !call.object) {
      return err({
        code: "UNBALANCED_HTML",
        message: `${target} is a layout partial (it opens or closes the page's tags), but its include args aren't an object literal, so it can't be inlined.`,
        loc: t.loc,
      });
    }

    const tokenized = tokenizeEjs(source);
    if (!tokenized.ok) return err({ ...tokenized.error, file: target });
    const inner = inlinePartials(
      tokenized.value,
      target,
      inline,
      used,
      depth + 1,
      mentions,
    );
    if (!inner.ok) return inner;

    // include args → `const headTitle = (…);`, and `title` → `headTitle` inside
    const renames = new Map<string, string>();
    for (const prop of call.object?.properties ?? []) {
      if (
        prop.type !== "Property" ||
        prop.computed ||
        prop.key.type !== "Identifier" ||
        call.args === undefined
      ) {
        return err({
          code: "UNBALANCED_HTML",
          message: `Can't inline ${target}: unsupported include argument.`,
          loc: t.loc,
        });
      }
      const local = uniqueName(
        `${lowerFirst(componentName(target))}${upperFirst(prop.key.name)}`,
        used,
      );
      renames.set(prop.key.name, local);
      const value = call.args.slice(
        prop.value.start - (call.object?.start ?? 0),
        prop.value.end - (call.object?.start ?? 0),
      );
      out.push({
        kind: "scriptlet",
        code: ` const ${local} = (${value}); `,
        codeStart: t.loc.start,
        loc: t.loc,
      });
    }
    for (const it of inner.value) {
      out.push(
        rebase(rename(it, renames), target, file, (path) =>
          [...renames].filter(([name]) => mentions(path, name)),
        ),
      );
    }
  }
  return ok(out);
}

/** Point a non-inlined include inside the partial at the same file, from the page. */
function rebase(
  t: EjsToken,
  partial: string,
  page: string,
  /** What it gets from the partial it's in: name → the local that holds it. */
  inherited: (path: string) => [name: string, local: string][],
): EjsToken {
  if (t.kind !== "output") return t;
  const call = parseIncludeCall(t.code);
  if (!call) return t;
  const absolute = resolveIncludePath(partial, call.path);
  const fromPage = relativePath(dirname(page), absolute);
  const quoted = JSON.stringify(fromPage);
  const own = new Set(
    call.object?.properties.map((p) =>
      p.type === "Property" && p.key.type === "Identifier" ? p.key.name : "",
    ),
  );
  const given =
    call.args === undefined || call.object
      ? inherited(absolute)
          .filter(([name]) => !own.has(name))
          .map(([name, local]) => `${name}: ${local}`)
      : [];
  const rest = call.args?.trim().slice(1, -1).trim();
  const args =
    given.length > 0
      ? `{ ${[...given, ...(rest ? [rest] : [])].join(", ")} }`
      : call.args;
  return {
    ...t,
    code: `include(${quoted}${args !== undefined ? `, ${args}` : ""})`,
  };
}

function rename(t: EjsToken, renames: ReadonlyMap<string, string>): EjsToken {
  if (renames.size === 0 || t.kind === "text") return t;
  const code = replaceLocals(t.code, (name) => renames.get(name));
  return { ...t, code: renameIdentifiers(code, renames) };
}

/**
 * `locals.user` → `user`: the same value, and after `if (locals.user)`
 * TypeScript knows `user` is there. Left alone when the template has a
 * variable or parameter of that name somewhere.
 */
export function plainLocals(tokens: readonly EjsToken[]): EjsToken[] {
  const code = tokens.map((t) => (t.kind === "text" ? "" : t.code)).join("\n");
  const declared = (name: string): boolean => {
    const n = name.replaceAll("$", "\\$");
    return new RegExp(
      `\\b(?:const|let|var|function)\\b(?:(?!\\b(?:of|in)\\b)[^;=])*\\b${n}\\b|(?<!\\b(?:if|for|while|switch)\\s*)\\([^()]*\\b${n}\\b[^()]*\\)\\s*(?:=>|\\{)|\\b${n}\\s*=>`,
    ).test(code);
  };
  return tokens.map((t) =>
    t.kind === "text" || !t.code.includes("locals")
      ? t
      : {
          ...t,
          code: replaceLocals(t.code, (name) =>
            name === "hasOwnProperty" || declared(name) ? undefined : name,
          ),
        },
  );
}

/** Replace `locals.name` by what `to(name)` gives (undefined: leave it). */
function replaceLocals(
  code: string,
  to: (name: string) => string | undefined,
): string {
  let out = "";
  let last = 0;
  const seen: Token[] = [];
  try {
    for (const tok of tokenizer(code, { ecmaVersion: "latest" })) {
      const [before, locals, dot] =
        seen.slice(-3).length === 3
          ? seen.slice(-3)
          : [undefined, ...seen.slice(-2)];
      const isDot = (t: Token | undefined) =>
        t?.type === tokTypes.dot || t?.type === tokTypes.questionDot;
      if (
        tok.type === tokTypes.name &&
        isDot(dot) &&
        locals &&
        code.slice(locals.start, locals.end) === "locals" &&
        !isDot(before)
      ) {
        const name = to(code.slice(tok.start, tok.end));
        if (name !== undefined) {
          out += code.slice(last, locals.start) + name;
          last = tok.end;
        }
      }
      seen.push(tok);
    }
  } catch {
    return code;
  }
  return out + code.slice(last);
}

/**
 * Rename identifier tokens (not `.property` names). Works on code fragments
 * like `if (user) {`, because acorn's tokenizer doesn't need whole programs.
 * An object's key keeps its name: `{ title }` → `{ title: headTitle }`.
 */
export function renameIdentifiers(
  code: string,
  renames: ReadonlyMap<string, string>,
): string {
  let out = "";
  let last = 0;
  let prev: Token | undefined;
  /** The brackets we're in; "{" is an object (or a block). */
  const open: string[] = [];
  try {
    const tokens = [...tokenizer(code, { ecmaVersion: "latest" })];
    for (const [i, tok] of tokens.entries()) {
      const mark = code.slice(tok.start, tok.end);
      if (["{", "${", "(", "["].includes(mark)) open.push(mark);
      else if (["}", ")", "]"].includes(mark)) open.pop();
      // (acorn's Token type has no `value`; the source slice is the name)
      const name =
        tok.type === tokTypes.name
          ? renames.get(code.slice(tok.start, tok.end))
          : undefined;
      const isProperty =
        prev?.type === tokTypes.dot || prev?.type === tokTypes.questionDot;
      const next = tokens[i + 1]?.type;
      const startsEntry =
        open.at(-1) === "{" &&
        (prev?.type === tokTypes.braceL || prev?.type === tokTypes.comma);
      const isKey = startsEntry && next === tokTypes.colon;
      const isShorthand =
        startsEntry && (next === tokTypes.comma || next === tokTypes.braceR);
      if (name !== undefined && !isProperty && !isKey) {
        out +=
          code.slice(last, tok.start) +
          (isShorthand ? `${code.slice(tok.start, tok.end)}: ${name}` : name);
        last = tok.end;
      }
      prev = tok;
    }
  } catch {
    return code; // a fragment the tokenizer can't read: leave it alone
  }
  return out + code.slice(last);
}

function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let i = 2; used.has(name); i++) name = `${base}${i}`;
  used.add(name);
  return name;
}

const lowerFirst = (s: string): string =>
  s.charAt(0).toLowerCase() + s.slice(1);
const upperFirst = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Does this partial leave the document open (a header that opens <html> or
 * <body> without closing it)? Such partials only make sense spliced in.
 */
export function opensDocument(source: string): boolean {
  for (const tag of ["html", "body"]) {
    const opens = new RegExp(`<${tag}[\\s>]`, "i").test(source);
    const closes = new RegExp(`</${tag}\\s*>`, "i").test(source);
    if (opens && !closes) return true;
  }
  return false;
}
