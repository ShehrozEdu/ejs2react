// Assemble the converted app (React + Express target):
//
//   package.json            npm workspaces; `npm run dev` starts both apps
//   apps/server/            the original project, plus one line in the file
//                           that creates the app and ejs2react/server.cjs
//   apps/web/               Vite + React: the converted pages and a small
//                           runtime that asks the server for each page's data
//
// Pure: takes the project's files and returns the output's files.

import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { isHelperGroup, type Frame, type Shape } from "@ejs2react/core";
import { answersFor, type Answered } from "./answers";
import { parseJs, requiredPath, stringValue, walkJs } from "./js";
import { packageName, renderHelpersModule } from "./helpers";
import {
  pageModule,
  slugify,
  viewEntry,
  viewImport,
  viewName,
  forApp,
} from "./register";
import { globalScripts, type DetectedLibrary } from "./libraries";
import { minimumNode } from "./node-version";
import { withPageScripts } from "./page-script";
import {
  rootScripts,
  unusedPackageManagers,
  workspaceFiles,
  type PackageManager,
} from "./package-manager";
import type { AppScan } from "./scan";
import { servedPackages } from "./served-packages";
import {
  fromAlias,
  isCode,
  isTypeScript,
  readAliases,
  makesFiles,
  serverScripts,
} from "./typescript";
import type { PageResult } from "./views";

/** Versions the generated app is tested with (see ADR-026). */
export const VERSIONS = {
  react: "^19.3.1",
  "react-dom": "^19.3.1",
  "react-router": "^8.5.3",
  vite: "^8.4.0",
  "@vitejs/plugin-react": "^6.3.0",
  typescript: "~6.0.3",
  "@types/react": "^19.3.3",
  "@types/react-dom": "^19.3.0",
  concurrently: "^10.0.7",
  // runs a server written in TypeScript (ADR-061)
  tsx: "^4.22.4",
  express: "^5.3.0",
  ejs: "^7.0.2",
  // pages that sanitize raw HTML (rawHtml: "sanitize", ADR-042)
  dompurify: "^3.5.0",
  // output: "nextjs" (ADR-045)
  next: "^16.4.6",
  "@types/node": "^22.20.7",
} as const;

/**
 * React 18 apps (ADR-030): react-router 8 needs React 19.2.7+, so they get
 * react-router 7, which supports React 18 and has the same API we use.
 */
export const REACT_18_VERSIONS: Partial<Record<keyof typeof VERSIONS, string>> =
  {
    react: "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router": "^7.18.7",
    "@types/react": "^18.3.32",
    "@types/react-dom": "^18.3.7",
  };

export type OutputFiles = Map<string, string | Uint8Array>;

export type GenerateAppInput = {
  /** Project name, for package names and the page title. */
  name: string;
  /** Every project file (node_modules, .git and .env already left out). */
  files: ReadonlyMap<string, Uint8Array>;
  scan: AppScan;
  pages: readonly PageResult[];
  /** The runtime templates, keyed like "server/ejs2react-server.cjs". */
  runtime: ReadonlyMap<string, string>;
  /** The React version the app runs (default 19). */
  react?: 18 | 19;
  /** Front-end libraries the templates load (the registry, ADR-041). */
  libraries?: readonly DetectedLibrary[];
  /** The original project's package manager (default npm, ADR-043). */
  packageManager?: PackageManager;
  /** "nextjs": a Next.js app instead of Vite (ADR-045). */
  output?: "react-express" | "nextjs";
};

export type GeneratedApp = {
  files: OutputFiles;
  /** npm packages the server uses but its package.json doesn't list. */
  addedDependencies: string[];
  /** Package managers its package.json lists and its code doesn't use. */
  removedDependencies: string[];
  /** The lowest Node.js version that runs both apps. */
  node: string;
  /** `npm run build` runs the app's own build script too. */
  buildServer: boolean;
  /** process.env names the server reads (for .env.example). */
  envNames: string[];
  /** Where the converted pages ended up: template → output path. */
  pageFiles: Map<string, string>;
  /** What ejs2react made of a page that stays EJS: template → output path. */
  drafts: Map<string, string>;
  /** The server's own `start` script, when it couldn't work here (ADR-061). */
  replacedStart?: string;
};

/** Where drafts go: outside the apps, so nothing builds them. */
const DRAFTS = "ejs2react-drafts";

const decoder = new TextDecoder();
const text = (bytes: Uint8Array | undefined): string =>
  bytes ? decoder.decode(bytes) : "";

/**
 * Does the app have an icon of its own? Without one, a browser asks for
 * /favicon.ico again after every in-app link. That request runs the app's
 * middleware, which can use up a message meant to be shown once.
 */
function hasIcon(files: ReadonlyMap<string, Uint8Array>): boolean {
  for (const [path, bytes] of files) {
    if (/(^|\/)favicon\.\w+$/i.test(path)) return true;
    if (
      /\.(c?js|mjs|ts|ejs|html|hbs|handlebars)$/i.test(path) &&
      /favicon|rel=["'](shortcut )?icon/i.test(text(bytes))
    )
      return true;
  }
  return false;
}

export function generateApp(input: GenerateAppInput): GeneratedApp {
  const { scan } = input;
  const out: OutputFiles = new Map();
  const slug = slugify(input.name);

  // ── apps/server: the original project, two small edits ──────────────────
  const edits = new Map<string, Edit[]>();
  const edit = (file: string, e: Edit) => {
    edits.set(file, [...(edits.get(file) ?? []), e]);
  };
  for (const ext of scan.externalExpress)
    edit(ext.file, { start: ext.start, end: ext.end, text: '"express"' });
  const runtimePath = relativeImport(scan.entry, "ejs2react/server.cjs");
  const comment =
    "// ejs2react: /api + the React build (see MIGRATION_REPORT.html)";
  const source = text(input.files.get(scan.entry));
  // Code after `express();` on the same line (a login check, say) must not
  // become part of our comment.
  const restOfLine = /^[^\S\r\n]*(\r?\n|$)/.test(source.slice(scan.insertAt))
    ? ""
    : "\n";
  if (scan.moduleType === "module") {
    const top = source.startsWith("#!") ? source.indexOf("\n") + 1 : 0;
    edit(scan.entry, {
      start: top,
      end: top,
      text: `import ejs2react from ${JSON.stringify(runtimePath)};\n`,
    });
    edit(scan.entry, {
      start: scan.insertAt,
      end: scan.insertAt,
      text: `\nejs2react(${scan.app}); ${comment}${restOfLine}`,
    });
  } else {
    edit(scan.entry, {
      start: scan.insertAt,
      end: scan.insertAt,
      text: `\nrequire(${JSON.stringify(runtimePath)})(${scan.app}); ${comment}${restOfLine}`,
    });
  }
  for (const [path, bytes] of input.files) {
    const fileEdits = edits.get(path);
    out.set(
      `apps/server/${path}`,
      fileEdits ? applyEdits(text(bytes), fileEdits) : bytes,
    );
  }

  // The types of our file, for a server written in TypeScript
  if (isTypeScript(scan.entry))
    out.set(
      "apps/server/ejs2react/server.d.cts",
      runtimeFile(input.runtime, "server/ejs2react-server.d.cts"),
    );

  const viewProps: Record<
    string,
    {
      props: Shape;
      answers?: Record<string, Answered>;
      methods?: string[];
      frame?: Frame;
    }
  > = {};
  for (const page of input.pages) {
    const output = isKept(page) ? undefined : pageOutput(page, scan);
    if (!output) continue;
    const { props, answers, methods } = answersFor(
      page.template,
      output.props,
      scan.helpers,
    );
    viewProps[page.template] = {
      props: withoutHelpers(props),
      ...(Object.keys(answers).length + methods.length > 0 ? { answers } : {}),
      ...(methods.length > 0 ? { methods } : {}),
      ...(page.status === "converted" && page.frame
        ? { frame: page.frame }
        : {}),
    };
  }
  out.set(
    "apps/server/ejs2react/server.cjs",
    runtimeFile(input.runtime, "server/ejs2react-server.cjs"),
  );
  out.set(
    "apps/server/ejs2react/reads.cjs",
    runtimeFile(input.runtime, "server/ejs2react-reads.cjs"),
  );
  out.set(
    "apps/server/ejs2react/views.json",
    `${JSON.stringify({ webDist: "../web/dist", views: viewProps }, forApp, 2)}\n`,
  );

  const deps = serverDependencies(input.files);
  const original = parsePackage(input.files.get("package.json"));
  const listed = {
    ...original.devDependencies,
    ...original.dependencies,
  };
  const addedDependencies = deps.filter((d) => !(d in listed));
  const removedDependencies = unusedPackageManagers(listed, deps);
  const without = (from: Record<string, string> | undefined) =>
    Object.fromEntries(
      Object.entries(from ?? {}).filter(
        ([d]) => !removedDependencies.includes(d),
      ),
    );
  const dependencies = without(original.dependencies);
  for (const d of addedDependencies)
    dependencies[d] =
      d in VERSIONS ? VERSIONS[d as keyof typeof VERSIONS] : "latest";
  // ejs stays: Express's view lookup loads the engine to find templates
  for (const d of ["express", "ejs"] as const) dependencies[d] ??= VERSIONS[d];
  const typescript = isTypeScript(scan.entry)
    ? serverScripts(
        scan.entry,
        original.scripts ?? {},
        "tsx" in listed,
        scan.startFile,
      )
    : undefined;
  if (typescript?.needsTsx) dependencies.tsx = VERSIONS.tsx;
  // express.static("node_modules/bootstrap/dist"): npm puts it elsewhere now
  const served = servedPackages(input.files, Object.keys(dependencies));
  if (served.length > 0)
    out.set(
      "apps/server/ejs2react/link.cjs",
      runtimeFile(input.runtime, "server/ejs2react-link.cjs"),
    );
  // the app's own `build` makes its stylesheet, say: `npm run build` does both
  const buildServer = typescript?.build ?? makesFiles(original.scripts?.build);
  const startTarget = typescript
    ? scan.startFile
    : (/^node\s+(\S+)$/.exec(original.scripts?.start ?? "")?.[1] ??
      scan.startFile);
  out.set(
    "apps/server/package.json",
    json({
      ...original.raw,
      name: `${slug}-server`,
      // Yarn 1 skips a workspace without a version
      version:
        typeof original.raw.version === "string"
          ? original.raw.version
          : "0.0.0",
      private: true,
      scripts: {
        ...original.scripts,
        start:
          typescript?.start ?? original.scripts?.start ?? `node ${startTarget}`,
        dev: typescript?.dev ?? `node --watch ${startTarget}`,
      },
      dependencies: sortKeys(dependencies),
      ...(original.devDependencies
        ? { devDependencies: without(original.devDependencies) }
        : {}),
    }),
  );

  // ── apps/web: Vite + React ────────────────────────────────────────────────
  // Libraries that work on the whole document load once, before the app:
  // React doesn't run a <script src> it renders (ADR-041)
  const globals = globalScripts(input.libraries ?? [])
    .map(
      (src) => `    <script src="${escapeAttr(src)}"></script>
`,
    )
    .join("");
  // Next.js (ADR-045): its own runtime files, pages in src/views (Next
  // treats a src/pages folder as its Pages Router), on the API's port + 1
  const next = input.output === "nextjs";
  const kit = next ? "next/" : "web/";
  const webPort = scan.port + 1;
  const icon = hasIcon(input.files);
  for (const [key, source] of input.runtime) {
    // both kinds of app run a page's own scripts, and look up the server's
    // answers, with the same code
    if (next && key === "web/src/ejs2react/scripts.ts")
      out.set("apps/web/src/ejs2react/scripts-run.ts", source);
    if (next && /^web\/src\/ejs2react\/(answers|hold|old-page)\.ts$/.test(key))
      out.set(`apps/${key}`, source);
    if (!key.startsWith(kit)) continue;
    let text = source
      .replaceAll("__SERVER_PORT__", String(scan.port))
      .replaceAll("__APP_NAME__", input.name);
    if (key === "web/index.html" && !icon)
      text = text.replace(
        "  </head>",
        `    <!-- The app has no icon: don't ask the server for one on every page. -->
    <link rel="icon" href="data:," />
  </head>`,
      );
    if (key === "web/index.html" && globals)
      text = text.replace(
        /( *)<script type="module"/,
        `${globals}$1<script type="module"`,
      );
    out.set(`apps/web/${key.slice(kit.length)}`, text);
  }
  if (next)
    out.set(
      "apps/web/src/ejs2react/scripts.ts",
      `// Generated by ejs2react: libraries the layout loads once (ADR-041)\nexport const SCRIPTS: string[] = ${JSON.stringify(globalScripts(input.libraries ?? []), null, 2)};\n\n/** The app has an icon; without one, the layout says so (no /favicon.ico requests). */\nexport const HAS_ICON: boolean = ${icon};\n`,
    );
  const webDeps = {
    ...(sanitizes(input.pages, scan) ? versions(["dompurify"]) : {}),
    // helpers imported from npm packages: the version the server uses
    ...Object.fromEntries(
      scan.helpers.flatMap((h) => {
        if (h.package === undefined) return [];
        const name = packageName(h.package);
        return [[name, listed[name] ?? "latest"]];
      }),
    ),
  };
  if (next)
    out.set(
      "apps/web/package.json",
      json({
        name: `${slug}-web`,
        version: "0.0.0",
        private: true,
        scripts: {
          dev: `next dev -p ${webPort}`,
          build: "next build",
          start: `next start -p ${webPort}`,
          typecheck: "tsc --noEmit",
        },
        dependencies: sortKeys({
          ...versions(["next", "react", "react-dom"]),
          ...webDeps,
        }),
        devDependencies: versions([
          "@types/node",
          "@types/react",
          "@types/react-dom",
          "typescript",
        ]),
      }),
    );
  else
    out.set(
      "apps/web/package.json",
      json({
        name: `${slug}-web`,
        version: "0.0.0",
        private: true,
        type: "module",
        scripts: {
          dev: "vite",
          build: "vite build",
          typecheck: "tsc --noEmit",
          preview: "vite preview",
        },
        dependencies: sortKeys({
          ...versions(["react", "react-dom", "react-router"], input.react),
          ...webDeps,
        }),
        devDependencies: versions(
          [
            "@types/react",
            "@types/react-dom",
            "@vitejs/plugin-react",
            "typescript",
            "vite",
          ],
          input.react,
        ),
      }),
    );

  out.set("apps/web/src/helpers.ts", renderHelpersModule(scan.helpers));

  // pages and partials, one tree per views folder
  const pagesFolder = next ? "views" : "pages";
  const pageFiles = new Map<string, string>();
  const drafts = new Map<string, string>();
  const imports: string[] = [];
  const entries: string[] = [];
  const usedNames = new Set<string>();
  for (const page of input.pages) {
    const output = pageOutput(page, scan);
    if (!output) continue;
    if (isKept(page)) {
      for (const f of output.files)
        out.set(`${DRAFTS}/${f.module}.tsx`, f.code);
      drafts.set(page.template, `${DRAFTS}/${output.module}.tsx`);
      continue;
    }
    for (const f of output.files) {
      const path = `apps/web/src/${pagesFolder}/${f.module}.tsx`;
      if (!out.has(path))
        out.set(
          path,
          next ? withPageScripts(f.code, `views/${f.module}.tsx`) : f.code,
        );
    }
    pageFiles.set(
      page.template,
      `apps/web/src/${pagesFolder}/${output.module}.tsx`,
    );
    const name = viewName(output.module, usedNames);
    usedNames.add(name);
    imports.push(viewImport(name, output.module, pagesFolder));
    entries.push(viewEntry(page.template, name, output.props));
  }
  out.set(
    "apps/web/src/views.ts",
    [
      "// Generated by ejs2react: the template each res.render() resolves to → its component,",
      "// and the props it reads (the server sends only those; dates are revived).",
      `import type { ViewEntry } from "./ejs2react/${next ? "view" : "runtime"}";`,
      ...imports,
      "",
      "export const VIEWS: Record<string, ViewEntry> = {",
      ...entries,
      "};",
      "",
    ].join("\n"),
  );

  // static folders → public/ (Vite serves them in dev and copies them to dist)
  for (const { mount, dir } of scan.staticDirs) {
    const base = mount === "/" ? "" : `${mount.replace(/^\/|\/$/g, "")}/`;
    for (const [path, bytes] of input.files) {
      if (dir !== "" && !path.startsWith(`${dir}/`)) continue;
      const rel = dir === "" ? path : path.slice(dir.length + 1);
      // express.static never sends these (.htpasswd); public/ would
      if (rel.split("/").some((part) => part.startsWith("."))) continue;
      out.set(`apps/web/public/${base}${rel}`, bytes);
    }
  }

  const node = minimumNode(original.raw.engines);
  // ── root ──────────────────────────────────────────────────────────────────
  const pm = input.packageManager ?? "npm";
  const workspaces = ["apps/server", "apps/web"];
  out.set(
    "package.json",
    json({
      name: slug,
      private: true,
      // pnpm reads pnpm-workspace.yaml instead (and warns about this field)
      ...(pm === "pnpm" ? {} : { workspaces }),
      engines: { node: `>=${node}` },
      scripts: {
        ...rootScripts(
          pm,
          { dir: "apps/server", name: `${slug}-server` },
          { dir: "apps/web", name: `${slug}-web` },
          next,
          buildServer,
        ),
        ...(served.length > 0
          ? {
              postinstall: `node apps/server/ejs2react/link.cjs ${served.join(" ")}`,
            }
          : {}),
      },
      devDependencies: versions(["concurrently"]),
    }),
  );
  for (const [path, text] of workspaceFiles(pm, workspaces))
    out.set(path, text);
  out.set(
    "ejs2react.json",
    json({
      // the file `npm start` runs (bin/www), not the one that creates the app
      server: { dir: "apps/server", entry: startTarget.replace(/^\.\//, "") },
      paths: startPaths(scan),
      packageManager: pm,
      ...(next ? { web: { kind: "next" as const, port: webPort } } : {}),
    } satisfies CheckConfig),
  );
  out.set("apps/web/.gitignore", "node_modules\ndist\n");
  out.set(
    ".gitignore",
    "node_modules\ndist\n.env\n.env.*\n!.env.example\n*.pem\n*.key\nejs2react-check\n",
  );
  const envNames = environmentNames(input.files);
  if (envNames.length > 0)
    out.set(
      ".env.example",
      `# Variables the server reads (names only; ejs2react never copies .env)\n${envNames.map((n) => `${n}=`).join("\n")}\n`,
    );

  return {
    files: out,
    addedDependencies,
    removedDependencies,
    node,
    buildServer,
    envNames,
    pageFiles,
    drafts,
    ...(typescript?.replaced !== undefined
      ? { replacedStart: typescript.replaced }
      : {}),
  };
}

/** ejs2react.json: what `ejs2react check` needs to run the converted app. */
export type CheckConfig = {
  server: { dir: string; entry: string };
  /** GET routes without parameters: where the browser check starts. */
  paths: string[];
  /** How `check` installs and builds it (ADR-043); absent: npm. */
  packageManager?: PackageManager;
  /** A Next.js front end (ADR-045): `check` runs it next to the server. */
  web?: { kind: "next"; port: number };
};

/** "/", "/users", "/posts"; not "/user/:id" (no value to put there). */
export function startPaths(scan: AppScan): string[] {
  const paths = new Set(["/"]);
  for (const r of scan.routes)
    if (
      (r.method === "get" || r.method === "all") &&
      r.path !== null &&
      /^\/[\w\-./~]*$/.test(r.path)
    )
      paths.add(r.path);
  return [...paths];
}

/** The browser has its own `helpers` object: the server doesn't send one. */
function withoutHelpers(props: Shape): Shape {
  return Object.fromEntries(
    Object.entries(props).filter(([, field]) => !isHelperGroup(field.type)),
  );
}

// ── helpers ──────────────────────────────────────────────────────────────────

type Edit = { start: number; end: number; text: string };

/** Apply edits from the end, so earlier offsets stay valid. */
function applyEdits(source: string, edits: readonly Edit[]): string {
  let out = source;
  for (const e of [...edits].sort((a, b) => b.start - a.start))
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

function relativeImport(from: string, to: string): string {
  const rel = posix.relative(posix.dirname(from), to);
  return rel.startsWith(".") ? rel : `./${rel}`;
}

function runtimeFile(
  runtime: ReadonlyMap<string, string>,
  key: string,
): string {
  const source = runtime.get(key);
  if (source === undefined)
    throw new Error(`ejs2react runtime file missing: ${key}`);
  return source;
}

type PackageJson = {
  raw: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};

function parsePackage(bytes: Uint8Array | undefined): PackageJson {
  if (!bytes) return { raw: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(text(bytes));
  } catch {
    return { raw: {} };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { raw: {} };
  const record = raw as Record<string, unknown>;
  const strings = (v: unknown): Record<string, string> | undefined =>
    typeof v === "object" && v !== null
      ? Object.fromEntries(
          Object.entries(v).filter(
            (e): e is [string, string] => typeof e[1] === "string",
          ),
        )
      : undefined;
  const result: PackageJson = { raw: record };
  const dependencies = strings(record.dependencies);
  const devDependencies = strings(record.devDependencies);
  const scripts = strings(record.scripts);
  if (dependencies) result.dependencies = dependencies;
  if (devDependencies) result.devDependencies = devDependencies;
  if (scripts) result.scripts = scripts;
  return result;
}

const tsconfigOf = (files: ReadonlyMap<string, Uint8Array>) =>
  files.has("tsconfig.json") ? text(files.get("tsconfig.json")) : undefined;

/** npm packages the server's code imports (not Node built-ins, not relative). */
function serverDependencies(files: ReadonlyMap<string, Uint8Array>): string[] {
  const found = new Set<string>();
  const aliases = readAliases(tsconfigOf(files));
  for (const [path, bytes] of files) {
    if (!isCode(path)) continue;
    const parsed = parseJs(path, text(bytes));
    if (!parsed) continue;
    walkJs(parsed.program, (n) => {
      const spec =
        requiredPath(n) ??
        (n.type === "ImportDeclaration" || n.type === "ImportExpression"
          ? stringValue(n.source)
          : undefined);
      if (spec === undefined || /^[./#]/.test(spec)) return undefined;
      if (fromAlias(spec, aliases).length > 0) return undefined;
      if (isBuiltin(spec)) return undefined;
      const parts = spec.split("/");
      found.add(
        spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? spec),
      );
      return undefined;
    });
  }
  return [...found].sort();
}

/** process.env.NAME and process.env["NAME"] → NAME */
function environmentNames(files: ReadonlyMap<string, Uint8Array>): string[] {
  const names = new Set<string>();
  for (const [path, bytes] of files) {
    if (!isCode(path)) continue;
    const parsed = parseJs(path, text(bytes));
    if (!parsed) continue;
    walkJs(parsed.program, (n) => {
      if (
        n.type === "MemberExpression" &&
        n.object.type === "MemberExpression" &&
        n.object.object.type === "Identifier" &&
        n.object.object.name === "process" &&
        n.object.property.type === "Identifier" &&
        n.object.property.name === "env"
      ) {
        const name =
          !n.computed && n.property.type === "Identifier"
            ? n.property.name
            : stringValue(n.property);
        if (name) names.add(name);
      }
      return undefined;
    });
  }
  return [...names].sort();
}

/**
 * What a page puts in the React app: its modules (page first, then its
 * partials; paths under src/pages, no extension) and the props it reads.
 * Undefined for a page that wasn't converted.
 */
export function pageOutput(
  page: PageResult,
  scan: AppScan,
):
  | { module: string; files: { module: string; code: string }[]; props: Shape }
  | undefined {
  switch (page.status) {
    case "converted": {
      const files = page.result.files.map((f) => ({
        module: f.module,
        code: f.component.code,
      }));
      return {
        module: files[0]?.module ?? "",
        files,
        props: page.result.props,
      };
    }
    case "ai": {
      // The same path convert gives a page (ADR-034): one file, no partials.
      const module = pageModule(page.template, page.root, scan.viewsDirs);
      return {
        module,
        files: [{ module, code: page.ai.code }],
        props: page.ai.props,
      };
    }
    case "failed":
      return undefined;
    default: {
      const never: never = page;
      return never;
    }
  }
}

/** Converted, but it stays an EJS page (see gate.ts). */
const isKept = (page: PageResult): boolean =>
  page.status === "converted" && page.keep !== undefined;

/** Some page's code imports DOMPurify (rawHtml: "sanitize"). */
function sanitizes(pages: readonly PageResult[], scan: AppScan): boolean {
  return pages.some((p) =>
    (isKept(p) ? [] : (pageOutput(p, scan)?.files ?? [])).some((f) =>
      f.code.includes('from "dompurify"'),
    ),
  );
}

function escapeAttr(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sortKeys(r: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(r).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** versions(["react"]) → { react: "^19.3.1" }; with 18, React 18's versions. */
function versions(
  keys: readonly (keyof typeof VERSIONS)[],
  react: 18 | 19 = 19,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys)
    out[k] = (react === 18 ? REACT_18_VERSIONS[k] : undefined) ?? VERSIONS[k];
  return out;
}
