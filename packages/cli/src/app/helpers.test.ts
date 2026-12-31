import { parse } from "acorn";
import { describe, expect, it } from "vitest";
import {
  findHelpers,
  freeNames,
  packageName,
  renderHelpersModule,
  type AppHelper,
} from "./helpers";
import { parseJs, resolveModule, type AnyNode } from "./js";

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
    expect(h?.serverNames).toEqual(["moment"]);
  });

  const project = (files: Record<string, string>) => {
    const parsed = new Map(
      Object.entries(files).map(([p, s]) => [p, parseJs(p, s)]),
    );
    const app = parsed.get("app.js");
    if (!app) throw new Error("no app.js");
    return findHelpers(app, "app", {
      resolve: (from, spec) => resolveModule(from, spec, (p) => parsed.has(p)),
      get: (p) => parsed.get(p),
    });
  };
  /** Run the generated module's table, like the browser would. */
  const run = (
    list: AppHelper[],
  ): Record<string, (...a: unknown[]) => unknown> =>
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
    new Function(
      renderHelpersModule(list).replace(/export const HELPERS[^=]*=/, "return"),
    )() as Record<string, (...a: unknown[]) => unknown>;

  it("Object.assign(app.locals, helpers) from another file, with what they use", () => {
    const found = project({
      "app.js": `const helpers = require("./lib/helpers");
Object.assign(app.locals, helpers, { shout: (s) => s.toUpperCase() });
app.locals.iso = require("./lib/dates").iso;
const { plural } = require("./lib/words");
app.locals.plural = plural;`,
      "lib/helpers.js": `const MONTHS = ["Jan", "Feb"];
const db = require("./db");
const escape = (s) => String(s).replace(/</g, "&lt;");
function month(d) { return escape(MONTHS[d.getUTCMonth()]); }
const API_TOKEN = "s3cret";
module.exports = { month, bold: (s) => "<b>" + escape(s) + "</b>", count: () => db.size, sign: (u) => u + API_TOKEN };`,
      "lib/db.js": "module.exports = new Map();",
      "lib/dates.js": "exports.iso = (d) => d.toISOString();",
      "lib/words.js":
        "module.exports.plural = function plural(n, w) { return n === 1 ? w : plural(1, w) + 's'; };",
    });
    expect(found.map((h) => [h.name, h.file, h.serverNames])).toEqual([
      ["month", "lib/helpers.js", []],
      ["bold", "lib/helpers.js", []],
      ["count", "lib/helpers.js", ["db"]],
      ["sign", "lib/helpers.js", ["API_TOKEN"]],
      ["shout", "app.js", []],
      ["iso", "lib/dates.js", []],
      ["plural", "lib/words.js", []],
    ]);
    const code = renderHelpersModule(found);
    expect(code).not.toContain("s3cret");
    const table = run(found);
    expect(table.month?.(new Date(Date.UTC(2026, 1, 1)))).toBe("Feb");
    expect(table.bold?.("<x")).toBe("<b>&lt;x</b>");
    expect(table.plural?.(2, "cat")).toBe("cats");
    expect(table.shout?.("a")).toBe("A");
  });

  it("ES modules: import * as, named and default exports", () => {
    const parsed = new Map(
      Object.entries({
        "app.mjs": `import * as h from "./h.mjs";
import money, { slug as toSlug } from "./h.mjs";
Object.assign(app.locals, { ...h });
app.locals.money = money;
app.locals.toSlug = toSlug;`,
        "h.mjs": `const SIGN = "$";
export const slug = (s) => s.toLowerCase();
export function twice(n) { return n * 2; }
export default (n) => SIGN + n;`,
      }).map(([p, s]) => [p, parseJs(p, s)]),
    );
    const app = parsed.get("app.mjs");
    if (!app) throw new Error("didn't parse");
    const found = findHelpers(app, "app", {
      resolve: (from, spec) => resolveModule(from, spec, (p) => parsed.has(p)),
      get: (p) => parsed.get(p),
    });
    expect(found.map((h) => h.name).sort()).toEqual(
      ["default", "money", "slug", "toSlug", "twice"].sort(),
    );
    expect(run(found).money?.(5)).toBe("$5");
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

describe("secrets", () => {
  const STRIPE = ["sk", "live", ""].join("_");
  const AWS = ["AK", "IA"].join("");
  it("a helper with a key in it stays on the server", () => {
    const found = helpers(
      // split, so this file has nothing that looks like a key
      `const K = "${STRIPE}abcdefghijklmnop";
app.locals.a = (x) => x + K;
app.locals.b = (x) => x + "${AWS}ABCDEFGHIJKLMNOP";
app.locals.c = (x) => x + "task_live";`,
    );
    expect(found.map((h) => [h.name, h.serverNames.length])).toEqual([
      ["a", 1],
      ["b", 1],
      ["c", 0],
    ]);
  });
});

describe("helpers in an object (ADR-059)", () => {
  it("app.locals.helpers = { … }: each function, when all of it is functions", () => {
    const found = helpers(`
const db = require("./db");
app.locals.helpers = { money: (c) => "$" + c, size() { return db.size; } };
app.locals.site = { name: "x", url: () => "/" };`);
    expect(found.map((h) => [h.name, h.serverNames])).toEqual([
      ["helpers.money", []],
      ["helpers.size", ["db"]],
    ]);
    const code = renderHelpersModule(found);
    expect(code).toMatch(
      /"helpers": \{\n\s*\/\/ app\.js:3\n\s*"money": \(c\) => "\$" \+ c,/,
    );
    expect(code).not.toContain("db.size");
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
