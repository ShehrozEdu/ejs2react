// Level 1, end to end: one page template (plus every partial it includes)
// → React components → verified against the original with the same data.

import { parseExpressionAt } from "acorn";
import {
  componentName,
  generateComponent,
  type GeneratedComponent,
  type ReactVersion,
} from "./generate/component";
import {
  edgeSpaces,
  layoutEdges,
  mayBeEmpty,
  type IncludeEdges,
  type IncludeTarget,
  type RawHtml,
} from "./generate/jsx";
import { inferProps, type HelperSource } from "./infer/infer";
import { combineShapes, type Shape } from "./infer/types";
import { unwrapDocument, type ShellAttribute } from "./ir/document";
import { assertNever, type AttrPart, type Node } from "./ir/types";
import { walk } from "./ir/walk";
import type { Issue } from "./issue";
import { err, ok, type Result } from "./result";
import { tokenizeEjs } from "./parsers/ejs/tokenize";
import {
  expandDynamicIncludes,
  type Choices,
  type FieldTexts,
  type GivenTexts,
  type WrittenTexts,
  type ListTemplates,
} from "./parsers/dynamic-include";
import {
  opensDocument,
  parseIncludeCall,
  plainLocals,
  renameIdentifiers,
} from "./parsers/include";
import { isHandlebars } from "./parsers/hbs/parse";
import { spacingRules } from "./html/css";
import { longNames, usesAlpine } from "./html/alpine";
import {
  withFirstTitle,
  withSpacing,
  withStraysMoved,
  withTableBodies,
} from "./html/browser-tree";
import {
  layoutName,
  layoutPath as findLayout,
  pageParts,
  partAt,
  type Taken,
} from "./parsers/layout";
import { legacyInclude, parseTemplate } from "./parsers/parse";
import {
  dirname,
  joinPath,
  normalizePath,
  relativePath,
  resolveIncludePath,
  resolvePartialPath,
} from "./paths";
import {
  changedDataset,
  makeDatasets,
  mixedDataset,
  type Dataset,
} from "./testdata/make";
import { Reach, type Missed } from "./verify/reach";
import {
  verify,
  type HelperFunction,
  type SendPage,
  type VerifyReport,
} from "./verify/verify";
import { majorOf, REACT_19, type ReactRuntime } from "./verify/render-react";

/** Reads a template by "/"-separated path; `undefined` if it doesn't exist. */
export type LoadTemplate = (path: string) => string | undefined;

export type { FieldTexts, GivenTexts, WrittenTexts };

export type ConvertInput = {
  /** Path of the page template, e.g. "views/index.ejs". */
  entry: string;
  load: LoadTemplate;
  /**
   * The templates in a folder. Needed for partials chosen by name
   * (`include('widgets/' + type)`); without it such a page is refused.
   */
  list?: ListTemplates;
  /** The app's own stylesheets: they say where a space shows (ADR-077). */
  styles?: readonly string[];
  /** What the app's own code gives a name, for `include(body)` (ADR-076). */
  given?: GivenTexts;
  /** …and what it writes for a field: `partial: 'cover.ejs'` (ADR-079). */
  written?: FieldTexts;
  /** Fixed values every page gets, for the test data: `{ SITE: "Shop" }`. */
  constants?: Readonly<Record<string, unknown>>;
  /** Where a template's component goes. Default: its place under `root`. */
  moduleOf?: (template: string) => string;
  /** Data to verify with. Default: generated from the inferred props. */
  datasets?: readonly Dataset[];
  /** Set to false to skip rendering and diffing. */
  verify?: boolean;
  /**
   * Folder that module paths are relative to. Default: the page's folder.
   * App mode passes the views root, so every page shares one tree.
   */
  root?: string;
  /**
   * "document" (default) keeps <html>/<head>/<body>. "fragment" unwraps them,
   * for pages mounted inside an app (see ir/document.ts).
   */
  shell?: "document" | "fragment";
  /**
   * The React to write for and verify with (default: React 19). Pass
   * REACT_18 from @ejs2react/react18 for React 18 (ADR-030).
   */
  react?: ReactRuntime;
  /** Raw HTML output: trust (default), sanitize or todo (ADR-042). */
  rawHtml?: RawHtml;
  /** "fragment": the app runs the page's own <script>s, so don't warn. */
  runsScripts?: boolean;
  /**
   * The app's helper functions, by name: a page needs the fields its helpers
   * read (`isOverdue(task)` reads `task.due`).
   */
  helpers?: Readonly<Record<string, HelperSource>>;
  /** The same helpers, to run in the proof. */
  realHelpers?: Readonly<Record<string, HelperFunction>>;
  /** Prove React with what the app's server would send (ADR-052). */
  send?: SendPage;
  /**
   * The layout that wraps the page: Handlebars' (`{{{body}}}`, ADR-044), or
   * express-ejs-layouts' (`<%- body %>`, ADR-067), e.g. "views/layout.ejs".
   */
  layout?: string;
  /** express-ejs-layouts: what the layout prints apart (`<%- script %>`). */
  layoutTakes?: readonly Taken[];
};

export type ConvertedFile = {
  /** The template it came from, e.g. "views/partials/header.ejs". */
  template: string;
  /** Output module path without extension, relative to `root` (default: the page's folder). */
  module: string;
  component: GeneratedComponent;
};

export type ConvertResult = {
  /** The page first, then partials in the order they were found. */
  files: ConvertedFile[];
  warnings: Issue[];
  /** The props the whole page needs (page + partials), used for test data. */
  props: Shape;
  datasets: readonly Dataset[];
  report: VerifyReport | undefined;
  /** Parts of the templates that no proven data got to (ADR-080). */
  unproven: readonly Missed[];
  /** Every template the page uses: the page, its partials and spliced layout partials. */
  templates: string[];
};

type Graph = {
  parsed: Map<string, Parsed>;
  sources: Record<string, string>;
  /** HTML mistakes in the page, read as browsers do. */
  repairs: Issue[];
};

type Parsed = {
  path: string;
  nodes: Node[];
  includes: Map<string, string>; /* include path → template path */
};

export async function convertTemplate(
  input: ConvertInput,
): Promise<Result<ConvertResult, Issue>> {
  const entry = normalizePath(input.entry);
  const runtime = input.react ?? REACT_19;
  const reactVersion: ReactVersion = majorOf(runtime) === "18" ? "18" : "19";
  const root =
    input.root !== undefined ? normalizePath(input.root) : dirname(entry);

  // 1. Parse the page and every partial it includes. Layout partials (a
  //    header that opens <body>, a footer that closes it) can't stand alone
  //    as components, so they're spliced into their parents (ADR-021).
  const layouts = findLayoutPartials(entry, input.load);
  const alone = parseGraph(entry, input.load, new Set(layouts.keys()), input);
  // One `</div>` too many in a page closes its layout's: read them together
  const unsure = alone.ok
    ? alone.value.repairs.length > 0
    : alone.error.code === "UNBALANCED_HTML";
  const together = unsure ? pageInLayout(input, entry) : undefined;
  const attempt = together ?? alone;
  if (!attempt.ok) {
    // Splicing didn't balance the page. The same mistake in a partial alone:
    // it's made there. Else (a footer that closes <body>) it's in the page.
    if (attempt.error.code === "UNBALANCED_HTML") {
      const mistake = (e: Issue): string =>
        e.message.replaceAll(/line \d+/gi, "");
      for (const own of layouts.values())
        if (own && mistake(own) === mistake(attempt.error))
          return err({
            ...own,
            message: `${own.message} (ejs2react also tried splicing this partial into the page as a layout partial; the page is still unbalanced.)`,
          });
    }
    return attempt;
  }
  const graph = attempt.value;
  const { parsed, sources } = graph;

  // 1b. A layout, Handlebars' (ADR-044) or ejs-mate's (ADR-059): the page goes
  //     where the layout says {{{body}}} or <%- body %>, so the page's component holds both, like a spliced
  //     layout partial.
  const handlebars = isHandlebars(entry);
  const frameName = handlebars ? undefined : layoutName(sources[entry] ?? "");
  const frameFile =
    frameName === undefined
      ? input.layout
      : (findLayout(entry, frameName, (p) => input.load(p) !== undefined) ??
        `${frameName}.ejs`);
  if (frameFile !== undefined && !together) {
    const layoutPath = normalizePath(frameFile);
    const wrapped = parseGraph(
      layoutPath,
      input.load,
      new Set(
        handlebars ? [] : findLayoutPartials(layoutPath, input.load).keys(),
      ),
      input,
    );
    if (!wrapped.ok) return wrapped;
    const page = parsed.get(entry);
    const frame = wrapped.value.parsed.get(layoutPath);
    if (!page || !frame)
      return err({
        code: "INCLUDE_NOT_FOUND",
        message: `Layout not found: ${layoutPath}`,
        file: entry,
      });
    // The layout includes the page (a partial like nav): the spliced
    // component would render itself inside itself, forever.
    if (wrapped.value.parsed.has(entry))
      return err({
        code: "UNSUPPORTED_EJS_POSITION",
        message: `The layout ${layoutPath} includes the page itself (${entry}); a partial isn't wrapped in the layout.`,
        file: entry,
      });
    if (!handlebars && layoutName(input.load(layoutPath) ?? "") !== undefined)
      return err({
        code: "UNSUPPORTED_EJS_POSITION",
        message: `The layout ${layoutPath} has a layout itself, which can't be converted yet.`,
        file: layoutPath,
      });
    const spliced = spliceBody(
      frame.nodes,
      frameName === undefined && !handlebars
        ? pageParts(page.nodes, input.layoutTakes)
        : new Map([["body", page.nodes]]),
    );
    if (!spliced)
      return err({
        code: "UNSUPPORTED_EJS_POSITION",
        message: `The layout ${layoutPath} has no ${handlebars ? "{{{body}}}" : "<%- body %>"} for the page to go in.`,
        file: layoutPath,
      });
    for (const [path, file] of wrapped.value.parsed)
      if (path !== layoutPath && !parsed.has(path)) parsed.set(path, file);
    parsed.set(entry, {
      path: entry,
      nodes: spliced,
      includes: new Map([...frame.includes, ...page.includes]),
    });
    Object.assign(sources, wrapped.value.sources);
  }

  // 1c. Alpine.js on the page: `@click` → `x-on:click`, which React can write
  if ([...parsed.values()].some((f) => usesAlpine(f.nodes)))
    for (const [path, file] of parsed)
      parsed.set(path, { ...file, nodes: longNames(file.nodes) });

  // 1d. What a browser adds to a table, and which <title> it shows
  for (const [path, file] of parsed) {
    const nodesOf = (included: string) =>
      parsed.get(file.includes.get(included) ?? "")?.nodes;
    parsed.set(path, {
      ...file,
      nodes: withFirstTitle(
        withTableBodies(withStraysMoved(file.nodes), nodesOf),
        nodesOf,
      ),
    });
  }

  // 1e. Where its CSS says that spaces show
  const pageSource = Object.values(sources).join("\n");
  const names = new Set(pageSource.match(/[\w-]+(?::[\w-]+)*/g));
  const spacing = spacingRules(
    [
      ...(input.styles ?? []),
      ...[...pageSource.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(
        (m) => m[1] ?? "",
      ),
    ],
    (name) => names.has(name),
  );
  for (const [path, file] of parsed)
    parsed.set(path, { ...file, nodes: withSpacing(file.nodes, spacing) });

  // 2. Each template's props: its own, plus what its partials need from the
  //    shared data (minus keys the include call passes explicitly).
  const propsMemo = new Map<string, Shape>();
  const propsOf = (path: string, visiting: Set<string>): Shape => {
    const memo = propsMemo.get(path);
    if (memo) return memo;
    const file = parsed.get(path);
    if (!file || visiting.has(path)) return {}; // recursive partials: already counted
    visiting.add(path);
    let shape = inferProps(file.nodes, {
      ...(input.helpers ? { helpers: input.helpers } : {}),
      selfInclude: (includePath) =>
        file.includes.get(includePath) === path
          ? componentName(path)
          : undefined,
      includeShape: (includePath) => {
        const target = file.includes.get(includePath);
        return target ? propsOf(target, visiting) : undefined;
      },
    });
    walk(file.nodes, (n) => {
      if (n.kind !== "include") return;
      const target = file.includes.get(n.path);
      if (!target) return;
      const passed = argKeys(n.args);
      // A spread (`{ ...post }`) supplies what the partial reads: none of it
      // comes from the page's own props
      const child = Object.fromEntries(
        Object.entries(propsOf(target, visiting)).filter(
          ([k]) => passed !== "all" && !passed.has(k),
        ),
      );
      shape = combineShapes(shape, child);
    });
    visiting.delete(path);
    propsMemo.set(path, shape);
    return shape;
  };

  // 3. Generate one component per template.
  const moduleOf = (template: string): string => {
    if (input.moduleOf) return input.moduleOf(template);
    const rel = relativePath(root, template).replace(/\.[^./]+$/, "");
    const dir = dirname(rel);
    return joinPath(dir, componentName(rel));
  };
  /** A partial's edges, through the partials at its own edges (ADR-020). */
  const edgesOf = (
    template: string,
    inside: readonly string[] = [],
  ): ReturnType<IncludeEdges> => {
    const partial = parsed.get(template);
    if (!partial || inside.includes(template)) return undefined;
    const inner: IncludeEdges = (path) =>
      edgesOf(partial.includes.get(path) ?? "", [...inside, template]);
    return {
      edges: layoutEdges(partial.nodes, inner),
      spaces: edgeSpaces(partial.nodes),
      mayBeEmpty: mayBeEmpty(partial.nodes, inner),
    };
  };
  const files: ConvertedFile[] = [];
  const warnings: Issue[] = [...graph.repairs];
  for (const file of parsed.values()) {
    const self = moduleOf(file.path);
    const usedNames = new Set<string>([componentName(file.path)]);
    const targets = new Map<string, IncludeTarget>();
    for (const [includePath, template] of file.includes) {
      const module = moduleOf(template);
      let name = componentName(template);
      for (let i = 2; usedNames.has(name) && module !== self; i++)
        name = `${componentName(template)}${i}`;
      usedNames.add(name);
      const rel = relativePath(dirname(self), module);
      targets.set(includePath, {
        name,
        importPath: rel.startsWith(".") ? rel : `./${rel}`,
        takes: new Set(Object.keys(propsOf(template, new Set()))),
        ...edgesOf(template),
      });
    }
    let nodes = file.nodes;
    let shell: ShellAttribute[] = [];
    if (input.shell === "fragment") {
      const unwrapped = unwrapDocument(nodes, {
        ...(input.runsScripts ? { runsScripts: true } : {}),
      });
      nodes = unwrapped.nodes;
      shell = unwrapped.attributes;
      warnings.push(
        ...unwrapped.warnings.map((w) => ({ ...w, file: file.path })),
      );
    }
    const generated = await generateComponent(nodes, {
      name: componentName(file.path),
      reactVersion,
      props: propsOf(file.path, new Set()),
      shell,
      ...(input.rawHtml ? { rawHtml: input.rawHtml } : {}),
      resolveInclude: (p) =>
        targets.get(p) ?? {
          name: componentName(p),
          importPath: `./${componentName(p)}`,
        },
    });
    if (!generated.ok) return err({ ...generated.error, file: file.path });
    warnings.push(
      ...generated.value.warnings.map((w) => ({ ...w, file: file.path })),
    );
    files.push({
      template: file.path,
      module: self,
      component: generated.value,
    });
  }

  // 4. Verify: same data through the old EJS and the new React.
  const props = propsOf(entry, new Set());
  const raw = [...parsed.values()].flatMap((f) => rawAttributes(f));
  const unquoted = [...parsed.values()].flatMap((f) => unquotedAttributes(f));
  warnings.push(...raw, ...unquoted);
  const layout =
    input.layout === undefined ? undefined : normalizePath(input.layout);
  const reach =
    input.datasets || input.verify === false || isHandlebars(entry)
      ? undefined
      : new Reach(
          entry,
          sources,
          layout === undefined
            ? undefined
            : {
                path: layout,
                ...(input.layoutTakes ? { takes: input.layoutTakes } : {}),
              },
        );
  const made = {
    quotes: raw.length === 0,
    spaces: unquoted.length === 0,
    ...(input.constants ? { constants: input.constants } : {}),
  };
  const standard = input.datasets ?? makeDatasets(props, made);
  const datasets =
    reach?.more(standard, (seed, from) =>
      from
        ? changedDataset(props, from, seed, made)
        : mixedDataset(props, seed, made),
    ) ?? standard;
  const report =
    input.verify === false
      ? undefined
      : verify({
          ejs: {
            entry,
            files: sources,
            ...(layout !== undefined
              ? {
                  layout,
                  ...(input.layoutTakes
                    ? { layoutTakes: input.layoutTakes }
                    : {}),
                }
              : {}),
          },
          react: {
            entry: moduleOf(entry),
            modules: Object.fromEntries(
              files.map((f) => [f.module, f.component.code]),
            ),
          },
          datasets,
          normalize: {
            ignoreShellAttributes: input.shell === "fragment",
            spacing,
          },
          props,
          send: input.send,
          ...(input.realHelpers ? { helpers: input.realHelpers } : {}),
          runtime,
        });

  const [old] = (report?.results ?? []).filter((r) => r.status === "old-page");
  if (report?.verified && old) warnings.push(old.issue);

  return ok({
    files,
    warnings,
    props,
    datasets,
    report,
    unproven: report && reach ? reach.missed(report.results) : [],
    templates: Object.keys(sources),
  });
}

/** Keys of an object literal passed to include(): `{ title: "x", user }` → title, user */
function argKeys(args: string | undefined): Set<string> | "all" {
  const keys = new Set<string>();
  if (!args) return keys;
  try {
    const e = parseExpressionAt(args, 0, { ecmaVersion: "latest" });
    if (e.type !== "ObjectExpression") return keys;
    for (const p of e.properties) {
      if (p.type === "SpreadElement") return "all";
      if (!p.computed && p.key.type === "Identifier") keys.add(p.key.name);
    }
  } catch {
    // not an object literal: nothing is known to be passed
  }
  return keys;
}

/**
 * The layout's nodes with its `{{{body}}}` (a raw `body` output) replaced by
 * the page's nodes, and the page's other parts put where the layout prints
 * them; undefined when the layout has no body.
 */
function spliceBody(
  layout: readonly Node[],
  parts: ReadonlyMap<string, Node[]>,
): Node[] | undefined {
  // an object, not a `let`: TypeScript doesn't see a closure set a local,
  // and would treat `found` as always false
  const seen = { found: false };
  const visit = (nodes: readonly Node[]): Node[] =>
    nodes.flatMap((n): Node[] => {
      switch (n.kind) {
        case "expr":
          if (n.escaped) return [n];
          if (n.code.trim() === "body") seen.found = true;
          return [...(partAt(n.code, parts) ?? [n])];
        case "element":
          return [{ ...n, children: visit(n.children) }];
        case "if":
          return [
            {
              ...n,
              then: visit(n.then),
              ...(n.else ? { else: visit(n.else) } : {}),
            },
          ];
        case "loop":
          return [{ ...n, body: visit(n.body) }];
        case "text":
        case "include":
        case "code":
          return [n];
        default:
          return assertNever(n);
      }
    });
  const out = visit(layout);
  return seen.found ? out : undefined;
}

/**
 * `href="/view/<%- id %>"`: a quote in `id` ends the attribute in the old page.
 * React keeps it inside, which is what was meant, so the proof leaves it out.
 */
const rawAttributes = (file: Parsed): Issue[] =>
  attributesWith(
    file,
    (p) => !p.escaped,
    (name) =>
      `${name} is printed with <%- %>: in the old page a quote in the data ends the attribute (and can add others). React keeps it inside the attribute.`,
  );

/** The same for `value=<%= id %>`: there, a space ends it. */
const unquotedAttributes = (file: Parsed): Issue[] =>
  attributesWith(
    file,
    (p) => p.unquoted === true,
    (name) =>
      `The value of ${name} has no quotes around it: in the old page it ends at the first space in the data. React keeps all of it. Put quotes around it in the template to have the same there.`,
  );

function attributesWith(
  { path, nodes }: Parsed,
  which: (part: Extract<AttrPart, { kind: "expr" }>) => boolean,
  message: (name: string) => string,
): Issue[] {
  const out: Issue[] = [];
  walk(nodes, (n) => {
    if (n.kind !== "element") return;
    for (const a of n.attrs)
      if (a.value?.some((p) => p.kind === "expr" && which(p)))
        out.push({
          code: "RAW_ATTRIBUTE",
          message: message(a.name),
          loc: a.loc,
          file: path,
        });
  });
  return out;
}

/** Parse the page and, transitively, its partials (layout partials inlined). */
/**
 * A page and its layout read as the one document a browser gets, for a page
 * that closes (or leaves open) an element of its layout. Undefined when that
 * doesn't help, or when the layout prints parts of the page elsewhere.
 */
function pageInLayout(
  input: ConvertInput,
  entry: string,
): Result<Graph, Issue> | undefined {
  const page = input.load(entry) ?? "";
  if (isHandlebars(entry) || /\bcontentFor\b/.test(page)) return undefined;
  if (input.layoutTakes?.length) return undefined;
  const name = layoutName(page);
  const found =
    name === undefined
      ? input.layout
      : findLayout(entry, name, (p) => input.load(p) !== undefined);
  if (found === undefined) return undefined;
  const layoutPath = normalizePath(found);
  const layout = input.load(layoutPath);
  if (layout === undefined || layoutName(layout) !== undefined)
    return undefined;
  // the layout's own includes, as seen from the page's folder
  const moved = layout.replace(
    /(\binclude\(\s*)(['"`])([^'"`$]+)\2/g,
    (_, call: string, quote: string, path: string) => {
      const to = relativePath(
        dirname(entry),
        resolveIncludePath(layoutPath, path),
      );
      return `${call}${quote}${to.startsWith(".") ? to : `./${to}`}${quote}`;
    },
  );
  const body = /<%-\s*body\s*-?%>/g;
  if (moved.match(body)?.length !== 1) return undefined;
  const whole = moved.replace(body, () => page);
  const load: LoadTemplate = (p) => (p === entry ? whole : input.load(p));
  const graph = parseGraph(
    entry,
    load,
    new Set(findLayoutPartials(entry, load).keys()),
    input,
  );
  if (!graph.ok) return undefined;
  // The proof renders the two files as they are. Lines in the joined text
  // mean nothing to a person: the messages keep only what they say.
  Object.assign(graph.value.sources, { [entry]: page, [layoutPath]: layout });
  graph.value.repairs = graph.value.repairs.map((issue): Issue => ({
    ...issue,
    loc: undefined,
  }));
  return graph;
}

function parseGraph(
  entry: string,
  load: LoadTemplate,
  layouts: ReadonlySet<string>,
  choices: Choices,
): Result<Graph, Issue> {
  const parsed = new Map<string, Parsed>();
  const sources: Record<string, string> = {};
  const inline = (path: string): string | undefined => {
    if (!layouts.has(path)) return undefined;
    const source = load(path);
    if (source !== undefined) sources[path] = source; // the EJS render still needs it
    return source;
  };

  const repairs: Issue[] = [];
  const queue = [entry];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (parsed.has(path)) continue;
    const source = load(path);
    if (source === undefined) {
      return err({
        code: "INCLUDE_NOT_FOUND",
        message: `Template not found: ${path}`,
        file: path,
      });
    }
    sources[path] = source;
    const own = parseTemplate(source, {
      file: path,
      inline,
      mentions: (path, name) => mentions(path, name, load),
      [path === entry ? "repair" : "report"]: (i: Issue) =>
        repairs.push({ ...i, file: path }),
    });
    const nodes = own.ok
      ? expandDynamicIncludes(own.value, path, choices)
      : own;
    if (!nodes.ok)
      return err({ ...nodes.error, file: nodes.error.file ?? path });

    const includes = new Map<string, string>();
    let missing: Issue | undefined;
    walk(nodes.value, (n) => {
      if (n.kind !== "include" || includes.has(n.path)) return;
      const target = isHandlebars(path)
        ? (resolvePartialPath(path, n.path, (p) => load(p) !== undefined) ??
          resolveIncludePath(path, n.path).replace(/\.ejs$/, ".hbs"))
        : resolveIncludePath(path, n.path);
      if (load(target) === undefined) {
        missing ??= {
          code: "INCLUDE_NOT_FOUND",
          message: isHandlebars(path)
            ? `{{> ${n.path}}}: no partial named "${n.path}" next to ${path}, in a partials/ folder, or above them.`
            : `include("${n.path}") → ${target} doesn't exist.`,
          loc: n.loc,
          file: path,
        };
        return;
      }
      includes.set(n.path, target);
      queue.push(target);
    });
    if (missing) return err(missing);
    parsed.set(path, { path, nodes: nodes.value, includes });
  }
  return ok({ parsed, sources, repairs });
}

/** Does the partial's code use this name, or that of one it includes? */
function mentions(
  path: string,
  name: string,
  load: LoadTemplate,
  seen = new Set<string>(),
): boolean {
  if (seen.has(path)) return false;
  seen.add(path);
  const source = load(path);
  if (source === undefined) return false;
  const tokens = tokenizeEjs(source);
  if (!tokens.ok) return true; // it has its own message
  const code = plainLocals(tokens.value.map(legacyInclude)).flatMap((t) =>
    t.kind === "text" ? [] : [t.code],
  );
  // `width=device-width` in the text isn't a use, nor is `{ width: 1 }`
  const other = new Map([[name, `${name}_`]]);
  if (code.some((js) => renameIdentifiers(js, other) !== js)) return true;
  return code.some((js) =>
    [...js.matchAll(/\binclude\(\s*(?:(['"])([^'"]+)\1\s*[,)])?/g)].some(
      ([, , target]) =>
        // one chosen by name: it could be any, so it may
        target === undefined ||
        mentions(resolveIncludePath(path, target), name, load, seen),
    ),
  );
}

/**
 * Partials that only make sense spliced into a page: they open <html>/<body>
 * without closing it, or close tags they never opened. Maps each one to its
 * own parse error (undefined for "opens the document" partials).
 */
function findLayoutPartials(
  entry: string,
  load: LoadTemplate,
): Map<string, Issue | undefined> {
  const layouts = new Map<string, Issue | undefined>();
  const seen = new Set<string>();
  const queue = [entry];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (seen.has(path)) continue;
    seen.add(path);
    const source = load(path);
    if (source === undefined) continue; // reported by parseGraph
    const tokens = tokenizeEjs(source);
    if (!tokens.ok) continue; // reported by parseGraph
    for (const t of tokens.value.map(legacyInclude)) {
      const call = t.kind === "output" ? parseIncludeCall(t.code) : undefined;
      if (call) queue.push(resolveIncludePath(path, call.path));
    }
    if (path === entry) continue;
    if (opensDocument(source)) {
      layouts.set(path, undefined);
      continue;
    }
    const alone = parseTemplate(source);
    if (!alone.ok && alone.error.code === "UNBALANCED_HTML")
      layouts.set(path, { ...alone.error, file: path });
  }
  return layouts;
}
