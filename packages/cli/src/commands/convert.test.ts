import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "./check";
import { runConvert } from "./convert";

const FIXTURES = join(import.meta.dirname, "../../../../fixtures/express");

/** A clean copy of an Express example (without our snapshot folder). */
function copyOf(app: string, base = FIXTURES): string {
  const dir = mkdtempSync(join(tmpdir(), `ejs2react-${app}-`));
  cpSync(join(base, app), dir, { recursive: true });
  rmSync(join(dir, "expected"), { recursive: true, force: true });
  return dir;
}

async function convert(app: string, out: string) {
  const lines: string[] = [];
  const dir = copyOf(app);
  const code = await runConvert(
    dir,
    { out, verify: true, force: false },
    { cwd: dir, print: (l) => lines.push(l) },
  );
  return { code, lines, dir };
}

describe("ejs2react convert", () => {
  it("route-separation: every page verified, a runnable project written", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const { code, lines } = await convert("route-separation", out);
    expect(code, lines.join("\n")).toBe(0);
    for (const file of [
      "package.json",
      "MIGRATION_REPORT.html",
      "apps/server/index.js",
      "apps/server/ejs2react/server.cjs",
      "apps/server/ejs2react/views.json",
      "apps/web/src/views.ts",
      "apps/web/src/pages/users/Index.tsx",
      "apps/web/src/pages/users/Edit.tsx",
      "apps/web/public/style.css",
    ])
      expect(existsSync(join(out, file)), file).toBe(true);
    const entry = readFileSync(join(out, "apps/server/index.js"), "utf8");
    expect(entry).toContain('var express = require("express");');
    expect(entry).toContain('require("./ejs2react/server.cjs")(app);');
    expect(
      readFileSync(join(out, "apps/web/vite.config.ts"), "utf8"),
    ).toContain('"/api": "http://localhost:3000"');
    expect(lines).toContain(
      "✔ Verified: every page renders the same DOM as its template.",
    );
    // what `ejs2react check` needs: the server, and GET routes without params
    expect(
      JSON.parse(readFileSync(join(out, "ejs2react.json"), "utf8")),
    ).toEqual({
      server: { dir: "apps/server", entry: "index.js" },
      paths: ["/", "/users", "/posts"],
      packageManager: "npm",
    });
  });

  it("blog (express-generator, our own): pages verified, app.locals helper moved, started by bin/www", async () => {
    const dir = copyOf("blog", join(FIXTURES, "../apps"));
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out, verify: true, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code, lines.join("\n")).toBe(0);
    expect(lines.join("\n")).not.toContain("import by hand");
    const config = JSON.parse(
      readFileSync(join(out, "ejs2react.json"), "utf8"),
    ) as { server: { entry: string }; paths: string[] };
    expect(config.server.entry).toBe("bin/www");
    expect(config.paths).toEqual(["/", "/about", "/search", "/posts/new"]);
    expect(
      readFileSync(join(out, "apps/web/src/helpers.ts"), "utf8"),
    ).toContain('"formatDate": function (date) {');
    expect(readFileSync(join(out, "apps/server/app.js"), "utf8")).toContain(
      'var app = express();\nrequire("./ejs2react/server.cjs")(app);',
    );
  });

  it("todos (passport/todos-express-password): conditional attributes, an npm helper, inline handlers", async () => {
    const dir = copyOf("todos", join(FIXTURES, "../apps"));
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out, verify: true, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code, lines.join("\n")).toBe(0);
    expect(lines.join("\n")).not.toContain("import by hand");
    // app.locals.pluralize = require('pluralize'): imported in the browser
    expect(
      readFileSync(join(out, "apps/web/src/helpers.ts"), "utf8"),
    ).toContain('import helper0 from "pluralize";');
    const web = JSON.parse(
      readFileSync(join(out, "apps/web/package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(web.dependencies.pluralize).toBe("^8.0.0");
    const index = readFileSync(
      join(out, "apps/web/src/pages/Index.tsx"),
      "utf8",
    );
    // <li <%- todo.completed ? 'class="completed"' : '' %>>
    expect(index).toContain(
      'className={todo.completed ? "completed" : undefined}',
    );
    expect(index).toContain(
      'ref={inlineHandlers({ onchange: "this.form.submit();" })}',
    );
  });

  it("react 18: verified with React 18, the app gets React 18 and react-router 7", async () => {
    const dir = copyOf("view-locals");
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out, verify: true, force: false, react: 18 },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code, lines.join("\n")).toBe(0);
    const web = JSON.parse(
      readFileSync(join(out, "apps/web/package.json"), "utf8"),
    ) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(web.dependencies).toEqual({
      react: "^18.3.1",
      "react-dom": "^18.3.1",
      "react-router": "^7.18.7",
    });
    expect(web.devDependencies["@types/react"]).toBe("^18.3.32");
  });

  it("--check needs a folder, not a zip; check needs a converted app", async () => {
    const dir = copyOf("ejs");
    const lines: string[] = [];
    const io = { cwd: dir, print: (l: string) => lines.push(l) };
    expect(
      await runConvert(
        dir,
        { out: "app.zip", verify: true, force: false, check: true },
        io,
      ),
    ).toBe(2);
    expect(lines[0]).toContain("needs a folder");
    expect(await runCheck(dir, { build: false, maxPages: 5 }, io)).toBe(2);
    expect(lines[1]).toContain("No ejs2react.json");
  });

  it("a dotfile in a static folder isn't put where the web app serves it", async () => {
    const dir = copyOf("route-separation");
    writeFileSync(join(dir, "public", ".htpasswd"), "admin:hash");
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    await runConvert(
      dir,
      { out, verify: false, force: false },
      { cwd: dir, print: () => undefined },
    );
    expect(existsSync(join(out, "apps/web/public/style.css"))).toBe(true);
    expect(existsSync(join(out, "apps/web/public/.htpasswd"))).toBe(false);
  });

  it("auth: writes a .zip; never copies .env or private keys", async () => {
    const dir = copyOf("auth");
    writeFileSync(join(dir, ".env"), "SECRET=1");
    const secrets: Record<string, string> = {
      "server.key": "KEEPOUT-1",
      ".npmrc": "//registry.npmjs.org/:_authToken=KEEPOUT-2",
      "service-account.json": JSON.stringify({
        private_key: ["-----BEGIN", "PRIVATE", "KEY-----KEEPOUT-3"].join(" "),
      }),
    };
    for (const [name, text] of Object.entries(secrets))
      writeFileSync(join(dir, name), text);
    const out = join(dir, "dist", "auth.zip");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out, verify: true, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code, lines.join("\n")).toBe(0);
    const zip = readFileSync(out);
    expect(zip.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(zip.includes(Buffer.from("auth/apps/web/src/pages/Login.tsx"))).toBe(
      true,
    );
    // no .env entry, and its value nowhere (the zip is deterministic, the .env tiny)
    expect(zip.includes(Buffer.from("auth/apps/server/.env"))).toBe(false);
    expect(zip.includes(Buffer.from("SECRET=1"))).toBe(false);
    for (const name of [".env", ...Object.keys(secrets)]) {
      expect(zip.includes(Buffer.from(`apps/server/${name}`)), name).toBe(
        false,
      );
      // said, not silently dropped
      expect(lines.find((l) => l.startsWith("Left out"))).toContain(name);
    }
  });

  it("a Handlebars app (hbs): pages go into layout.hbs, which isn't a page itself", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ejs2react-hbs-"));
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "hbsshop", main: "app.js" }),
      "app.js": `var express = require("express");
var path = require("path");
var app = express();
app.set("view engine", "hbs");
app.set("views", path.join(__dirname, "views"));
app.get("/", function (req, res) { res.render("home", { title: "Shop", items: ["a", "b"] }); });
app.listen(3000);
`,
      "views/layout.hbs": `<!DOCTYPE html><html><head><title>{{title}}</title></head><body>{{> nav}}<main>{{{body}}}</main></body></html>`,
      "views/partials/nav.hbs": `<nav><a href="/">Home</a></nav>`,
      "views/home.hbs": `<h1>{{title}}</h1>{{#each items}}<p>{{this}}</p>{{/each}}`,
    };
    for (const [p, s] of Object.entries(files)) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), s);
    }
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out, verify: true, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    const output = lines.join("\n");
    expect(output).toContain("Pages (1):");
    expect(output).toContain("✔ views/home.hbs → apps/web/src/pages/Home.tsx");
    expect(code, output).toBe(0);
    const page = readFileSync(join(out, "apps/web/src/pages/Home.tsx"), "utf8");
    expect(page).toContain("<main>");
    expect(page).toContain('import Nav from "./partials/Nav"');
  });

  it("a partial whose page fails is still a partial, not a page", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ejs2react-partial-"));
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "shop", main: "app.js" }),
      "app.js": `var express = require("express");
var app = express();
app.set("view engine", "ejs");
app.get("/", function (req, res) { res.render("index", { status: "a" }); });
app.listen(3000);
`,
      // a switch around HTML: refused, so this page doesn't convert
      "views/index.ejs": `<%- include('partials/nav') %><% switch (status) { case 'a': %><p>A</p><% break; default: %><p>?</p><% } %>`,
      "views/partials/nav.ejs": `<nav><a href="/">Home</a></nav>`,
    };
    for (const [p, s] of Object.entries(files)) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), s);
    }
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const lines: string[] = [];
    await runConvert(
      dir,
      { out, verify: true, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    const output = lines.join("\n");
    expect(output, output).toContain("Pages (1):");
    expect(output).not.toContain("views/partials/nav.ejs");
  });

  it('output: "nextjs": a Next.js front end, pages in src/views, Express kept for /api and forms', async () => {
    const dir = copyOf("route-separation");
    writeFileSync(
      join(dir, "ejs2react.config.json"),
      JSON.stringify({ output: "nextjs" }),
    );
    const out = join(mkdtempSync(join(tmpdir(), "ejs2react-out-")), "app");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out, verify: true, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code, lines.join("\n")).toBe(0);
    for (const file of [
      "apps/web/src/proxy.ts",
      "apps/web/src/app/[[...path]]/page.tsx",
      "apps/web/src/app/layout.tsx",
      "apps/web/src/ejs2react/view.tsx",
      "apps/web/src/ejs2react/scripts.ts",
      "apps/web/src/views/users/Index.tsx",
      "apps/web/next.config.mjs",
      "apps/server/ejs2react/server.cjs",
    ])
      expect(existsSync(join(out, file)), file).toBe(true);
    // no Vite, no src/pages (Next.js would take it for its Pages Router)
    expect(existsSync(join(out, "apps/web/index.html"))).toBe(false);
    expect(existsSync(join(out, "apps/web/src/pages"))).toBe(false);
    expect(readFileSync(join(out, "apps/web/src/views.ts"), "utf8")).toContain(
      'from "./views/users/Index"',
    );
    const web = JSON.parse(
      readFileSync(join(out, "apps/web/package.json"), "utf8"),
    ) as {
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
    };
    expect(web.scripts.start).toBe("next start -p 3001");
    expect(web.dependencies).toHaveProperty("next");
    const root = JSON.parse(
      readFileSync(join(out, "package.json"), "utf8"),
    ) as {
      scripts: Record<string, string>;
    };
    expect(root.scripts.start).toContain("concurrently"); // server and Next.js
    expect(
      JSON.parse(readFileSync(join(out, "ejs2react.json"), "utf8")),
    ).toMatchObject({ web: { kind: "next", port: 3001 } });
    expect(
      readFileSync(join(out, "apps/web/src/ejs2react/ask.ts"), "utf8"),
    ).toContain('"http://localhost:3000"');
    expect(readFileSync(join(out, "README.md"), "utf8")).toMatch(
      /run start .*Next\.js on http:\/\/localhost:3001[\s\S]*trust proxy/,
    );
  });

  it('output: "nextjs" with React 18 is refused (Next.js 16 runs on React 19)', async () => {
    const dir = copyOf("route-separation");
    const lines: string[] = [];
    const code = await runConvert(
      dir,
      { out: "x", force: false, output: "nextjs", react: 18 },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code).toBe(2);
    expect(lines[0]).toContain('output: "nextjs" needs react: 19');
  });

  it("refuses to write into a folder that isn't empty", async () => {
    const lines: string[] = [];
    const dir = copyOf("ejs");
    const code = await runConvert(
      dir,
      { out: "views", verify: false, force: false },
      { cwd: dir, print: (l) => lines.push(l) },
    );
    expect(code).toBe(2);
    expect(lines[0]).toContain("isn't empty");
  });
});
