import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { runInit, type Choice, type Prompter } from "./init";
import { unsupported } from "./settings";

const BLOG = join(import.meta.dirname, "../../../../fixtures/apps/blog");

function blog(): string {
  const dir = mkdtempSync(join(tmpdir(), "ejs2react-init-"));
  cpSync(BLOG, dir, { recursive: true });
  return dir;
}

/** Answers questions in order; records what was asked. */
function fakePrompter(answers: unknown[]) {
  const asked: { message: string; options: Choice<unknown>[] }[] = [];
  const notes: string[] = [];
  const prompter: Prompter = {
    intro: (t) => notes.push(t),
    outro: (t) => notes.push(t),
    // no answer left: the question's default (an explicit undefined cancels)
    select: <T>(q: {
      message: string;
      options: Choice<T>[];
      initialValue: T;
    }) => {
      asked.push(q);
      if (answers.length === 0) return Promise.resolve(q.initialValue);
      return Promise.resolve(answers.shift() as T | undefined);
    },
    text: (q) => {
      asked.push({ message: q.message, options: [] });
      const answer = answers.shift() as string | undefined;
      const problem = answer === undefined ? undefined : q.validate?.(answer);
      if (problem) throw new Error(`invalid answer "${answer}": ${problem}`);
      return Promise.resolve(answer);
    },
    note: (t) => notes.push(t),
  };
  return { prompter, asked, notes };
}

const io = (dir: string, lines: string[]) => ({
  cwd: dir,
  print: (l: string) => lines.push(l),
});

describe("ejs2react init", () => {
  it("scans, asks questions 1–3 with defaults, saves a config convert can read", async () => {
    const dir = blog();
    const lines: string[] = [];
    const { prompter, asked, notes } = fakePrompter([
      "react-express",
      19,
      "javascript",
      "keep",
      "off",
    ]);
    const code = await runInit(
      undefined,
      { yes: false, force: false },
      io(dir, lines),
      prompter,
    );
    expect(code).toBe(0);
    expect(notes[0]).toBe(
      "ejs2react init: Express app in app.js: 7 routes, 8 templates",
    );
    expect(asked.map((q) => q.message)).toEqual([
      "1. What should the app become?",
      "2. Which React version?",
      "3. Which language for the components?",
      "4. The app's CSS?",
      "8. Pages ejs2react can't convert or prove: what should happen to them?",
      expect.stringMatching(/^9. Package manager/),
    ]);
    // planned answers are shown, but can't be picked
    expect(
      asked[0]?.options.filter((o) => o.disabled).map((o) => o.value),
    ).toEqual(["nextjs", "react"]);
    expect(
      asked[1]?.options.filter((o) => o.disabled).map((o) => o.value),
    ).toEqual([]); // React 18 is built (ADR-030)
    const loaded = loadConfig(dir);
    expect(loaded.ok && loaded.value.config.language).toBe("javascript");
  });

  it("question 8: a model and its API are saved, the key never is", async () => {
    const dir = blog();
    const lines: string[] = [];
    const { prompter, asked, notes } = fakePrompter([
      "react-express",
      19,
      "typescript",
      "keep",
      "openai",
      "llama-3.3-70b",
      "https://api.groq.com/openai/v1",
    ]);
    expect(
      await runInit(
        undefined,
        { yes: false, force: false },
        io(dir, lines),
        prompter,
      ),
    ).toBe(0);
    expect(asked.slice(4).map((q) => q.message)).toEqual([
      "8. Pages ejs2react can't convert or prove: what should happen to them?",
      "Which model?",
      "The API's base URL?",
      expect.stringMatching(/^9. Package manager/),
    ]);
    expect(notes.join(" ")).toContain("EJS2REACT_AI_KEY");
    const file = readFileSync(join(dir, "ejs2react.config.ts"), "utf8");
    expect(file).toContain('ai: "openai"');
    expect(file).not.toMatch(/key/i);
    const loaded = loadConfig(dir);
    expect(loaded.ok && loaded.value.config).toMatchObject({
      ai: "openai",
      aiModel: "llama-3.3-70b",
      aiBaseUrl: "https://api.groq.com/openai/v1",
    });
  });

  it("question 8: ollama asks only for the model; a blank model isn't accepted", async () => {
    const dir = blog();
    const { prompter } = fakePrompter([
      "react-express",
      19,
      "typescript",
      "keep",
      "ollama",
      "qwen2.5-coder",
    ]);
    expect(
      await runInit(
        undefined,
        { yes: false, force: false },
        io(dir, []),
        prompter,
      ),
    ).toBe(0);
    const loaded = loadConfig(dir);
    expect(loaded.ok && loaded.value.config).toMatchObject({
      ai: "ollama",
      aiModel: "qwen2.5-coder",
    });
    expect(loaded.ok && loaded.value.config.aiBaseUrl).toBeUndefined();

    const blank = fakePrompter([
      "react-express",
      19,
      "typescript",
      "keep",
      "ollama",
      "  ",
    ]);
    await expect(
      runInit(
        undefined,
        { yes: false, force: true },
        io(blog(), []),
        blank.prompter,
      ),
    ).rejects.toThrow("A model name is needed.");
  });

  it("questions 5 and 6 only when the templates load Bootstrap JS or jQuery; planned answers can't be picked", async () => {
    const dir = blog();
    writeFileSync(
      join(dir, "views", "partials", "scripts.ejs"),
      '<script src="/js/jquery.min.js"></script><script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>',
    );
    const { prompter, asked } = fakePrompter([
      "react-express",
      19,
      "typescript",
      "keep",
      "keep",
      "keep",
      "off",
    ]);
    expect(
      await runInit(
        undefined,
        { yes: false, force: false },
        io(dir, []),
        prompter,
      ),
    ).toBe(0);
    expect(asked.slice(3, 6).map((q) => q.message)).toEqual([
      "4. The app's CSS?",
      "5. Bootstrap's JavaScript (found in your templates)?",
      "6. jQuery and page plugins (found in your templates)?",
    ]);
    expect(
      asked
        .slice(3, 6)
        .map((q) => q.options.filter((o) => o.disabled).map((o) => o.value)),
    ).toEqual([["modernize"], ["react-bootstrap"], ["replace"]]);
    const loaded = loadConfig(dir);
    expect(loaded.ok && loaded.value.config).toMatchObject({
      styling: "keep",
      bootstrapJs: "keep",
      jqueryPlugins: "keep",
    });
  });

  it("question 7 when a template prints raw HTML; sanitize is recommended", async () => {
    const dir = blog();
    writeFileSync(join(dir, "views", "raw.ejs"), "<div><%- body %></div>");
    const { prompter, asked } = fakePrompter([
      "react-express",
      19,
      "typescript",
      "keep",
      "sanitize",
      "off",
    ]);
    expect(
      await runInit(
        undefined,
        { yes: false, force: false },
        io(dir, []),
        prompter,
      ),
    ).toBe(0);
    const q7 = asked.find((q) => q.message.startsWith("7."));
    expect(q7?.options.map((o) => o.value)).toEqual([
      "sanitize",
      "trust",
      "todo",
    ]);
    const loaded = loadConfig(dir);
    expect(loaded.ok && loaded.value.config.rawHtml).toBe("sanitize");
  });

  it("question 9: the lockfile's package manager is recommended and saved", async () => {
    const dir = blog();
    writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: 9.0");
    // every question takes its preselected answer
    const { prompter, asked } = fakePrompter([]);
    expect(
      await runInit(
        undefined,
        { yes: false, force: false },
        io(dir, []),
        prompter,
      ),
    ).toBe(0);
    const q9 = asked.find((q) => q.message.startsWith("9."));
    expect(q9?.message).toBe(
      "9. Package manager for the new app (pnpm found from the lockfile)?",
    );
    expect(q9?.options.filter((o) => o.disabled).map((o) => o.value)).toEqual([
      "bun",
    ]);
    const loaded = loadConfig(dir);
    expect(loaded.ok && loaded.value.config.packageManager).toBe("pnpm");
  });

  it("a planned answer typed into the config is refused with a clear message", () => {
    const dir = blog();
    writeFileSync(
      join(dir, "ejs2react.config.json"),
      JSON.stringify({ bootstrapJs: "react-bootstrap" }),
    );
    const loaded = loadConfig(dir);
    expect(loaded.ok && unsupported(loaded.value.config)).toBe(
      'bootstrapJs: "react-bootstrap" is planned but not built yet. Use "keep" (the default).',
    );
  });

  it("--yes takes the recommended answers without asking", async () => {
    const dir = blog();
    const lines: string[] = [];
    const { prompter, asked } = fakePrompter([]);
    expect(
      await runInit(
        undefined,
        { yes: true, force: false },
        io(dir, lines),
        prompter,
      ),
    ).toBe(0);
    expect(asked).toEqual([]);
    expect(readFileSync(join(dir, "ejs2react.config.ts"), "utf8")).toContain(
      'language: "typescript"',
    );
  });

  it("keeps an existing config unless --force; a cancel saves nothing", async () => {
    const dir = blog();
    writeFileSync(join(dir, "ejs2react.config.json"), "{}");
    const lines: string[] = [];
    expect(
      await runInit(
        undefined,
        { yes: true, force: false },
        io(dir, lines),
        fakePrompter([]).prompter,
      ),
    ).toBe(2);
    expect(lines[0]).toContain("ejs2react.config.json already exists");

    const fresh = blog();
    const { prompter } = fakePrompter([undefined]); // Ctrl+C on question 1
    expect(
      await runInit(
        undefined,
        { yes: false, force: false },
        io(fresh, lines),
        prompter,
      ),
    ).toBe(1);
    expect(lines.at(-1)).toBe("Cancelled; nothing was saved.");
    expect(loadConfig(fresh).ok && loadConfig(fresh)).toMatchObject({
      value: { config: { language: "typescript" } },
    });
  });
});
