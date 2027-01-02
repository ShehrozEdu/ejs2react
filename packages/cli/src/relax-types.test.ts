import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { relaxTypes } from "./relax-types";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ejs2react-relax-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function relax(name: string, code: string) {
  const path = join(dir, name);
  writeFileSync(path, code);
  const { issues, changed } = await relaxTypes([path]);
  return {
    code: readFileSync(path, "utf8"),
    issues: issues.map((i) => i.message),
    casts: changed.get(path),
  };
}

describe("type errors that are only about types", () => {
  it("a check TypeScript forgets inside a callback: `!`, and no `any`", async () => {
    const r = await relax(
      "narrow.tsx",
      `export default function A({ u }: { u: { data?: { vars: Record<string, string> } } }) {
  return <ul>{u.data ? Object.keys(u.data.vars).map((k) => <li key={k}>{u.data.vars[k]}</li>) : null}</ul>;
}
`,
    );
    expect(r.issues).toEqual([]);
    expect(r.code).toContain("{u.data!.vars[k]}");
    expect(r.casts).toBe(0);
  });

  it("a value used in a way its type doesn't allow: `as any`, counted", async () => {
    const r = await relax(
      "any.tsx",
      `const size = { small: 1 };
export default function B(props: { n: number; key2: string; x: unknown }) {
  return <p title={props.x}>{props.n === "none" ? 0 : size[props.key2]}{props.x}</p>;
}
`,
    );
    expect(r.issues).toEqual([]);
    expect(r.code).toContain('(props.n as any) === "none"');
    expect(r.code).toContain("(size as any)[props.key2]");
    expect(r.casts).toBe(4);
  });

  it("a list that starts empty", async () => {
    const r = await relax(
      "list.tsx",
      `export default function L({ xs }: { xs: any[] }) {
  let names = [];
  try { xs.forEach((x) => { names.push(x.name); }); } catch { names = []; }
  return <ul>{names.map((n) => <li key={n}>{n}</li>)}</ul>;
}
`,
    );
    expect(r.issues).toEqual([]);
    expect(r.code).toContain("let names: any[] = [];");
    expect(r.casts).toBe(1);
  });

  it("an error it can't repair: the file stays as it was", async () => {
    const code = `export default function C(p: { u?: { n: string } }) {
  return <p>{p.u.n}{missing}</p>;
}
function same() {}
let same = 1;
`;
    const r = await relax("stays.tsx", code);
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.code).toBe(code);
    expect(r.casts).toBeUndefined();
  });
});
