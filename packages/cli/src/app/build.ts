// 3.9: install, type-check and build a converted app, the way a person would
// right after `convert`. Each step runs in a shell (npm is npm.cmd on
// Windows) with fixed commands; only the folder comes from the user.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS, type PackageManager } from "./package-manager";

export type CommandResult = { code: number; output: string };

/** Run a fixed shell command in `cwd` and collect stdout + stderr. */
export function runCommand(
  command: string,
  cwd: string,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, env: process.env });
    let output = "";
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (e) => {
      resolve({ code: -1, output: output + e.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? -1, output });
    });
  });
}

export type BuildStep = { name: string; command: string };

export type StepResult = BuildStep & {
  ok: boolean;
  output: string;
  ms: number;
};

/** The steps for a converted app (its root package.json defines the scripts). */
export function buildSteps(
  dir: string,
  pm: PackageManager = "npm",
): BuildStep[] {
  const c = COMMANDS[pm];
  return [
    // already installed: install is still right (and fast) after an update,
    // but skipping it keeps a re-check quick
    ...(existsSync(join(dir, "node_modules"))
      ? []
      : [{ name: "install", command: c.install }]),
    // a JavaScript app has no typecheck script
    ...(scriptsOf(dir).has("typecheck")
      ? [{ name: "typecheck", command: c.run("typecheck") }]
      : []),
    { name: "build", command: c.run("build") },
  ];
}

function scriptsOf(dir: string): Set<string> {
  try {
    const pkg: unknown = JSON.parse(
      readFileSync(join(dir, "package.json"), "utf8"),
    );
    if (
      typeof pkg === "object" &&
      pkg !== null &&
      "scripts" in pkg &&
      typeof pkg.scripts === "object" &&
      pkg.scripts !== null
    )
      return new Set(Object.keys(pkg.scripts));
  } catch {
    // no package.json: no scripts
  }
  return new Set();
}

/** Run the steps in order and stop at the first that fails. */
export async function buildApp(
  dir: string,
  steps: readonly BuildStep[],
  onDone: (result: StepResult) => void = () => undefined,
  run: typeof runCommand = runCommand,
): Promise<StepResult[]> {
  const results: StepResult[] = [];
  for (const step of steps) {
    const started = Date.now();
    const { code, output } = await run(step.command, dir);
    const result = {
      ...step,
      ok: code === 0,
      output,
      ms: Date.now() - started,
    };
    results.push(result);
    onDone(result);
    if (!result.ok) break;
  }
  return results;
}
