import {
  existsSync,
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
import { runFile } from "./file";
import { runVerify, type VerifyOptions } from "./verify";

let dir: string;
const write = (path: string, content: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};
const io = (lines: string[]) => ({
  cwd: dir,
  print: (l: string) => lines.push(l),
});

async function verify(
  template: string,
  component: string,
  options: Partial<VerifyOptions> = {},
): Promise<{ code: number; output: string }> {
  const lines: string[] = [];
  const code = await runVerify(
    template,
    component,
    { typecheck: true, ...options },
    io(lines),
  );
  return { code, output: lines.join("\n") };
}

/** ejs2react can't convert a `while` that wraps HTML. */
const WHILE = `<ul><% let i = 0; while (i < items.length) { %><li><%= items[i] %></li><% i++; } %></ul>`;
const LIST = `export default function List({ items }: { items: string[] }) {
  return <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}
`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-verify-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ejs2react verify", () => {
  it("proves a hand-written component, type check included", async () => {
    write("views/list.ejs", WHILE);
    write("out/List.tsx", LIST);
    write(
      "data.json",
      JSON.stringify([{ items: ["a", "<b>"] }, { items: [] }]),
    );
    const { code, output } = await verify("views/list.ejs", "out/List.tsx", {
      data: "data.json",
    });
    expect(output, output).toContain("Type check passed");
    expect(output).toContain("Verification (your data):");
    expect(output).toContain("✔ data[0]: same DOM");
    expect(output).toContain("✔ Verified");
    expect(code).toBe(0);
  });

  it("a wrong component: the differences, exit 1", async () => {
    write("views/list.ejs", WHILE);
    write("out/List.tsx", LIST.replace("<ul>", '<ul className="x">'));
    write("data.json", JSON.stringify({ items: ["a"] }));
    const { code, output } = await verify("views/list.ejs", "out/List.tsx", {
      data: "data.json",
    });
    expect(output).toContain('ul: attribute class (absent) became "x"');
    expect(output).toContain("✘ Not verified");
    expect(code).toBe(1);
  });

  it("type errors fail it too, even when the DOM is the same", async () => {
    write("views/list.ejs", WHILE);
    write("out/List.tsx", LIST.replace("items: string[]", "items: number"));
    write("data.json", JSON.stringify({ items: ["a"] }));
    const { code, output } = await verify("views/list.ejs", "out/List.tsx", {
      data: "data.json",
    });
    expect(output).toMatch(/✘ Type check: \d+ error\(s\)/);
    expect(output).toContain("✘ Not done: the DOM is the same");
    expect(output).not.toContain("✔ Verified");
    expect(code).toBe(1);
  });

  it("no data for a template ejs2react can't read: NEEDS_DATA", async () => {
    write("views/list.ejs", WHILE);
    write("out/List.tsx", LIST);
    const { code, output } = await verify("views/list.ejs", "out/List.tsx");
    expect(output).toContain("NEEDS_DATA");
    expect(output).toContain("--data");
    expect(code).toBe(1);
  });

  it("generated test data when the template converts; the component may import its partials", async () => {
    write(
      "views/page.ejs",
      `<%- include('partials/title') %><% if (user) { %><p><%= user.name %></p><% } %>`,
    );
    write("views/partials/title.ejs", `<h1>Hi</h1>`);
    write(
      "mine/Page.jsx",
      `import Title from "./parts/Title";
export default function Page({ user }) {
  return <><Title />{user ? <p>{user.name}</p> : null}</>;
}
`,
    );
    write(
      "mine/parts/Title.jsx",
      `export default function Title() { return <h1>Hi</h1>; }\n`,
    );
    const { code, output } = await verify("views/page.ejs", "mine/Page.jsx");
    expect(output).not.toContain("Type check"); // JavaScript: nothing to check
    expect(output).toContain("Verification (generated test data):");
    expect(output).toContain("✔ full: same DOM");
    expect(code, output).toBe(0);
  });

  it("missing files and the wrong kind of file are usage errors", async () => {
    write("views/list.ejs", WHILE);
    write("notes.md", "x");
    expect((await verify("views/nope.ejs", "notes.md")).code).toBe(2);
    expect((await verify("views/list.ejs", "out/None.tsx")).output).toContain(
      "Component not found",
    );
    expect((await verify("views/list.ejs", "notes.md")).output).toContain(
      "must be a .tsx",
    );
  });
});

describe("handoff: file --handoff, then verify", () => {
  it("a template ejs2react can't convert: the task asks for the component and the data; the answer is proven", async () => {
    write("views/list.ejs", WHILE);
    write("views/partials/x.ejs", "unused");
    const lines: string[] = [];
    const code = await runFile(
      "views/list.ejs",
      { out: "out", verify: true, typecheck: true, handoff: true },
      io(lines),
    );
    const output = lines.join("\n");
    expect(code).toBe(1);
    expect(output).toContain("UNSUPPORTED_BLOCK");
    expect(output).toContain("✎ Wrote ejs2react-fixes.md");
    expect(output).toContain(
      "npx ejs2react verify views/list.ejs out/List.tsx --data out/List.data.json",
    );

    const task = readFileSync(join(dir, "ejs2react-fixes.md"), "utf8");
    expect(task).toContain(
      "Write `out/List.tsx`: a React 19 function component in TypeScript",
    );
    expect(task).toContain("Also write `out/List.data.json`");
    expect(task).toContain("UNSUPPORTED_BLOCK");
    expect(task).toContain(WHILE);
    expect(task).not.toContain("unused"); // only partials the page includes

    // What the person's AI tool sends back…
    write("out/List.tsx", LIST);
    write(
      "out/List.data.json",
      JSON.stringify([{ items: ["a & b", "<i>"] }, { items: [] }]),
    );
    // …and the command from the task proves it
    const lines2: string[] = [];
    await createProgram(io(lines2)).parseAsync(
      [
        "verify",
        "views/list.ejs",
        "out/List.tsx",
        "--data",
        "out/List.data.json",
      ],
      { from: "user" },
    );
    expect(lines2.join("\n")).toContain("✔ Verified");
  });

  it("a component that doesn't verify: the task shows the generated code, the data and the differences", async () => {
    // EJS prints `true`; React prints nothing for a boolean
    write("p.ejs", "<p><%= flag %></p>");
    write("d.json", JSON.stringify({ flag: true }));
    const lines: string[] = [];
    const code = await runFile(
      "p.ejs",
      {
        out: "out",
        data: "d.json",
        verify: true,
        typecheck: false,
        handoff: true,
      },
      io(lines),
    );
    expect(code).toBe(1);
    const task = readFileSync(join(dir, "ejs2react-fixes.md"), "utf8");
    expect(task).toContain("Fix `out/P.tsx`");
    expect(task).toContain("<p>{flag}</p>");
    expect(task).toContain('### Dataset "data"');
    expect(task).toContain('"flag": true');
    expect(task).toContain('- p > text(): missing "true"');
    expect(task).not.toContain("Also write");
    expect(task).toContain(
      "npx ejs2react verify p.ejs out/P.tsx --data d.json",
    );

    // the fix the task hints at
    write(
      "out/P.tsx",
      readFileSync(join(dir, "out/P.tsx"), "utf8").replace(
        "{flag}",
        "{String(flag)}",
      ),
    );
    const { code: after, output } = await verify("p.ejs", "out/P.tsx", {
      data: "d.json",
      typecheck: false,
    });
    expect(output).toContain("✔ Verified");
    expect(after).toBe(0);
  });

  it("without --handoff: only a tip, no file", async () => {
    write("views/list.ejs", WHILE);
    const lines: string[] = [];
    await runFile(
      "views/list.ejs",
      { out: "out", verify: true, typecheck: true },
      io(lines),
    );
    expect(lines.join("\n")).toContain("Tip: add --handoff");
    expect(existsSync(join(dir, "ejs2react-fixes.md"))).toBe(false);
  });
});
