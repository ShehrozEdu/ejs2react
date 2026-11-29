import { describe, expect, it } from "vitest";
import {
  aiSettings,
  openAiCompatible,
  retryAfterMs,
  temperatureFor,
} from "./client";

type Call = { url: string; init: RequestInit };

/** A fetch that answers from a list and records each request. */
function fakeFetch(...responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = (url, init) => {
    calls.push({
      url: url instanceof Request ? url.url : url.toString(),
      init: init ?? {},
    });
    const next = responses.shift();
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next ?? new Response("gone", { status: 500 }));
  };
  return { fetch, calls };
}

const reply = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
const messages = [{ role: "user" as const, content: "hi" }];

describe("openAiCompatible", () => {
  it("POSTs the chat to <base>/chat/completions and returns the reply", async () => {
    const { fetch, calls } = fakeFetch(reply("```tsx\nx\n```"));
    const ai = openAiCompatible({
      provider: "ollama",
      baseUrl: "http://localhost:11434/v1/",
      model: "qwen2.5-coder",
      fetch,
    });
    expect(ai.label).toBe("ollama qwen2.5-coder at localhost:11434");
    const r = await ai.complete(messages);
    expect(r).toEqual({ ok: true, value: "```tsx\nx\n```" });
    expect(calls[0]?.url).toBe("http://localhost:11434/v1/chat/completions");
    const body = calls[0]?.init.body;
    expect(typeof body).toBe("string");
    expect(JSON.parse(typeof body === "string" ? body : "")).toEqual({
      model: "qwen2.5-coder",
      messages,
      temperature: 0,
      stream: false,
    });
    // no key, no Authorization header
    expect(new Headers(calls[0]?.init.headers).has("authorization")).toBe(
      false,
    );
  });

  it("sends the key as a Bearer token, and never puts it in an error", async () => {
    const { fetch, calls } = fakeFetch(
      new Response('{"error":"bad key"}', {
        status: 401,
        statusText: "Unauthorized",
      }),
    );
    const ai = openAiCompatible({
      provider: "openai",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      apiKey: "sk-secret",
      fetch,
    });
    const r = await ai.complete(messages);
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer sk-secret",
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("AI_FAILED");
    expect(r.error.message).toContain("401 Unauthorized");
    expect(r.error.message).toContain("EJS2REACT_AI_KEY");
    expect(r.error.message).not.toContain("sk-secret");
  });

  it("429: waits as Retry-After says (or backs off), then tries again", async () => {
    const waits: number[] = [];
    const { fetch, calls } = fakeFetch(
      new Response("slow down", {
        status: 429,
        headers: { "retry-after": "3" },
      }),
      new Response("slow down", { status: 429 }),
      reply("ok"),
    );
    const ai = openAiCompatible({
      provider: "openai",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      fetch,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    expect(await ai.complete(messages)).toEqual({ ok: true, value: "ok" });
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([3000, 2000]);
  });

  it("gives up after the last retry with a clear message", async () => {
    const limited = () => new Response("", { status: 429 });
    const { fetch } = fakeFetch(
      limited(),
      limited(),
      limited(),
      limited(),
      limited(),
    );
    const ai = openAiCompatible({
      provider: "openai",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      fetch,
      sleep: () => Promise.resolve(),
    });
    const r = await ai.complete(messages);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("rate limit");
  });

  it("can't connect: says so, and for ollama how to start it", async () => {
    const { fetch } = fakeFetch(new TypeError("fetch failed"));
    const ai = openAiCompatible({
      provider: "ollama",
      baseUrl: "http://localhost:11434/v1",
      model: "m",
      fetch,
    });
    const r = await ai.complete(messages);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.message).toContain(
        "Can't reach http://localhost:11434/v1",
      );
      expect(r.error.message).toContain("ollama serve");
    }
  });

  it("a reply without choices[0].message.content is an error, not a crash", async () => {
    const { fetch } = fakeFetch(new Response("{}", { status: 200 }));
    const ai = openAiCompatible({
      provider: "openai",
      baseUrl: "https://x/v1",
      model: "m",
      fetch,
    });
    const r = await ai.complete(messages);
    expect(r.ok).toBe(false);
  });
});

describe("retryAfterMs", () => {
  it("reads seconds or an HTTP date, and caps it", () => {
    expect(retryAfterMs("2", 0)).toBe(2000);
    expect(retryAfterMs("600", 0)).toBe(60_000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(retryAfterMs(null, 0)).toBeUndefined();
    expect(retryAfterMs("soon", 0)).toBeUndefined();
  });
});

describe("aiSettings", () => {
  it("ollama: a local default URL; a model is required", () => {
    expect(aiSettings({ ai: "ollama", model: "qwen2.5-coder" }, {})).toEqual({
      ok: true,
      value: {
        provider: "ollama",
        baseUrl: "http://localhost:11434/v1",
        model: "qwen2.5-coder",
      },
    });
    const none = aiSettings({ ai: "ollama" }, {});
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.error).toContain("--model");
  });

  it("openai: --base-url for Groq, OpenRouter…; the key only from the environment", () => {
    expect(
      aiSettings(
        {
          ai: "openai",
          model: "llama-3.3-70b",
          baseUrl: "https://api.groq.com/openai/v1",
        },
        { EJS2REACT_AI_KEY: "k" },
      ),
    ).toEqual({
      ok: true,
      value: {
        provider: "openai",
        baseUrl: "https://api.groq.com/openai/v1",
        model: "llama-3.3-70b",
        apiKey: "k",
      },
    });
    expect(
      aiSettings({ ai: "openai", model: "m" }, { EJS2REACT_AI_MODEL: "x" }),
    ).toMatchObject({
      ok: true,
      value: { baseUrl: "https://api.openai.com/v1", model: "m" },
    });
    expect(
      aiSettings({ ai: "openai" }, { EJS2REACT_AI_MODEL: "x" }),
    ).toMatchObject({
      ok: true,
      value: { model: "x" },
    });
  });

  it("an unknown provider is a usage error", () => {
    expect(aiSettings({ ai: "gpt" }, {}).ok).toBe(false);
  });
});

describe("temperatureFor", () => {
  it("the first try is deterministic, retries vary so they aren't the same answer", () => {
    expect([1, 2, 3, 4].map(temperatureFor)).toEqual([0, 0.5, 0.8, 0.8]);
  });
});
