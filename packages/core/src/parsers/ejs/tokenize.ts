// EJS tokenizer: template text → text / output / scriptlet tokens.
// It mirrors EJS's own scanner (lib/ejs.js, `parseTemplateText` + `scanLine`)
// so trimming and literal rules behave exactly like the real engine.

import type { Loc } from "../../ir/types";
import type { Issue } from "../../issue";
import { err, ok, type Result } from "../../result";
import { createLocator } from "../locate";

export type EjsToken =
  | { kind: "text"; value: string; loc: Loc }
  /** `<%= code %>` (escaped) or `<%- code %>` (raw). */
  | {
      kind: "output";
      code: string;
      escaped: boolean;
      /** Offset of `code` in the source, to map JS errors back. */
      codeStart: number;
      loc: Loc;
    }
  /** `<% code %>` or `<%_ code %>`. */
  | { kind: "scriptlet"; code: string; codeStart: number; loc: Loc };

// The same delimiter list EJS uses, longest first where they overlap.
const TAG = /<%%|%%>|<%=|<%-|<%_|<%#|<%|%>|-%>|_%>/g;

type OpenTag = "<%" | "<%_" | "<%=" | "<%-" | "<%#";
const OPEN_TAGS: readonly string[] = ["<%", "<%_", "<%=", "<%-", "<%#"];
const CLOSE_TAGS: readonly string[] = ["%>", "-%>", "_%>"];

function isOpenTag(tag: string): tag is OpenTag {
  return OPEN_TAGS.includes(tag);
}

/** EJS drops one trailing `;` from output code: `<%= x; %>` prints x. */
function stripSemi(code: string): string {
  return code.replace(/;(\s*$)/, "$1");
}

export function tokenizeEjs(source: string): Result<EjsToken[], Issue> {
  const locate = createLocator(source);
  const tokens: EjsToken[] = [];

  let text = ""; // pending text, merged until the next non-text token
  let textStart = 0;
  let textEnd = 0;
  // After `-%>` or `_%>`, the next text loses one leading line break.
  let truncate = false;
  // After `<%%` or `%%>`, the next close tag is printed instead of swallowed.
  let literal = false;

  const addText = (value: string, start: number, end: number): void => {
    let v = value;
    if (truncate) {
      v = v.replace(/^(?:\r\n|\r|\n)/, "");
      truncate = false;
    }
    if (v === "") return;
    if (text === "") textStart = start;
    text += v;
    textEnd = end;
  };
  // `<%%` and `%%>` print their literal without touching `truncate`.
  const addLiteral = (value: string, start: number, end: number): void => {
    if (text === "") textStart = start;
    text += value;
    textEnd = end;
  };
  const flushText = (): void => {
    if (text !== "") {
      tokens.push({
        kind: "text",
        value: text,
        loc: locate(textStart, textEnd),
      });
      text = "";
    }
  };

  let pos = 0;
  TAG.lastIndex = 0;
  for (let m = TAG.exec(source); m !== null; m = TAG.exec(source)) {
    const tag = m[0];
    const at = m.index;
    if (at > pos) addText(source.slice(pos, at), pos, at);
    pos = at + tag.length;

    if (tag === "<%%") {
      addLiteral("<%", at, pos);
      literal = true;
      continue;
    }
    if (tag === "%%>") {
      addLiteral("%>", at, pos);
      literal = true;
      continue;
    }
    if (CLOSE_TAGS.includes(tag)) {
      // A close tag outside a tag: printed only in literal mode, else dropped.
      if (literal) addText(tag, at, pos);
      literal = false;
      truncate = tag !== "%>";
      if (tag === "_%>") pos = skipSpaces(source, pos);
      TAG.lastIndex = pos;
      continue;
    }
    if (!isOpenTag(tag)) continue; // unreachable: every TAG match is handled

    // `<%_` also eats spaces and tabs before it on the same line.
    if (tag === "<%_") text = text.replace(/[ \t]*$/, "");

    // Find the matching close tag. EJS has no nesting: the next delimiter
    // must be a close tag, or the template is broken.
    const close = TAG.exec(source);
    if (close === null || !CLOSE_TAGS.includes(close[0])) {
      return err({
        code: "UNCLOSED_TAG",
        message: `\`${tag}\` is never closed with \`%>\``,
        loc: locate(at, pos),
      });
    }
    const codeStart = pos;
    const code = source.slice(codeStart, close.index);
    pos = close.index + close[0].length;
    literal = false;
    truncate = close[0] !== "%>";
    if (close[0] === "_%>") pos = skipSpaces(source, pos);
    TAG.lastIndex = pos;

    const loc = locate(at, pos);
    switch (tag) {
      case "<%#":
        break; // comment: produces nothing, and doesn't split the text around it
      case "<%=":
      case "<%-":
        flushText();
        tokens.push({
          kind: "output",
          code: stripSemi(code),
          escaped: tag === "<%=",
          codeStart,
          loc,
        });
        break;
      case "<%":
      case "<%_":
        flushText();
        tokens.push({ kind: "scriptlet", code, codeStart, loc });
        break;
      default: {
        const never: never = tag;
        return never;
      }
    }
  }
  if (pos < source.length) addText(source.slice(pos), pos, source.length);
  flushText();
  return ok(tokens);
}

function skipSpaces(source: string, pos: number): number {
  let p = pos;
  while (source[p] === " " || source[p] === "\t") p++;
  return p;
}
