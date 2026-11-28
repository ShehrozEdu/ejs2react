import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp, buildSteps, runCommand } from "./build";

describe("build step", () => {
  it("installs only when node_modules is missing; type-checks only a TypeScript app", () => {
    const dir = mkdtempSync(join(tmpdir(), "ejs2react-build-"));
    const scripts = (s: Record<string, string>) => {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: s }));
    };
    scripts({ typecheck: "tsc", build: "vite build" });
    expect(buildSteps(dir).map((s) => s.name)).toEqual([
      "install",
      "typecheck",
      "build",
    ]);
    mkdirSync(join(dir, "node_modules"));
    expect(buildSteps(dir).map((s) => s.name)).toEqual(["typecheck", "build"]);
    scripts({ build: "vite build" }); // --language javascript
    expect(buildSteps(dir).map((s) => s.name)).toEqual(["build"]);
  });

  it("stops at the first step that fails", async () => {
    const ran: string[] = [];
    const results = await buildApp(
      "/app",
      [
        { name: "a", command: "ok" },
        { name: "b", command: "fail" },
        { name: "c", command: "ok" },
      ],
      undefined,
      (command) => {
        ran.push(command);
        return Promise.resolve({
          code: command === "fail" ? 1 : 0,
          output: `${command} output`,
        });
      },
    );
    expect(ran).toEqual(["ok", "fail"]);
    expect(results.map((r) => [r.name, r.ok])).toEqual([
      ["a", true],
      ["b", false],
    ]);
    expect(results[1]?.output).toBe("fail output");
  });

  it("runCommand returns the exit code and the output", async () => {
    const result = await runCommand(
      `node -e "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"`,
      tmpdir(),
    );
    expect(result.code).toBe(3);
    expect(result.output).toContain("out");
    expect(result.output).toContain("err");
  });
});
