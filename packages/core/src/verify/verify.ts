// The verify stage: same data in, old EJS vs new React out, DOM diff.

import type { Issue } from "../issue";
import type { Dataset } from "../testdata/make";
import { diffTrees, type DomDiff } from "./diff";
import {
  dropInjectedPreloads,
  isDocument,
  normalizeHtml,
  type NormalizeOptions,
} from "./normalize";
import { isHandlebars } from "../parsers/hbs/parse";
import { renderEjs, type TemplateFiles } from "./render-ejs";
import { renderHandlebars } from "./render-hbs";
import {
  renderReact,
  type ComponentModules,
  type ReactRuntime,
} from "./render-react";

export type VerifyInput = {
  /** `layout`: a Handlebars layout the page is rendered into (ADR-044). */
  ejs: { entry: string; files: TemplateFiles; layout?: string };
  react: { entry: string; modules: ComponentModules };
  datasets: readonly Dataset[];
  /** Passed to the normalizer for both sides. */
  normalize?: NormalizeOptions;
  /** The React to render with (default: React 19). */
  runtime?: ReactRuntime;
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
  /** The old template itself threw with this data: nothing to compare. */
  | { name: string; status: "skipped"; issue: Issue };

export type VerifyReport = {
  /** True when at least one dataset was compared and none failed. */
  verified: boolean;
  results: DatasetResult[];
};

export function verify(input: VerifyInput): VerifyReport {
  const results = input.datasets.map((d): DatasetResult => {
    // the original engine: EJS, or Handlebars for .hbs (ADR-040), with its
    // layout (ADR-044)
    const old = isHandlebars(input.ejs.entry)
      ? renderHandlebars(
          input.ejs.entry,
          input.ejs.files,
          d.data,
          input.ejs.layout,
        )
      : renderEjs(input.ejs.entry, input.ejs.files, d.data);
    if (!old.ok) return { name: d.name, status: "skipped", issue: old.error };
    const neu = renderReact(
      input.react.entry,
      input.react.modules,
      d.data,
      input.runtime,
    );
    if (!neu.ok)
      return {
        name: d.name,
        status: "react-failed",
        issue: neu.error,
        ejsHtml: old.value,
      };

    const asDocument = isDocument(old.value) || isDocument(neu.value.html);
    const ejsTree = normalizeHtml(old.value, asDocument, input.normalize);
    const reactTree = dropInjectedPreloads(
      normalizeHtml(neu.value.html, asDocument, input.normalize),
      ejsTree,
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
  });
  const compared = results.filter((r) => r.status !== "skipped");
  return {
    // A skipped dataset (the original template failed on it) proves nothing,
    // and the empty one alone proves little: no list had an item.
    verified:
      compared.some((r) => r.name !== "empty") &&
      compared.every((r) => r.status === "equal"),
    results,
  };
}
