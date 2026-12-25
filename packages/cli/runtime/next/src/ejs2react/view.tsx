"use client";
// Added by ejs2react (ADR-045). The converted components run here, in a
// client component: their helper functions (app.locals) can't be sent from
// the server as props, and inline handlers need refs. Next.js still renders
// them on the server for the first paint.

import type { ComponentType } from "react";
import { HELPERS } from "../helpers";
import { VIEWS } from "../views";

/** The inferred type of a value (the same data ejs2react's core produces). */
export type Inferred =
  | { kind: "unknown" }
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "printable" }
  | { kind: "date" }
  | { kind: "function" }
  | { kind: "array"; of: Inferred }
  // A copy of core's Inferred type. orString: may also be a plain string;
  // index: the values of any key (a lookup table, counts[c.slug])
  | { kind: "object"; fields: Shape; orString?: boolean; index?: Inferred };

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
}: {
  view: string;
  data: Record<string, unknown>;
}) {
  const entry = (VIEWS as Record<string, ViewEntry | undefined>)[view];
  if (!entry)
    return (
      <p style={{ color: "crimson", padding: 16 }}>
        The view {view} wasn&apos;t converted (see MIGRATION_REPORT.html).
      </p>
    );
  const Component = entry.component;
  // like Express: app.locals (here: its helpers) < the route's data
  return <Component {...HELPERS} {...reviveFields(data, entry.props)} />;
}

/** Dates arrive as ISO strings; the props type says which fields are dates. */
function reviveFields(
  data: Record<string, unknown>,
  shape: Shape,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const [key, field] of Object.entries(shape))
    if (key in out) out[key] = revive(out[key], field.type);
  return out;
}

function revive(value: unknown, type: Inferred): unknown {
  if (value === null || value === undefined) return value;
  switch (type.kind) {
    case "date":
      return typeof value === "string" ? new Date(value) : value;
    case "array":
      return Array.isArray(value)
        ? value.map((v: unknown) => revive(v, type.of))
        : value;
    case "object":
      return isRecord(value) ? reviveFields(value, type.fields) : value;
    default:
      return value;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
