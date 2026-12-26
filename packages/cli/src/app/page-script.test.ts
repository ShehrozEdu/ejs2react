import { describe, expect, it } from "vitest";
import { withoutPageScripts, withPageScripts } from "./page-script";

const PAGE = `// A comment
export default function Page() {
  return (
    <>
      <p>{"<script> in a text"}</p>
      <script src="/a.js" defer />
      <script dangerouslySetInnerHTML={{ __html: \`x("<script>")\` }}></script>
    </>
  );
}
`;

describe("a Next.js page's own scripts", () => {
  it("wait for React; the same text elsewhere is left alone", () => {
    const code = withPageScripts(PAGE, "views/users/Index.tsx");
    expect(code).toContain(
      '// A comment\nimport { PageScript } from "../../ejs2react/page-script";\nexport default',
    );
    expect(code).toContain('<PageScript src="/a.js" defer />');
    expect(code).toContain("}}></PageScript>");
    expect(code).toContain('{"<script> in a text"}');
    expect(code).toContain('x("<script>")');
  });

  it("are plain again for the proof", () => {
    expect(withoutPageScripts(withPageScripts(PAGE, "views/A.tsx"))).toBe(PAGE);
  });

  it("a page without scripts stays as it is", () => {
    expect(withPageScripts("const a = <p />;\n", "views/A.tsx")).toBe(
      "const a = <p />;\n",
    );
  });
});
