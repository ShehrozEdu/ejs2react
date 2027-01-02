import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProgram } from "../program";
import { runFile, type FileOptions } from "./file";

let dir: string;
const write = (path: string, content: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};

async function run(
  template: string,
  options: Partial<FileOptions> = {},
): Promise<{ code: number; output: string }> {
  const lines: string[] = [];
  const code = await runFile(
    template,
    { out: "out", verify: true, typecheck: true, ...options },
    { cwd: dir, print: (l) => lines.push(l) },
  );
  return { code, output: lines.join("\n") };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ejs2react file", () => {
  it("converts, type-checks and verifies a page with a partial", async () => {
    write(
      "views/index.ejs",
      "<%- include('partials/nav') %>\n<h1><%= title %></h1>\n<% for (const t of tags) { %><span><%= t %></span> <% } %>",
    );
    write("views/partials/nav.ejs", '<nav><a href="/">Home</a></nav>');
    const { code, output } = await run("views/index.ejs");
    expect(output).toContain("views/index.ejs → out");
    expect(output, output).toContain("Type check passed");
    expect(output).toContain("✔ Verified");
    expect(code).toBe(0);
    expect(readFileSync(join(dir, "out/partials/Nav.tsx"), "utf8")).toContain(
      "export default function Nav",
    );
  });

  it("same DOM but a type error in the generated code: not done, exit 1", async () => {
    // the partial does arithmetic with n; the page passes text
    write("views/page.ejs", "<%- include('partials/count', { n: 'many' }) %>");
    write("views/partials/count.ejs", "<p><%= n * 2 %></p>");
    const { code, output } = await run("views/page.ejs");
    expect(output, output).toContain("✘ Type check");
    expect(output).not.toContain("✔ Verified");
    expect(output).toContain("✘ Not done: the DOM is the same");
    expect(code).toBe(1);
  });

  it('rawHtml: "sanitize" in the config: DOMPurify in the code, type-checked and verified', async () => {
    write("views/post.ejs", "<article><%- body %></article>");
    write("ejs2react.config.json", JSON.stringify({ rawHtml: "sanitize" }));
    const { code, output } = await run("views/post.ejs");
    expect(output, output).toContain("Type check passed");
    expect(output).toContain("sanitized with DOMPurify");
    expect(output).toContain("✔ Verified");
    expect(code).toBe(0);
    const tsx = readFileSync(join(dir, "out/Post.tsx"), "utf8");
    expect(tsx).toContain('import DOMPurify from "dompurify";');
  });

  it("reads --data and config files that start with a byte-order mark (PowerShell's utf8)", async () => {
    const bom = String.fromCharCode(0xfeff);
    write("page.ejs", "<p><%= name %></p>");
    write("data.json", `${bom}{ "name": "Ann" }`);
    write("ejs2react.config.json", `${bom}{ "verify": true }`);
    const { code, output } = await run("page.ejs", { data: "data.json" });
    expect(output, output).toContain("✔ Verified");
    expect(code).toBe(0);
  });

  it("uses --data and reports differences honestly", async () => {
    // EJS prints `true`; React prints nothing for booleans: a known difference.
    write("page.ejs", "<p><%= flag %></p>");
    write("data.json", JSON.stringify({ flag: true }));
    const { code, output } = await run("page.ejs", { data: "data.json" });
    expect(output).toContain("✘ data: 1 difference(s)");
    expect(output).toContain("✘ Not verified");
    expect(code).toBe(1);
  });

  it("says which fields it took to be text, when the proof used its own data", async () => {
    write("page.ejs", "<p><%= flag %> <%= n + 1 %></p>");
    const own = await run("page.ejs");
    expect(own.output).toContain("only prints them: flag");
    write("data.json", JSON.stringify({ flag: "a", n: 1 }));
    const given = await run("page.ejs", { data: "data.json" });
    expect(given.output).toContain("✔ Verified");
    expect(given.output).not.toContain("only prints them");
  });

  it("prints parse errors with file and line", async () => {
    write(
      "bad.ejs",
      "<main>\n<% a.forEach(x => { %><div><% }) %>\n</div></main>",
    );
    const { code, output } = await run("bad.ejs");
    expect(output).toMatch(/bad\.ejs:2:\d+ {2}UNBALANCED_HTML/);
    expect(code).toBe(1);
  });

  it("rejects a missing file and bad --data", async () => {
    expect((await run("nope.ejs")).code).toBe(2);
    write("p.ejs", "x");
    write("d.json", "[1, 2]");
    expect((await run("p.ejs", { data: "d.json" })).output).toContain(
      "--data must be a JSON object",
    );
  });

  it("language javascript (from ejs2react.config.ts) writes .jsx; a typed flag wins", async () => {
    write("p.ejs", "<b><%= x %></b>");
    write(
      "ejs2react.config.ts",
      'import { defineConfig } from "ejs2react";\nexport default defineConfig({ language: "javascript" });\n',
    );
    const js = await run("p.ejs");
    expect(js.code, js.output).toBe(0);
    expect(js.output).toContain("p.ejs → out");
    expect(js.output).not.toContain("Type check");
    expect(readFileSync(join(dir, "out/P.jsx"), "utf8")).toBe(
      "export default function P(props) {\n  const { x } = props;\n  return <b>{x}</b>;\n}\n",
    );

    const lines: string[] = [];
    await createProgram({ cwd: dir, print: (l) => lines.push(l) }).parseAsync(
      ["file", "p.ejs", "--out", "ts-out", "--language", "typescript"],
      { from: "user" },
    );
    expect(lines.join("\n")).toContain("ts-out");
    expect(readFileSync(join(dir, "ts-out/P.tsx"), "utf8")).toContain(
      "props: PProps",
    );
  });

  it("--no-verify only converts", async () => {
    write("p.ejs", "<b><%= x %></b>");
    const { code, output } = await run("p.ejs", {
      verify: false,
      typecheck: false,
    });
    expect(output).toContain("Verification skipped");
    expect(code).toBe(0);
  });
});
