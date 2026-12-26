// Run the built-in AI fixer on one task (ADR-035), with progress output.
// Shared by `file --ai` and `convert --ai`; they decide what to write.

import {
  fixWithAi,
  type AiData,
  type AiFixResult,
  type AiProvider,
  type Dataset,
  type LoadTemplate,
} from "@ejs2react/core";
import { REACT_18 } from "@ejs2react/react18";
import { renderHandoff, type Fix } from "../handoff";
import { formatIssue, type Io } from "../commands/file";
import { sendPage } from "../app/sent";
import { typecheckCode } from "../typecheck";

/** PLAN.md: at most 3 tries before it becomes a task for a person. */
export const MAX_TRIES = 3;

export type AiRunContext = {
  load: LoadTemplate;
  /** Data the answer must pass; undefined: inferred, or the AI writes it. */
  datasets: readonly Dataset[] | undefined;
  /** Where tsc's scratch file goes; undefined: no type check. */
  typecheckDir: string | undefined;
  io: Io;
};

/** The proven answer, or undefined (the reason is already printed). */
export async function runAiFix(
  task: Fix,
  ai: AiProvider,
  ctx: AiRunContext,
): Promise<AiFixResult | undefined> {
  const { io } = ctx;
  const name = (task.component.split("/").at(-1) ?? "Page").replace(
    /\.[^.]+$/,
    "",
  );
  const data: AiData = ctx.datasets
    ? { from: "given", datasets: ctx.datasets }
    : task.data && !task.data.given
      ? { from: "ai" }
      : { from: "inferred" };
  const partials = Object.keys(task.sources).length - 1;
  io.print(
    `AI fixer: ${ai.label}. Sending ${task.template}${partials > 0 ? ` and ${partials} partial(s)` : ""}${task.failing ? ", the generated code and the failing data" : ""}.`,
  );
  const dir = ctx.typecheckDir;

  const result = await fixWithAi({
    entry: task.template,
    load: ctx.load,
    name,
    prompt: renderHandoff(task, "chat"),
    provider: ai,
    data,
    language: task.language,
    maxTries: MAX_TRIES,
    ...(task.react === 18 ? { react: REACT_18 } : {}),
    ...(task.app ? { shell: "fragment" as const, send: sendPage } : {}),
    ...(dir !== undefined
      ? {
          typecheck: (code: string) =>
            Promise.resolve(typecheckCode(code, dir, name)),
        }
      : {}),
    onTry: (t) => {
      io.print(
        t.problems.length === 0
          ? `  try ${t.n}/${MAX_TRIES}: ✔ verified`
          : `  try ${t.n}/${MAX_TRIES}: ✘ ${t.problems.length} problem(s), first: ${t.problems[0] ?? ""}`,
      );
    },
  });
  if (!result.ok) {
    io.print(`✘ ${formatIssue(result.error)}`);
    return undefined;
  }
  if (!result.value.verified) {
    io.print(
      `✘ The AI fixer gave up after ${result.value.tries} tries. The last answer still had ${result.value.problems.length} problem(s).`,
    );
    return undefined;
  }
  return result.value;
}
