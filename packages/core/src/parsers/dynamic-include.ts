// `include('widgets/' + widget.type, { widget })`: a partial chosen by name
// while the page renders. A React component can't import by a computed name,
// but the partials it can be are known: the templates in that folder. So it
// becomes an if per template (ADR-050):
//
//   widget.type === "chart" ? <Chart … /> : widget.type === "stats" ? <Stats … /> …
//
// With only a name (`include(body)` in a layout): the pages the app's own
// code gives it there, when they're all written out (ADR-076).
//
// With a ternary in it (`'fields/' + (x ? 'price' : field.type)`): an if, and
// each side as above.
//
// With a path the template keeps in a const (`const path = 'a/' + b`): that.
//
// With two names (`'content/' + locale + '/' + page`): an if in an if.

import { parse, parseExpressionAt, type Expression } from "acorn";
import { assertNever, type Node } from "../ir/types";
import type { NodeOf } from "../ir/walk";
import type { Issue } from "../issue";
import { dirname, joinPath, normalizePath } from "../paths";
import { err, ok, type Result } from "../result";

/** The templates in a folder and the folders in it, as full paths. */
export type ListTemplates = (dir: string) => readonly string[];

/** The fixed texts the app gives a name, when it never gives anything else. */
export type GivenTexts = (name: string) => readonly string[] | undefined;

/** What the app's code writes for a field, anywhere: `partial: 'cover.ejs'`. */
export type FieldTexts = (field: string) => WrittenTexts | undefined;
export type WrittenTexts = {
  texts: readonly string[];
  /** It's never given anything else (a variable, a call). */
  only: boolean;
};

/** What's known of the app around the template. */
export type Choices = {
  list?: ListTemplates | undefined;
  given?: GivenTexts | undefined;
  written?: FieldTexts | undefined;
};

/** Replace every computed include by an if chain; an error when it can't be. */
export function expandDynamicIncludes(
  nodes: readonly Node[],
  file: string,
  choices: Choices,
  outside: Paths = new Map(),
): Result<Node[], Issue> {
  const out: Node[] = [];
  const paths = new Map(outside);
  const inside = (children: readonly Node[], within: Paths = paths) =>
    expandDynamicIncludes(children, file, choices, within);
  for (const n of nodes) {
    switch (n.kind) {
      case "expr": {
        const r = expand(withPath(n, paths), file, choices);
        if (!r.ok) return r;
        out.push(r.value);
        break;
      }
      case "element": {
        const children = inside(n.children);
        if (!children.ok) return children;
        out.push({ ...n, children: children.value });
        break;
      }
      case "if": {
        const then = inside(n.then);
        if (!then.ok) return then;
        const otherwise = n.else ? inside(n.else) : undefined;
        if (otherwise && !otherwise.ok) return otherwise;
        out.push({
          ...n,
          then: then.value,
          ...(otherwise ? { else: otherwise.value } : {}),
        });
        break;
      }
      case "loop": {
        const body = inside(
          n.body,
          without(paths, namesIn(`${n.item} ${n.index ?? ""}`)),
        );
        if (!body.ok) return body;
        out.push({ ...n, body: body.value });
        break;
      }
      case "code":
        notePaths(n.code, paths);
        out.push(n);
        break;
      case "text":
      case "include":
        out.push(n);
        break;
      default:
        return assertNever(n);
    }
  }
  return ok(out);
}

function expand(
  n: NodeOf<"expr">,
  file: string,
  choices: Choices,
): Result<Node, Issue> {
  const { list, given, written } = choices;
  const call = includeCall(n.code);
  if (!call) return ok(n);
  const refuse = (why: string): Result<Node, Issue> =>
    err({
      code: "UNSUPPORTED_EJS_POSITION",
      message: `The partial in \`${n.code}\` is chosen while the page renders, and ${why}. Use an if/else with a fixed name in each branch.`,
      loc: n.loc,
      file,
    });
  const split = ternaryIn(call.path.ast);
  if (split) {
    const { start, end, test, consequent, alternate } = split;
    // cover ? 'covers/' + cover : '': EJS has no template without a name
    const only =
      call.path.ast === split &&
      (isEmpty(alternate)
        ? consequent
        : isEmpty(consequent)
          ? alternate
          : undefined);
    if (only) {
      const { code } = call.path;
      const path = `${code.slice(0, start)}${code.slice(only.start, only.end)}${code.slice(end)}`;
      return expand({ ...n, code: path }, file, choices);
    }
    const side = (e: Expression) => {
      const { code } = call.path;
      const only = `${code.slice(0, start)}${code.slice(e.start, e.end)}${code.slice(end)}`;
      return expand({ ...n, code: only }, file, choices);
    };
    const then = side(consequent);
    if (!then.ok) return then;
    const otherwise = side(alternate);
    if (!otherwise.ok) return otherwise;
    return ok({
      kind: "if",
      test: call.path.code.slice(test.start, test.end),
      then: [then.value],
      else: [otherwise.value],
      loc: n.loc,
    });
  }
  const name = nameParts(call.path);
  if (name?.values.length === 0) {
    const include: Node = {
      kind: "include",
      path: name.texts.join(""),
      loc: n.loc,
    };
    if (call.args !== undefined) include.args = call.args;
    return ok(include);
  }
  if (!name)
    return refuse(
      "ejs2react only understands a folder plus a plain value there, like include('widgets/' + widget.type)",
    );
  const before = name.texts[0] ?? "";
  const folder = joinPath(dirname(file), before.replace(/[^/]*$/, ""));
  const any = name.texts.every((t) => t === ""); // include(body)
  // what each value can be: 'plugins/books/partials', 'cover.ejs'…
  const values = name.values.map((value) => {
    const known = any ? undefined : written?.(value.replace(/^.*\./, ""));
    const texts = [...(known?.texts ?? [])].sort((a, b) => b.length - a.length);
    // all of them, or at least where to look: nothing else is a guess
    const enough =
      (known?.only && texts.length > 0) ||
      texts.some((t) => /\/|\.ejs$/.test(t));
    return `(${[...texts.map(escaped), ...(enough ? [] : ["[^/]+?"])].join("|")})`;
  });
  const last = (name.texts.at(-1) ?? "").replace(/\.ejs$/, "");
  const pattern = new RegExp(
    `^${[before.replace(/^.*\//, ""), ...name.texts.slice(1, -1), last]
      .flatMap((t, i) => [escaped(t), values[i] ?? ""])
      .join("")}(?:\\.ejs)?$`,
  );
  const body = any ? given?.(name.values[0] ?? "") : undefined;
  if (any && !body?.length)
    return refuse(
      "nothing in the app's code says which ones it can be (a fixed name in each res.render)",
    );
  /** For each template it can be: the name each value has then. */
  const found =
    body?.map((t) => [t]) ??
    (list?.(folder) ?? [])
      .map((t) => normalizePath(t))
      .filter((t) => t !== normalizePath(file))
      .flatMap((t) => {
        const m = pattern.exec(t.slice(folder === "" ? 0 : folder.length + 1));
        return m ? [m.slice(1)] : [];
      });
  if (found.length === 0)
    return refuse(`no template matches it (looked in ${folder || "."}/)`);
  // `plugin.folder` and `plugin.cover`: the test data names one template with
  // the two of them. Otherwise each name meets each other one.
  const parents = new Set(name.values.map((v) => v.replace(/[^.]*$/, "")));
  const together = parents.size === 1;
  const options = name.values.map((_, i) => {
    const all = found.map((names) => names[i] ?? "");
    return together ? all : [...new Set(all)].sort();
  });
  const pathOf = (names: readonly string[]) =>
    name.texts.map((t, i) => t + (names[i] ?? "")).join("");

  // For a name no template has, EJS throws, so that page never gets here.
  const choose = (chosen: readonly string[], every: number): Node[] => {
    const value = name.values[chosen.length];
    if (value === undefined) {
      const include: Node = {
        kind: "include",
        path: pathOf(chosen),
        loc: n.loc,
      };
      if (call.args !== undefined) include.args = call.args;
      return [include];
    }
    const names = [
      ...new Set(
        found
          .filter((f) => chosen.every((c, i) => f[i] === c))
          .map((f) => f[chosen.length] ?? ""),
      ),
    ].sort();
    const all = options[chosen.length] ?? [];
    let tail: NodeOf<"if"> | undefined;
    for (const option of [...names].reverse())
      tail = {
        kind: "if",
        test: `${value} === ${JSON.stringify(option)}`,
        then: choose([...chosen, option], together ? 1 : every * all.length),
        ...(tail ? { else: [tail] } : {}),
        loc: n.loc,
      };
    if (!tail) return [];
    const choice = { value, options: all, ...(every > 1 ? { every } : {}) };
    return [{ ...tail, choice }];
  };
  const [chosen] = choose([], 1);
  return ok(chosen ?? n);
}

/** The paths kept in a const: its name → the code it stands for. */
type Paths = ReadonlyMap<string, string>;

const namesIn = (code: string): string[] => code.match(/[\w$]+/g) ?? [];

/** Those that don't read any of these names, which mean something else now. */
function without(paths: Paths, names: readonly string[]): Map<string, string> {
  return new Map(
    [...paths].filter(
      ([name, code]) =>
        !names.includes(name) && !namesIn(code).some((n) => names.includes(n)),
    ),
  );
}

/** `const path = cover ? 'covers/' + cover : ''`: what `path` stands for. */
function notePaths(code: string, paths: Map<string, string>): void {
  if (!/\b(const|let|var|function|class)\b/.test(code)) return;
  let body;
  try {
    body = parse(code, {
      ecmaVersion: "latest",
      allowReturnOutsideFunction: true,
    }).body;
  } catch {
    return;
  }
  for (const s of body) {
    if (s.type !== "VariableDeclaration") continue;
    for (const d of s.declarations) {
      const left = without(paths, namesIn(code.slice(d.id.start, d.id.end)));
      paths.clear();
      for (const [name, path] of left) paths.set(name, path);
      if (s.kind === "const" && d.id.type === "Identifier" && d.init)
        if (isPathText(d.init))
          paths.set(d.id.name, code.slice(d.init.start, d.init.end));
    }
  }
}

/** Text put together: `'a/' + b`, `\`a/\${b}\``, or a ternary with one. */
function isPathText(e: Expression): boolean {
  if (e.type === "ConditionalExpression")
    return isPathText(e.consequent) || isPathText(e.alternate);
  if (e.type === "BinaryExpression")
    return (
      e.operator === "+" &&
      e.left.type !== "PrivateIdentifier" &&
      (isPathText(e.left) || isPathText(e.right))
    );
  return (
    e.type === "TemplateLiteral" ||
    (e.type === "Literal" && typeof e.value === "string")
  );
}

/** `include(path, …)` with what `path` stands for, if a const says. */
function withPath(n: NodeOf<"expr">, paths: Paths): NodeOf<"expr"> {
  const call = paths.size > 0 ? includeCall(n.code) : undefined;
  if (call?.path.ast.type !== "Identifier") return n;
  const { start, end, name } = call.path.ast;
  const path = paths.get(name);
  if (path === undefined) return n;
  const { code } = call.path;
  return { ...n, code: `${code.slice(0, start)}${path}${code.slice(end)}` };
}

const isEmpty = (e: Expression): boolean =>
  e.type === "Literal" && e.value === "";

const escaped = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `include(<not a string literal>, args)` → its parts. */
function includeCall(
  code: string,
): { path: { ast: Expression; code: string }; args?: string } | undefined {
  const c = code.trim();
  if (!/^include\s*\(/.test(c)) return undefined;
  let e: Expression;
  try {
    e = parseExpressionAt(c, 0, { ecmaVersion: "latest" });
  } catch {
    return undefined;
  }
  if (e.type !== "CallExpression" || c.slice(e.end).trim() !== "")
    return undefined;
  const [path, args] = e.arguments;
  if (!path || path.type === "SpreadElement") return undefined;
  return {
    path: { ast: path, code: c },
    ...(args ? { args: c.slice(args.start, args.end) } : {}),
  };
}

/** The first ternary in `'a/' + (x ? 'b' : c)`. */
function ternaryIn(
  e: Expression,
): Extract<Expression, { type: "ConditionalExpression" }> | undefined {
  if (e.type === "ConditionalExpression") return e;
  if (e.type === "BinaryExpression" && e.operator === "+")
    return (
      (e.left.type === "PrivateIdentifier" ? undefined : ternaryIn(e.left)) ??
      ternaryIn(e.right)
    );
  if (e.type === "TemplateLiteral")
    return e.expressions.map(ternaryIn).find((t) => t !== undefined);
  return undefined;
}

/** `texts`: what's around the values, so always one more. */
type NameParts = { texts: string[]; values: string[] };

/** `'widgets/' + type`, `'a/' + x + '.ejs'` or `\`a/\${x}\`` → its parts. */
function nameParts(path: {
  ast: Expression;
  code: string;
}): NameParts | undefined {
  const texts = [""];
  const values: string[] = [];
  const addText = (text: string) => {
    texts.push((texts.pop() ?? "") + text);
  };
  const visit = (e: Expression): boolean => {
    if (e.type === "Literal" && typeof e.value === "string") {
      addText(e.value);
      return true;
    }
    if (e.type === "BinaryExpression" && e.operator === "+")
      return (
        e.left.type !== "PrivateIdentifier" && visit(e.left) && visit(e.right)
      );
    if (e.type === "TemplateLiteral")
      return e.quasis.every((q, i) => {
        addText(q.value.cooked ?? "");
        const x = e.expressions[i];
        return !x || visit(x);
      });
    if (!isPath(e)) return false;
    values.push(path.code.slice(e.start, e.end));
    texts.push("");
    return true;
  };
  if (!visit(path.ast)) return undefined;
  if (values.length === 0) return { texts, values };
  // include(a + '/' + b): it could be any template, so nothing is known
  if (texts[0] === "" && (values.length > 1 || texts[1] !== ""))
    return undefined;
  // a + b, a + '-' + b: where one ends and the other begins can't be seen
  if (texts.slice(1, -1).some((t) => !t.includes("/") || t.includes("..")))
    return undefined;
  return { texts, values };
}

/** `type`, `widget.type`: reading it again changes nothing. */
function isPath(e: Expression): boolean {
  return (
    e.type === "Identifier" ||
    (e.type === "MemberExpression" &&
      !e.computed &&
      e.object.type !== "Super" &&
      isPath(e.object))
  );
}
