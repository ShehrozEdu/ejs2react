import { describe, expect, it } from "vitest";
import { appToJavaScript, jsPath, toJavaScript } from "./javascript";

describe("toJavaScript", () => {
  it("strips types, keeps the JSX", async () => {
    const js = await toJavaScript(
      `import { Fragment, type ReactNode } from "react";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Props = { title: string; items: { name: string }[]; slot?: ReactNode };
export default function List(props: Props) {
  const { title, items } = props;
  return <ul title={title}>{items.map((x, i) => <Fragment key={i}><li>{x.name}</li></Fragment>)}</ul>;
}
`,
      "List.tsx",
    );
    expect(js).toBe(`import { Fragment } from "react";
export default function List(props) {
  const { title, items } = props;
  return (
    <ul title={title}>
      {items.map((x, i) => (
        <Fragment key={i}>
          <li>{x.name}</li>
        </Fragment>
      ))}
    </ul>
  );
}
`);
  });

  it("names", () => {
    expect(jsPath("src/pages/Index.tsx")).toBe("src/pages/Index.jsx");
    expect(jsPath("vite.config.ts")).toBe("vite.config.js");
  });
});

describe("appToJavaScript", () => {
  it("converts apps/web only, and drops what only TypeScript needs", async () => {
    const files = new Map<string, string | Uint8Array>([
      ["apps/web/src/main.tsx", "const n: number = 1;\nexport { n };\n"],
      ["apps/web/tsconfig.json", "{}"],
      [
        "apps/web/index.html",
        '<script type="module" src="/src/main.tsx"></script>',
      ],
      [
        "apps/web/package.json",
        JSON.stringify({
          scripts: { build: "vite build", typecheck: "tsc" },
          devDependencies: { typescript: "6", "@types/react": "19", vite: "8" },
        }),
      ],
      [
        "package.json",
        JSON.stringify({ scripts: { typecheck: "x", dev: "y" } }),
      ],
      ["apps/server/index.ts", "untouched"],
    ]);
    const pages = new Map([["views/a.ejs", "apps/web/src/pages/A.tsx"]]);
    await appToJavaScript(files, pages);
    expect([...files.keys()].sort()).toEqual([
      "apps/server/index.ts",
      "apps/web/index.html",
      "apps/web/package.json",
      "apps/web/src/main.jsx",
      "package.json",
    ]);
    expect(files.get("apps/web/src/main.jsx")).toBe(
      "const n = 1;\nexport { n };\n",
    );
    expect(files.get("apps/web/index.html")).toContain("/src/main.jsx");
    expect(JSON.parse(String(files.get("apps/web/package.json")))).toEqual({
      scripts: { build: "vite build" },
      devDependencies: { vite: "8" },
    });
    expect(JSON.parse(String(files.get("package.json")))).toEqual({
      scripts: { dev: "y" },
    });
    expect(pages.get("views/a.ejs")).toBe("apps/web/src/pages/A.jsx");
  });
});
