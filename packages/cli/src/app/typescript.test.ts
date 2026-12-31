import { describe, expect, it } from "vitest";
import { generateApp } from "./generate";
import { parseJs } from "./js";
import { loadRuntime } from "./runtime";
import { scanApp } from "./scan";
import { eraseTypes, fromAlias, makesFiles, serverScripts } from "./typescript";

describe("eraseTypes: JavaScript with every character in its place", () => {
  it.each([
    ["annotations", "const app: Express = express() as any;"],
    [
      "generics, satisfies, !",
      "const m = new Map<string, A>(); x!.y; ({}) satisfies B;",
    ],
    [
      "interfaces and types",
      "interface A { b: string }\ntype C = A | null;\nconst d = 1;",
    ],
    ["import type", 'import type { A } from "./a";\nimport { b } from "./b";'],
    ["enum", "enum Color { Red = 1, Blue }\nconst after = 2;"],
    ["namespace", "namespace N { export const a = 1 }\nconst after = 2;"],
    [
      "parameter properties",
      "class A { constructor(private readonly db: Db, public n = 2) {} }",
    ],
    [
      "import = require",
      'import express = require("express");\nconst app = express();',
    ],
    ["export =", "const router = 1;\nexport = router;"],
  ])("%s", (_name, source) => {
    const js = eraseTypes("a.ts", source);
    expect(js).toHaveLength(source.length);
    expect(js.split("\n")).toHaveLength(source.split("\n").length);
    const parsed = parseJs("a.ts", source);
    expect(parsed, js).toBeDefined();
    // what comes after a removed part is still where it was
    const last = parsed?.program.body.at(-1);
    if (last && source.includes("after"))
      expect(source.slice(last.start, last.end)).toBe("const after = 2;");
  });

  it("a .js file isn't touched, .d.ts isn't code", () => {
    expect(parseJs("a.js", "const a: number = 1;")).toBeUndefined();
  });
});

const APP = `import express, { type Express } from "express";
import http from "node:http";
import users from "./routes/users.js";
import { posts } from "@/routes/posts";
import { BASE } from "./config";
import { money } from "./lib/money.js";

const app: Express = express();
const server = http.createServer(app);
app.set("view engine", "ejs");
app.set("views", "views");
app.locals.money = money;
app.use(BASE + "/users", users);
app.use(\`\${BASE}/posts\`, posts);
const port: number = Number(process.env.PORT ?? 4100);
server.listen(port);
`;
const FILES: Record<string, string> = {
  "src/app.ts": APP,
  "src/config.ts": `export const BASE: string = process.env.BASE_URL ? process.env.BASE_URL.trim() : "";`,
  "src/routes/users.ts": `import { Router, type Request, type Response } from "express";
const router = Router();
router.get("/", async (_req: Request, res: Response): Promise<void> => { res.render("users"); });
export = router;`,
  "src/routes/posts.ts": `import { Router } from "express";
import { db } from "@/db";
export const posts: Router = Router();
posts.get("/", (_req, res) => { res.render("posts", { posts: db }); });`,
  "src/db.ts": "export const db = [];",
  "src/lib/money.ts": `const SIGN = "$" as const;
export function money(n: number): string { return SIGN + n!.toFixed(2); }`,
  "src/types.d.ts": "declare const nothing: string;",
  "tests/fake.test.ts": `import express from "express"; const app = express(); app.listen(1);`,
  "dist/app.js": `const app = require("express")(); app.listen(9);`,
  "tsconfig.json": `{
  // comments are fine
  "compilerOptions": { "outDir": "./dist", "baseUrl": ".", "paths": { "@/*": ["src/*"] } },
}`,
};
const scan = () => {
  const r = scanApp(new Map(Object.entries(FILES)), "dist/app.js");
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

describe("scanApp on a TypeScript server (ADR-061)", () => {
  it("finds the app, not the test's or the compiled one; routes, port, prefixes", () => {
    const s = scan();
    expect(s.entry).toBe("src/app.ts");
    expect(s.moduleType).toBe("module");
    expect(s.port).toBe(4100);
    expect(s.routes.map((r) => `${r.path ?? "?"} ${r.views.join()}`)).toEqual([
      "/users users",
      "/posts posts",
    ]);
    expect(s.issues).toEqual([]);
    expect(APP.slice(0, s.insertAt)).toMatch(
      /const app: Express = express\(\);$/,
    );
  });

  it("a helper moves to the browser without its types", () => {
    expect(scan().helpers).toMatchObject([
      {
        name: "money",
        serverNames: [],
        uses: [expect.stringMatching(/^const SIGN = "\$"\s*;$/)],
      },
    ]);
  });

  it("an enum isn't there in the browser, so a helper using one stays", () => {
    const r = scanApp(
      new Map([
        [
          "app.ts",
          `import express from "express";
enum Size { S, M }
const app = express();
app.locals.size = (n: Size): boolean => n === Size.M;`,
        ],
      ]),
    );
    expect(r.ok && r.value.helpers[0]?.serverNames).toEqual(["Size"]);
  });
});

describe("the converted server", () => {
  const generate = (pkg: object) => {
    const encoder = new TextEncoder();
    const app = generateApp({
      name: "shop",
      files: new Map(
        Object.entries({ ...FILES, "package.json": JSON.stringify(pkg) }).map(
          ([k, v]) => [k, encoder.encode(v)],
        ),
      ),
      scan: scan(),
      pages: [],
      runtime: loadRuntime(),
    });
    const file = (path: string) => String(app.files.get(path));
    return {
      app,
      file,
      server: JSON.parse(file("apps/server/package.json")) as {
        scripts: Record<string, string>;
        dependencies: Record<string, string>;
      },
      root: JSON.parse(file("package.json")) as {
        scripts: Record<string, string>;
      },
    };
  };

  it("keeps the types in app.ts, adds our two lines and their types", () => {
    const { file, server } = generate({ dependencies: { express: "^5" } });
    const entry = file("apps/server/src/app.ts");
    expect(entry).toContain('import ejs2react from "../ejs2react/server.cjs";');
    expect(entry).toMatch(
      /const app: Express = express\(\);\nejs2react\(app\);/,
    );
    expect(file("apps/server/ejs2react/server.d.cts")).toContain(
      "app: unknown",
    );
    // "@/db" is a file of the project, not a package
    expect(Object.keys(server.dependencies).sort()).toEqual([
      "ejs",
      "express",
      "tsx",
    ]);
    expect(server.scripts).toMatchObject({
      start: "tsx src/app.ts",
      dev: "tsx watch src/app.ts",
    });
  });

  it("compiled with tsc: its own scripts, and build does the server too", () => {
    const { server, root, app } = generate({
      scripts: { build: "tsc", start: "node dist/app.js" },
    });
    expect(server.scripts.start).toBe("node dist/app.js");
    expect(root.scripts.build).toMatch(/server.*&&.*web/);
    expect(app.replacedStart).toBeUndefined();
  });

  it("the app's own build makes its stylesheet: npm run build does both", () => {
    const css = "tailwindcss -i css/style.css -o public/style.css";
    const { root, app } = generate({
      scripts: { build: `tsc --noEmit && ${css}`, start: "tsx src/app.ts" },
    });
    expect(root.scripts.build).toMatch(/server.*&&.*web/);
    expect(app.buildServer).toBe(true);
  });
});

it("makesFiles: compiling isn't enough when tsx runs the source", () => {
  expect(makesFiles(undefined)).toBe(false);
  expect(makesFiles("echo none && exit 0")).toBe(false);
  expect(makesFiles("webpack")).toBe(true);
  expect(makesFiles("tsc && npx tailwindcss -o x.css", true)).toBe(true);
  expect(makesFiles("tsc --noEmit && rimraf dist && rollup -c", true)).toBe(
    false,
  );
});

describe("serverScripts", () => {
  it("node --import tsx app.ts gets --watch for dev", () => {
    expect(
      serverScripts(
        "app.ts",
        { start: "node --env-file=.env --import tsx app.ts" },
        true,
      ),
    ).toEqual({
      start: "node --env-file=.env --import tsx app.ts",
      dev: "node --watch --env-file=.env --import tsx app.ts",
      build: false,
      needsTsx: false,
    });
  });

  it("dist/app.js of a root app.ts wouldn't find ejs2react/: tsx instead", () => {
    const start = "node dist/app.js";
    expect(
      serverScripts("app.ts", { start, build: "tsc", dev: "nodemon" }, true),
    ).toEqual({
      start: "tsx app.ts",
      dev: "nodemon",
      build: false,
      needsTsx: false,
      replaced: start,
    });
  });
});

describe("the file that starts the server isn't the one that makes the app", () => {
  const files = {
    "lib/backend.ts": `import express from "express";
export function createServer() {
  const app = express();
  return app;
}`,
    "lib/backend.test.ts": `import { createServer } from "./backend"; createServer().listen(1234);`,
    "bin/run.ts": `import { createServer } from "../lib/backend";
const args = parse({ port: { default: process.env.PORT ?? 8001 } });
createServer().listen(args.port, args.host);`,
  };
  const scanned = (extra: Record<string, string> = {}) => {
    const r = scanApp(new Map(Object.entries({ ...files, ...extra })));
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };

  it("finds the file that calls listen(), and the port there", () => {
    expect(scanned()).toMatchObject({
      entry: "lib/backend.ts",
      startFile: "bin/run.ts",
      port: 8001,
    });
  });

  it("the entry itself when it listens, or when nothing does", () => {
    const one = scanApp(
      new Map([
        [
          "app.ts",
          `import express from "express"; const app = express(); app.listen(3000);`,
        ],
      ]),
    );
    expect(one.ok && one.value.startFile).toBe("app.ts");
    const none = scanApp(
      new Map([["lib/backend.ts", files["lib/backend.ts"]]]),
    );
    expect(none.ok && none.value.startFile).toBe("lib/backend.ts");
  });

  it("a bundled dist/ can't find ejs2react's files: tsx runs the source", () => {
    const start = "nodemon dist/run.js";
    const build = "tsc --noEmit && rollup --config rollup.config.ts";
    expect(
      serverScripts("lib/backend.ts", { start, build }, false, "bin/run.ts"),
    ).toEqual({
      start: "tsx bin/run.ts",
      dev: "tsx watch bin/run.ts",
      build: false,
      needsTsx: true,
      replaced: start,
    });
  });

  it("nodemon runs what tsc compiled: build does the server too", () => {
    expect(
      serverScripts(
        "src/app.ts",
        { start: "nodemon dist/app.js", build: "tsc" },
        true,
      ),
    ).toMatchObject({ start: "nodemon dist/app.js", build: true });
  });
});

it("fromAlias: patterns and exact names", () => {
  const aliases = [
    { from: "@/*", to: ["src/*"] },
    { from: "config", to: ["src/config.ts"] },
  ];
  expect(fromAlias("@/a/b", aliases)).toEqual(["src/a/b"]);
  expect(fromAlias("config", aliases)).toEqual(["src/config.ts"]);
  expect(fromAlias("@types/node", aliases)).toEqual([]);
});
