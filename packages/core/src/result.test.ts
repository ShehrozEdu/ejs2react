import { describe, expect, expectTypeOf, it } from "vitest";
import type { Issue, IssueCode } from "./issue";
import type { Loc } from "./ir/types";
import { err, ok, type Result } from "./result";

const loc: Loc = { line: 3, column: 5, start: 20, end: 22 };
const unclosed: Issue = {
  code: "UNCLOSED_TAG",
  message: "`<%` is never closed with `%>`",
  loc,
};

// A tiny stand-in for a real parser step: errors are returned, not thrown.
function parsePositive(input: string): Result<number, Issue> {
  const n = Number(input);
  if (Number.isInteger(n) && n > 0) return ok(n);
  return err({ code: "UNCLOSED_TAG", message: `bad input: ${input}` });
}

describe("ok / err", () => {
  it("ok() wraps a value", () => {
    expect(ok(5)).toEqual({ ok: true, value: 5 });
  });

  it("err() wraps an error", () => {
    expect(err(unclosed)).toEqual({ ok: false, error: unclosed });
  });

  it("have types that fit any Result", () => {
    // ok(5) can never fail, so its error type is `never`...
    expectTypeOf(ok(5)).toEqualTypeOf<Result<number, never>>();
    // ...and err() can never succeed, so its value type is `never`.
    expectTypeOf(err(unclosed)).toEqualTypeOf<Result<never, Issue>>();
    // That's why both can be returned from parsePositive() above.
  });
});

describe("narrowing on ok", () => {
  it("gives the value only after checking ok", () => {
    const r = parsePositive("42");
    // @ts-expect-error: `value` doesn't exist until we know r.ok is true
    expect(r.value).toBe(42);

    if (r.ok) {
      expectTypeOf(r.value).toEqualTypeOf<number>();
      expect(r.value).toBe(42);
    } else {
      expect.unreachable("42 is a valid input");
    }
  });

  it("gives the error in the else branch", () => {
    const r = parsePositive("abc");
    if (r.ok) {
      expect.unreachable("abc is not a number");
    } else {
      expectTypeOf(r.error).toEqualTypeOf<Issue>();
      expect(r.error.message).toBe("bad input: abc");
    }
  });
});

describe("Issue", () => {
  it("has a fixed set of codes", () => {
    // New codes are added by the task that first needs them.
    expectTypeOf<IssueCode>().toEqualTypeOf<
      | "UNCLOSED_TAG"
      | "UNBALANCED_HTML"
      | "JS_SYNTAX_ERROR"
      | "UNSUPPORTED_BLOCK"
      | "UNSUPPORTED_EJS_POSITION"
      | "INCLUDE_NOT_FOUND"
      | "UNDETECTED_FIELD"
      | "INVALID_NESTING"
      | "RAW_HTML"
      | "INLINE_EVENT_HANDLER"
      | "REPAIRED_HTML"
      | "RAW_ATTRIBUTE"
      | "LOOSE_TYPE"
      | "SERVED_AS_EJS"
      | "RESERVED_ATTRIBUTE"
      | "KEPT_CODE"
      | "DOCUMENT_ATTRIBUTES"
      | "LEGACY_SCRIPT"
      | "GENERATE_FAILED"
      | "EJS_RENDER_FAILED"
      | "REACT_RENDER_FAILED"
      | "TYPE_ERROR"
      | "NEEDS_DATA"
      | "AI_FAILED"
    >();
  });

  it("rejects unknown codes", () => {
    // @ts-expect-error: a typo in a code is a compile error, not a silent bug
    const typo: Issue = { code: "UNCLOSED_TAGG", message: "x" };
    expect(typo.message).toBe("x");
  });

  it("location is optional", () => {
    // Some problems have no place in the template (e.g. an empty file).
    const noLoc: Issue = { code: "UNBALANCED_HTML", message: "x" };
    expect(noLoc.loc).toBeUndefined();
  });
});
