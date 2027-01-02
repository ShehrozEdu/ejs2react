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
// With two names (`'content/' + locale + '/' + page`): an if in an if.

import { parseExpressionAt, type Expression } from "acorn";
import { assertNever, type Node } from "../ir/types";
import type { NodeOf } from "../ir/walk";
import type { Issue } from "../issue";
import { dirname, joinPath, normalizePath } from "../paths";
import { err, ok, type Result } from "../result";

/** The templates in a folder and the folders in it, as full paths. */
export type ListTemplates = (dir: string) => readonly string[];

/** The fixed texts the app gives a name, when it never gives anything else. */
export type GivenTexts = (name: string) => readonly string[] | undefined;

/** Replace every computed include by an if chain; an error when it can't be. */
export function expandDynamicIncludes(
  nodes: readonly Node[],
  file: string,
  list: ListTemplates | undefined,
  given: GivenTexts | undefined,
): Result<Node[], Issue> {
  const out: Node[] = [];
  const inside = (children: readonly Node[]) =>
    expandDynamicIncludes(children, file, list, given);
  for (const n of nodes) {
    switch (n.kind) {
      case "expr": {
        const r = expand(n, file, list, given);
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
  given: GivenTexts | undefined,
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
  const name = nameParts(call.path);
  if (!name)
    return refuse(
      "ejs2react only understands a folder plus a plain value there, like include('widgets/' + widget.type)",
    );
  const before = name.texts[0] ?? "";
  const folder = joinPath(dirname(file), before.replace(/[^/]*$/, ""));
  const any = name.texts.every((t) => t === ""); // include(body)
  const last = name.texts.at(-1) ?? "";
  const pattern = new RegExp(
    `^${[
      before.replace(/^.*\//, ""),
      ...name.texts.slice(1, -1),
      last.endsWith(".ejs") ? last : `${last}.ejs`,
    ]
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("([^/]+)")}$`,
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
  const options = name.values.map((_, i) =>
    [...new Set(found.map((names) => names[i] ?? ""))].sort(),
  );
  const paths = new Set(found.map((names) => names.join("/")));
  const pathOf = (names: readonly string[]) =>
    name.texts.map((t, i) => t + (names[i] ?? "")).join("");

  // a name no template has renders nothing (EJS throws)
  let missing: string | undefined;
  const choose = (chosen: readonly string[], every: number): Node[] => {
    const value = name.values[chosen.length];
    if (value === undefined) {
      if (!paths.has(chosen.join("/"))) missing ??= pathOf(chosen);
      const include: Node = {
        kind: "include",
        path: pathOf(chosen),
        loc: n.loc,
      };
      if (call.args !== undefined) include.args = call.args;
      return [include];
    }
    const names = options[chosen.length] ?? [];
    let tail: NodeOf<"if"> | undefined;
    for (const option of [...names].reverse())
      tail = {
        kind: "if",
        test: `${value} === ${JSON.stringify(option)}`,
        then: choose([...chosen, option], every * names.length),
        ...(tail ? { else: [tail] } : {}),
        loc: n.loc,
      };
    if (!tail) return [];
    const choice = { value, options: names, ...(every > 1 ? { every } : {}) };
    return [{ ...tail, choice }];
  };
  const [chosen] = choose([], 1);
  if (missing !== undefined) return refuse(`there is no ${missing}`);
  return ok(chosen ?? n);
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
  if (values.length === 0) return undefined;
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
