import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { runInit, type Choice, type Prompter } from "./init";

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
    select: <T>(q: { message: string; options: Choice<T>[] }) => {
      asked.push(q);
      return Promise.resolve(answers.shift() as T | undefined);
    },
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
