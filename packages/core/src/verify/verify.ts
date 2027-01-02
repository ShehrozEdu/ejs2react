// The verify stage: same data in, old EJS vs new React out, DOM diff.

import type { Frame, Taken } from "../parsers/layout";
import type { Shape } from "../infer/types";
import type { Issue } from "../issue";
import type { Dataset } from "../testdata/make";
import { diffTrees, type DomDiff } from "./diff";
import {
  dropInjectedPreloads,
  isDocument,
  normalizeHtml,
  type NormalizeOptions,
} from "./normalize";
import { movedByBrowser } from "./nesting";
import { isHandlebars } from "../parsers/hbs/parse";
import { ANOTHER, RANDOM, withRandom } from "./random";
import { renderEjs, type TemplateFiles } from "./render-ejs";
import { renderHandlebars } from "./render-hbs";
import {
  renderReact,
  type ComponentModules,
  type ReactRuntime,
} from "./render-react";

/**
 * What a converted app's server sends the page for this data (ADR-052).
 * `unknown`: fields something read that aren't in the props ("task.due").
 */
export type SendPage = (page: {
  entry: string;
  files: TemplateFiles;
  data: Record<string, unknown>;
  /** The page's props; undefined: read off the data. */
  props: Shape | undefined;
  /** express-ejs-layouts: the layout around it. */
  frame?: Frame;
}) => {
  data: Record<string, unknown>;
  unknown: string[];
  /** The server serves the old page for this data, and why. */
  old?: string;
};

// The app's own function: nothing is known about what it takes or gives
export type HelperFunction = (...args: unknown[]) => unknown;

export type VerifyInput = {
  /**
   * `layout`: the layout the app renders the page into, Handlebars' (ADR-044)
   * or express-ejs-layouts' (ADR-067).
   */
  ejs: {
    entry: string;
    files: TemplateFiles;
    layout?: string;
    layoutTakes?: readonly Taken[];
  };
  react: { entry: string; modules: ComponentModules };
  datasets: readonly Dataset[];
  /** Passed to the normalizer for both sides. */
  normalize?: NormalizeOptions;
  /** The React to render with (default: React 19). */
  runtime?: ReactRuntime;
  /** Render React with what the server would send, not with all the data. */
  send?: SendPage | undefined;
  props?: Shape;
  /**
   * The app's own helpers. Each dataset is rendered with them too: the
   * stand-ins in the test data can't show what a helper reads.
   */
  helpers?: Readonly<Record<string, HelperFunction>>;
};

export type DatasetResult =
  /** Both rendered and the normalized DOMs are equal. */
  | {
      name: string;
      status: "equal";
      ejsHtml: string;
      reactHtml: string;
      reactWarnings: string[];
    }
  /** Both rendered, but they differ. */
  | {
      name: string;
      status: "different";
      diffs: DomDiff[];
      ejsHtml: string;
      reactHtml: string;
      reactWarnings: string[];
    }
  /** The new component threw (the old one rendered fine). */
  | { name: string; status: "react-failed"; issue: Issue; ejsHtml: string }
  /** The server serves the EJS page for this data: nothing to compare. */
  | { name: string; status: "old-page"; issue: Issue }
  /** The old template itself threw with this data: nothing to compare. */
  | { name: string; status: "skipped"; issue: Issue };

export type VerifyReport = {
  /** True when one with something in its lists was compared, and none failed. */
  verified: boolean;
  results: DatasetResult[];
};

/** Each render gets its own data: a template may change it (`list.sort()`). */
function copyData<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v: unknown) => copyData(v)) as T;
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, copyData(v)]),
    ) as T;
  return value;
}

/** Names that only EJS in an HTML comment uses: `<!-- <%= user.age %> -->`. */
function onlyInComments(sources: readonly string[]): ReadonlySet<string> {
  const COMMENT = /<!--[\s\S]*?-->/g;
  const words = (text: string): string[] => text.match(/[\w$]+/g) ?? [];
  const inside = sources.flatMap((s) =>
    (s.match(COMMENT) ?? []).flatMap((c) => c.match(/<%[\s\S]*?%>/g) ?? []),
  );
  const found = new Set(inside.flatMap(words));
  if (found.size > 0)
    for (const s of sources)
      for (const code of s.replace(COMMENT, "").match(/<%[\s\S]*?%>/g) ?? [])
        for (const word of words(code)) found.delete(word);
  return found;
}

export function verify(input: VerifyInput): VerifyReport {
  const hbs = isHandlebars(input.ejs.entry);
  const { layout, layoutTakes } = input.ejs;
  const frame: Frame | undefined =
    hbs || layout === undefined
      ? undefined
      : { path: layout, ...(layoutTakes ? { takes: layoutTakes } : {}) };
  const commented = onlyInComments(Object.values(input.ejs.files));
  const one = (d: Dataset): DatasetResult => {
    // the original engine: EJS, or Handlebars for .hbs (ADR-040), with its
    // layout (ADR-044)
    const old = isHandlebars(input.ejs.entry)
      ? renderHandlebars(
          input.ejs.entry,
          input.ejs.files,
          copyData(d.data),
          input.ejs.layout,
        )
      : renderEjs(input.ejs.entry, input.ejs.files, copyData(d.data), frame);
    if (!old.ok) return { name: d.name, status: "skipped", issue: old.error };
    let data = copyData(d.data);
    if (input.send && !hbs) {
      const failed = (message: string): DatasetResult => ({
        name: d.name,
        status: "react-failed",
        issue: { code: "UNDETECTED_FIELD", message },
        ejsHtml: old.value,
      });
      try {
        const sent = input.send({
          entry: input.ejs.entry,
          files: input.ejs.files,
          data,
          props: input.props,
          ...(frame ? { frame } : {}),
        });
        if (sent.old !== undefined)
          return {
            name: d.name,
            status: "old-page",
            issue: {
              code: "SERVED_AS_EJS",
              message: `The server serves the EJS page for this data: ${sent.old}`,
            },
          };
        // (React prints no comments, so it needs nothing for them)
        const unknown = sent.unknown.filter(
          (path) => !commented.has(path.replace(/^.*\./, "")),
        );
        if (unknown.length > 0)
          return failed(
            `The page (or a helper it calls) reads ${unknown.join(", ")}, which ejs2react didn't find in the template. Without it the page would be wrong.`,
          );
        data = sent.data;
      } catch (e: unknown) {
        return failed(
          `The server can't tell what to send this page: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    const neu = renderReact(
      input.react.entry,
      input.react.modules,
      data,
      input.runtime,
    );
    if (!neu.ok)
      return {
        name: d.name,
        status: "react-failed",
        issue: neu.error,
        ejsHtml: old.value,
      };

    const moved = movedByBrowser(neu.value.outline);
    if (moved !== undefined)
      return {
        name: d.name,
        status: "react-failed",
        issue: {
          code: "INVALID_NESTING",
          message: `${moved}: a browser that reads the old page puts it somewhere else, and React doesn't. Fix the HTML in the template.`,
        },
        ejsHtml: old.value,
      };

    const asDocument = isDocument(old.value) || isDocument(neu.value.html);
    const ejsTree = normalizeHtml(old.value, asDocument, input.normalize);
    const reactTree = dropInjectedPreloads(
      normalizeHtml(neu.value.html, asDocument, {
        ...input.normalize,
        title: "last",
      }),
      ejsTree,
      input.normalize?.spacing,
    );
    const diffs = diffTrees(ejsTree, reactTree);
    const common = {
      name: d.name,
      ejsHtml: old.value,
      reactHtml: neu.value.html,
      reactWarnings: neu.value.warnings,
    };
    return diffs.length === 0
      ? { ...common, status: "equal" }
      : { ...common, status: "different", diffs };
  };
  const results = input.datasets.map((d) => withRandom(RANDOM, () => one(d)));
  if (!hbs)
    for (const d of input.datasets) {
      const real = withHelpers(d, input.helpers ?? {});
      if (!real) continue;
      // a helper may not take this made-up data, or answer differently each
      // time (a random id): then it proves nothing, either way
      const again = () =>
        renderEjs(input.ejs.entry, input.ejs.files, copyData(real.data), frame);
      const a = withRandom(RANDOM, again);
      const b = withRandom(ANOTHER, again);
      if (a.ok && b.ok && a.value === b.value)
        results.push(withRandom(RANDOM, () => one(real)));
    }
  const old = results.filter((r) => r.status === "old-page");
  const compared = results.filter(
    (r) => r.status !== "skipped" && r.status !== "old-page",
  );
  // the empty ones alone prove little: no list had an item
  const filled = compared.filter((r) => !/^empty( lists)?(,|$)/.test(r.name));
  return {
    // A skipped dataset (the original template failed on it) proves nothing.
    // The old page is never wrong, but one that's nearly always the old page
    // isn't a React page.
    verified:
      filled.length > 0 &&
      old.length * 3 <= filled.length &&
      compared.every((r) => r.status === "equal"),
    results,
  };
}

/** The dataset with the app's own helpers; undefined when it uses none. */
function withHelpers(
  d: Dataset,
  helpers: Readonly<Record<string, HelperFunction>>,
): Dataset | undefined {
  const data = { ...d.data };
  let changed = false;
  for (const [name, helper] of Object.entries(helpers)) {
    // "helpers.money": a function in an object on app.locals
    const [group, own] = name.split(".");
    if (own === undefined || group === undefined) {
      if (typeof data[name] !== "function") continue;
      data[name] = helper;
    } else {
      const members = data[group];
      if (typeof members !== "object" || members === null) continue;
      if (typeof Reflect.get(members, own) !== "function") continue;
      data[group] = { ...members, [own]: helper };
    }
    changed = true;
  }
  return changed ? { name: `${d.name}, real helpers`, data } : undefined;
}
