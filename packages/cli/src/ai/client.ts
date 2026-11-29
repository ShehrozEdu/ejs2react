// The AI fixer's model client (ADR-035). ollama and OpenAI-compatible APIs
// (OpenAI, Groq, OpenRouter, Gemini's OpenAI endpoint…) share one client:
// POST <base>/chat/completions. Only the base URL, model and key differ.

import { appendFileSync } from "node:fs";
import { err, ok, type AiProvider, type Result } from "@ejs2react/core";

export type AiSettings = {
  provider: "ollama" | "openai";
  baseUrl: string;
  model: string;
  /** From EJS2REACT_AI_KEY only: never a flag (shell history), never printed. */
  apiKey?: string;
};

const DEFAULT_URL: Record<AiSettings["provider"], string> = {
  ollama: "http://localhost:11434/v1",
  openai: "https://api.openai.com/v1",
};

/** Flags first, then EJS2REACT_AI_* variables. */
export function aiSettings(
  flags: { ai: string; model?: string; baseUrl?: string },
  env: Readonly<Record<string, string | undefined>>,
): Result<AiSettings, string> {
  if (flags.ai !== "ollama" && flags.ai !== "openai")
    return err(
      `--ai is "ollama" or "openai" (any OpenAI-compatible API), not "${flags.ai}".`,
    );
  const provider = flags.ai;
  const model = flags.model ?? env.EJS2REACT_AI_MODEL;
  if (!model)
    return err(
      `--ai ${provider} needs a model: --model <name>, aiModel in ejs2react.config.ts, or EJS2REACT_AI_MODEL${provider === "ollama" ? " (one from `ollama list`)" : ""}.`,
    );
  const apiKey = env.EJS2REACT_AI_KEY;
  return ok({
    provider,
    baseUrl:
      flags.baseUrl ?? env.EJS2REACT_AI_BASE_URL ?? DEFAULT_URL[provider],
    model,
    ...(apiKey ? { apiKey } : {}),
  });
}

/**
 * The model client the settings ask for: undefined for "off"/"handoff",
 * an error message for a missing model.
 */
export function providerFromConfig(
  config: { ai: string; aiModel?: string; aiBaseUrl?: string },
  env: Readonly<Record<string, string | undefined>>,
): Result<AiProvider | undefined, string> {
  if (config.ai !== "ollama" && config.ai !== "openai") return ok(undefined);
  const settings = aiSettings(
    {
      ai: config.ai,
      ...(config.aiModel !== undefined ? { model: config.aiModel } : {}),
      ...(config.aiBaseUrl !== undefined ? { baseUrl: config.aiBaseUrl } : {}),
    },
    env,
  );
  return settings.ok ? ok(openAiCompatible(settings.value)) : settings;
}

export type ClientOptions = AiSettings & {
  /** Injected in tests. */
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Per request. Local models can be slow: default 5 minutes. */
  timeoutMs?: number;
  /** Retries after a 429/503 (rate limit, overloaded). Default 4. */
  maxRetries?: number;
  /** A file to append each prompt and reply to (default: EJS2REACT_AI_LOG). */
  log?: string;
};

export function openAiCompatible(options: ClientOptions): AiProvider {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetch = options.fetch ?? globalThis.fetch;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const maxRetries = options.maxRetries ?? 4;
  const fail = (message: string) =>
    err({ code: "AI_FAILED" as const, message });

  return {
    label: `${options.provider} ${options.model} at ${hostOf(base)}`,
    async complete(messages, hints) {
      for (let attempt = 0; ; attempt++) {
        let res: Response;
        try {
          res = await fetch(`${base}/chat/completions`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(options.apiKey
                ? { authorization: `Bearer ${options.apiKey}` }
                : {}),
            },
            body: JSON.stringify({
              model: options.model,
              messages,
              // the first try is deterministic; a retry with the same
              // answer helps nobody, so later tries vary a little
              temperature: temperatureFor(hints?.attempt ?? 1),
              stream: false,
            }),
            signal: AbortSignal.timeout(options.timeoutMs ?? 300_000),
          });
        } catch (e: unknown) {
          return fail(
            `Can't reach ${base}: ${e instanceof Error ? e.message : String(e)}.${options.provider === "ollama" ? " Is ollama running? Start it with `ollama serve`." : ""}`,
          );
        }

        if (res.status === 429 || res.status === 503) {
          if (attempt >= maxRetries)
            return fail(
              `${base} still says ${res.status} (rate limit or overloaded) after ${maxRetries} retries. Try again later, or another model.`,
            );
          // Never assume a free tier's limits: do what the server says, or back off.
          await sleep(
            retryAfterMs(res.headers.get("retry-after"), Date.now()) ??
              1000 * 2 ** attempt,
          );
          continue;
        }
        if (!res.ok) {
          const body = (await res.text().catch(() => "")).slice(0, 300);
          const hint =
            res.status === 401 || res.status === 403
              ? " Set the API key in EJS2REACT_AI_KEY."
              : res.status === 404
                ? " Check --base-url and --model."
                : "";
          return fail(
            `${base} answered ${res.status} ${res.statusText}${body ? `: ${body}` : ""}.${hint}`,
          );
        }
        const json: unknown = await res.json().catch(() => undefined);
        const content = replyContent(json);
        // EJS2REACT_AI_LOG=<file>: keep the conversation, to see what the
        // model was asked and what it answered (never the key)
        const log = options.log ?? process.env.EJS2REACT_AI_LOG;
        if (log)
          appendFileSync(
            log,
            `\n\n===== ask (${messages.length} messages) =====\n${messages.at(-1)?.content ?? ""}\n\n===== reply =====\n${content ?? "(none)"}\n`,
          );
        return content === undefined
          ? fail(`${base} sent a reply without choices[0].message.content.`)
          : ok(content);
      }
    },
  };
}

/** 0 for the first try, then 0.5, then 0.8. */
export function temperatureFor(attempt: number): number {
  return attempt <= 1 ? 0 : attempt === 2 ? 0.5 : 0.8;
}

/** Retry-After: seconds, or an HTTP date. Capped at a minute. */
export function retryAfterMs(
  value: string | null,
  now: number,
): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - now;
  if (Number.isNaN(ms)) return undefined;
  return Math.min(Math.max(ms, 0), 60_000);
}

/** choices[0].message.content, narrowed step by step from unknown. */
function replyContent(json: unknown): string | undefined {
  if (typeof json !== "object" || json === null || !("choices" in json))
    return undefined;
  const { choices } = json;
  if (!Array.isArray(choices)) return undefined;
  const first: unknown = choices[0];
  if (typeof first !== "object" || first === null || !("message" in first))
    return undefined;
  const { message } = first;
  if (
    typeof message !== "object" ||
    message === null ||
    !("content" in message)
  )
    return undefined;
  return typeof message.content === "string" ? message.content : undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
