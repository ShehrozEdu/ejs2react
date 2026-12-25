import { describe, expect, it } from "vitest";
import { parseTemplate } from "../parsers/parse";
import { inferProps } from "./infer";
import {
  mergeInferred,
  mergeShapes,
  printShape,
  type Inferred,
  type Shape,
} from "./types";

function props(source: string): string {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return printShape(inferProps(r.value));
}

const lines = (...l: string[]): string =>
  `{\n${l.map((x) => `  ${x}`).join("\n")}\n}`;

describe("inferProps", () => {
  it("printed values are string | number", () => {
    expect(props("<h1><%= title %></h1>")).toBe(
      lines("title: string | number;"),
    );
  });

  it("typeof x === 'string' next to x.field: a string or an object", () => {
    const list = `<% items.forEach(function (item) { %>
<% if (typeof item === 'string') { %><%= item %><% } else { %><%= item.name %><% } %>
<% }) %>`;
    expect(props(list)).toBe(
      lines("items: (string | {", "  name: string | number;", "})[];"),
    );
    // reversed operands and !== mean the same (and typeof makes it optional)
    expect(props(`<%= 'string' !== typeof user ? user.name : user %>`)).toBe(
      lines("user?: string | {", "  name: string | number;", "};"),
    );
  });

  it("loops make arrays; item fields make object types", () => {
    expect(
      props("<% users.forEach(function (u) { %><li><%= u.name %></li><% }) %>"),
    ).toBe(lines("users: {", "  name: string | number;", "}[];"));
  });

  it("for…of with destructuring", () => {
    expect(
      props(
        "<% for (const { id, label } of items) { %><%= label %><%= id * 2 %><% } %>",
      ),
    ).toBe(
      lines("items: {", "  id: number;", "  label: string | number;", "}[];"),
    );
  });

  it("comparisons and arithmetic give numbers and strings", () => {
    expect(props('<% if (count > 0 && role === "admin") { %>x<% } %>')).toBe(
      lines("count: number;", "role: string;"),
    );
  });

  it("a tested value with fields is optional", () => {
    expect(props("<% if (user) { %><%= user.name %><% } %>")).toBe(
      lines("user?: {", "  name: string | number;", "};"),
    );
  });

  it("a value that is only tested is a boolean", () => {
    expect(props("<% if (loggedIn) { %>hi<% } %>")).toBe(
      lines("loggedIn: boolean;"),
    );
  });

  it("method calls tell strings and arrays apart", () => {
    expect(props("<%= name.toUpperCase() %><%= tags.join(', ') %>")).toBe(
      lines("name: string;", "tags: unknown[];"),
    );
  });

  it("a || b and a ?? b print a: it's a value, not a boolean", () => {
    expect(props("<%= name || 'anon' %><%= nick ?? '-' %>")).toBe(
      lines("name?: string | number;", "nick?: string | number;"),
    );
    expect(props('<a href="<%= url || "#" %>">x</a>')).toBe(
      lines("url?: string;"),
    );
  });

  it("a && b tests a and prints b; ternaries print both branches", () => {
    expect(props("<%= show && label %><%= big ? x : y %>")).toBe(
      lines(
        "big: boolean;",
        "label: string | number;",
        "show: boolean;",
        "x: string | number;",
        "y: string | number;",
      ),
    );
  });

  it("dates: Date methods and new Date()", () => {
    expect(
      props(
        "<%= post.at.getFullYear() %><%= new Date(created).toISOString() %>",
      ),
    ).toBe(lines("created: Date;", "post: {", "  at: Date;", "};"));
    expect(
      props(
        '<time datetime="<%= created %>"><%= new Date(created).getDay() %></time>',
      ),
    ).toBe(lines("created: string;"));
  });

  it("for…of over list.entries() types the item", () => {
    expect(
      props(
        "<% for (const [i, p] of posts.entries()) { %><%= i %><%= p.title %><% } %>",
      ),
    ).toBe(lines("posts: {", "  title: string | number;", "}[];"));
  });

  it("a conditional attribute's condition is tested", () => {
    expect(props("<input <%= done ? 'checked' : '' %>>")).toBe(
      lines("done: boolean;"),
    );
  });

  it("free functions are helpers", () => {
    expect(props("<%= formatDate(post.date) %>")).toBe(
      lines(
        "formatDate: (...args: any[]) => any;",
        "post: {",
        "  date: unknown;",
        "};",
      ),
    );
  });

  it("ignores locals, globals and loop variables", () => {
    expect(
      props(
        "<% const n = Math.max(a, 1) %><% for (const x of xs) { %><%= x %><%= n %><% } %>",
      ),
    ).toBe(lines("a: number;", "xs: (string | number)[];"));
  });

  it("locals.x is the same as x", () => {
    expect(props("<%= locals.title %>")).toBe(lines("title: string | number;"));
  });

  it("callbacks inside expressions see array items", () => {
    expect(props("<%= posts.filter(p => p.published).length %>")).toBe(
      lines("posts: {", "  published: boolean;", "}[];"),
    );
  });

  it(".length plus printing means a string", () => {
    expect(props("<% if (bio.length > 100) { %><%= bio %><% } %>")).toBe(
      lines("bio: string;"),
    );
  });
});

describe("mergeInferred", () => {
  it("narrows printable with a concrete type", () => {
    expect(mergeInferred({ kind: "printable" }, { kind: "number" })).toEqual({
      kind: "number",
    });
  });

  it("merges object fields, missing ones become optional", () => {
    const a: Shape = { name: { type: { kind: "string" }, optional: false } };
    const b: Shape = { age: { type: { kind: "number" }, optional: false } };
    expect(printShape(mergeShapes(a, b))).toBe(
      lines("age?: number;", "name?: string;"),
    );
  });

  it("a string and an object: string | object (data like ['a', { name }])", () => {
    const obj: Inferred = {
      kind: "object",
      fields: { name: { type: { kind: "string" }, optional: false } },
    };
    expect(mergeInferred(obj, { kind: "string" })).toEqual({
      ...obj,
      orString: true,
    });
    expect(mergeInferred({ kind: "printable" }, obj)).toEqual({
      ...obj,
      orString: true,
    });
    // kept when two objects merge
    expect(mergeInferred({ ...obj, orString: true }, obj)).toMatchObject({
      orString: true,
    });
  });

  it("gives up on real conflicts", () => {
    expect(
      mergeInferred(
        { kind: "string" },
        { kind: "array", of: { kind: "unknown" } },
      ),
    ).toEqual({
      kind: "unknown",
    });
  });
});
