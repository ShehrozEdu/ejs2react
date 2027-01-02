import { describe, expect, it } from "vitest";
import { parseTemplate } from "../parsers/parse";
import {
  componentName,
  generateComponent,
  type GeneratedComponent,
} from "./component";

async function generate(
  source: string,
  name = "Page",
): Promise<GeneratedComponent> {
  const parsed = parseTemplate(source);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const r = await generateComponent(parsed.value, { name });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
const code = async (source: string): Promise<string> =>
  (await generate(source)).code;

describe("generateComponent: undefined inside text", () => {
  it('EJS prints "" for undefined/null in an attribute with text; so does the component', async () => {
    const out = await code(
      `<a href="/p/<%= p.slug %>" title="<%= a || b %> !">x</a>`,
    );
    expect(out).toContain('href={`/p/${p.slug ?? ""}`}');
    // a lower-precedence expression keeps its parentheses (?? can't mix with ||)
    expect(out).toContain('title={`${(a || b) ?? ""} !`}');
  });

  it("no ?? where the syntax can't be nullish (TypeScript rejects a dead ??)", async () => {
    const out = await code(
      `<p class="card<%= on ? ' on' : '' %> n<%= n + 1 %>">x</p>`,
    );
    expect(out).toContain('className={`card${on ? " on" : ""} n${n + 1}`}');
  });
});

describe("generateComponent: a lookup object in a scriptlet", () => {
  it("const labels = { a: 'A' } is a Record<string, string>, so labels[x] compiles", async () => {
    const out = await code(
      `<% const labels = { shipped: 'Shipped', cancelled: 'Cancelled' }; %><p><%= labels[status] || status %></p>`,
    );
    expect(out).toContain("const labels: Record<string, string> = {");
    // mixed values: left alone
    const mixed = await code(
      `<% const m = { a: 1, b: 'x' }; %><p><%= m.a %></p>`,
    );
    expect(mixed).toContain("const m = {");
  });
});

describe("generateComponent: xs.find(…).field", () => {
  it("EJS assumes find found it; the TSX says so with ! (and throws the same way if not)", async () => {
    const out = await code(
      `<p><%= cats.find(function (c) { return c.slug === s; }).name %></p><i><%= cats.find(c => c.on)?.name %></i>`,
    );
    expect(out).toMatch(/\}\)!\.name/);
    // already optional: left alone
    expect(out).toContain("cats.find((c) => c.on)?.name");
  });
});

describe("generateComponent", () => {
  it("writes a typed component with props", async () => {
    expect(await code('<h1 class="title">Hello <%= name %>!</h1>'))
      .toMatchInlineSnapshot(`
      "export type PageProps = {
        name: string | number;
      };

      export default function Page(props: PageProps) {
        const { name } = props;

        return <h1 className="title">Hello {name}!</h1>;
      }
      "
    `);
  });

  it("if → ternary, loop → map with key", async () => {
    expect(
      await code(`<ul>
  <% users.forEach(function (u) { %>
    <li><%= u.name %></li>
  <% }) %>
</ul>
<% if (users.length === 0) { %>
  <p>No users</p>
<% } else { %>
  <p><%= users.length %> users</p>
<% } %>`),
    ).toMatchInlineSnapshot(`
      "export type PageProps = {
        users: {
          name: string | number;
        }[];
      };

      export default function Page(props: PageProps) {
        const { users } = props;

        return (
          <>
            <ul>
              {users.map((u, index) => (
                <li key={index}>{u.name}</li>
              ))}
            </ul>
            {users.length === 0 ? <p>No users</p> : <p>{users.length} users</p>}
          </>
        );
      }
      "
    `);
  });

  it("maps attributes", async () => {
    expect(
      await code(
        '<label for="q" class="btn <%= size %>" tabindex="1">Q</label><input id="q" value="<%= q %>" disabled onclick="go()" style="font-size: 12px; color: red" data-id="7">',
      ),
    ).toMatchInlineSnapshot(`
      "/** Puts inline handlers (onclick="…") back on the element, so the browser runs them as before (added by ejs2react). */
      function inlineHandlers(handlers: Record<string, string | undefined>) {
        return (element: Element | null) => {
          if (!element) return;
          for (const [name, code] of Object.entries(handlers)) {
            if (code === undefined) element.removeAttribute(name);
            else element.setAttribute(name, code);
          }
        };
      }

      export type PageProps = {
        q: string;
        size: string;
      };

      export default function Page(props: PageProps) {
        const { q, size } = props;

        return (
          <>
            <label htmlFor="q" className={\`btn \${size ?? ""}\`} tabIndex={1}>
              Q
            </label>
            <input
              id="q"
              defaultValue={q ?? ""}
              disabled
              style={{ fontSize: "12px", color: "red" }}
              data-id="7"
              ref={inlineHandlers({ onclick: "go()" })}
            />
          </>
        );
      }
      "
    `);
  });

  it("button-like inputs keep value (React ignores defaultValue on them in the browser)", async () => {
    const out = await code(
      '<input type="submit" value="Save"><input type="RESET" value="Undo"><input type="hidden" name="id" value="<%= id %>"><input name="q" value="x">',
    );
    expect(out).toContain('<input type="submit" value="Save" />');
    expect(out).toContain('<input type="RESET" value="Undo" />');
    expect(out).toContain('<input type="hidden" name="id" value={id ?? ""} />');
    expect(out).toContain('<input name="q" defaultValue="x" />');
  });

  it("an image's onerror also counts when it failed early; one without src waits", async () => {
    const out = await code(
      '<img src="<%= photo %>" onerror="this.hidden=true"><img onerror="late()">',
    );
    expect(out).toContain("ref={imageHandlers({ onerror:");
    expect(out).toContain(
      '<img ref={inlineHandlers({ onerror: "late()" })} />',
    );
    // it uses the other helper, so a page with only this image has both
    const one = await code('<img src="/a.png" onerror="go()">');
    expect(one).toContain("function imageHandlers(");
    expect(one).toContain("function inlineHandlers(");
  });

  it("inline handlers are put back on the element by a ref, with their data", async () => {
    const r = await generate(
      `<ul><% todos.forEach(function (t) { %><li><label ondblclick="edit('<%= t.title %>')" onKeyUp="esc(event)"><%= t.title %></label></li><% }) %></ul><input onchange="<%= code %>">`,
    );
    expect(r.code).toContain(
      '<label\n              ref={inlineHandlers({\n                ondblclick: `edit(\'${t.title ?? ""}\')`,\n                onkeyup: "esc(event)",\n              })}\n            >',
    );
    expect(r.code).toContain(
      "<input ref={inlineHandlers({ onchange: String(code) })} />",
    );
    expect(r.code).toContain("function inlineHandlers(");
    expect(r.code).not.toContain("imageHandlers");
    expect(r.warnings.map((w) => w.code)).toEqual([
      "INLINE_EVENT_HANDLER",
      "INLINE_EVENT_HANDLER",
      "INLINE_EVENT_HANDLER",
    ]);
  });

  it("key/ref attributes are dropped with a warning (React never renders them)", async () => {
    const r = await generate(
      '<ul><% xs.forEach(function (x) { %><li key="<%= x %>" ref="a"><%= x %></li><% }) %></ul>',
    );
    expect(r.code).toContain("<li key={index}>");
    expect(r.warnings.map((w) => w.code)).toEqual([
      "RESERVED_ATTRIBUTE",
      "RESERVED_ATTRIBUTE",
    ]);
  });

  it("raw output and script content", async () => {
    expect(
      await code(
        "<div><%- html %></div><p>a <%- more %></p><script>var d = <%- JSON.stringify(d) %>;</script>",
      ),
    ).toMatchInlineSnapshot(`
      "export type PageProps = {
        d: unknown;
        html: string | number;
        more: string | number;
      };

      export default function Page(props: PageProps) {
        const { d, html, more } = props;

        return (
          <>
            <div dangerouslySetInnerHTML={{ __html: html }} />
            <p>
              a{" "}
              <span
                data-ejs2react-raw=""
                style={{ display: "contents" }}
                dangerouslySetInnerHTML={{ __html: more }}
              />
            </p>
            <script
              dangerouslySetInnerHTML={{
                __html: \`var d = \${JSON.stringify(d) ?? ""};\`,
              }}
            />
          </>
        );
      }
      "
    `);
  });

  it("includes, code and fragments", async () => {
    expect(
      await code(`<%- include('partials/header', { title: "Home" }) %>
<% const total = items.length %>
<% items.forEach((item, i) => { %><b><%= i %></b><i><%= item %></i><% }) %>
<p>{<%= total %>}</p>`),
    ).toMatchInlineSnapshot(`
      "import { Fragment } from "react";
      import Header from "./partials/Header";

      export type PageProps = {
        items: (string | number)[];
      };

      export default function Page(props: PageProps) {
        const { items } = props;

        const total = items.length;
        return (
          <>
            <Header {...props} title="Home" />
            {items.map((item, i) => (
              <Fragment key={i}>
                <b>{i}</b>
                <i>{item}</i>
              </Fragment>
            ))}
            <p>&#123;{total}&#125;</p>
          </>
        );
      }
      "
    `);
  });

  it("dynamic style uses a helper", async () => {
    expect(await code('<div style="width: <%= w %>px">x</div>'))
      .toMatchInlineSnapshot(`
        "/** Turns a CSS string into a React style object (added by ejs2react). */
        function styleToObject(css: string): Record<string, string> {
          const out: Record<string, string> = {};
          for (const decl of css.split(";")) {
            const i = decl.indexOf(":");
            if (i < 0) continue;
            const prop = decl.slice(0, i).trim();
            const value = decl.slice(i + 1).trim();
            // an empty --x is a value of its own; React only writes it as " "
            if (prop === "" || (value === "" && !prop.startsWith("--"))) continue;
            const key = prop.startsWith("--")
              ? prop
              : prop
                  .toLowerCase()
                  .replace(/^-ms-/, "ms-")
                  .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
            out[key] = value || " ";
          }
          return out;
        }

        export type PageProps = {
          w: string;
        };

        export default function Page(props: PageProps) {
          const { w } = props;

          return <div style={styleToObject(\`width: \${w ?? ""}px\`)}>x</div>;
        }
        "
      `);
  });

  it("reports warnings", async () => {
    const g = await generate('<a onclick="x()"><%- y %></a>');
    expect(g.warnings.map((w) => w.code)).toEqual([
      "INLINE_EVENT_HANDLER",
      "RAW_HTML",
    ]);
  });

  it("lists includes", async () => {
    const g = await generate("<%- include('partials/nav-bar') %>");
    expect([...g.includes.values()]).toEqual([
      { name: "NavBar", importPath: "./partials/NavBar" },
    ]);
  });
});

describe("componentName", () => {
  it("makes PascalCase names from paths", () => {
    expect(componentName("views/user-list.ejs")).toBe("UserList");
    expect(componentName("views\\partials\\head_meta.ejs")).toBe("HeadMeta");
    expect(componentName("404.ejs")).toBe("Page404");
  });
});
