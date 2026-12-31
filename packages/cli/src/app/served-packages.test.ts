import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runtimeDir } from "./runtime";
import { servedPackages } from "./served-packages";

const DEPS = ["express", "bootstrap", "@formkit/auto-animate", "monaco-editor"];
const served = (source: string, path = "app.js"): string[] =>
  servedPackages(new Map([[path, new TextEncoder().encode(source)]]), DEPS);

it("finds the packages a server reads by path", () => {
  expect(served('express.static("node_modules/bootstrap/dist")')).toEqual([
    "bootstrap",
  ]);
  expect(
    served(
      "path.join(__dirname, '../node_modules', 'monaco-editor/min'); path.join(__dirname, '../node_modules', '@formkit/auto-animate')",
      "src/app.ts",
    ),
  ).toEqual(["@formkit/auto-animate", "monaco-editor"]);
  expect(
    served('express.static(path.join(__dirname, "node_modules"))'),
  ).toEqual([...DEPS].sort());
  // a test helper that links the folder, and serves nothing
  expect(
    served('fs.symlinkSync(path.join(ROOT, "node_modules"), target)'),
  ).toEqual([]);
  expect(served('require("express")')).toEqual([]);
  expect(served('"node_modules/bootstrap"', "README.md")).toEqual([]);
});

it("link.cjs puts a link where the server looks", () => {
  const root = mkdtempSync(join(tmpdir(), "ejs2react-link-"));
  try {
    const bootstrap = join(root, "node_modules/@a/bootstrap");
    const own = join(root, "apps/server/node_modules/own");
    for (const dir of [bootstrap, own, join(root, "apps/server/ejs2react")])
      mkdirSync(dir, { recursive: true });
    writeFileSync(join(bootstrap, "a.css"), "A");
    writeFileSync(join(own, "a.css"), "OWN");
    const script = join(root, "apps/server/ejs2react/link.cjs");
    cpSync(join(runtimeDir(), "server/ejs2react-link.cjs"), script);
    // twice: after every install
    for (let i = 0; i < 2; i++)
      execFileSync(process.execPath, [script, "@a/bootstrap", "own", "gone"]);
    const read = (name: string) =>
      readFileSync(
        join(root, "apps/server/node_modules", name, "a.css"),
        "utf8",
      );
    expect(read("@a/bootstrap")).toBe("A");
    expect(read("own")).toBe("OWN");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
