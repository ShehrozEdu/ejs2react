import { describe, expect, it } from "vitest";
import { REACT_18 } from "@ejs2react/react18";
import { convertTemplate, type ConvertInput } from "../convert";
import { parseTemplate } from "../parsers/parse";
import { unwrapDocument } from "./document";

function unwrap(source: string, loaded: string[] = []) {
  const r = parseTemplate(source);
  if (!r.ok) throw new Error(r.error.message);
  return unwrapDocument(r.value, { scriptLoaded: (s) => loaded.includes(s) });
}

describe("unwrapDocument", () => {
  it("hands back what a page sets on <html> and <body>", () => {
    const { attributes, warnings } = unwrap(
      '<html lang="en"><head></head><body class="app <%= x %>" onload="go()">a</body></html>',
    );
    expect(attributes.map((a) => `${a.tag} ${a.attr.name}`)).toEqual([
      "html lang",
      "body class",
    ]);
    // onload has fired before a component could set it
    expect(warnings.map((w) => w.message).join()).toContain("<body onload>");
  });

  it("says so when a <script src> won't run, unless the app loads it", () => {
    const source =
      '<div></div><script src="/js/app.js"></script><script src="/jquery.js"></script>';
    const { warnings } = unwrap(source, ["/jquery.js"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe("LEGACY_SCRIPT");
    expect(warnings[0]?.message).toContain('<script src="/js/app.js">');
  });
});

describe("a page's <body> attributes in app mode", () => {
  const source = `<html><body class="app <%= admin ? 'is-admin' : '' %>" data-page="<%= path %>"<% if (dark) { %> data-dark="1"<% } %>><p><%= path %></p></body></html>`;
  const convert = async (more: Partial<ConvertInput>) => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: (p) => (p === "a.ejs" ? source : undefined),
      shell: "fragment",
      ...more,
    });
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };

  it("are set from the page's data", async () => {
    const { files, report } = await convert({});
    const code = files[0]?.component.code ?? "";
    expect(code).toContain('class: `app ${admin ? "is-admin" : ""}`');
    expect(code).toContain('"data-page": `${path ?? ""}`');
    expect(code).toContain('"data-dark": dark ? "1" : undefined');
    expect(report?.verified).toBe(true);
  });

  it("on React 18 too, without a warning from its server renderer", async () => {
    const { report } = await convert({ react: REACT_18 });
    expect(report?.verified).toBe(true);
    expect(JSON.stringify(report)).not.toContain("useLayoutEffect");
  });
});
