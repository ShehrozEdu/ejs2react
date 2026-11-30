import { describe, expect, it } from "vitest";
import { err, ok } from "../result";
import {
  fixWithAi,
  parseAnswer,
  type AiProvider,
  type ChatMessage,
} from "./fix";

/** ejs2react can't convert a `while` that wraps HTML. */
const WHILE = `<ul><% let i = 0; while (i < items.length) { %><li><%= items[i] %></li><% i++; } %></ul>`;
const GOOD = `export default function List({ items }: { items: string[] }) {
  return <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}`;
const WRONG = GOOD.replace("<ul>{", '<ul className="x">{');
const DATA = [
  { name: "two", data: { items: ["a", "<b>"] } },
  { name: "none", data: { items: [] } },
];
const tsx = (code: string) => "Here you go:\n\n```tsx\n" + code + "\n```\n";

/** A provider that gives the replies in order and records what it was sent. */
function fake(...replies: string[]) {
  const sent: ChatMessage[][] = [];
  const provider: AiProvider = {
    label: "fake",
    complete: (messages) => {
      sent.push([...messages]);
      const reply = replies.shift();
      return Promise.resolve(
        reply === undefined
          ? err({ code: "AI_FAILED", message: "no more replies" })
          : ok(reply),
      );
    },
  };
  return { provider, sent };
}

const base = {
  entry: "views/list.ejs",
  load: (p: string) => (p === "views/list.ejs" ? WHILE : undefined),
  name: "List",
  prompt: "Write List.tsx for views/list.ejs.",
};

describe("parseAnswer", () => {
  it("takes the code block, and the JSON block as data", () => {
    const a = parseAnswer(
      tsx(GOOD) + '\n```json\n[{ "items": [] }, { "items": ["x"] }]\n```',
    );
    expect(a.code).toBe(GOOD);
    expect(a.data).toEqual([
      { name: "data[0]", data: { items: [] } },
      { name: "data[1]", data: { items: ["x"] } },
    ]);
  });

  it("a reply that is only code; a reply with no code", () => {
    expect(parseAnswer(GOOD).code).toBe(GOOD);
    expect(parseAnswer("Sorry, I can't.").code).toBeUndefined();
  });

  it("takes a JS literal for data (a real qwen2.5-coder reply used '\"')", () => {
    const reply =
      tsx(GOOD) +
      `\n\`\`\`json\n[\n  { "items": [] },\n  { "items": ["Item 1", "<", "&", '"', "'"], },\n]\n\`\`\``;
    expect(parseAnswer(reply).data).toEqual([
      { name: "data[0]", data: { items: [] } },
      { name: "data[1]", data: { items: ["Item 1", "<", "&", '"', "'"] } },
    ]);
    // another real reply: `undefined` is a literal too
    expect(
      parseAnswer(
        tsx(GOOD) + "\n```json\n[{ items: [null, undefined, true] }]\n```",
      ).data,
    ).toEqual([{ name: "data", data: { items: [null, undefined, true] } }]);
  });

  it("says why a json block was refused; code in it is never run", () => {
    expect(
      parseAnswer(tsx(GOOD) + "\n```json\n[{ nope\n```").dataError,
    ).toMatch(/isn't valid JSON \(.+\)\. Strings need double quotes/);
    expect(
      parseAnswer(tsx(GOOD) + "\n```json\n[{ items: alert(1) }]\n```")
        .dataError,
    ).toContain("isn't valid JSON");
    // a name other than `undefined` could mean code
    expect(
      parseAnswer(tsx(GOOD) + "\n```json\n[{ items: window }]\n```").data,
    ).toBeUndefined();
    expect(
      parseAnswer(tsx(GOOD) + "\n```json\n[1, 2]\n```").dataError,
    ).toContain("must be an array of objects");
  });

  it("data that isn't objects isn't data", () => {
    expect(
      parseAnswer(tsx(GOOD) + "\n```json\n[1, 2]\n```").data,
    ).toBeUndefined();
    expect(
      parseAnswer(tsx(GOOD) + "\n```json\n{ nope\n```").data,
    ).toBeUndefined();
  });
});

describe("fixWithAi", () => {
  it("a right first answer: verified in one try", async () => {
    const { provider, sent } = fake(tsx(GOOD));
    const r = await fixWithAi({
      ...base,
      provider,
      data: { from: "given", datasets: DATA },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value).toMatchObject({ verified: true, tries: 1, code: GOOD });
    expect(sent[0]?.map((m) => m.role)).toEqual(["system", "user"]);
    expect(sent[0]?.[1]?.content).toBe(base.prompt);
  });

  it("a wrong answer gets the differences back, and the next try is proven", async () => {
    const { provider, sent } = fake(tsx(WRONG), tsx(GOOD));
    const tries: number[] = [];
    const r = await fixWithAi({
      ...base,
      provider,
      data: { from: "given", datasets: DATA },
      onTry: (t) => tries.push(t.problems.length),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value).toMatchObject({ verified: true, tries: 2, code: GOOD });
    expect(tries).toEqual([2, 0]); // two datasets differed, then none
    const feedback = sent[1]?.at(-1);
    expect(feedback?.role).toBe("user");
    expect(feedback?.content).toContain(
      'two: ul: attribute class (absent) became "x"',
    );
    // both sides' HTML for the first failing dataset, so the model sees where
    expect(feedback?.content).toContain(
      'For dataset "two", the template renders:',
    );
    expect(feedback?.content).toContain('<ul class="x">');
    expect(sent[1]?.at(-2)).toEqual({ role: "assistant", content: tsx(WRONG) });
  });

  it("stops after 3 tries: not verified, with the last problems", async () => {
    const { provider, sent } = fake(
      tsx(WRONG),
      tsx(WRONG),
      tsx(WRONG),
      tsx(GOOD),
    );
    const r = await fixWithAi({
      ...base,
      provider,
      data: { from: "given", datasets: DATA },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.verified).toBe(false);
    expect(r.value.tries).toBe(3);
    expect(r.value.problems[0]).toContain("attribute class");
    expect(sent).toHaveLength(3);
  });

  it("type errors fail an answer too", async () => {
    const { provider } = fake(tsx(GOOD), tsx(GOOD));
    let calls = 0;
    const r = await fixWithAi({
      ...base,
      provider,
      data: { from: "given", datasets: DATA },
      typecheck: () =>
        Promise.resolve(
          calls++ === 0 ? [{ code: "TYPE_ERROR", message: "x is any" }] : [],
        ),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.tries).toBe(2);
    expect(r.value.verified).toBe(true);
  });

  it("the AI's data gets ejs2react's edge cases too: an empty list it never sent is checked", async () => {
    // Shows "none" for an empty list. The component forgets that branch, and
    // the model's data (like qwen2.5-coder:14b's) never has an empty list.
    const EMPTY = `<% if (items.length === 0) { %><p>none</p><% } %><ul><% let i = 0; while (i < items.length) { %><li><%= items[i] %></li><% i++; } %></ul>`;
    const forgetful = tsx(GOOD);
    const twoFull =
      '\n```json\n[{ "items": ["a"] }, { "items": ["b", "c"] }]\n```';
    const { provider } = fake(
      forgetful + twoFull,
      forgetful + twoFull,
      forgetful + twoFull,
    );
    const r = await fixWithAi({
      ...base,
      load: (p) => (p === "views/list.ejs" ? EMPTY : undefined),
      provider,
      data: { from: "ai" },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.verified).toBe(false);
    expect(r.value.problems.join("\n")).toContain("empty: p: missing <p>");
    // ejs2react's datasets ran next to the model's
    expect(r.value.report?.results.map((x) => x.name)).toEqual([
      "data[0]",
      "data[1]",
      "full",
      "empty",
      "single",
    ]);
  });

  it("when the AI writes the data: it must be there, 2 or more, and the template must render it", async () => {
    const goodData =
      '\n```json\n[{ "items": ["a & b"] }, { "items": [] }]\n```';
    const { provider, sent } = fake(
      tsx(GOOD), // no data
      tsx(GOOD) + '\n```json\n[{ "list": [] }, { "items": [] }]\n```', // EJS throws on data[0]
      tsx(GOOD) + goodData,
    );
    const r = await fixWithAi({ ...base, provider, data: { from: "ai" } });
    if (!r.ok) throw new Error(r.error.message);
    expect(sent[1]?.at(-1)?.content).toContain("no ```json block");
    expect(sent[2]?.at(-1)?.content).toContain(
      "data[0]: the EJS template throws with this data",
    );
    expect(r.value).toMatchObject({ verified: true, tries: 3 });
    expect(r.value.data).toHaveLength(2);
  });

  it("no code in the reply is a problem to send back, not a crash", async () => {
    const { provider, sent } = fake("I can't do that.", tsx(GOOD));
    const r = await fixWithAi({
      ...base,
      provider,
      data: { from: "given", datasets: DATA },
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(sent[1]?.at(-1)?.content).toContain("no ```tsx block");
    expect(r.value.verified).toBe(true);
  });

  it("the provider failing stops it: an error value", async () => {
    const { provider } = fake();
    const r = await fixWithAi({
      ...base,
      provider,
      data: { from: "given", datasets: DATA },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("AI_FAILED");
  });
});
