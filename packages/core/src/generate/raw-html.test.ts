import { describe, expect, it } from "vitest";
import { convertTemplate } from "../convert";

const PAGE = `<article><h1><%= title %></h1><div class="body"><%- body %></div><p>by <%- author %> and more</p></article>`;
const HBS = `<section>{{{intro}}}</section>`;

async function convert(rawHtml: "trust" | "sanitize" | "todo", hbs = false) {
  const entry = hbs ? "views/page.hbs" : "views/page.ejs";
  const r = await convertTemplate({
    entry,
    load: (p) => (p === entry ? (hbs ? HBS : PAGE) : undefined),
    rawHtml,
  });
  if (!r.ok) throw new Error(r.error.message);
  expect(r.value.report?.verified).toBe(true);
  return {
    code: r.value.files[0]?.component.code ?? "",
    warnings: r.value.warnings.map((w) => w.message),
  };
}

describe("raw HTML output (setup question 7)", () => {
  it("trust: printed as it is, as before", async () => {
    const { code } = await convert("trust");
    expect(code).toContain("dangerouslySetInnerHTML={{ __html: body }}");
    expect(code).not.toContain("DOMPurify");
  });

  it("sanitize: through DOMPurify, imported once; still verified", async () => {
    const { code, warnings } = await convert("sanitize");
    expect(code).toContain('import DOMPurify from "dompurify";');
    expect(code).toMatch(
      /dangerouslySetInnerHTML=\{\{\s*__html: DOMPurify\.sanitize\(String\(body \?\? ""\)\)/,
    );
    expect(code).toContain('DOMPurify.sanitize(String(author ?? ""))');
    expect(code.match(/import DOMPurify/g)).toHaveLength(1);
    expect(warnings[0]).toContain("sanitized with DOMPurify");
  });

  it("todo: printed as it is, with a TODO in the code", async () => {
    const { code } = await convert("todo");
    expect(code).toMatch(
      /\n\s*\/\/ TODO\(ejs2react\): raw HTML[^\n]*\n\s*dangerouslySetInnerHTML=\{\{ __html: body \}\}/,
    );
  });

  it("Handlebars {{{triple}}} too", async () => {
    const { code } = await convert("sanitize", true);
    expect(code).toContain('DOMPurify.sanitize(String(intro ?? ""))');
  });
});
