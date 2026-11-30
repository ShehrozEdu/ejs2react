import { parse } from "acorn";
import { describe, expect, it } from "vitest";
import {
  findHelpers,
  freeNames,
  packageName,
  renderHelpersModule,
} from "./helpers";
import { parseJs, type AnyNode } from "./js";

function helpers(source: string, app = "app") {
  const file = parseJs("app.js", source);
  if (!file) throw new Error("didn't parse");
  return findHelpers(file, app);
}

const fn = (code: string): AnyNode => {
  const program = parse(`(${code})`, { ecmaVersion: "latest" });
  const [stmt] = program.body;
  if (stmt?.type !== "ExpressionStatement")
    throw new Error("not an expression");
  return stmt.expression;
};

describe("findHelpers", () => {
  it("finds function expressions, arrows, and functions declared in the file", () => {
    const found = helpers(`
const app = express();
const money = (c) => "$" + (c / 100).toFixed(2);
function slug(s) { return s.toLowerCase().replace(/\\W+/g, "-"); }
app.locals.formatDate = function (d) { return d.toISOString().slice(0, 10); };
app.locals.money = money;
app.locals["slug"] = slug;
app.locals.title = "Not a function";
other.locals.nope = function () {};`);
    expect(found.map((h) => [h.name, h.line, h.serverNames])).toEqual([
      ["formatDate", 5, []],
      ["money", 6, []],
      ["slug", 7, []],
    ]);
    expect(found[1]?.source).toBe('(c) => "$" + (c / 100).toFixed(2)');
    expect(found[2]?.source).toMatch(/^function slug\(s\)/);
  });

  it("npm packages as helpers: imported in the browser; Node modules and local files aren't", () => {
    const found = helpers(`
var pluralize = require("pluralize");
var fs = require("fs");
app.locals.pluralize = pluralize;
app.locals.dayjs = require("dayjs/esm");
app.locals.read = fs;
app.locals.path = require("node:path");
app.locals.own = require("./lib/format");`);
    expect(found.map((h) => [h.name, h.package])).toEqual([
      ["pluralize", "pluralize"],
      ["dayjs", "dayjs/esm"],
    ]);
    const esm = parseJs(
      "app.mjs",
      'import slugify from "@sindresorhus/slugify";\napp.locals.slug = slugify;',
    );
    if (!esm) throw new Error("didn't parse");
    expect(findHelpers(esm, "app").map((h) => h.package)).toEqual([
      "@sindresorhus/slugify",
    ]);
    expect(renderHelpersModule(found)).toContain(
      'import helper0 from "pluralize";\nimport helper1 from "dayjs/esm";',
    );
    expect(renderHelpersModule(found)).toContain('"dayjs": helper1,');
    expect(packageName("@scope/x/y")).toBe("@scope/x");
    expect(packageName("dayjs/esm")).toBe("dayjs");
  });

  it("names what a helper needs from the server", () => {
    const [h] = helpers(`
const moment = require("moment");
const config = { currency: "EUR" };
app.locals.price = (n) => moment(n).format(config.currency);`);
    expect(h?.serverNames).toEqual(["config", "moment"]);
  });
});

describe("freeNames", () => {
  it("params, destructuring, locals and nested functions are bound", () => {
    expect(
      freeNames(
        fn(`function ({ a, b: [c] = d }, ...rest) {
          const e = a + c, f = rest.length;
          try { g(); } catch (err) { return err; }
          return [1].map((x) => x + e + f + this.y);
        }`),
      ),
    ).toEqual(["d", "g"]);
  });

  it("property names and object keys aren't variables", () => {
    expect(
      freeNames(fn(`(o) => ({ total: o.price.amount, [key]: Math.max(1) })`)),
    ).toEqual(["Math", "key"]);
  });
});

describe("renderHelpersModule", () => {
  it("copies only the helpers that can move", () => {
    const code = renderHelpersModule([
      {
        name: "a",
        source: "(x) =>\nx",
        file: "app.js",
        line: 3,
        serverNames: [],
      },
      {
        name: "b",
        source: "() => db.q()",
        file: "app.js",
        line: 4,
        serverNames: ["db"],
      },
    ]);
    expect(code.startsWith("// @ts-nocheck\n")).toBe(true);
    expect(code).toContain('  // app.js:3\n  "a": (x) =>\n  x,');
    expect(code).not.toContain("db.q");
  });
});
