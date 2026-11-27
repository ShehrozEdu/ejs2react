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

  it("uses --data and reports differences honestly", async () => {
    // EJS prints `true`; React prints nothing for booleans: a known difference.
    write("page.ejs", "<p><%= flag %></p>");
    write("data.json", JSON.stringify({ flag: true }));
    const { code, output } = await run("page.ejs", { data: "data.json" });
    expect(output).toContain("✘ data: 1 difference(s)");
    expect(output).toContain("✘ Not verified");
    expect(code).toBe(1);
  });

  it("prints parse errors with file and line", async () => {
    write("bad.ejs", "<main>\n<% if (a) { %><div><% } %>\n</div></main>");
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
