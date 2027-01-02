"use client";
// Added by ejs2react (ADR-045). The converted components run here, in a
// client component: their helper functions (app.locals) can't be sent from
// the server as props, and inline handlers need refs. Next.js still renders
// them on the server for the first paint.

import { useEffect, type ComponentType } from "react";
import { HELPERS } from "../helpers";
import { VIEWS } from "../views";
import {
  withAnswers,
  openDate,
  openRefs,
  methodsIn,
  sameRef,
  type Answers,
} from "./answers";
import { runPageScripts, TYPE } from "./scripts-run";

/** The inferred type of a value (the same data ejs2react's core produces). */
export type Inferred =
  | { kind: "unknown"; whole?: boolean }
  | {
      kind: "string";
      oneOf?: readonly string[];
      partial?: boolean;
      values?: readonly (string | number)[];
      text?: boolean;
      asIs?: boolean;
    }
  | { kind: "number" }
  | { kind: "boolean"; tested?: boolean }
  | {
      kind: "printable";
      opaque?: string;
      used?: boolean;
      text?: boolean;
      asIs?: boolean;
    }
  | { kind: "date" }
  | { kind: "function"; result?: Inferred; takesData?: boolean }
  | { kind: "array"; of: Inferred; whole?: boolean }
  // A copy of core's Inferred type. orString: may also be a plain string;
  // orList: or a list;
  // index: the values of any key (a lookup table, counts[c.slug]);
  // whole: the page prints all of it; id: what a "self" inside refers to
  | {
      kind: "object";
      fields: Shape;
      orString?: boolean;
      orList?: Inferred;
      index?: Inferred;
      whole?: boolean;
      opaque?: string;
      id?: string;
    }
  | { kind: "self"; id: string };

export type Shape = Record<
  string,
  { type: Inferred; optional: boolean; nullable?: boolean }
>;

export type ViewEntry = {
  // Each page has its own props type; this table holds all of them, and the
  // data comes from the server, so the props can't be checked here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: ComponentType<any>;
  props: Shape;
};

export function View({
  view,
  data,
  answers,
}: {
  view: string;
  data: Record<string, unknown>;
  /** What its server-only functions gave (answers.ts). */
  answers?: Answers | undefined;
}) {
  // React is ready: run the page's own <script>s (page-script.tsx)
  useEffect(() => {
    runPageScripts([
      ...document.querySelectorAll<HTMLScriptElement>(`script[${TYPE}]`),
    ]);
  }, []);
  const entry = (VIEWS as Record<string, ViewEntry | undefined>)[view];
  if (!entry)
    return (
      <p style={{ color: "crimson", padding: 16 }}>
        The view {view} wasn&apos;t converted (see MIGRATION_REPORT.html).
      </p>
    );
  const Component = entry.component;
  // like Express: app.locals (here: its helpers) < the route's data
  const props = {
    ...HELPERS,
    ...reviveFields(openData(data, answers), entry.props),
  };
  return <Component {...withAnswers(props, answers)} />;
}

/** Dates arrive as ISO strings; the props type says which fields are dates. */
function reviveFields(
  data: Record<string, unknown>,
  shape: Shape,
  trees: Record<string, Inferred> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const [key, field] of Object.entries(shape))
    if (key in out) out[key] = revive(out[key], field.type, trees);
  return sameRef(data, out);
}

function revive(
  value: unknown,
  type: Inferred,
  trees: Record<string, Inferred>,
): unknown {
  if (value === null || value === undefined) return value;
  switch (type.kind) {
    case "date":
      return openDate(value);
    case "array":
      return Array.isArray(value)
        ? sameRef(
            value,
            value.map((v: unknown) => revive(v, type.of, trees)),
          )
        : value;
    case "self": {
      const tree = trees[type.id]; // the object around it with this id
      return tree ? revive(value, tree, trees) : value;
    }
    case "object": {
      if (type.orList && Array.isArray(value))
        return revive(value, type.orList, trees);
      if (!isRecord(value)) return value;
      const { fields, index } = type;
      const inner = type.id ? { ...trees, [type.id]: type } : trees;
      const out = reviveFields(value, fields, inner);
      // a lookup table: every other key has the index's type
      if (index)
        for (const key of Object.keys(out))
          if (!(key in fields)) out[key] = revive(out[key], index, inner);
      return out;
    }
    default:
      return value;
  }
}

/** The numbers on objects that go to server-only functions (answers.ts). */
function openData(
  data: Record<string, unknown>,
  answers: Answers | undefined,
): Record<string, unknown> {
  const open = openRefs(data, methodsIn(answers));
  return isRecord(open) ? open : data;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
