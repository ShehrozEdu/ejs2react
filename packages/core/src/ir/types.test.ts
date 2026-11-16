import { describe, expect, expectTypeOf, it } from "vitest";
import { assertNever, type Attr, type Loc, type Node } from "./types";

// A dummy location for hand-built test trees.
const loc: Loc = { line: 1, column: 1, start: 0, end: 0 };

describe("Node union", () => {
  it("has exactly these seven kinds", () => {
    // Type-level test: if someone adds or renames a kind, this line fails `tsc`.
    expectTypeOf<Node["kind"]>().toEqualTypeOf<
      "element" | "text" | "expr" | "if" | "loop" | "include" | "code"
    >();
  });

  it("can describe a real template as a tree", () => {
    // <ul class="list">
    //   <% for (const u of users) { %><li><%= u.name %></li><% } %>
    // </ul>
    const cls: Attr = {
      name: "class",
      value: [{ kind: "text", value: "list" }],
      loc,
    };
    const tree: Node = {
      kind: "element",
      tag: "ul",
      attrs: [cls],
      loc,
      children: [
        {
          kind: "loop",
          list: "users",
          item: "u",
          loc,
          body: [
            {
              kind: "element",
              tag: "li",
              attrs: [],
              loc,
              children: [{ kind: "expr", code: "u.name", escaped: true, loc }],
            },
          ],
        },
      ],
    };
    expect(tree.kind).toBe("element");
  });

  it("rejects nodes with missing fields", () => {
    // @ts-expect-error: an `expr` must say whether it is escaped (<%=) or raw (<%-)
    const bad: Node = { kind: "expr", code: "x", loc };
    expect(bad.kind).toBe("expr");
  });

  it("supports boolean attributes and dynamic values", () => {
    // <input disabled>  → value: null
    const disabled: Attr = { name: "disabled", value: null, loc };
    // class="btn <%= size %>"  → a text part, then an expr part
    const dynamic: Attr = {
      name: "class",
      value: [
        { kind: "text", value: "btn " },
        { kind: "expr", code: "size", escaped: true },
      ],
      loc,
    };
    expect(disabled.value).toBeNull();
    expect(dynamic.value).toHaveLength(2);
  });
});

describe("narrowing on kind", () => {
  // Exhaustive: every kind is handled, so `node` is `never` at the end.
  function label(node: Node): string {
    switch (node.kind) {
      case "element":
        return `<${node.tag}>`; // here TS knows `node.tag` exists
      case "text":
        return node.value;
      case "expr":
        return node.escaped ? `<%= ${node.code} %>` : `<%- ${node.code} %>`;
      case "if":
        return `if (${node.test})`;
      case "loop":
        return `for ${node.item} of ${node.list}`;
      case "include":
        return `include(${node.path})`;
      case "code":
        return node.code;
      default:
        return assertNever(node);
    }
  }

  it("lets each case read its own fields", () => {
    expect(label({ kind: "text", value: "hi", loc })).toBe("hi");
    expect(label({ kind: "expr", code: "x", escaped: false, loc })).toBe(
      "<%- x %>",
    );
  });

  it("fails to compile when a case is forgotten", () => {
    function incomplete(node: Node): string {
      // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- the missing case is the point of this test
      switch (node.kind) {
        case "element":
        case "text":
        case "expr":
        case "if":
        case "loop":
        case "include":
          return node.kind;
        // "code" is missing on purpose
        default:
          // @ts-expect-error: node is still { kind: "code" }, not `never`
          return assertNever(node);
      }
    }
    expect(incomplete({ kind: "text", value: "", loc })).toBe("text");
  });
});

describe("assertNever", () => {
  it("throws if bad data reaches it at runtime", () => {
    // Types can be bypassed (e.g. data from JSON.parse). The cast fakes that here.
    const fake = { kind: "comment", loc } as unknown as never;
    expect(() => assertNever(fake)).toThrow(
      'Unexpected IR node kind: "comment"',
    );
  });
});
