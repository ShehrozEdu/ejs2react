// The runtime templates (packages/cli/runtime/) that go into every converted
// app. They're real files so they can be tested and type-checked as they are.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** runtime/ next to dist/cli.js (published) or two levels up from src/app/. */
export function runtimeDir(): string {
  for (const candidate of ["../runtime/", "../../runtime/"]) {
    const dir = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(join(dir, "server", "ejs2react-server.cjs"))) return dir;
  }
  throw new Error("ejs2react's runtime folder is missing from the package.");
}

/** Every runtime file, keyed by "/"-separated path, e.g. "web/src/main.tsx". */
export function loadRuntime(): Map<string, string> {
  const root = runtimeDir();
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else
        files.set(
          relative(root, full).split(sep).join("/"),
          readFileSync(full, "utf8"),
        );
    }
  };
  walk(root);
  return files;
}
