// The proof runs components a model may have written. They get nothing of
// the machine they run on (ADR-052).
import { describe, expect, it } from "vitest";
import { renderReact } from "./render-react";

const render = (body: string, before = "") =>
  renderReact(
    "Page",
    { Page: `${before}\nexport default function Page() { ${body} }` },
    {},
  );

describe("a component under proof can't reach the machine", () => {
  it.each<[name: string, body: string, before?: string]>([
    ["the environment", "return <p>{process.env.PATH}</p>;"],
    ["globalThis", "return <p>{String(globalThis.process.pid)}</p>;"],
    ["the network", "fetch('http://localhost'); return <p />;"],
    ["Function", "return <p>{Function('return process')().pid}</p>;"],
    [
      "a function's constructor",
      "return <p>{(() => 0).constructor('return process')().pid}</p>;",
    ],
    [
      "the same, spelled out of sight",
      "const k = ['const', 'ructor'].join(''); return <p>{([] as any)[k][k]('return process')().pid}</p>;",
    ],
    [
      "an async function's constructor",
      "return <p>{String((async () => 0).constructor('return process')())}</p>;",
    ],
    ["eval", "return <p>{eval('process').pid}</p>;"],
    [
      "this",
      "return <p>{(function (this: any) { return this.process.pid; })()}</p>;",
    ],
    ["import()", "void import('node:fs'); return <p />;"],
    ["a Node module", "return <p>{fs.sep}</p>;", 'import fs from "node:fs";'],
  ])("%s", (_name, body, before) => {
    expect(render(body, before).ok).toBe(false);
  });

  it("ordinary code still runs, and everything is put back after", () => {
    const r = render(
      "return <p>{[3, 1].sort().map((n) => n.toFixed(1)).join(' ')}</p>;",
    );
    expect(r).toMatchObject({ ok: true, value: { html: "<p>1.0 3.0</p>" } });
    expect((() => 0).constructor).toBe(Function);
  });
});
