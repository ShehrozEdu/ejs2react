// The whole parse stage: EJS source → IR nodes.
//   tokenize (EJS tags) → blocks (if / loops, via acorn) → tree (HTML elements)

import type { Node } from "../ir/types";
import type { Issue } from "../issue";
import { ok, type Result } from "../result";
import { buildBlocks } from "./ejs/blocks";
import { tokenizeEjs, type EjsToken } from "./ejs/tokenize";
import { buildTree } from "./html/build";
import { createLocator } from "./locate";

export function parseTemplate(source: string): Result<Node[], Issue> {
  const tokens = tokenizeEjs(source);
  if (!tokens.ok) return tokens;
  const normalized = tokens.value.map(legacyInclude);
  const flows = buildBlocks(source, normalized);
  if (!flows.ok) return flows;
  const tree = buildTree(flows.value, normalized, createLocator(source));
  if (!tree.ok) return tree;
  return ok(tree.value);
}

/**
 * EJS 1/2 had `<% include header %>` (no quotes, no call). Rewrite it into the
 * modern `<%- include("header") %>` form so the rest of the parser sees one shape.
 */
function legacyInclude(t: EjsToken): EjsToken {
  if (t.kind !== "scriptlet") return t;
  const m = /^\s*include\s+([\w./-]+)\s*$/.exec(t.code);
  if (!m?.[1]) return t;
  return {
    kind: "output",
    code: `include(${JSON.stringify(m[1])})`,
    escaped: false,
    codeStart: t.codeStart,
    loc: t.loc,
  };
}
