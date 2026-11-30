// Question 3, "JavaScript": the same components without types. Core always
// generates (and verifies) TSX; here the TypeScript compiler strips the types
// and keeps the JSX as it is, so the .jsx is the verified code minus types.

import { format } from "prettier";
import ts from "typescript";

/** "Page.tsx" → "Page.jsx", "vite.config.ts" → "vite.config.js". */
export function jsPath(path: string): string {
  return path.replace(/\.tsx$/, ".jsx").replace(/\.ts$/, ".js");
}

/** Comments that only make sense with TypeScript. */
const TS_ONLY_COMMENT =
  /^[ \t]*\/\/ (@ts-nocheck|eslint-disable-next-line @typescript-eslint\/[\w-]+)[^\n]*\n/gm;

/** TSX/TS source → formatted JSX/JS source. */
export async function toJavaScript(
  code: string,
  path: string,
): Promise<string> {
  const js = ts.transpileModule(code, {
    fileName: path,
    compilerOptions: {
      jsx: ts.JsxEmit.Preserve,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  return format(js.replace(TS_ONLY_COMMENT, ""), { parser: "babel" });
}

/**
 * A converted app (apps/web) in JavaScript: sources to .js/.jsx, no
 * tsconfig, no TypeScript packages or typecheck script. `files` and
 * `pageFiles` are changed in place.
 */
export async function appToJavaScript(
  files: Map<string, string | Uint8Array>,
  pageFiles: Map<string, string>,
): Promise<void> {
  for (const [path, content] of [...files]) {
    if (!path.startsWith("apps/web/") || typeof content !== "string") continue;
    if (/\.tsx?$/.test(path) && !path.endsWith(".d.ts")) {
      files.delete(path);
      files.set(jsPath(path), await toJavaScript(content, path));
    }
  }
  files.delete("apps/web/tsconfig.json");
  const html = files.get("apps/web/index.html");
  if (typeof html === "string")
    files.set(
      "apps/web/index.html",
      html.replace("/src/main.tsx", "/src/main.jsx"),
    );
  editJson(files, "apps/web/package.json", (pkg) => {
    const scripts = record(pkg.scripts);
    delete scripts.typecheck;
    const dev = Object.fromEntries(
      Object.entries(record(pkg.devDependencies)).filter(
        ([name]) => name !== "typescript" && !name.startsWith("@types/"),
      ),
    );
    return { ...pkg, scripts, devDependencies: dev };
  });
  editJson(files, "package.json", (pkg) => {
    const scripts = record(pkg.scripts);
    delete scripts.typecheck;
    return { ...pkg, scripts };
  });
  for (const [template, path] of pageFiles)
    pageFiles.set(template, jsPath(path));
}

function editJson(
  files: Map<string, string | Uint8Array>,
  path: string,
  change: (pkg: Record<string, unknown>) => Record<string, unknown>,
): void {
  const text = files.get(path);
  if (typeof text !== "string") return;
  const pkg = record(JSON.parse(text));
  files.set(path, `${JSON.stringify(change(pkg), null, 2)}\n`);
}

function record(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? { ...(v as Record<string, unknown>) }
    : {};
}
