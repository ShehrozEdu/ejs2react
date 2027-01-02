// The IR (intermediate representation): the tree every stage works on.
// parse (EJS → IR) → generate (IR → TSX) → verify. See docs/PLAN.md, "The IR".

import type { Spacing } from "../html/css";

// ── Piece 1: where something came from in the original .ejs file ──────────

/** A source location, so reports can point at the original template. */
export type Loc = {
  /** 1-based line, as shown in editors. */
  line: number;
  /** 1-based column, as shown in editors. */
  column: number;
  /** 0-based character offset where the node starts. */
  start: number;
  /** 0-based character offset just past the end (exclusive). */
  end: number;
};

// ── Piece 2: attributes ─────────────────────────────────────────────────────

/** One piece of an attribute value: literal text or an EJS output tag. */
export type AttrPart =
  | { kind: "text"; value: string }
  /** `unquoted`: `value=<%= id %>`, which ends at the first space. */
  | { kind: "expr"; code: string; escaped: boolean; unquoted?: true };

/**
 * An HTML attribute.
 * - `<input disabled>`            → value: null (boolean attribute)
 * - `class="list"`                → value: [text "list"]
 * - `class="btn <%= size %>"`     → value: [text "btn ", expr "size"]
 * - `<%= on ? "checked" : "" %>`    → name "checked", value: null, when: "on"
 */
export type Attr = {
  name: string;
  value: AttrPart[] | null;
  /** JS condition: the attribute is only there when it's truthy. */
  when?: string;
  /**
   * Its name comes from the data (`data-<%= key %>="x"`), or a loop writes
   * it: a JS object with the attribute(s). `name` is only for messages then.
   */
  spread?: string;
  loc: Loc;
};

// ── Piece 3: the node union ─────────────────────────────────────────────────

/** Every node in the tree. `kind` is the discriminant: check it to narrow. */
export type Node =
  | {
      kind: "element";
      tag: string;
      attrs: Attr[];
      children: Node[];
      /** What the app's CSS says about the space at and in it (html/css.ts). */
      spacing?: Spacing;
      loc: Loc;
    }
  | { kind: "text"; value: string; loc: Loc }
  /** `<%= x %>` → escaped: true, `<%- x %>` → escaped: false */
  | { kind: "expr"; code: string; escaped: boolean; loc: Loc }
  | {
      kind: "if";
      test: string;
      then: Node[];
      else?: Node[];
      /** An include by computed name: the value it depends on, and all it can be. */
      choice?: { value: string; options: string[]; every?: number };
      loc: Loc;
    }
  | {
      kind: "loop";
      /** The expression being looped over, e.g. `users`. */
      list: string;
      /** The loop variable, e.g. `u`. */
      item: string;
      /** The index variable, when the template has one. */
      index?: string;
      /** A `for…of`: the list may be anything it can go through, like a string. */
      iterates?: true;
      body: Node[];
      loc: Loc;
    }
  | { kind: "include"; path: string; args?: string; loc: Loc }
  /** A scriptlet we could not classify; the generator reports it. */
  | { kind: "code"; code: string; loc: Loc };

// ── Piece 4: the exhaustiveness helper ──────────────────────────────────────

/**
 * Put this in the `default:` of every `switch` on `kind`.
 * At compile time: errors if a case is missing (the value is not `never`).
 * At runtime: only reached by a bug or corrupt data, so it throws. This is
 * the one deliberate exception to "errors are values" in core.
 */
export function assertNever(value: never): never {
  // At runtime `value` is *something*; treat it honestly as `unknown` and narrow.
  const raw: unknown = value;
  const kind =
    typeof raw === "object" && raw !== null && "kind" in raw ? raw.kind : raw;
  throw new Error(`Unexpected IR node kind: ${JSON.stringify(kind)}`);
}
