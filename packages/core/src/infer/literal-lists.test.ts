import { describe, expect, it } from "vitest";
import { generateComponent } from "../generate/component";
import { parseTemplate } from "../parsers/parse";
import { inferProps } from "./infer";
import { printShape, type Shape } from "./types";

function nodes(source: string) {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

async function code(source: string): Promise<string> {
  const r = await generateComponent(nodes(source), { name: "Page" });
  if (!r.ok) throw new Error(r.error.message);
  return r.value.code;
}

describe("a list the template writes itself (DynamoDB Admin's breadcrumb)", () => {
  const list = `<% const crumbs = [{ href: '/', text: 'Tables' }, { text: table.name, badge: table.count }];
crumbs.push({ text: item.id }) %>`;

  it("what's done with its items types the data in them", () => {
    expect(
      printShape(
        inferProps(
          nodes(
            `${list}<% crumbs.forEach(c => { %><%= c.text %><%= c.badge %><% }) %>`,
          ),
        ),
      ),
    ).toBe(`{
  item: {
    id: string | number;
  };
  table: {
    count: string | number;
    name: string | number;
  };
}`);
  });

  it("also when a partial does it", () => {
    const crumb: Shape = {
      text: { type: { kind: "printable" }, optional: false },
      badge: { type: { kind: "number" }, optional: true },
    };
    const shape = inferProps(
      nodes(`${list}<%- include('crumbs', { crumbs }) %>`),
      {
        includeShape: () => ({
          crumbs: {
            type: { kind: "array", of: { kind: "object", fields: crumb } },
            optional: false,
          },
        }),
      },
    );
    expect(printShape(shape)).toContain("count?: number;");
    expect(printShape(shape)).toContain("id: string | number;");
  });

  it("replaced by the data's own list: the items are the data's", () => {
    expect(
      printShape(
        inferProps(
          nodes(
            `<% let xs = [{ a: 1 }]; if (posts) { xs = posts } %><% xs.forEach(x => { %><%= x.title %><% }) %>`,
          ),
        ),
      ),
    ).toContain("title: string | number;");
  });

  it("objects that aren't alike, or get others added: TypeScript mustn't fix the type", async () => {
    expect(await code(`${list}<p><%= crumbs.length %></p>`)).toContain(
      "const crumbs: any[] = [",
    );
    expect(
      await code(
        `<% const tabs = [{ a: 1 }, { a: 2 }] %><p><%= tabs.length %></p>`,
      ),
    ).toContain("const tabs = [");
  });
});

describe("a function declared further down (Airlink's formatUptime)", () => {
  it("is the template's own, not something the server has to give", () => {
    expect(
      printShape(
        inferProps(
          nodes(
            `<p><% if (up) { %><%= format(seconds) %><% } %></p><% function format(s) { return s % 60 + 's' } %>`,
          ),
        ),
      ),
    ).toBe(`{
  seconds: number;
  up: boolean;
}`);
  });
});
