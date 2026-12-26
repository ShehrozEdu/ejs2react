// `include('widgets/' + widget.type, { widget })`: a partial chosen by name
// while the page renders. A React component can't import by a computed name,
// but the partials it can be are known: the templates in that folder. So it
// becomes an if per template (ADR-050):
//
//   widget.type === "chart" ? <Chart … /> : widget.type === "stats" ? <Stats … /> …

import { parseExpressionAt, type Expression } from "acorn";
import { assertNever, type Node } from "../ir/types";
import type { NodeOf } from "../ir/walk";
import type { Issue } from "../issue";
import { dirname, joinPath, normalizePath } from "../paths";
import { err, ok, type Result } from "../result";

/** The templates directly in a folder, as full paths. */
export type ListTemplates = (dir: string) => readonly string[];

/** Replace every computed include by an if chain; an error when it can't be. */
export function expandDynamicIncludes(
  nodes: readonly Node[],
  file: string,
  list: ListTemplates | undefined,
): Result<Node[], Issue> {
  const out: Node[] = [];
  const inside = (children: readonly Node[]) =>
    expandDynamicIncludes(children, file, list);
  for (const n of nodes) {
    switch (n.kind) {
      case "expr": {
        const r = expand(n, file, list);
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
        const body = inside(n.body);
        if (!body.ok) return body;
        out.push({ ...n, body: body.value });
        break;
      }
      case "text":
      case "include":
      case "code":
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
  list: ListTemplates | undefined,
): Result<Node, Issue> {
  const call = includeCall(n.code);
  if (!call) return ok(n);
  const refuse = (why: string): Result<Node, Issue> =>
    err({
      code: "UNSUPPORTED_EJS_POSITION",
      message: `The partial in \`${n.code}\` is chosen while the page renders, and ${why}. Use an if/else with a fixed name in each branch.`,
      loc: n.loc,
      file,
    });
  const name = parts(call.path);
  if (!name)
    return refuse(
      "ejs2react only understands a folder plus a plain value there, like include('widgets/' + widget.type)",
    );
  const folder = joinPath(dirname(file), name.before.replace(/[^/]*$/, ""));
  const start = name.before.replace(/^.*\//, "");
  const end = name.after.endsWith(".ejs") ? name.after : `${name.after}.ejs`;
  const options = (list?.(folder) ?? [])
    .map((t) => normalizePath(t).slice(folder === "" ? 0 : folder.length + 1))
    .filter(
      (t) =>
        t.startsWith(start) &&
        t.endsWith(end) &&
        t.length > start.length + end.length &&
        joinPath(folder, t) !== normalizePath(file),
    )
    .map((t) => t.slice(start.length, t.length - end.length))
    .sort();
  if (options.length === 0)
    return refuse(`no template matches it (looked in ${folder || "."}/)`);

  // built from the end; a name no template has renders nothing (EJS throws)
  let tail: Node | undefined;
  for (const option of [...options].reverse()) {
    const include: Node = {
      kind: "include",
      path: name.before + option + name.after,
      loc: n.loc,
    };
    if (call.args !== undefined) include.args = call.args;
    tail = {
      kind: "if",
      test: `${name.value} === ${JSON.stringify(option)}`,
      then: [include],
      ...(tail ? { else: [tail] } : {}),
      loc: n.loc,
    };
  }
  if (tail?.kind !== "if") return ok(n);
  return ok({ ...tail, choice: { value: name.value, options } });
}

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
  if (!path || path.type === "SpreadElement" || path.type === "Literal")
    return undefined;
  return {
    path: { ast: path, code: c },
    ...(args ? { args: c.slice(args.start, args.end) } : {}),
  };
}

type NameParts = { before: string; value: string; after: string };

/** `'widgets/' + type`, `'a/' + x + '.ejs'` or `\`a/\${x}\`` → its parts. */
function parts(path: { ast: Expression; code: string }): NameParts | undefined {
  const pieces: ({ text: string } | { value: string })[] = [];
  const visit = (e: Expression): boolean => {
    if (e.type === "Literal" && typeof e.value === "string") {
      pieces.push({ text: e.value });
      return true;
    }
    if (e.type === "BinaryExpression" && e.operator === "+")
      return (
        e.left.type !== "PrivateIdentifier" && visit(e.left) && visit(e.right)
      );
    if (e.type === "TemplateLiteral")
      return e.quasis.every((q, i) => {
        pieces.push({ text: q.value.cooked ?? "" });
        const x = e.expressions[i];
        return !x || visit(x);
      });
    if (!isPath(e)) return false;
    pieces.push({ value: path.code.slice(e.start, e.end) });
    return true;
  };
  if (!visit(path.ast)) return undefined;
  const values = pieces.flatMap((p) => ("value" in p ? [p.value] : []));
  const [value] = values;
  const at = pieces.findIndex((p) => "value" in p);
  const text = (list: typeof pieces) =>
    list.map((p) => ("text" in p ? p.text : "")).join("");
  const before = text(pieces.slice(0, at));
  // include(name): it could be any template, so nothing is known
  if (value === undefined || values.length !== 1 || before === "")
    return undefined;
  return { before, value, after: text(pieces.slice(at + 1)) };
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
