import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { err, ok, type AiProvider, type ChatMessage } from "@ejs2react/core";
import { createProgram } from "../program";
import { runFile, type FileOptions } from "./file";

let dir: string;
const write = (path: string, content: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};
const read = (path: string) => readFileSync(join(dir, path), "utf8");

/** ejs2react can't convert a `while` that wraps HTML. */
const WHILE = `<ul><% let i = 0; while (i < items.length) { %><li><%= items[i] %></li><% i++; } %></ul>`;
const LIST = `export default function List({ items }: { items: string[] }) {
  return <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}`;
const DATA = '```json\n[{ "items": ["a & b", "<i>"] }, { "items": [] }]\n```';
const answer = (code: string, data = DATA) =>
  "```tsx\n" + code + "\n```\n\n" + data;

/** A model that gives the replies in order; records the chats it got. */
function fakeAi(...replies: string[]) {
  const chats: ChatMessage[][] = [];
  const ai: AiProvider = {
    label: "fake model",
    complete: (messages) => {
      chats.push([...messages]);
      const next = replies.shift();
      return Promise.resolve(
        next === undefined
          ? err({ code: "AI_FAILED", message: "the fake is out of replies" })
          : ok(next),
      );
    },
  };
  return { ai, chats };
}

async function file(template: string, options: Partial<FileOptions>) {
  const lines: string[] = [];
  const code = await runFile(
    template,
    { out: "out", verify: true, typecheck: true, ...options },
    { cwd: dir, print: (l) => lines.push(l) },
  );
  return { code, output: lines.join("\n") };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-ai-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("file --ai", () => {
  it(
    "a template ejs2react can't convert: the model's second answer is proven, then written with its data",
    { timeout: 30_000 },
    async () => {
      write("views/list.ejs", WHILE);
      const { ai, chats } = fakeAi(
        answer(LIST.replace("<li key={i}>", '<li key={i} className="row">')),
        answer(LIST),
      );
      const { code, output } = await file("views/list.ejs", { provider: ai });
      expect(output).toContain("AI fixer: fake model. Sending views/list.ejs.");
      // the model's data and ejs2react's own edge cases both catch it
      expect(output).toMatch(
        /try 1\/3: ✘ \d+ problem\(s\), first: data\[0\]: ul > li\[1\]: attribute class/,
      );
      expect(output).toContain("try 2/3: ✔ verified");
      expect(output).toContain(
        "✔ Verified: out/List.tsx, written by the AI fixer (try 2 of 3), renders the same as views/list.ejs and type-checks.",
      );
      expect(output).toContain(
        "! The test data is the AI's too (out/List.data.json)",
      );
      expect(code, output).toBe(0);
      expect(read("out/List.tsx")).toBe(`${LIST}\n`);
      expect(JSON.parse(read("out/List.data.json"))).toEqual([
        { items: ["a & b", "<i>"] },
        { items: [] },
      ]);
      expect(existsSync(join(dir, "ejs2react-fixes.md"))).toBe(false);
      expect(readdirSync(join(dir, "out")).sort()).toEqual([
        "List.data.json",
        "List.tsx",
      ]); // no scratch file left

      // The prompt is the handoff task in chat form
      const prompt = chats[0]?.[1]?.content ?? "";
      expect(prompt).toContain(WHILE);
      expect(prompt).toContain("## Answer");
      expect(prompt).toContain("then the data in one ```json block");
      expect(prompt).not.toContain("npx ejs2react verify");
    },
  );

  it("gives up after 3 tries: nothing written, the task goes to ejs2react-fixes.md instead", async () => {
    write("views/list.ejs", WHILE);
    const wrong = answer(
      LIST.replace("<ul>", "<ol>").replace("</ul>", "</ol>"),
    );
    const { ai, chats } = fakeAi(wrong, wrong, wrong, answer(LIST));
    const { code, output } = await file("views/list.ejs", { provider: ai });
    expect(chats).toHaveLength(3);
    expect(output).toContain("✘ The AI fixer gave up after 3 tries.");
    expect(output).toContain("✎ Wrote ejs2react-fixes.md");
    expect(code).toBe(1);
    expect(existsSync(join(dir, "out/List.tsx"))).toBe(false);
  });

  it("a component that converted but differs: the model fixes ejs2react's code against the same data", async () => {
    write("p.ejs", "<p><%= flag %></p>");
    write("d.json", JSON.stringify({ flag: true }));
    const fixed = `export default function P({ flag }: { flag: boolean }) {
  return <p>{String(flag)}</p>;
}`;
    const { ai, chats } = fakeAi("```tsx\n" + fixed + "\n```");
    const { code, output } = await file("p.ejs", {
      provider: ai,
      data: "d.json",
    });
    expect(output).toContain("the generated code and the failing data");
    expect(chats[0]?.[1]?.content).toContain("Fix `out/P.tsx`");
    expect(chats[0]?.[1]?.content).not.toContain("```json block"); // the data is the person's
    expect(code, output).toBe(0);
    expect(read("out/P.tsx")).toContain("String(flag)");
  });

  it("the model can't be reached: the task is written for a person", async () => {
    write("views/list.ejs", WHILE);
    const { ai } = fakeAi();
    const { code, output } = await file("views/list.ejs", { provider: ai });
    expect(output).toContain("AI_FAILED");
    expect(output).toContain("✎ Wrote ejs2react-fixes.md");
    expect(code).toBe(1);
  });

  it("--ai without a model is a usage error", async () => {
    write("views/list.ejs", WHILE);
    const lines: string[] = [];
    const before = process.env.EJS2REACT_AI_MODEL;
    delete process.env.EJS2REACT_AI_MODEL;
    try {
      await createProgram({ cwd: dir, print: (l) => lines.push(l) }).parseAsync(
        ["file", "views/list.ejs", "--ai", "ollama"],
        { from: "user" },
      );
      expect(process.exitCode).toBe(2);
      expect(lines.join("\n")).toContain("--ai ollama needs a model");
    } finally {
      process.exitCode = undefined;
      if (before !== undefined) process.env.EJS2REACT_AI_MODEL = before;
    }
  });
});

describe("the AI fixer from ejs2react.config.ts (question 8)", () => {
  it('ai: "handoff" writes the task without the flag; --ai off turns it off', async () => {
    write("views/list.ejs", WHILE);
    write("ejs2react.config.json", JSON.stringify({ ai: "handoff" }));
    const first = await file("views/list.ejs", {});
    expect(first.output).toContain("✎ Wrote ejs2react-fixes.md");
    rmSync(join(dir, "ejs2react-fixes.md"));

    const off = await file("views/list.ejs", { ai: "off" });
    expect(off.output).toContain("Tip: add --handoff");
    expect(existsSync(join(dir, "ejs2react-fixes.md"))).toBe(false);
  });

  it("a model setting without a model is a usage error, before any work", async () => {
    write("views/list.ejs", WHILE);
    write("ejs2react.config.json", JSON.stringify({ ai: "ollama" }));
    const before = process.env.EJS2REACT_AI_MODEL;
    delete process.env.EJS2REACT_AI_MODEL;
    try {
      const { code, output } = await file("views/list.ejs", {});
      expect(code).toBe(2);
      expect(output).toContain("aiModel in ejs2react.config.ts");
      expect(output).not.toContain("Could not convert");
    } finally {
      if (before !== undefined) process.env.EJS2REACT_AI_MODEL = before;
    }
  });

  it("a key in the config file is refused: it belongs in EJS2REACT_AI_KEY", async () => {
    write("views/list.ejs", WHILE);
    write(
      "ejs2react.config.json",
      JSON.stringify({ ai: "openai", aiModel: "m", aiKey: "sk-x" }),
    );
    const { code, output } = await file("views/list.ejs", {});
    expect(code).toBe(2);
    expect(output).toContain("aiKey");
  });
});
