// Scan an Express app's server code (statically, nothing is run):
//   - which file creates the app, and where to add one line to it
//   - views folders, view engine, static folders, port
//   - every route, with its full path (mount prefixes included) and the views
//     its handlers render, following handlers into other modules
// Anything computed at runtime is reported, never guessed.

import { posix } from "node:path";
import { err, ok, type Result, type WrittenTexts } from "@ejs2react/core";
import { findConstants } from "./constants";
import { findHelpers, type AppHelper, type ProjectFiles } from "./helpers";
import { findFieldTexts, findGivenTexts, type GivenTexts } from "./given";
import { findLayouts, type AppLayouts } from "./layouts";
import {
  folderPath,
  leavesProject,
  parseJs,
  requiredPath,
  resolveModule,
  stringValue,
  walkJs,
  type AnyNode,
  type ModuleType,
  type ParsedFile,
} from "./js";
import { isCode, readAliases, readOutDir, type Aliases } from "./typescript";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete" | "all";

export type ScannedRoute = {
  /** "use" = middleware (listed only when it renders or redirects). */
  method: HttpMethod | "use";
  /** Full path with mount prefixes, e.g. "/user/:id/edit". null: computed at runtime. */
  path: string | null;
  /** View names passed to res.render as literals, e.g. "users/view". */
  views: string[];
  /** A res.render whose view name is computed at runtime. */
  dynamicView: boolean;
  redirects: boolean;
  file: string;
  line: number;
};

export type ScanIssueCode =
  | "NO_EXPRESS_APP"
  | "PARSE_ERROR"
  | "DYNAMIC_ROUTE"
  | "DYNAMIC_VIEW"
  | "DYNAMIC_SETTING"
  | "EXPRESS_OUTSIDE_PROJECT"
  | "ROUTES_FROM_FOLDER";

export type ScanIssue = {
  code: ScanIssueCode;
  message: string;
  file?: string;
  line?: number;
};

export type AppScan = {
  /** The file that creates the main app, e.g. "app.js". */
  entry: string;
  /** The file that starts the server: `entry`, or the file that imports it and calls listen(). */
  startFile: string;
  /** Its variable name, e.g. "app". */
  app: string;
  /** Offset in `entry` right after the statement that creates the app. */
  insertAt: number;
  moduleType: ModuleType;
  /** `require("../..")`-style express imports from outside the project (rewritten to "express"). */
  externalExpress: { file: string; start: number; end: number }[];
  /** Views folders relative to the project root (Express default: "views"). */
  viewsDirs: string[];
  /** Default template extension without the dot, e.g. "ejs". */
  viewExtension: string;
  /** Every extension rendered with EJS (the default one plus app.engine(...) ones). */
  templateExtensions: string[];
  staticDirs: { mount: string; dir: string }[];
  port: number;
  routes: ScannedRoute[];
  /** The fixed texts its res.render calls give each view. */
  given: GivenTexts;
  /** What its code writes for a field: `partial: 'cover.ejs'`. */
  written: ReadonlyMap<string, WrittenTexts>;
  /** Functions in `app.locals` (formatDate…): moved to the browser when they can be. */
  helpers: AppHelper[];
  /** Fixed values on app.locals: `app.locals.siteName = "Shop"`. */
  constants: ReadonlyMap<string, unknown>;
  /** Set when the app uses express-ejs-layouts. */
  layouts?: AppLayouts;
  issues: ScanIssue[];
};

const METHODS = new Set<string>([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "all",
]);

type Fn = Extract<
  AnyNode,
  {
    type:
      "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression";
  }
>;

/** What a name (or an exported value) stands for. */
type Binding =
  | { kind: "express" }
  | { kind: "router-factory" }
  | { kind: "container"; id: string }
  | { kind: "module"; path: string }
  | { kind: "import"; path: string; name: string }
  | { kind: "value"; node: AnyNode; file: string };

/** An app or router: something routes are registered on. */
type Container = {
  id: string;
  file: string;
  name: string;
  isApp: boolean;
  /** End of the statement that creates it (where we can insert code). */
  statementEnd: number;
  registrations: Registration[];
  calls: { method: string; args: AnyNode[]; line: number }[];
};

type Registration = {
  method: HttpMethod | "use";
  /** undefined: `use(handler)` without a path. null: not a literal. */
  path: string | null | undefined;
  handlers: AnyNode[];
  file: string;
  line: number;
  /** Source position of the method name: Express registers in this order. */
  order: number;
};

type FileModel = {
  parsed: ParsedFile;
  bindings: Map<string, Binding>;
  exports: Map<string, Binding>;
};

/**
 * Scan a project. `files` maps "/"-separated project paths to JS and TS
 * sources (and tsconfig.json, for its path aliases).
 */
export function scanApp(
  files: ReadonlyMap<string, string>,
  packageMain?: string,
): Result<AppScan, ScanIssue> {
  const issues: ScanIssue[] = [];
  const models = new Map<string, FileModel>();
  const containers = new Map<string, Container>();
  const exists = (p: string) => files.has(p);
  const tsconfig = files.get("tsconfig.json");
  const aliases = readAliases(tsconfig);
  const outDir = readOutDir(tsconfig);
  const resolveSpec = (from: string, spec: string) =>
    resolveModule(from, spec, exists, aliases);
  const externalExpress: AppScan["externalExpress"] = [];

  // ── pass 1: bindings, exports and containers per file ─────────────────────
  for (const [path, source] of files) {
    if (!isCode(path)) continue;
    // the same server again, compiled
    if (outDir !== undefined && path.startsWith(`${outDir}/`)) continue;
    const parsed = parseJs(path, source);
    if (!parsed) {
      issues.push({
        code: "PARSE_ERROR",
        message: "Not valid JavaScript or TypeScript; skipped.",
        file: path,
      });
      continue;
    }
    const model: FileModel = {
      parsed,
      bindings: new Map(),
      exports: new Map(),
    };
    models.set(path, model);

    const bindRequire = (name: string, spec: string, specNode: AnyNode) => {
      if (spec === "express") {
        model.bindings.set(name, { kind: "express" });
      } else if (leavesProject(path, spec)) {
        // The Express examples do `require("../..")`: Express's own repo.
        model.bindings.set(name, { kind: "express" });
        externalExpress.push({
          file: path,
          start: specNode.start,
          end: specNode.end,
        });
        issues.push({
          code: "EXPRESS_OUTSIDE_PROJECT",
          message: `require("${spec}") points outside the project; treated as "express".`,
          file: path,
          line: lineOf(specNode),
        });
      } else {
        const target = resolveSpec(path, spec);
        if (target) model.bindings.set(name, { kind: "module", path: target });
      }
    };

    walkJs(parsed.program, (n, parents) => {
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier") {
        const name = n.id.name;
        const init = unwrapAssign(n.init);
        if (!init) return;
        const spec = requiredPath(init);
        if (spec !== undefined) {
          const arg = init.type === "CallExpression" ? init.arguments[0] : init;
          bindRequire(name, spec, arg ?? init);
          return;
        }
        const created = createsContainer(init, model);
        if (created !== undefined) {
          const id = `${path}#${name}`;
          containers.set(id, {
            id,
            file: path,
            name,
            isApp: created === "app",
            statementEnd: statementEnd(parents, n),
            registrations: [],
            calls: [],
          });
          model.bindings.set(name, { kind: "container", id });
          return;
        }
        model.bindings.set(name, { kind: "value", node: init, file: path });
      } else if (
        n.type === "VariableDeclarator" &&
        n.id.type === "ObjectPattern" &&
        requiredPath(n.init) === "express"
      ) {
        for (const p of n.id.properties) {
          if (
            p.type === "Property" &&
            p.key.type === "Identifier" &&
            p.key.name === "Router" &&
            p.value.type === "Identifier"
          )
            model.bindings.set(p.value.name, { kind: "router-factory" });
        }
      } else if (n.type === "FunctionDeclaration" && n.id) {
        model.bindings.set(n.id.name, { kind: "value", node: n, file: path });
      } else if (n.type === "ImportDeclaration") {
        const spec = stringValue(n.source) ?? "";
        for (const s of n.specifiers) {
          const local = s.local.name;
          if (spec === "express" || leavesProject(path, spec)) {
            if (s.type === "ImportSpecifier" && importedName(s) === "Router")
              model.bindings.set(local, { kind: "router-factory" });
            else bindRequire(local, spec, n.source);
            continue;
          }
          const target = resolveSpec(path, spec);
          if (!target) continue;
          model.bindings.set(
            local,
            s.type === "ImportSpecifier"
              ? { kind: "import", path: target, name: importedName(s) }
              : s.type === "ImportDefaultSpecifier"
                ? { kind: "import", path: target, name: "default" }
                : { kind: "module", path: target },
          );
        }
      } else if (n.type === "AssignmentExpression" && n.operator === "=") {
        recordExport(n.left, n.right, model, resolveSpec);
      } else if (n.type === "ExportNamedDeclaration") {
        const d = n.declaration;
        if (d?.type === "FunctionDeclaration")
          model.exports.set(d.id.name, { kind: "value", node: d, file: path });
        if (d?.type === "VariableDeclaration") {
          for (const v of d.declarations) {
            if (v.id.type === "Identifier" && v.init)
              model.exports.set(v.id.name, {
                kind: "value",
                node: v.id, // its name: it may be a router
                file: path,
              });
          }
        }
        for (const s of n.specifiers) {
          if (s.local.type === "Identifier")
            model.exports.set(exportedName(s.exported), {
              kind: "value",
              node: s.local,
              file: path,
            });
        }
      } else if (n.type === "ExportDefaultDeclaration") {
        model.exports.set("default", {
          kind: "value",
          node: n.declaration,
          file: path,
        });
      }
      return undefined;
    });
  }

  // ── the app as an argument: `require("./routes")(app)`, `setup(app)` ──────
  // Twice, for a function that hands it on.
  for (let i = 0; i < 2; i++)
    for (const model of models.values())
      walkJs(model.parsed.program, (n) => {
        if (n.type !== "CallExpression") return;
        for (const [at, arg] of n.arguments.entries()) {
          if (arg.type !== "Identifier") continue;
          const given = model.bindings.get(arg.name);
          if (given?.kind !== "container") continue;
          const b = resolveValue(n.callee, model, models, 0, aliases);
          const fn = b?.kind === "value" ? asFunction(b.node) : undefined;
          const param = fn?.params[at];
          const owner = b?.kind === "value" ? models.get(b.file) : undefined;
          if (param?.type === "Identifier" && !owner?.bindings.has(param.name))
            owner?.bindings.set(param.name, given);
        }
      });

  // ── pass 2: registrations and settings calls on containers ────────────────
  for (const model of models.values()) {
    const path = model.parsed.path;
    walkJs(model.parsed.program, (n) => {
      // http.createServer(app), createServer(app): what listens, later
      if (n.type === "CallExpression" && calledName(n) === "createServer")
        for (const a of n.arguments)
          containerOf(a, model, containers)?.calls.push({
            method: "createServer",
            args: [],
            line: lineOf(n),
          });
      if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression")
        return;
      const prop = n.callee.property;
      if (prop.type !== "Identifier") return;
      const method = prop.name;
      let target = containerOf(n.callee.object, model, containers);
      let routePath: AnyNode | undefined;
      // app.route("/x").get(h).post(h2): walk down to .route(path)
      if (!target && METHODS.has(method)) {
        const chain = routeChain(n.callee.object);
        if (chain) {
          target = containerOf(chain.on, model, containers);
          routePath = chain.path;
        }
      }
      if (!target) return;
      const args = n.arguments.filter((a) => a.type !== "SpreadElement");
      const line = lineOf(n);
      if (METHODS.has(method) || method === "use") {
        if (routePath === undefined && method === "get" && args.length === 1) {
          target.calls.push({ method, args, line }); // app.get("setting")
          return;
        }
        const [first, ...rest] = args;
        const pathNode = routePath ?? first;
        const hasPath =
          routePath !== undefined ||
          (first !== undefined &&
            isPathLike(first, (x) => constantText(x, model, models)));
        target.registrations.push({
          method: method as HttpMethod | "use",
          path: hasPath
            ? (constantText(pathNode, model, models) ?? null)
            : undefined,
          handlers: routePath !== undefined ? args : hasPath ? rest : args,
          file: path,
          line,
          order: prop.start,
        });
        return;
      }
      target.calls.push({ method, args, line });
      return undefined;
    });
  }

  // `a.route(p).get(h).post(h2)` was visited outer call first
  for (const c of containers.values())
    c.registrations.sort((x, y) => x.order - y.order);

  // ── the main app ──────────────────────────────────────────────────────────
  const all = [...containers.values()].filter((c) => c.isApp);
  const own = all.filter((a) => !isTest(a.file));
  const apps = own.length > 0 ? own : all;
  const calls = (a: Container, method: string) =>
    a.calls.some((c) => c.method === method);
  const main =
    apps.find((a) => calls(a, "listen")) ??
    apps.find((a) => calls(a, "createServer")) ??
    apps.find((a) => a.file === packageMain) ??
    apps.find((a) => /^(src\/)?(app|server|index)\.[^/]*$/.test(a.file)) ??
    apps[0];
  if (!main) {
    return err({
      code: "NO_EXPRESS_APP",
      message:
        "No `express()` call found. ejs2react needs the file that creates the Express app.",
    });
  }
  const mainModel = models.get(main.file);
  if (!mainModel) throw new Error("unreachable: the app's file was parsed");

  // settings
  let viewsDirs = ["views"];
  let viewExtension = "ejs";
  const extensions = new Set<string>();
  const settings = new Map<string, AnyNode>();
  for (const call of main.calls) {
    const [key, value] = call.args;
    const name = stringValue(key);
    if (call.method === "set" && name !== undefined && value) {
      settings.set(name, value);
      if (name === "views") {
        const dirs = (
          value.type === "ArrayExpression" ? value.elements : [value]
        ).map((e) =>
          e && e.type !== "SpreadElement"
            ? folderPath(resolveIdentifier(e, mainModel), main.file)
            : undefined,
        );
        if (dirs.every((d): d is string => d !== undefined)) viewsDirs = dirs;
        else
          issues.push({
            code: "DYNAMIC_SETTING",
            message:
              "The views folder is computed at runtime; using the default `views`.",
            file: main.file,
            line: call.line,
          });
      }
      if (name === "view engine") {
        const ext = stringValue(value);
        if (ext) viewExtension = ext.replace(/^\./, "");
      }
    }
    if (call.method === "engine" && name !== undefined)
      extensions.add(name.replace(/^\./, ""));
  }
  extensions.add(viewExtension);

  const startFile = startFileOf(main.file, models, resolveSpec);
  const port = portOf(
    main,
    mainModel,
    settings,
    models.get(startFile) ?? mainModel,
  );

  // routes, following mounts
  const routes: ScannedRoute[] = [];
  const staticDirs: AppScan["staticDirs"] = [];
  const visit = (c: Container, prefix: string | null, seen: Set<string>) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    for (const r of c.registrations) {
      // not always the app's own file: `setup(app)`
      const model = models.get(r.file);
      if (!model) continue;
      const full =
        prefix === null || r.path === null
          ? null
          : joinRoute(prefix, r.path ?? "");
      if (r.path === null)
        issues.push({
          code: "DYNAMIC_ROUTE",
          message: "A route path computed at runtime; it can't be listed.",
          file: r.file,
          line: r.line,
        });
      const views: string[] = [];
      let dynamicView = false;
      let redirects = false;
      for (const h of r.handlers) {
        const b = resolveValue(h, model, models, 0, aliases);
        if (b?.kind === "container" && r.method === "use") {
          const child = containers.get(b.id);
          if (child) visit(child, full, seen);
          continue;
        }
        const dir = staticDir(h, model);
        if (dir !== undefined) {
          staticDirs.push({ mount: full ?? "/", dir });
          continue;
        }
        const fn = b?.kind === "value" ? asFunction(b.node) : undefined;
        if (!fn || b?.kind !== "value") continue;
        const found = renders(fn);
        views.push(...found.views);
        redirects ||= found.redirects;
        if (found.dynamic) {
          dynamicView = true;
          issues.push({
            code: "DYNAMIC_VIEW",
            message:
              "res.render with a view name computed at runtime; every template in the views folder is converted anyway.",
            file: b.file,
            line: found.dynamic,
          });
        }
      }
      if (r.method !== "use" || views.length > 0 || redirects || dynamicView)
        routes.push({
          method: r.method,
          path: full,
          views: [...new Set(views)],
          dynamicView,
          redirects,
          file: r.file,
          line: r.line,
        });
    }
  };
  const seen = new Set<string>();
  visit(main, "", seen);
  // Files with routes that are found in a folder when the app starts: nothing
  // names them, so they're the routers nobody mounts
  for (const loader of folderLoaders(models.values())) {
    const mounted = new Set(
      [...containers.values()].flatMap((c) => {
        const model = models.get(c.file);
        return c.registrations.flatMap((r) =>
          r.handlers.flatMap((h) => {
            const b = model && resolveValue(h, model, models, 0, aliases);
            return b?.kind === "container" ? [b.id] : [];
          }),
        );
      }),
    );
    const before = routes.length;
    for (const c of containers.values())
      if (
        !c.isApp &&
        !mounted.has(c.id) &&
        loader.folders.some((f) => c.file.startsWith(`${f}/`))
      )
        visit(c, loader.atRoot ? "" : null, seen);
    if (routes.length > before)
      issues.push({
        code: "ROUTES_FROM_FOLDER",
        message: `This loads route files from a folder when the app starts; ${routes.length - before} routes in files that nothing else mounts are listed as its routes.`,
        file: loader.file,
      });
  }

  const programs = [...models]
    .filter(([p]) => !isTest(p))
    .map(([, m]) => m.parsed.program);
  const layouts = findLayouts(programs, settings);
  const projectFiles: ProjectFiles = {
    resolve: resolveSpec,
    get: (path) => models.get(path)?.parsed,
  };
  return ok({
    entry: main.file,
    startFile,
    app: main.name,
    insertAt: main.statementEnd,
    moduleType: mainModel.parsed.moduleType,
    externalExpress,
    viewsDirs,
    viewExtension,
    templateExtensions: [...extensions],
    staticDirs,
    port,
    routes,
    given: findGivenTexts(programs),
    written: findFieldTexts(programs),
    helpers: findHelpers(mainModel.parsed, main.name, projectFiles),
    constants: findConstants(mainModel.parsed, main.name, projectFiles),
    ...(layouts ? { layouts } : {}),
    issues,
  });
}

/**
 * Files that load every route file of a folder: they read it, import what they
 * find by a computed name, and mount it.
 * `atRoot`: with `app.use(router)`, without a path.
 */
function folderLoaders(
  models: Iterable<FileModel>,
): { file: string; folders: string[]; atRoot: boolean }[] {
  const out: ReturnType<typeof folderLoaders> = [];
  for (const { parsed } of models) {
    const folders: string[] = [];
    const does = new Set<"read" | "load" | "mount" | "mount at a path">();
    walkJs(parsed.program, (n) => {
      if (n.type === "ImportExpression" && n.source.type !== "Literal")
        does.add("load");
      if (n.type !== "CallExpression") return undefined;
      const name = calledName(n);
      // path.join(__dirname, "../modules")
      const folder = folderPath(n, parsed.path);
      if (folder) folders.push(folder);
      const [first, second] = n.arguments;
      if (/^(readdir|readdirSync|glob|globSync)$/.test(name ?? ""))
        does.add("read");
      if (name === "require" && first && first.type !== "Literal")
        does.add("load");
      if (name === "use" && first) {
        does.add("mount");
        if (second) does.add("mount at a path");
      }
      return undefined;
    });
    if (does.has("read") && does.has("load") && does.has("mount"))
      out.push({
        file: parsed.path,
        folders,
        atRoot: !does.has("mount at a path"),
      });
  }
  return out;
}

/**
 * Where Express finds a view: `name` (+ default extension) in each views
 * folder, then `name/index`. Returns the template's project path.
 */
export function resolveView(
  name: string,
  scan: Pick<AppScan, "viewsDirs" | "viewExtension">,
  exists: (path: string) => boolean,
): string | undefined {
  const withExt = posix.extname(name) ? name : `${name}.${scan.viewExtension}`;
  const ext = posix.extname(withExt);
  for (const dir of scan.viewsDirs) {
    const direct = posix.join(dir, withExt);
    if (exists(direct)) return direct;
    // "users" → users/index.ejs
    const index = posix.join(dir, withExt.slice(0, -ext.length), `index${ext}`);
    if (exists(index)) return index;
  }
  return undefined;
}

// ── helpers ──────────────────────────────────────────────────────────────────

function lineOf(n: AnyNode): number {
  return n.loc?.start.line ?? 0;
}

/** `module.exports = express()` → `express()` */
function unwrapAssign(n: AnyNode | null | undefined): AnyNode | undefined {
  let cur = n ?? undefined;
  while (cur?.type === "AssignmentExpression") cur = cur.right;
  return cur;
}

/** "app" for `express()`, "router" for `express.Router()` / `Router()`. */
function createsContainer(
  init: AnyNode,
  model: FileModel,
): "app" | "router" | undefined {
  // `given || express()`: a caller may bring its own
  if (init.type === "LogicalExpression")
    return createsContainer(init.right, model);
  if (init.type !== "CallExpression") return undefined;
  const callee = init.callee;
  // const app = require("express")()
  if (requiredPath(callee) === "express") return "app";
  if (callee.type === "Identifier") {
    const b = model.bindings.get(callee.name);
    if (b?.kind === "express") return "app";
    if (b?.kind === "router-factory") return "router";
    return undefined;
  }
  if (
    callee.type === "MemberExpression" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "Router"
  ) {
    const obj = callee.object;
    if (
      obj.type === "Identifier" &&
      model.bindings.get(obj.name)?.kind === "express"
    )
      return "router";
    if (requiredPath(obj) === "express") return "router";
  }
  return undefined;
}

function statementEnd(parents: readonly AnyNode[], node: AnyNode): number {
  for (let i = parents.length - 1; i >= 0; i--) {
    const p = parents[i];
    if (
      p?.type === "VariableDeclaration" ||
      p?.type === "ExpressionStatement"
    ) {
      // `export const app = express()`: insert after the export statement
      const outer = parents[i - 1];
      return outer?.type === "ExportNamedDeclaration" ? outer.end : p.end;
    }
  }
  return node.end;
}

/** exports.x = …, module.exports.x = …, module.exports = … */
function recordExport(
  left: AnyNode,
  right: AnyNode,
  model: FileModel,
  resolveSpec: (from: string, spec: string) => string | undefined,
): void {
  const file = model.parsed.path;
  const value = (node: AnyNode): Binding => {
    if (node.type === "Identifier") {
      const b = model.bindings.get(node.name);
      if (b) return b;
    }
    const spec = requiredPath(node);
    if (spec !== undefined) {
      const target = resolveSpec(file, spec);
      if (target) return { kind: "module", path: target };
    }
    return { kind: "value", node, file };
  };
  // TypeScript's `export = x` (see eraseTypes)
  if (left.type === "Identifier" && left.name === "exports")
    model.exports.set("default", value(right));
  if (left.type !== "MemberExpression" || left.property.type !== "Identifier")
    return;
  const obj = left.object;
  const isExports = obj.type === "Identifier" && obj.name === "exports";
  const isModuleExports =
    obj.type === "MemberExpression" &&
    obj.object.type === "Identifier" &&
    obj.object.name === "module" &&
    obj.property.type === "Identifier" &&
    obj.property.name === "exports";
  if (isExports || isModuleExports) {
    model.exports.set(left.property.name, value(right));
    return;
  }
  if (
    obj.type === "Identifier" &&
    obj.name === "module" &&
    left.property.name === "exports"
  ) {
    const target = unwrapAssign(right) ?? right;
    if (target.type === "ObjectExpression") {
      for (const p of target.properties) {
        if (p.type === "Property" && p.key.type === "Identifier")
          model.exports.set(p.key.name, value(p.value));
      }
    } else {
      model.exports.set("default", value(target));
    }
  }
}

function importedName(s: AnyNode): string {
  if (s.type !== "ImportSpecifier") return "default";
  return exportedName(s.imported);
}

function exportedName(n: AnyNode): string {
  if (n.type === "Identifier") return n.name;
  return stringValue(n) ?? "";
}

/** `X.route(p).get(h)` (the part before the last call) → X and p. */
function routeChain(
  n: AnyNode,
): { on: AnyNode; path: AnyNode | undefined } | undefined {
  let cur = n;
  while (
    cur.type === "CallExpression" &&
    cur.callee.type === "MemberExpression" &&
    cur.callee.property.type === "Identifier"
  ) {
    const name = cur.callee.property.name;
    if (name === "route") {
      const [first] = cur.arguments;
      return {
        on: cur.callee.object,
        path: first?.type === "SpreadElement" ? undefined : first,
      };
    }
    if (!METHODS.has(name)) return undefined;
    cur = cur.callee.object;
  }
  return undefined;
}

function containerOf(
  n: AnyNode,
  model: FileModel,
  containers: ReadonlyMap<string, Container>,
): Container | undefined {
  if (n.type !== "Identifier") return undefined;
  const b = model.bindings.get(n.name);
  return b?.kind === "container" ? containers.get(b.id) : undefined;
}

/** Paths are strings, arrays of them, or regexes; handlers are everything else. */
function isPathLike(
  n: AnyNode,
  textOf: (n: AnyNode) => string | undefined,
): boolean {
  if (n.type === "TemplateLiteral" || n.type === "ArrayExpression") return true;
  if (n.type === "Literal" && "regex" in n && n.regex) return true;
  // BASE_URL + "/users": text, whatever BASE_URL is
  if (n.type === "BinaryExpression") return true;
  return textOf(n) !== undefined;
}

/**
 * Text that is known without running the app: a literal, a constant (also
 * one from another file), `BASE + "/users"`. A setting from the environment
 * counts as not set: `process.env.BASE_URL || ""` → "".
 */
function constantText(
  n: AnyNode | undefined,
  model: FileModel,
  models: ReadonlyMap<string, FileModel>,
  depth = 0,
): string | undefined {
  if (!n || depth > 8) return undefined;
  const text = (x: AnyNode | undefined, m = model) =>
    constantText(x, m, models, depth + 1);
  const literal = stringValue(n);
  if (literal !== undefined) return literal;
  switch (n.type) {
    case "Identifier": {
      const b = model.bindings.get(n.name);
      const found =
        b?.kind === "import" ? models.get(b.path)?.exports.get(b.name) : b;
      if (found?.kind !== "value") return undefined;
      return text(found.node, models.get(found.file) ?? model);
    }
    case "BinaryExpression": {
      if (n.operator !== "+") return undefined;
      const left =
        n.left.type === "PrivateIdentifier" ? undefined : text(n.left);
      const right = text(n.right);
      return left === undefined || right === undefined
        ? undefined
        : left + right;
    }
    case "TemplateLiteral": {
      let out = "";
      for (const [i, q] of n.quasis.entries()) {
        out += q.value.cooked ?? "";
        const inner = n.expressions[i];
        if (!inner) continue;
        const value = text(inner);
        if (value === undefined) return undefined;
        out += value;
      }
      return out;
    }
    case "LogicalExpression":
      return isEnv(n.left) ? text(n.right) : undefined;
    case "ConditionalExpression":
      return isEnv(n.test) ? text(n.alternate) : undefined;
    default:
      return undefined;
  }
}

/** `process.env.NAME` */
function isEnv(n: AnyNode): boolean {
  return (
    n.type === "MemberExpression" &&
    n.object.type === "MemberExpression" &&
    n.object.object.type === "Identifier" &&
    n.object.object.name === "process" &&
    n.object.property.type === "Identifier" &&
    n.object.property.name === "env"
  );
}

/** `f(…)` and `x.f(…)` → "f" */
function calledName(
  n: Extract<AnyNode, { type: "CallExpression" }>,
): string | undefined {
  const name =
    n.callee.type === "MemberExpression" ? n.callee.property : n.callee;
  return name.type === "Identifier" ? name.name : undefined;
}

function joinRoute(prefix: string, path: string): string {
  const joined = `${prefix.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
  return joined === "/" ? "/" : joined.replace(/\/$/, "") || "/";
}

/** Follow identifiers, `mod.name` and `require()` to what a value really is. */
function resolveValue(
  n: AnyNode,
  model: FileModel,
  models: ReadonlyMap<string, FileModel>,
  depth: number,
  aliases: Aliases,
): Binding | undefined {
  if (depth > 8) return undefined;
  const again = (b: Binding | undefined): Binding | undefined => {
    if (!b) return undefined;
    if (b.kind === "module") {
      const target = models.get(b.path);
      const def = target?.exports.get("default");
      return target && def ? follow(def, target) : b;
    }
    if (b.kind === "import") {
      const target = models.get(b.path);
      const exp = target?.exports.get(b.name);
      return target && exp ? follow(exp, target) : undefined;
    }
    if (b.kind === "value") {
      const owner = models.get(b.file);
      if (
        owner &&
        (b.node.type === "Identifier" ||
          b.node.type === "MemberExpression" ||
          b.node.type === "CallExpression")
      )
        return resolveValue(b.node, owner, models, depth + 1, aliases) ?? b;
    }
    return b;
  };
  const follow = (b: Binding, owner: FileModel): Binding | undefined =>
    b.kind === "value"
      ? (resolveValue(b.node, owner, models, depth + 1, aliases) ?? b)
      : again(b);

  if (n.type === "Identifier") return again(model.bindings.get(n.name));
  if (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.property.type === "Identifier"
  ) {
    const obj = resolveValue(n.object, model, models, depth + 1, aliases);
    if (obj?.kind === "module") {
      const target = models.get(obj.path);
      const exp = target?.exports.get(n.property.name);
      return target && exp ? follow(exp, target) : undefined;
    }
    return undefined;
  }
  const spec = requiredPath(n);
  if (spec !== undefined) {
    const target = resolveModule(
      model.parsed.path,
      spec,
      (p) => models.has(p),
      aliases,
    );
    return target ? again({ kind: "module", path: target }) : undefined;
  }
  if (asFunction(n)) return { kind: "value", node: n, file: model.parsed.path };
  return undefined;
}

function asFunction(n: AnyNode): Fn | undefined {
  return n.type === "FunctionDeclaration" ||
    n.type === "FunctionExpression" ||
    n.type === "ArrowFunctionExpression"
    ? n
    : undefined;
}

/** `express.static(path.join(__dirname, "public"))` → "public" */
function staticDir(n: AnyNode, model: FileModel): string | undefined {
  if (
    n.type !== "CallExpression" ||
    n.callee.type !== "MemberExpression" ||
    n.callee.property.type !== "Identifier" ||
    n.callee.property.name !== "static"
  )
    return undefined;
  const obj = n.callee.object;
  const isExpress =
    (obj.type === "Identifier" &&
      model.bindings.get(obj.name)?.kind === "express") ||
    requiredPath(obj) === "express";
  if (!isExpress) return undefined;
  return folderPath(
    n.arguments[0] && n.arguments[0].type !== "SpreadElement"
      ? resolveIdentifier(n.arguments[0], model)
      : undefined,
    model.parsed.path,
  );
}

/** `const VIEWS = path.join(…); app.set("views", VIEWS)` → the join call. */
function resolveIdentifier(n: AnyNode, model: FileModel): AnyNode {
  if (n.type !== "Identifier") return n;
  const b = model.bindings.get(n.name);
  return b?.kind === "value" ? b.node : n;
}

/** What a route handler does with `res`: views rendered, redirects. */
function renders(fn: Fn): {
  views: string[];
  dynamic: number | undefined;
  redirects: boolean;
} {
  const resParam = fn.params.length >= 4 ? fn.params[2] : fn.params[1];
  const res = resParam?.type === "Identifier" ? resParam.name : "res";
  const views: string[] = [];
  let dynamic: number | undefined;
  let redirects = false;
  walkJs(fn.body, (n) => {
    if (
      n.type !== "CallExpression" ||
      n.callee.type !== "MemberExpression" ||
      n.callee.object.type !== "Identifier" ||
      n.callee.object.name !== res ||
      n.callee.property.type !== "Identifier"
    )
      return undefined;
    const name = n.callee.property.name;
    if (name === "render") {
      const view = stringValue(n.arguments[0]);
      if (view !== undefined) views.push(view);
      else dynamic ??= lineOf(n);
    }
    if (name === "redirect") redirects = true;
    return undefined;
  });
  return { views, dynamic, redirects };
}

/** `app.listen(3000)`, `app.listen(PORT)`, `process.env.PORT || 3000`. */
function portOf(
  main: Container,
  mainModel: FileModel,
  settings: ReadonlyMap<string, AnyNode>,
  starter: FileModel,
): number {
  const numberIn = (
    n: AnyNode | undefined,
    model = mainModel,
  ): number | undefined => {
    if (!n) return undefined;
    if (n.type === "Literal" && typeof n.value === "number") return n.value;
    const text = stringValue(n);
    if (text !== undefined && /^\d+$/.test(text)) return Number(text);
    if (n.type === "LogicalExpression")
      return numberIn(n.right, model) ?? numberIn(n.left, model);
    if (n.type === "Identifier") {
      const b = model.bindings.get(n.name);
      return b?.kind === "value" ? numberIn(b.node, model) : undefined;
    }
    // Number(process.env.PORT ?? 3000), parseInt(…, 10)
    if (
      n.type === "CallExpression" &&
      /^(Number|parseInt)$/.test(calledName(n) ?? "")
    )
      return numberIn(n.arguments[0], model);
    // app.get("port")
    if (
      n.type === "CallExpression" &&
      n.callee.type === "MemberExpression" &&
      n.callee.property.type === "Identifier" &&
      n.callee.property.name === "get"
    )
      return numberIn(settings.get(stringValue(n.arguments[0]) ?? ""));
    return undefined;
  };
  const listen = main.calls.find((c) => c.method === "listen");
  // const server = http.createServer(app); server.listen(3000)
  let other: number | undefined;
  // listen(options.port), and somewhere: { default: process.env.PORT ?? 8001 }
  let nextToEnv: number | undefined;
  for (const model of new Set([mainModel, starter]))
    walkJs(model.parsed.program, (n) => {
      if (n.type === "CallExpression" && calledName(n) === "listen")
        other ??= numberIn(n.arguments[0], model);
      if (n.type === "LogicalExpression" && isEnvPort(n.left))
        nextToEnv ??= numberIn(n.right, model);
      return undefined;
    });
  return (
    numberIn(listen?.args[0]) ??
    numberIn(settings.get("port")) ??
    other ??
    nextToEnv ??
    3000
  );
}

// a test may start an app of its own
const isTest = (file: string): boolean =>
  /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[^/]*$/.test(file);

/** `process.env.PORT` */
function isEnvPort(n: AnyNode): boolean {
  return (
    n.type === "MemberExpression" &&
    n.property.type === "Identifier" &&
    n.property.name === "PORT" &&
    n.object.type === "MemberExpression" &&
    n.object.property.type === "Identifier" &&
    n.object.property.name === "env"
  );
}

/**
 * The file to run. Often the file that creates the app only exports it (or a
 * function that makes it), and another one imports it and calls listen().
 */
function startFileOf(
  entry: string,
  models: ReadonlyMap<string, FileModel>,
  resolveSpec: (from: string, spec: string) => string | undefined,
): string {
  const listens = (file: string): boolean => {
    const model = models.get(file);
    let found = false;
    if (model)
      walkJs(model.parsed.program, (n) => {
        if (n.type === "CallExpression" && calledName(n) === "listen")
          found = true;
        return undefined;
      });
    return found;
  };
  const importsAny = (file: string, targets: readonly string[]): boolean => {
    const model = models.get(file);
    let found = false;
    if (model)
      walkJs(model.parsed.program, (n) => {
        const spec =
          n.type === "ImportDeclaration"
            ? stringValue(n.source)
            : n.type === "CallExpression"
              ? requiredPath(n)
              : undefined;
        const target = spec === undefined ? undefined : resolveSpec(file, spec);
        if (target !== undefined && targets.includes(target)) found = true;
        return undefined;
      });
    return found;
  };
  const rest = [...models.keys()].filter((f) => f !== entry && !isTest(f));
  // the entry, then the files that import it, then the files that import those
  let level = [entry];
  const seen = new Set(level);
  while (level.length > 0) {
    const found = level.find(listens);
    if (found !== undefined) return found;
    level = rest.filter((f) => !seen.has(f) && importsAny(f, level));
    for (const f of level) seen.add(f);
  }
  return entry;
}
