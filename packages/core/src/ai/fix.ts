// The built-in AI fixer (PLAN.md Phase 4, ADR-035): ask a model for the
// component, prove the answer with verifyComponent, send back what's wrong,
// and stop after a few tries. The model is behind `AiProvider`, so this file
// knows nothing about HTTP (and stays browser-safe).

import { parseExpressionAt } from "acorn";
import type { Issue } from "../issue";

/** One node of acorn's expression AST. */
type AcornNode = ReturnType<typeof parseExpressionAt>;
import type { LoadTemplate } from "../convert";
import { ok, type Result } from "../result";
import { shapeOfData } from "../infer/from-data";
import { datasetsFromJson, makeDatasets, type Dataset } from "../testdata/make";
import { formatDiff } from "../verify/diff";
import type { ReactRuntime } from "../verify/render-react";
import type { SendPage, VerifyReport } from "../verify/verify";
import { verifyComponent } from "../verify-component";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/** Anything that answers a chat: ollama, an OpenAI-compatible API, a test fake. */
export type AiProvider = {
  /** Shown to the person, e.g. "ollama qwen2.5-coder at localhost:11434". */
  label: string;
  /**
   * `attempt`: which try this is (1, 2, 3). A client may answer later tries
   * less deterministically: at temperature 0 a small model repeats itself.
   */
  complete(
    messages: readonly ChatMessage[],
    hints?: { attempt: number },
  ): Promise<Result<string, Issue>>;
};

/** Where the test data comes from. With "ai", the model writes it too. */
export type AiData =
  | { from: "given"; datasets: readonly Dataset[] }
  | { from: "inferred" }
  | { from: "ai" };

export type AiFixInput = {
  /** The page template, and how to read it and its partials. */
  entry: string;
  load: LoadTemplate;
  /** The component's name (its module key while it's checked). */
  name: string;
  /** The task: what the model must write (the handoff text, chat form). */
  prompt: string;
  provider: AiProvider;
  data: AiData;
  language?: "typescript" | "javascript";
  react?: ReactRuntime;
  shell?: "document" | "fragment";
  /** Prove it with what the app's server would send (ADR-052). */
  send?: SendPage;
  /** Default 3 (PLAN.md). */
  maxTries?: number;
  /** Type errors in an answer; the CLI runs tsc. None: not type-checked. */
  typecheck?: (code: string) => Promise<readonly Issue[]>;
  /** Called after each try, for progress output. */
  onTry?: (attempt: AiAttempt) => void;
};

export type AiAttempt = {
  n: number;
  /** The component in the reply (undefined: the reply had none). */
  code: string | undefined;
  /** Empty when the answer is proven. */
  problems: string[];
};

export type AiFixResult = {
  verified: boolean;
  tries: number;
  /** The last answer's component ("" if it had none). */
  code: string;
  /** The model's data, when it wrote it (data.from === "ai"). */
  data?: Dataset[];
  /** What was still wrong with the last answer. */
  problems: string[];
  /** The last answer's verification, if it got that far. */
  report?: VerifyReport;
};

const SYSTEM =
  "You convert EJS templates to React function components. You reply with code blocks only: no explanations.";

/** At most this many differences go back to the model per try. */
const MAX_PROBLEMS = 20;

export async function fixWithAi(
  input: AiFixInput,
): Promise<Result<AiFixResult, Issue>> {
  const maxTries = input.maxTries ?? 3;
  const lang = input.language === "javascript" ? "jsx" : "tsx";
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM },
    { role: "user", content: input.prompt },
  ];
  let last: AiFixResult = {
    verified: false,
    tries: 0,
    code: "",
    problems: [],
  };

  for (let n = 1; n <= maxTries; n++) {
    const reply = await input.provider.complete(messages, { attempt: n });
    if (!reply.ok) return reply;
    messages.push({ role: "assistant", content: reply.value });

    const answer = parseAnswer(reply.value);
    const checked = await check(input, answer, lang);
    last = { tries: n, code: answer.code ?? "", ...checked };
    input.onTry?.({ n, code: answer.code, problems: checked.problems });
    if (checked.verified) return ok(last);
    if (n < maxTries)
      messages.push({
        role: "user",
        content: feedback(
          checked.problems,
          lang,
          input.data.from === "ai",
          checked.report,
        ),
      });
  }
  return ok(last);
}

/** One answer through the same proof as `ejs2react verify`. */
async function check(
  input: AiFixInput,
  answer: Answer,
  lang: string,
): Promise<Omit<AiFixResult, "tries" | "code">> {
  const fromAi = input.data.from === "ai";
  const problems: string[] = [];
  if (answer.code === undefined)
    problems.push(`Your reply has no \`\`\`${lang} block with the component.`);
  let datasets: readonly Dataset[] | undefined;
  switch (input.data.from) {
    case "given":
      datasets = input.data.datasets;
      break;
    case "inferred":
      break;
    case "ai":
      datasets = answer.data;
      if (!datasets)
        problems.push(
          answer.dataError ??
            "Your reply has no ```json block with the sample data (an array of data objects).",
        );
      else if (datasets.length < 2)
        problems.push(
          "Give 2 to 4 data objects, so the check runs more than one branch.",
        );
      // The model's data says which fields the page has; its edge cases are
      // its own choice (a real model never sent an empty list). Add
      // ejs2react's: empty lists, one item, missing optionals, `& < > ' "`.
      else datasets = [...datasets, ...edgeCases(datasets)];
      break;
    default: {
      const never: never = input.data;
      return never;
    }
  }
  const data = fromAi && answer.data ? { data: answer.data } : {};
  if (answer.code === undefined || (fromAi && !datasets))
    return { verified: false, problems, ...data };

  const verified = await verifyComponent({
    entry: input.entry,
    load: input.load,
    component: {
      entry: input.name,
      modules: { [input.name]: answer.code },
    },
    ...(datasets ? { datasets } : {}),
    ...(input.react ? { react: input.react } : {}),
    ...(input.shell ? { shell: input.shell } : {}),
    send: input.send,
  });
  if (!verified.ok)
    return { verified: false, problems: [verified.error.message], ...data };
  const { report } = verified.value;
  problems.push(...reportProblems(report, fromAi));
  for (const e of (await input.typecheck?.(answer.code)) ?? [])
    problems.push(
      `Type error${e.loc ? ` on line ${e.loc.line}` : ""}: ${e.message}`,
    );
  if (problems.length === 0 && !report.verified)
    problems.push("No dataset could be compared.");
  return {
    verified: problems.length === 0,
    problems: problems.slice(0, MAX_PROBLEMS),
    report,
    ...data,
  };
}

function reportProblems(report: VerifyReport, fromAi: boolean): string[] {
  return report.results.flatMap((r) => {
    switch (r.status) {
      case "equal":
      case "old-page":
        return [];
      case "different":
        return r.diffs.map((d) => `${r.name}: ${formatDiff(d)}`);
      case "react-failed":
        return [`${r.name}: the component threw: ${r.issue.message}`];
      case "skipped":
        // Data the person gave or ejs2react made isn't the model's to fix:
        // only the model's own datasets (data, data[0]…) are
        return fromAi && /^data(\[\d+\])?$/.test(r.name)
          ? [
              `${r.name}: the EJS template throws with this data (${lastLine(r.issue.message)}). Fix the data: every variable the template reads needs a key.`,
            ]
          : [];
      default: {
        const never: never = r;
        return never;
      }
    }
  });
}

/** At most this much of each side's HTML goes back to the model. */
const MAX_HTML = 3000;

function feedback(
  problems: readonly string[],
  lang: string,
  data: boolean,
  report: VerifyReport | undefined,
) {
  // The first dataset that renders differently, both sides in full: a list
  // of differences says what, the HTML shows where (a real model put a <p>
  // inside <tbody> and couldn't tell from "extra <p>, missing <p>")
  const first = report?.results.find((r) => r.status === "different");
  const html =
    first?.status === "different"
      ? [
          "",
          `For dataset "${first.name}", the template renders:`,
          "```html",
          clip(first.ejsHtml),
          "```",
          "Your component renders:",
          "```html",
          clip(first.reactHtml),
          "```",
        ]
      : [];
  return [
    "ejs2react rendered the EJS template and your component with the same data, and they don't match yet. Old EJS → your React:",
    "",
    ...problems.map((p) => `- ${p}`),
    ...html,
    "",
    `Reply with the whole corrected component in one \`\`\`${lang} block${data ? ", then the whole data in one ```json block" : ""}.`,
  ].join("\n");
}

type Answer = {
  code?: string;
  data?: Dataset[];
  /** Why the json block wasn't usable data, to tell the model. */
  dataError?: string;
};

const CODE = new Set(["tsx", "jsx", "ts", "js", "typescript", "javascript"]);

/** The component (and the data, if any) in a model's reply. */
export function parseAnswer(reply: string): Answer {
  const blocks = [...reply.matchAll(/```([\w-]*)[^\n]*\n([\s\S]*?)```/g)].map(
    (m) => ({ lang: (m[1] ?? "").toLowerCase(), body: (m[2] ?? "").trim() }),
  );
  const answer: Answer = {};
  const code =
    blocks.find((b) => CODE.has(b.lang))?.body ??
    blocks.find((b) => b.lang === "")?.body ??
    (blocks.length === 0 && /export\s+default/.test(reply)
      ? reply.trim()
      : undefined);
  if (code !== undefined) answer.code = code;
  const json = blocks.find((b) => b.lang === "json");
  if (json) {
    // Say why a data block was refused: "no json block" for a block that
    // isn't valid JSON sent a real model round in circles
    let parsed: unknown;
    try {
      parsed = JSON.parse(json.body);
    } catch (e: unknown) {
      // Models often write a JS literal instead ('single quotes', trailing
      // commas): accept that, but only literals, never code
      parsed = literalValue(json.body);
      if (parsed === undefined) {
        answer.dataError = `Your \`\`\`json block isn't valid JSON (${e instanceof Error ? e.message : String(e)}). Strings need double quotes: write "'" and "\\"", not '"'.`;
        return answer;
      }
    }
    const data = datasetsFromJson(parsed);
    if (data) answer.data = data;
    else
      answer.dataError =
        "Your ```json block must be an array of objects, one per dataset, each with a key for every variable the template reads.";
  }
  return answer;
}

/**
 * A JavaScript literal (arrays, objects, strings in any quotes, numbers,
 * booleans, null) as a value; undefined for anything else. Read with acorn
 * and built from the AST: nothing is ever run.
 */
export function literalValue(text: string): unknown {
  let ast: AcornNode;
  try {
    ast = parseExpressionAt(text.trim(), 0, { ecmaVersion: "latest" });
  } catch {
    return undefined;
  }
  if (ast.end < text.trim().length) return undefined;
  const NO = Symbol("not a literal");
  const value = (n: AcornNode): unknown => {
    switch (n.type) {
      case "Literal":
        return n.value instanceof RegExp || typeof n.value === "bigint"
          ? NO
          : n.value;
      // `undefined` is the one name allowed (a real qwen2.5-coder:7b reply
      // had `[null, undefined, true]`); any other name could mean code
      case "Identifier":
        return n.name === "undefined" ? undefined : NO;
      case "TemplateLiteral":
        return n.expressions.length === 0
          ? n.quasis.map((q) => q.value.cooked ?? "").join("")
          : NO;
      case "UnaryExpression":
        if (n.operator !== "-") return NO;
        {
          const v = value(n.argument);
          return typeof v === "number" ? -v : NO;
        }
      case "ArrayExpression": {
        const out: unknown[] = [];
        for (const el of n.elements) {
          if (el === null || el.type === "SpreadElement") return NO;
          const v = value(el);
          if (v === NO) return NO;
          out.push(v);
        }
        return out;
      }
      case "ObjectExpression": {
        const out: Record<string, unknown> = {};
        for (const p of n.properties) {
          if (p.type !== "Property" || p.computed || p.kind !== "init")
            return NO;
          const key =
            p.key.type === "Identifier"
              ? p.key.name
              : p.key.type === "Literal"
                ? String(p.key.value)
                : undefined;
          if (key === undefined) return NO;
          const v = value(p.value);
          if (v === NO) return NO;
          out[key] = v;
        }
        return out;
      }
      default:
        return NO;
    }
  };
  const result = value(ast);
  return result === NO ? undefined : result;
}

/**
 * ejs2react's own test data for the fields the model's data has: the same
 * full / empty / single datasets it makes for any template it converts.
 */
function edgeCases(datasets: readonly Dataset[]): Dataset[] {
  return makeDatasets(shapeOfData(datasets.map((d) => d.data)));
}

function clip(html: string): string {
  const text = html.trim();
  return text.length > MAX_HTML ? `${text.slice(0, MAX_HTML)}\n…` : text;
}

function lastLine(s: string): string {
  return s.split("\n").filter(Boolean).at(-1) ?? s;
}
