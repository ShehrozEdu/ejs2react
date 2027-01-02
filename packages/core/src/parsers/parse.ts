// The whole parse stage: EJS source → IR nodes.
//   tokenize (EJS tags) → blocks (if / loops, via acorn) → tree (HTML elements)

import type { Node } from "../ir/types";
import type { Issue } from "../issue";
import { err, ok, type Result } from "../result";
import { buildBlocks } from "./ejs/blocks";
import { tokenizeEjs, type EjsToken } from "./ejs/tokenize";
import { isHandlebars, parseHandlebars } from "./hbs/parse";
import { buildTree } from "./html/build";
import {
  inlinePartials,
  plainLocals,
  type InlineSource,
  type Mentions,
} from "./include";
import { isLayoutCall } from "./layout";
import { createLocator } from "./locate";

export type ParseOptions = {
  /** This template's path ("/"-separated), used to resolve includes. */
  file?: string;
  /** Layout partials to splice in instead of keeping as include nodes. */
  inline?: InlineSource;
  /** Default: any partial may use any name. */
  mentions?: Mentions;
  /**
   * A whole page: a `</div>` too many or too few is read as browsers do it,
   * and reported here. (A partial may close what its page opened.)
   */
  repair?: (issue: Issue) => void;
  /** A partial: mistakes in it that can't be the page's affair. */
  report?: (issue: Issue) => void;
};

export function parseTemplate(
  source: string,
  options: ParseOptions = {},
): Result<Node[], Issue> {
  // .hbs / .handlebars: the Handlebars front end, the same IR (ADR-040)
  if (isHandlebars(options.file)) return parseHandlebars(source);
  if (/^\s*<\?xml\b/.test(source))
    return err({
      code: "UNSUPPORTED_EJS_POSITION",
      message:
        "This template writes XML (a feed or a sitemap), not an HTML page. It should stay EJS: the server renders it as before.",
      loc: createLocator(source)(0, 0),
    });
  const tokens = tokenizeEjs(source);
  if (!tokens.ok) return tokens;
  // convertTemplate puts the page in its layout
  let normalized = tokens.value
    .filter((t) => !isLayoutCall(t))
    .map(legacyInclude);
  if (options.inline) {
    const inlined = inlinePartials(
      normalized,
      options.file ?? "",
      options.inline,
      undefined,
      undefined,
      options.mentions,
    );
    if (!inlined.ok) return inlined;
    normalized = inlined.value.map(legacyInclude);
  }
  normalized = plainLocals(normalized);
  const flows = buildBlocks(source, normalized);
  if (!flows.ok) return flows;
  const tree = buildTree(
    flows.value,
    normalized,
    createLocator(source),
    options.repair,
    options.report,
  );
  if (!tree.ok) return tree;
  return ok(tree.value);
}

/**
 * EJS 1/2 had `<% include header %>` (no quotes, no call). Rewrite it into the
 * modern `<%- include("header") %>` form so the rest of the parser sees one shape.
 */
export function legacyInclude(t: EjsToken): EjsToken {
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
