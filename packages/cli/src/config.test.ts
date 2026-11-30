import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, renderConfigFile } from "./config";

const folder = (files: Record<string, string> = {}): string => {
  const dir = mkdtempSync(join(tmpdir(), "ejs2react-config-"));
  for (const [name, content] of Object.entries(files))
    writeFileSync(join(dir, name), content);
  return dir;
};

describe("loadConfig", () => {
  it("defaults when there is no file", () => {
    const r = loadConfig(folder());
    expect(r).toEqual({
      ok: true,
      value: {
        config: {
          output: "react-express",
          react: 19,
          language: "typescript",
          out: "ejs2react-app",
          verify: true,
          styling: "keep",
          bootstrapJs: "keep",
          jqueryPlugins: "keep",
          rawHtml: "trust",
          ai: "off",
        },
      },
    });
  });

  it("runs a TypeScript config that imports ejs2react (even when it isn't installed)", () => {
    const dir = folder({
      "ejs2react.config.ts": `import { defineConfig } from "ejs2react";
const lang: "javascript" = "javascript";
export default defineConfig({ language: lang, out: "dist/app" });`,
    });
    const r = loadConfig(dir);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.file).toBe("ejs2react.config.ts");
    expect(r.value.config.language).toBe("javascript");
    expect(r.value.config.out).toBe("dist/app");
  });

  it("flags win over the file; unset flags don't erase it", () => {
    const dir = folder({
      "ejs2react.config.json": JSON.stringify({ out: "a", verify: false }),
    });
    const r = loadConfig(dir, { out: "b", verify: undefined });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.config.out).toBe("b");
    expect(r.value.config.verify).toBe(false);
  });

  it("explains typos and wrong values", () => {
    const dir = folder({
      "ejs2react.config.js": `module.exports = { langauge: "js", react: 17 };`,
    });
    const r = loadConfig(dir);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("react: must be 19 or 18");
      expect(r.error).toContain('Unrecognized key: "langauge"');
    }
  });

  it("reports a config file that throws", () => {
    const dir = folder({ "ejs2react.config.mjs": `throw new Error("boom");` });
    const r = loadConfig(dir);
    expect(r.ok ? "" : r.error).toBe(
      "ejs2react.config.mjs couldn't be loaded: boom",
    );
  });

  it("reads back what init writes", () => {
    const dir = folder({
      "ejs2react.config.ts": renderConfigFile({
        output: "react-express",
        react: 19,
        language: "javascript",
      }),
    });
    const r = loadConfig(dir);
    expect(r.ok && r.value.config.language).toBe("javascript");
  });
});
