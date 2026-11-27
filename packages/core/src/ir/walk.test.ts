import { describe, expect, expectTypeOf, it } from "vitest";
import type { Loc, Node } from "./types";
import { childLists, visit, walk, type NodeOf, type Visitor } from "./walk";

const loc: Loc = { line: 1, column: 1, start: 0, end: 0 };
const text = (value: string): Node => ({ kind: "text", value, loc });

const tree: Node[] = [
  {
    kind: "element",
    tag: "ul",
    attrs: [],
    loc,
    children: [
      {
        kind: "loop",
        list: "users",
        item: "u",
        loc,
        body: [{ kind: "expr", code: "u.name", escaped: true, loc }],
      },
    ],
  },
  { kind: "if", test: "a", then: [text("yes")], else: [text("no")], loc },
];

const counter: Visitor<string> = {
  element: (n) => `element ${n.tag}`,
  text: (n) => `text ${n.value}`,
  expr: (n) => `expr ${n.code}`,
  if: (n) => `if ${n.test}`,
  loop: (n) => `loop ${n.item}`,
  include: (n) => `include ${n.path}`,
  code: (n) => `code ${n.code}`,
};

describe("NodeOf", () => {
  it("picks one shape out of the union", () => {
    expectTypeOf<NodeOf<"loop">["item"]>().toEqualTypeOf<string>();
    expectTypeOf<NodeOf<"text">>().toHaveProperty("value");
  });
});

describe("visit", () => {
  it("calls the handler for the node's kind", () => {
    expect(tree.map((n) => visit(n, counter))).toEqual(["element ul", "if a"]);
  });

  it("requires a handler for every kind", () => {
    // @ts-expect-error: `code` handler missing
    const partial: Visitor<string> = {
      element: () => "",
      text: () => "",
      expr: () => "",
      if: () => "",
      loop: () => "",
      include: () => "",
    };
    expect(Object.keys(partial)).toHaveLength(6);
  });
});

describe("walk", () => {
  it("visits every node depth-first with its parents", () => {
    const seen: string[] = [];
    walk(tree, (node, parents) => {
      seen.push(`${"  ".repeat(parents.length)}${visit(node, counter)}`);
    });
    expect(seen).toEqual([
      "element ul",
      "  loop u",
      "    expr u.name",
      "if a",
      "  text yes",
      "  text no",
    ]);
  });

  it("childLists returns nothing for leaves", () => {
    expect(childLists(text("x"))).toEqual([]);
  });
});
