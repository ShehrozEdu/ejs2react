// Scan an Express app's server code (statically, nothing is run):
//   - which file creates the app, and where to add one line to it
//   - views folders, view engine, static folders, port
//   - every route, with its full path (mount prefixes included) and the views
//     its handlers render, following handlers into other modules
// Anything computed at runtime is reported, never guessed.

import { posix } from "node:path";
import { err, ok, type Result } from "@ejs2react/core";
import { findHelpers, type AppHelper } from "./helpers";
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
  | "EXPRESS_OUTSIDE_PROJECT";

export type ScanIssue = {
  code: ScanIssueCode;
  message: string;
  file?: string;
  line?: number;
};

export type AppScan = {
  /** The file that creates the main app, e.g. "app.js". */
  entry: string;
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
  /** Functions in `app.locals` (formatDate…): moved to the browser when they can be. */
  helpers: AppHelper[];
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

/** Scan a project. `files` maps "/"-separated project paths to JS sources. */
export function scanApp(
  files: ReadonlyMap<string, string>,
  packageMain?: string,
): Result<AppScan, ScanIssue> {
  const issues: ScanIssue[] = [];
  const models = new Map<string, FileModel>();
  const containers = new Map<string, Container>();
  const exists = (p: string) => files.has(p);
  const externalExpress: AppScan["externalExpress"] = [];

  // ── pass 1: bindings, exports and containers per file ─────────────────────
  for (const [path, source] of files) {
    if (!/\.(c|m)?js$/.test(path)) continue;
    const parsed = parseJs(path, source);
    if (!parsed) {
      issues.push({
        code: "PARSE_ERROR",
        message: "Not valid JavaScript; skipped.",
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
        const target = resolveModule(path, spec, exists);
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
          const target = resolveModule(path, spec, exists);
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
        recordExport(n.left, n.right, model, exists);
      } else if (n.type === "ExportNamedDeclaration") {
        const d = n.declaration;
        if (d?.type === "FunctionDeclaration")
          model.exports.set(d.id.name, { kind: "value", node: d, file: path });
        if (d?.type === "VariableDeclaration") {
          for (const v of d.declarations) {
            if (v.id.type === "Identifier" && v.init)
              model.exports.set(v.id.name, {
                kind: "value",
                node: v.init,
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

  // ── pass 2: registrations and settings calls on containers ────────────────
  for (const model of models.values()) {
    const path = model.parsed.path;
    walkJs(model.parsed.program, (n) => {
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
          (first !== undefined && isPathLike(first, model));
        target.registrations.push({
          method: method as HttpMethod | "use",
          path: hasPath ? pathValue(pathNode) : undefined,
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
  const apps = [...containers.values()].filter((c) => c.isApp);
  const main =
    apps.find((a) => a.calls.some((c) => c.method === "listen")) ??
    apps.find((a) => a.file === packageMain) ??
    apps.find((a) => /^(app|server|index)\.(c|m)?js$/.test(a.file)) ??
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

  const port = portOf(main, mainModel, settings);

  // routes, following mounts
  const routes: ScannedRoute[] = [];
  const staticDirs: AppScan["staticDirs"] = [];
  const visit = (c: Container, prefix: string | null, seen: Set<string>) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    const model = models.get(c.file);
    if (!model) return;
    for (const r of c.registrations) {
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
        const b = resolveValue(h, model, models, 0);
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
  visit(main, "", new Set());

  return ok({
    entry: main.file,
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
    helpers: findHelpers(mainModel.parsed, main.name, {
      resolve: (from, spec) => resolveModule(from, spec, exists),
      get: (path) => models.get(path)?.parsed,
    }),
    issues,
  });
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
  if (init.type !== "CallExpression") return undefined;
  const callee = init.callee;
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
  exists: (path: string) => boolean,
): void {
  const file = model.parsed.path;
  const value = (node: AnyNode): Binding => {
    if (node.type === "Identifier") {
      const b = model.bindings.get(node.name);
      if (b) return b;
    }
    const spec = requiredPath(node);
    if (spec !== undefined) {
      const target = resolveModule(file, spec, exists);
      if (target) return { kind: "module", path: target };
    }
    return { kind: "value", node, file };
  };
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
function isPathLike(n: AnyNode, model: FileModel): boolean {
  if (stringValue(n) !== undefined) return true;
  if (n.type === "TemplateLiteral" || n.type === "ArrayExpression") return true;
  if (n.type === "Literal" && "regex" in n && n.regex) return true;
  if (n.type === "Identifier") {
    const b = model.bindings.get(n.name);
    return (
      b?.kind === "value" &&
      (stringValue(b.node) !== undefined || b.node.type === "TemplateLiteral")
    );
  }
  return false;
}

function pathValue(n: AnyNode | undefined): string | null {
  return stringValue(n) ?? null;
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
        return resolveValue(b.node, owner, models, depth + 1) ?? b;
    }
    return b;
  };
  const follow = (b: Binding, owner: FileModel): Binding | undefined =>
    b.kind === "value"
      ? (resolveValue(b.node, owner, models, depth + 1) ?? b)
      : again(b);

  if (n.type === "Identifier") return again(model.bindings.get(n.name));
  if (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.property.type === "Identifier"
  ) {
    const obj = resolveValue(n.object, model, models, depth + 1);
    if (obj?.kind === "module") {
      const target = models.get(obj.path);
      const exp = target?.exports.get(n.property.name);
      return target && exp ? follow(exp, target) : undefined;
    }
    return undefined;
  }
  const spec = requiredPath(n);
  if (spec !== undefined) {
    const target = resolveModule(model.parsed.path, spec, (p) => models.has(p));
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
  model: FileModel,
  settings: ReadonlyMap<string, AnyNode>,
): number {
  const numberIn = (n: AnyNode | undefined): number | undefined => {
    if (!n) return undefined;
    if (n.type === "Literal" && typeof n.value === "number") return n.value;
    const text = stringValue(n);
    if (text !== undefined && /^\d+$/.test(text)) return Number(text);
    if (n.type === "LogicalExpression")
      return numberIn(n.right) ?? numberIn(n.left);
    if (n.type === "Identifier") {
      const b = model.bindings.get(n.name);
      return b?.kind === "value" ? numberIn(b.node) : undefined;
    }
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
  return numberIn(listen?.args[0]) ?? numberIn(settings.get("port")) ?? 3000;
}
