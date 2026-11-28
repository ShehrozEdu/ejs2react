import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runConvert } from "./convert";
import { runVerify } from "./verify";

// A small shop app we write ourselves: one page ejs2react converts, one it
// can't (a `while` around HTML), and one that converts but renders differently.
const APP: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", main: "index.js" }),
  "index.js": `var express = require("express");
var path = require("path");
var app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.get("/", function (req, res) { res.render("index", { title: "Shop" }); });
app.get("/orders", function (req, res) {
  res.render("orders", { user: req.user, orders: [] });
});
app.get("/done", function (req, res) { res.render("done", { count: 1 }); });
app.listen(3000);
`,
  "views/index.ejs": `<!DOCTYPE html>
<html><head><title><%= title %></title></head><body><h1><%= title %></h1></body></html>
`,
  "views/orders.ejs": `<!DOCTYPE html>
<html lang="en">
<head><title>Orders</title></head>
<body class="shop">
<h1>Orders for <%= user.name %></h1>
<ul><% let i = 0; while (i < orders.length) { %><li class="<%= orders[i].paid ? 'paid' : 'due' %>"><%= orders[i].id %></li><% i++; } %></ul>
</body>
</html>
`,
  // EJS prints `true`/`false`; React prints nothing for a boolean
  "views/done.ejs": `<p><%= count > 0 %></p>\n`,
};

/** What the person's AI tool writes for orders.ejs. */
const ORDERS = `type Order = { id: number; paid: boolean };

export default function Orders({ user, orders }: { user: { name: string }; orders: Order[] }) {
  return (
    <>
      <title>Orders</title>
      <h1>Orders for {user.name}</h1>
      <ul>
        {orders.map((o) => (
          <li key={o.id} className={o.paid ? "paid" : "due"}>{o.id}</li>
        ))}
      </ul>
    </>
  );
}
`;
const ORDERS_DATA = [
  {
    user: { name: "Ann <&>" },
    orders: [
      { id: 1, paid: true },
      { id: 2, paid: false },
    ],
    coupon: null,
  },
  { user: { name: "Bo" }, orders: [], coupon: null },
];

let src: string;
let out: string;
let convertCode: number;
let convertOutput: string;
const read = (p: string) => readFileSync(join(out, p), "utf8");
const write = (p: string, content: string) => {
  mkdirSync(dirname(join(out, p)), { recursive: true });
  writeFileSync(join(out, p), content);
};

async function verifyInApp(component: string, data?: string) {
  const lines: string[] = [];
  const code = await runVerify(
    "apps/server/views/orders.ejs",
    component,
    { typecheck: true, app: true, ...(data ? { data } : {}) },
    { cwd: out, print: (l) => lines.push(l) },
  );
  return { code, output: lines.join("\n") };
}

beforeAll(async () => {
  src = mkdtempSync(join(tmpdir(), "ejs2react-shop-"));
  for (const [path, content] of Object.entries(APP)) {
    mkdirSync(dirname(join(src, path)), { recursive: true });
    writeFileSync(join(src, path), content);
  }
  out = join(mkdtempSync(join(tmpdir(), "ejs2react-shop-out-")), "app");
  const lines: string[] = [];
  convertCode = await runConvert(
    src,
    { out, verify: true, force: false, handoff: true },
    { cwd: src, print: (l) => lines.push(l) },
  );
  convertOutput = lines.join("\n");
});
afterAll(() => {
  rmSync(src, { recursive: true, force: true });
  rmSync(dirname(out), { recursive: true, force: true });
});

describe("convert --handoff, then verify --app", () => {
  it("writes one task per page that isn't verified, listed in ejs2react-fixes.md and linked from the report", () => {
    expect(convertCode, convertOutput).toBe(1);
    expect(convertOutput).toContain(
      "✎ Wrote ejs2react-fixes.md with 2 task(s)",
    );
    const index = read("ejs2react-fixes.md");
    expect(index).toContain(
      "[`apps/server/views/orders.ejs`](ejs2react-fixes/Orders.md): not converted",
    );
    expect(index).toContain(
      "[`apps/server/views/done.ejs`](ejs2react-fixes/Done.md): renders differently",
    );
    expect(existsSync(join(out, "ejs2react-fixes/Index.md"))).toBe(false);

    const report = read("MIGRATION_REPORT.html");
    expect(report).toContain('href="ejs2react-fixes/Orders.md"');
    expect(report).toContain('href="ejs2react-fixes/Done.md"');
  });

  it("a page that didn't convert: the task asks for the page and its data, with the app's paths", () => {
    const task = read("ejs2react-fixes/Orders.md");
    expect(task).toContain("# ejs2react: one page to convert");
    expect(task).toContain("Write `apps/web/src/pages/Orders.tsx`");
    expect(task).toContain("It's a page of a React app");
    expect(task).toContain("Also write `ejs2react-fixes/Orders.data.json`");
    expect(task).toContain("apps/server/views/orders.ejs:6:");
    expect(task).toContain("UNSUPPORTED_BLOCK");
    expect(task).toContain(
      "npx ejs2react verify apps/server/views/orders.ejs apps/web/src/pages/Orders.tsx --app --data ejs2react-fixes/Orders.data.json",
    );
  });

  it("a page that renders differently: the task shows the generated page and each difference", () => {
    const task = read("ejs2react-fixes/Done.md");
    expect(task).toContain("Fix `apps/web/src/pages/Done.tsx`");
    expect(task).toContain("## What ejs2react generated");
    expect(task).toContain("Where it renders differently");
    expect(task).toContain(
      "npx ejs2react verify apps/server/views/done.ejs apps/web/src/pages/Done.tsx --app",
    );
    expect(task).not.toContain("--data");
  });

  it("the AI's answer is proven as a page, then added to the app with the fields its data has", async () => {
    // A wrong answer first: not added
    write(
      "apps/web/src/pages/Orders.tsx",
      ORDERS.replace('"paid" : "due"', '"due" : "paid"'),
    );
    write("ejs2react-fixes/Orders.data.json", JSON.stringify(ORDERS_DATA));
    const wrong = await verifyInApp(
      "apps/web/src/pages/Orders.tsx",
      "ejs2react-fixes/Orders.data.json",
    );
    expect(wrong.code).toBe(1);
    expect(wrong.output).toContain('attribute class "paid" became "due"');
    expect(read("apps/web/src/views.ts")).not.toContain("Orders");

    write("apps/web/src/pages/Orders.tsx", ORDERS);
    const right = await verifyInApp(
      "apps/web/src/pages/Orders.tsx",
      "ejs2react-fixes/Orders.data.json",
    );
    expect(right.output).toContain("✔ Type check passed");
    // <html lang> and <body class> belong to the app, not the page
    expect(right.output).toContain("✔ Verified");
    expect(right.output).toContain(
      "✔ Added to the app: apps/web/src/views.ts renders Orders for views/orders.ejs, and the server sends it these fields: coupon, orders, user.",
    );
    expect(right.output).toContain("! No dataset gave coupon a value");
    expect(right.code, right.output).toBe(0);

    const views = read("apps/web/src/views.ts");
    expect(views).toContain('import Orders from "./pages/Orders";');
    expect(views).toContain('"views/orders.ejs": {\n    component: Orders,');
    expect(views).toContain('"views/index.ejs"'); // the others stay
    const json = JSON.parse(read("apps/server/ejs2react/views.json")) as {
      views: Record<string, { props: Record<string, unknown> }>;
    };
    expect(json.views["views/orders.ejs"]?.props).toMatchObject({
      user: {
        type: {
          kind: "object",
          fields: { name: { type: { kind: "string" } } },
        },
      },
      orders: { type: { kind: "array" } },
    });

    // Proving it again doesn't add it twice
    const again = await verifyInApp(
      "apps/web/src/pages/Orders.tsx",
      "ejs2react-fixes/Orders.data.json",
    );
    expect(again.output).toContain("is already a page of the app");
    expect(read("apps/web/src/views.ts").match(/import Orders /g)).toHaveLength(
      1,
    );
  });

  it("--app outside a converted app, or a component outside pages/, is a usage error", async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "ejs2react-plain-"));
    writeFileSync(join(elsewhere, "p.ejs"), "<p>x</p>");
    writeFileSync(join(elsewhere, "P.tsx"), "export default () => <p>x</p>;");
    const lines: string[] = [];
    const code = await runVerify(
      "p.ejs",
      "P.tsx",
      { typecheck: false, app: true },
      {
        cwd: elsewhere,
        print: (l) => lines.push(l),
      },
    );
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("--app runs in the folder");
    rmSync(elsewhere, { recursive: true, force: true });

    write("Orders.tsx", ORDERS);
    expect((await verifyInApp("Orders.tsx")).output).toContain(
      "the component is a page in apps/web/src/pages/",
    );
  });
});
