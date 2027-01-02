# Decisions (ADR log)

Short records: context, decision, alternatives, why. Newest at the bottom.

---

## ADR-001: Monorepo with npm workspaces

- **Date:** 2026-11-15
- **Decision:** One repo, npm workspaces: `packages/core`, `packages/cli`, `apps/playground`.
- **Alternatives:** pnpm workspaces; Turborepo/Nx; separate repos.
- **Why:** npm ships with Node, so there's nothing extra to learn or install, and it's enough for 3 packages. pnpm or Turbo can come later if build times hurt. Separate repos would make cross-package changes painful.

## ADR-002: `core` is browser-safe

- **Date:** 2026-11-15
- **Decision:** `packages/core` never imports Node-only modules (`fs`, `path`, `child_process`, `os`, `node:*`). File access is passed in as data or as callbacks (such as an include resolver). Enforced by an ESLint rule.
- **Alternatives:** One Node-only package; conditional exports with browser shims.
- **Why:** The playground has to run the real parser, generator and verifier in the browser. A clean boundary also makes core easier to test (pure functions in, data out).

## ADR-003: Keep the app's own CSS by default

- **Date:** 2026-11-15
- **Decision:** Converted components keep the original class names and stylesheets. No UI library is introduced by default.
- **Alternatives:** Convert to Tailwind / CSS modules / a component library.
- **Why:** Visual verification (screenshots) only works if styling is unchanged. Restyling is a separate project, and it would hide conversion bugs.

## ADR-004: React + Express is the default output

- **Date:** 2026-11-15
- **Decision:** When Express routes are found, the default target is Vite + React Router (web) plus Express as a JSON API (server). Next.js comes later.
- **Alternatives:** Next.js App Router as the default; React only.
- **Why:** "Move code, don't rewrite it": the existing Express middleware, sessions and models keep working nearly untouched. Next.js would force rewriting the backend into route handlers and Server Components, which is far riskier to verify.

## ADR-005: Claude writes all code; the developer learns by explanation + checks

- **Date:** 2026-11-15
- **Decision:** This replaces the original brief's "I write core, you teach" rule. Claude writes all code, core included, but always as concept → failing tests → small implementation pieces → line-by-line walkthrough → understanding questions. Small optional exercises now and then.
- **Alternatives:** Developer writes all core code (original brief); a split where the developer writes some core modules.
- **Why:** The developer's choice, made for speed and steady daily progress. The risk is reading without really learning. To counter it: questions before every commit, a running list of TS concepts in `PROGRESS.md`, and small hands-on exercises.

## ADR-006: Generate JSX with a string printer + Prettier, not `ts.factory`

- **Date:** 2026-11-16
- **Decision:** The generator builds TSX source as strings from the IR (a small, tested printer), then formats it with Prettier's standalone build. The TS compiler API is used only to **type-check** the generated code (`ts.createProgram`, cli side).
- **Alternatives:** Build the output AST with `ts.factory` and print it with `ts.createPrinter`.
- **Why:** `ts.factory` code for JSX is very verbose and hard to read, which makes it hard to explain in an interview. A string printer is easy to read and debug, and Prettier fixes the layout. Type-checking the output with the compiler API still demonstrates that skill, and it is the part that adds proof.

## ADR-007: Strip types with `ts.transpileModule`, not esbuild

- **Date:** 2026-11-16
- **Decision:** For JavaScript output (`.jsx`), strip types with `ts.transpileModule` (`jsx: Preserve`, target ESNext).
- **Alternatives:** esbuild (`loader: 'tsx', jsx: 'preserve'`), as in the original brief.
- **Why:** It's browser-safe with no WASM build, so the playground can use it. We already depend on `typescript`, so there's one dependency fewer.

## ADR-008: React 19 only in Phase 1; React 18 support in Phase 3

- **Date:** 2026-11-16
- **Decision:** Phase 1 generates and verifies React 19 output only. The `Record<ReactVersion, Emitter>` type exists from the start, but the React 18 emitter and the `react18` npm-alias renderer come with the `init` wizard in Phase 3.
- **Alternatives:** Support both versions from day one.
- **Why:** Running two React versions side by side through npm aliases makes the verifier much more complex just when it's being built. React 19 is the default anyway.

## ADR-009: Phase 1 + playground is "v1"; app mode (Phase 3) is "v2"

- **Date:** 2026-11-16
- **Decision:** The project counts as shippable (CV-ready) after Phase 2: a single-template converter that verifies its output, with a public playground. Phase 3 is the next major version.
- **Alternatives:** Treat the full app migration as the minimum product.
- **Why:** Phase 3 is about as big as Phases 0–2 combined. At 30–90 minutes a day, a demo-able v1 in about 2–3 months keeps motivation up and gives a working CV item early.

## ADR-010: Publish a minimal working 0.0.1, not an empty package

- **Date:** 2026-11-16
- **Decision:** The first npm publish is a real CLI that prints `--help` and `--version`.
- **Alternatives:** An empty placeholder package.
- **Why:** npm's policy discourages packages that only reserve a name. A minimal working CLI reserves the name properly and also tests the build + `bin` setup end to end.

## ADR-011: Pin TypeScript 6.0.x (not 7)

- **Date:** 2026-11-16
- **Decision:** Use `typescript@6.0.3`, pinned exactly.
- **Alternatives:** TypeScript 7 (the native Go port, `latest` on npm).
- **Why:** TS 7's main export is only a version string; its compiler API lives under `unstable/*` and talks to a native binary, so it can't run in a browser. We need a stable, browser-safe `ts.transpileModule` (ADR-007) and `ts.createProgram` (type-checking output). Revisit when TS 7 ships a stable JS API.

## ADR-012: Typecheck with `tsc -b` (types only); JS is built by tsup; one published package

- **Date:** 2026-11-16
- **Decision:**
  - The root `tsconfig.json` uses project references (`core` ← `cli`). Each package is `composite` with `emitDeclarationOnly`.
  - `tsc -b` type-checks and writes `.d.ts` files. tsup (task 0.5) will write the JS.
  - Both use `moduleResolution: "Bundler"`, so imports need no `.js` extensions.
  - `core` uses `"types": []`, so Node globals and `node:*` imports are type errors.
  - `core` is `private` for now. `cli` (npm name `ejs2react`) will bundle core, so it's a devDependency of cli and only one package is published.
- **Alternatives:** `NodeNext` resolution (needs `.js` extensions in every import); tsc for both types and JS; publishing `@ejs2react/core` separately (needs an npm org).
- **Why:** Bundler resolution matches how the code is actually consumed (tsup, Vite). `"types": []` turns ADR-002 into a compile error, not just a convention; this was verified by adding `node:fs` and `process` to core, which failed with TS2591. One published package keeps `npx ejs2react` simple.
- **Update (ADR-014):** composite/emit settings moved from each package's `tsconfig.json` into its `tsconfig.build.json`.

## ADR-013: Minimum Node version is 22.12 (not 20)

- **Date:** 2026-11-16
- **Decision:** `engines.node: ">=22.12"` for the repo and the published CLI. CI tests Node 22 and 24.
- **Alternatives:** Keep Node 20+ from the original brief; pin an older Vitest that still supports 20.
- **Why:** Node 20 reached end-of-life in April 2026, and Vitest 5 requires `^22.12.0 || ^24 || >=26`. Supporting an EOL runtime would mean old tooling for no real users.
- **Update (0.4):** ESLint 10 needs Node `^22.13`, so the repo root (dev tooling) requires `>=22.13`. The published CLI keeps `>=22.12`, because that is all its runtime needs.

## ADR-014: Tests live next to the code; two tsconfigs per package

- **Date:** 2026-11-16
- **Decision:**
  - Tests are colocated (`foo.ts` + `foo.test.ts`) and run by one root `vitest.config.ts`.
  - Each package has a `tsconfig.json` (src + tests, `noEmit`; VS Code uses it) and a `tsconfig.build.json` (src only, composite, emits `.d.ts`; `tsc -b` uses it).
  - `npm run typecheck` runs both: `tsc -b`, then `tsc -p` on each package.
  - In tests, `@ejs2react/core` is aliased to `packages/core/src/index.ts`, so `npm test` needs no build step.
- **Alternatives:** A separate `test/` folder per package; one tsconfig that includes tests (test `.d.ts` files would leak into `dist/`); a `tsconfig.test.json` (VS Code would ignore it and check tests with default, non-strict settings).
- **Why:** Tests stay type-checked with the same strict settings, the editor sees them, and `dist/` contains only real source declarations.
- **Note:** In the editor config, Vitest's types pull in Node's types, so the editor may not flag `process` in core source. The build config (`tsc -b`, no tests) still does; this was verified after the split. The ESLint rule in task 0.4 adds a second guard.

## ADR-015: ESLint strict type-checked + Prettier defaults; lint guards the core boundary

- **Date:** 2026-11-16
- **Decision:**
  - ESLint 10 flat config (`eslint.config.js`) with `typescript-eslint` `strictTypeChecked`, using `projectService` to find each file's tsconfig.
  - Extra rules: `switch-exhaustiveness-check` (for the IR), and `restrict-template-expressions` allowing numbers.
  - In `packages/core` (not tests), `no-restricted-imports` blocks every entry of Node's `builtinModules` plus the `node:*` pattern, and `no-restricted-globals` blocks `process`, `Buffer`, `require`, `__dirname`, `__filename` and `global`.
  - Prettier with default settings; `eslint-config-prettier` turns off conflicting style rules.
  - `npm run check` runs format, lint, typecheck and tests.
- **Alternatives:** `recommendedTypeChecked` (less strict); a hand-written list of Node modules; Biome instead of ESLint + Prettier.
- **Why:** The project's goal is learning strict TypeScript, so strict lint rules act as a second reviewer. Building the blocklist from `builtinModules` means it can't go stale. ESLint + Prettier is what most teams and job descriptions expect. Verified: a probe file in core importing `fs` and `node:path` and using `process` produced 3 boundary errors.

## ADR-016: Build with tsup 8; CLI split into version / program / bin

- **Date:** 2026-11-16
- **Decision:**
  - `tsup@^8.5` builds the ESM JS. Core uses `platform: "neutral"`; cli uses `platform: "node"` and bundles core (`noExternal`). `dependencies` such as commander stay external.
  - `npm run build` runs core's tsup, then cli's tsup, then `tsc -b` for the `.d.ts` files.
  - `tsBuildInfoFile` lives inside `dist/` with a normal (non-dot) name, so tsup's clean resets it.
  - The CLI is split into `version.ts` (a `declare`d build-time constant injected by tsup/vitest `define` from `package.json`), `program.ts` (`createProgram()`, testable in-process with `exitOverride` + `configureOutput`) and `cli.ts` (a 1-line `bin` with the shebang).
  - `tsup.config.ts` files are included in each package's editor tsconfig, so they are linted and type-checked properly.
- **Alternatives:** tsup 9 / tsdown (both need Node >= 22.18, but dev Node is 22.14); plain esbuild scripts; reading `package.json` at runtime with `createRequire` (returns `any`); letting tsup generate `.d.ts`.
- **Why:** tsup 8.5 is maintained (updated Oct 2026) and runs on the current dev Node. Upgrade to tsup 9 once dev Node is >= 22.18 (recommended: Node 24 LTS). A build-time constant keeps the version typed and means no file reads at startup.
- **Bugs found while setting this up:** (1) `tsc` kept its build info next to the tsconfig, so after tsup cleaned `dist/`, `tsc -b` said "up to date" and skipped writing `.d.ts` files. (2) After moving it into `dist/` as `.tsbuildinfo`, tsup's clean skipped it because it is a dotfile. Both were verified fixed by building twice in a row.

## ADR-017: IR locations, attribute values, and a throwing `assertNever`

- **Date:** 2026-11-16
- **Decision:** (1) `Loc = { line, column, start, end }`: 1-based line/column for humans, 0-based offsets (end exclusive) for slicing the source. (2) `Attr.value` is `AttrPart[] | null`: `null` is a boolean attribute (`<input disabled>`), and a list of `text`/`expr` parts covers `class="btn <%= size %>"` (task 1.13). (3) `assertNever` throws.
- **Alternatives:** (1) `{ start: Position; end: Position }` like acorn/Babel (more nesting for no current need); line only (can't slice source for error frames). (2) A separate `static`/`dynamic` attr union (two shapes where one list covers both); `value: string` with raw EJS inside (pushes parsing into the generator). (3) Return an `Issue` from `assertNever`.
- **Why:** Flat `Loc` is easy to build and read. One attr shape keeps the generator simple. `assertNever` can only fire on a programmer bug or corrupt data, never on user input, so it is not a user-facing error. Throwing is the honest signal, and it is the only exception to "errors are values" in core.

## ADR-018: Build v1 first, explain afterwards

- **Date:** 2026-11-27
- **Decision:** Replaces the per-piece teaching loop of ADR-005. Claude builds the rest of v1 (Phase 1 + 2) in large batches: tests first, one commit per task, `npm run check` green before each commit, but no stopping for understanding checks. A module-by-module walkthrough with questions follows once the build is done.
- **Alternatives:** Keep the ADR-005 loop (one task per session); big batches with one question per batch.
- **Why:** The developer's choice: they want a working tool sooner. The risk is code they can't explain in an interview. To counter it: tests and doc comments in every module, the TS concepts log kept up to date, and a planned walkthrough phase (logged as open work in `PROGRESS.md`).
- **Not included:** outward-facing steps (npm publish 0.7, Vercel deploy 2.4) still wait for the developer.

## ADR-019: Recover block structure with marker chunks + acorn

- **Date:** 2026-11-27
- **Decision:** Replace each text/output token with `__chunk(i);`, join it with the scriptlet code into one JS program, parse that with acorn, and walk the AST. A statement with no marker inside stays a `code` node. Supported blocks with HTML inside: `if`/`else if`/`else`, `for…of`, `for…in` (→ `Object.keys`), `.forEach`/`.map` with a function body, and counted `for (let i = 0; i < xs.length; i++)`. Anything else wrapping HTML (`while`, `switch`, template functions) is an `UNSUPPORTED_BLOCK` error.
- **Alternatives:** A hand-written brace matcher over the scriptlets.
- **Why:** Braces inside strings, regexes, template literals and comments break a brace matcher; acorn already handles all of them. The real JS parser also gives proper syntax errors, which we map back to the template line through a segment table.
- **Also:** typescript-eslint's `switch-exhaustiveness-check` now has `considerDefaultExhaustiveForUnions: true`, so switches over acorn's big unions can use `default:`. IR switches stay exhaustive through `assertNever`, which `tsc` checks.

## ADR-020: How the generator maps EJS semantics to JSX

- **Date:** 2026-11-27
- **Decision:**
  - **Whitespace:** runs collapse to one space. Whitespace containing a line break is dropped at the start/end of a child list and next to "layout" neighbors (block elements, if/loop blocks, includes, code), the same way JSX drops it. The verifier's normalizer drops whitespace next to block elements and at element edges on _both_ sides, so only real visual differences remain.
  - **`if`** → `test ? a : b` (never `&&`, which prints `0` for a falsy number). **Loops** → `.map((item, index) => …)` with `key={index}` on the single root element, or on a `<Fragment>`.
  - **Raw `<%- x %>`:** a lone child becomes the parent's `dangerouslySetInnerHTML`; otherwise it goes in `<span data-ejs2react-raw>`, which the verifier unwraps. Always flagged with `RAW_HTML`.
  - **Includes** → `<Partial {...props} extra={…} />`, because EJS gives a partial the parent's data plus the args.
  - **Plain scriptlets** are hoisted into the nearest function (the component body or the `.map` callback). Inside an `if` branch they go into an IIFE, so they still only run when the branch does.
  - **Inline `on*="…"` handlers** are dropped with `INLINE_EVENT_HANDLER` (React SSR never renders them, and a string isn't a handler).
  - **Form fields** use `defaultValue`/`defaultChecked`; numeric props (`tabIndex`, `colSpan`…) get numbers.
- **Alternatives:** keep every whitespace node as `{" "}` (faithful but unreadable); `&&` for ifs; a wrapper `<div>` for raw HTML (changes the DOM).
- **Why:** readable output that still renders the same, with the verifier as the safety net. Every choice that can change output is either verified or flagged.
- **Known limits:** (booleans, lists and spaces: see ADR-071 and ADR-072.) `<%= x %>` with booleans or arrays prints differently in React (EJS prints `true`, `a,b`). Hoisted code that mutates variables used _earlier_ in the template could change order. "Block" means the browser's default: when CSS makes a block element inline (`form { display: inline }`), the space next to it shows in the old page but is dropped here, and the DOM proof can't see it (found 2026-12-25 in the marketplace's logged-in header; `--check`'s pixel comparison catches it on pages it can visit).

## ADR-021: Splice layout partials into the page

- **Date:** 2026-11-27
- **Decision:** A partial that opens `<html>`/`<body>` without closing them, or that is unbalanced on its own (a footer with `</body></html>`), is a _layout partial_. A pre-pass over the include graph finds them, and the page is parsed with their tokens spliced in, so the page itself becomes one balanced component. Object-literal include args become uniquely named locals (`const headTitle = …`), and the partial's code is renamed to match (acorn tokenizer, so scriptlet fragments work). Includes _inside_ a spliced partial are rebased to the page's folder. Balanced partials stay separate components. If splicing doesn't balance the page, the partial's own error is reported.
- **Alternatives:** Reject the pattern (`UNBALANCED_HTML`); generate a React layout component with `children` (needs the page split at the include points, which only works for strictly nested layouts).
- **Why:** header/footer partials are the most common EJS layout in real apps: 11 of the 15 Express example pages use it. Splicing is exact (the EJS output is literally the concatenation), so the verifier can still prove the result. A `Layout` component is nicer and can come later, with the verifier checking it the same way.
- **Limit:** non-literal include args (`include('head', data)`) on a layout partial can't be renamed safely, so they're an error.

## ADR-022: The normalizer orders `<head>` children

- **Date:** 2026-11-27
- **Decision:** Inside `<head>`, the normalizer stable-sorts children by kind: meta, title, base, link, style, script, other.
- **Why:** React 19 manages `<head>` and emits `<title>` before stylesheet `<link>`s whatever the JSX order. Head order doesn't change the rendered page, except stylesheet/script order among themselves, which a stable sort keeps. Found by the Express `mvc` fixture.

## ADR-023: Conditional attributes (`Attr.when`)

- **Date:** 2026-11-28
- **Decision:** `Attr` gets an optional `when` (a JS condition). The HTML builder creates it from two EJS forms between attributes: `<%= c ? 'selected' : '' %>` (both branches string literals holding fixed attributes) and `<% if (c) { %>checked<% } else if … %>` (text-only branches; each branch gets its full condition, `!(a) && (b)`). An if inside an attribute _value_ becomes a ternary expression part. The generator prints `selected={cond}` for boolean attributes (`Boolean(cond)` unless the condition is already a comparison or `!x`) and `target={cond ? "_blank" : undefined}` for the rest.
- **Alternatives:** a spread (`{...(c ? { selected: true } : {})}`): works for anything but is hard to read; keep rejecting it (it's in almost every real form).
- **Why:** readable JSX, and the verifier checks each branch through the generated test data. Anything else EJS writes inside a tag (output tags inside the branch, loops, `<%= attrs %>`) is still `UNSUPPORTED_EJS_POSITION`, never a guess.

## ADR-024: A `date` inferred type

- **Date:** 2026-11-28
- **Decision:** A value used with `Date` methods (`getFullYear`, `toLocaleDateString`…) or passed to `new Date(x)` is inferred as `Date`; test data makes real `Date` objects (fixed UTC times). If the same value is also printed or used as text, it's a `string` (an ISO string `new Date()` can parse).
- **Why:** dates are in nearly every real page. Before this, the test data was text, `new Date("Tom & …").toISOString()` threw, and every dataset was skipped, so the page could never be verified.

## ADR-025: App mode keeps the server code and adds one middleware

- **Date:** 2026-11-28
- **Decision:** `convert` copies the Express app unchanged into `apps/server` and adds one line after `const app = express()`: `require("./ejs2react/server.cjs")(app)`. That middleware, for `/api/<path>`, strips `/api` and runs the app's own routes, with `res.render(view, data)` answering `{ view, data }` and `res.redirect(url)` answering `{ redirect }`. Views are resolved with Express's own `View` class; data is merged like Express does (`app.locals` < `res.locals` < data) and then **picked by the template's inferred props**, so the API sends only what the page used to read (no password hashes, no settings). For other GET requests it serves the React build. The React app has one catch-all route: it fetches `/api` + the URL and renders the component registered for that template (`src/views.ts`); it handles same-origin links and forms itself (form posts go to `/api`, query strings kept, so `?_method=put` still works).
- **Alternatives:** rewrite every handler's `res.render` to `res.json` in the source (fragile: callbacks, `res.format`, error handlers, middleware chains); re-create Express's routing in React Router (duplicates every path, breaks Express 5 path syntax and runtime routes).
- **Why:** "move code, don't rewrite it" literally: every route, middleware, session and error handler keeps running, because it's still the app's code. The route scanner is still used, for the report and to know which templates are pages, but correctness doesn't depend on it.
- **Limits:** helpers in `app.locals` (functions) can't travel as JSON; they're listed in the report. Inline `<script>`s don't run in React (`LEGACY_SCRIPT`). `res.send(html)` routes are shown as raw HTML.

## ADR-026: Versions of the generated app; a small zip writer

- **Date:** 2026-11-28
- **Decision:** The generated app uses React 19.3, react-router 8.5, Vite 8.4 and TypeScript ~6.0.3 (the version ejs2react itself is tested with; TypeScript 7 is out but unverified here). Root `engines`: Node 22.22+ (react-router 8 requires it). Server packages the code uses but its `package.json` doesn't list are added as `latest` and flagged in the report. Zips come from a ~70-line writer on Node's built-in `zlib` (`deflateRawSync`, `crc32`), not archiver.
- **Why:** these versions were installed, type-checked (`strict`, `noUncheckedIndexedAccess`) and built in a converted app. The zip writer has no dependency, is deterministic (fixed timestamps), and is tested by reading the zip back and by extracting it with the system `tar`.

## ADR-027: The browser check runs the converted server twice

- **Date:** 2026-11-28
- **Decision:** `ejs2react check` starts the converted `apps/server` twice: once with `EJS2REACT_MODE=original` (the ejs2react middleware returns without registering anything, so the app renders its EJS views as before) and once normally (the React build). A `--require` preload moves the app's first `listen()` to a free port. playwright-core drives an installed Chrome or Edge (then Playwright's own Chromium, if installed). Both sides visit the same paths in the same order with one browser context each; links found on the old pages are followed (same origin, not files, max 30). Compared: content (`<body>` vs `#root`, through the verify normalizer, without `title/meta/link/style/base/script/noscript`), `document.title`, applied stylesheets, the URL after redirects, and a full-page screenshot (0 pixels tolerance; each pixel needs a clear color change; text nodes are merged first).
- **Alternatives:** run the user's original project (needs its own `npm install`, and the Express examples `require('../..')`); compare against server-rendered HTML only (that's `verify`, and it missed the submit-button bug); pixel tolerance in percent (0.1% hid a changed button label).
- **Why:** the only difference between the two runs is the one inserted line (and the express specifier), so it compares the old and new _pages_, with the same data, sessions and database. Installed browsers mean no 150 MB download.
- **Limits:** only GET pages; forms aren't submitted. A page whose GET has side effects runs once per side. Screenshot equality assumes the same fonts and no animations.

## ADR-028: app.locals helpers are copied to the browser when they're pure

- **Date:** 2026-11-28
- **Decision:** The scanner finds `app.locals.name = function…`, an arrow, or a function declared at the top of the same file. A small free-variable analysis (acorn) lists the names the function uses but doesn't declare; if all are browser globals (`Date`, `Math`, `Intl`, `JSON`…), the function's source is copied unchanged into `apps/web/src/helpers.ts` (`// @ts-nocheck`: untyped server JS), and the runtime passes the helpers to every page under the route's data. Otherwise the report names what it needs (`moment`, `config`…).
- **Alternatives:** bundle the server module for the browser (pulls in server code, secrets, Node APIs); rewrite pages to import helpers (changes the verified code); leave every helper to the user (each page crashed).
- **Why:** most view helpers are small pure formatters; copying them keeps the page code exactly as verified. The analysis is conservative: a name declared anywhere inside counts as bound, which can only miss a free name in shadowing code, never invent one.

## ADR-029: Config file loading, and JavaScript output

- **Date:** 2026-11-28
- **Decision:** `ejs2react.config.{ts,mts,js,mjs,cjs,json}` is transpiled with the TypeScript compiler ejs2react already ships, then run with `new Function` and a `require` that answers `"ejs2react"` with the real `defineConfig`. zod validates it (`.strict()`: typos are errors). Layering: zod defaults < file < flags the person typed (commander's `getOptionValueSource() === "cli"`, so a flag's default never overrides the file). `init` shows planned answers (Next.js, React only, React 18) as disabled options. `language: "javascript"` strips the types from the verified TSX with `ts.transpileModule` (JSX preserved) and Prettier; the app gets `vite.config.js`, no tsconfig and no typecheck step.
- **Alternatives:** `import()` the config (a `.ts` file needs a loader, and `import "ejs2react"` fails under `npx` when it isn't installed in the project); jiti/esbuild (another dependency); generate JSX separately in core (two code paths to verify).
- **Why:** works with `npx`, no new dependency, and the JavaScript output is the same code that was verified, minus types.

## ADR-030: React 18 through a workspace package, same component code

- **Date:** 2026-11-28
- **Decision:** `packages/react18` (private) depends on react@18.3.1 and react-dom@18.3.1; npm installs them in _its_ node_modules because the workspace root has React 19, so react-dom 18 finds React 18. It exports a `ReactRuntime` (React, jsx-runtime, createElement, renderToStaticMarkup); core's `renderReact`/`verify`/`convertTemplate` take one (React 19 by default), and core itself stays React 19-only (the playground bundle doesn't grow). The CLI passes React 18 when `react: 18`; tsup bundles the wrapper _with_ its React 18 (React is in `noExternal`; a plugin bundles React imports from inside the wrapper and keeps all others external), plus a `createRequire` banner for its CommonJS `require`s. The React 18 emitter writes the same code as React 19's: the components use nothing 19-only. React 18 apps get react-router 7 (8 needs React 19.2.7+); the runtime copies a page's `<title>` to `document.title`.
- **Alternatives:** npm aliases `react-18`/`react-dom-18` (ADR-008's plan: react-dom-18's peer `react` resolves to the root's React 19, so it breaks); a second emitter with `useEffect` titles in every page (changes the verified code for a runtime concern).
- **Why:** the proof uses the React version the app will run, with one code path for the components.
- **Cost:** the CLI bundle grows by ~700 KB (React 18's development and production builds).

## ADR-031: Inline event handlers are put back with a ref

- **Date:** 2026-11-28
- **Decision:** `onclick="…"` and the other `on*` attributes become one `ref={inlineHandlers({ onclick: "…" })}` per element. The small helper sets them as real attributes when the element mounts (and removes a conditional one that's gone), so the browser compiles and runs them exactly like the old page: `this` is the element, `this.form.submit()` works, `event` is there. Values with `<%= %>` become template literals. `INLINE_EVENT_HANDLER` stays as a warning that suggests a React prop.
- **Alternatives:** drop them with a warning (before: a real app lost ticking and editing todos); rewrite them as React props (`onChange={() => …}`): React's `onChange` fires on every keystroke, not on change; `this` would have to be rewritten; code in a string would need `new Function`.
- **Why:** the same behavior with no rewriting, and nothing changes for `verify` (server rendering doesn't run refs).
- **Cost:** string code in attributes, like before: a strict Content-Security-Policy without `'unsafe-inline'` blocks it in the new app as it did in the old one.

## ADR-032: The browser check skips what changes by itself, and visits pages in-app too

- **Date:** 2026-11-28
- **Decision:** each old page is loaded twice. An attribute or text that differs between the two loads (a CSRF token, a nonce, the time) isn't compared, and the screenshot may differ by as many pixels as the old page differs from itself. `autofocus` isn't compared; the element that has focus is (React calls `.focus()` and never writes the attribute). In a separate tab, the new app goes from page to page through its own link handling (a link outside `#root` is clicked), and each page reached that way must match its page load.
- **Alternatives:** a list of known token names (`_csrf`, `authenticity_token`…), which always misses one; a mode that renders the new app with the old app's session (the apps must not share state); only full page loads (missed a real bug: inputs re-used across pages).
- **Why:** nothing to configure, and it works for any value the app makes per request.
- **Cost:** one more load per old page, and one more per new page (the in-app tab).

## ADR-033: AI fixer, handoff mode first: `file --handoff` writes the task, `verify` proves the answer

- **Date:** 2026-11-28
- **Decision:** when `file` can't convert a template, or its component doesn't verify, `--handoff` writes `ejs2react-fixes.md` in the working folder. The file is a self-contained task for the person's own AI tool: the template and its partials (found by reading only the include calls, so a template that doesn't convert still works), the issue, the rules the check applies, and, when ejs2react did convert it, its code plus each failing dataset and its differences. The new `ejs2react verify <template> <component>` renders the EJS and that component with the same data (`verifyComponent` in core), type-checks it (strict), and exits 0 only when both pass. The component may import modules next to it. Test data comes from `--data`, or is generated when ejs2react can convert the template; otherwise `NEEDS_DATA`, and the task asks the AI tool to write the data too. Without `--handoff`, a failing `file` only prints a tip.
- **Also:** the normalizer drops an empty `<tbody>` without attributes inside a `<table>` (on both sides). Found by playing the AI tool: the browser only adds a `<tbody>` for rows, so an EJS loop over an empty list leaves none, while the natural React code writes one (React warns about a `<tr>` directly in a `<table>`). It shows nothing.
- **Alternatives:** call an AI API first (ollama / openai-compatible): needs keys, network, retries and a choice of what to send, and every result still needs the same check, so the check comes first; the person pastes code into the playground (no partials, no type check, no exit code for a script or an AI agent to read).
- **Why:** it delivers "AI rewrites it, the tool proves it" with any AI tool, sends nothing anywhere, and `verify` is the piece a later built-in fixer reuses for its retries (PLAN: at most 3).
- **Limit:** when the AI tool also writes the test data, the proof only covers what that data runs. The README says so; the person should read the data.

## ADR-034: Handoff in app mode: `convert --handoff` writes a task per page, `verify --app` proves and adds it

- **Date:** 2026-11-28
- **Decision:** `convert --handoff` writes one task per page that didn't convert or doesn't verify, in `ejs2react-fixes/<Page>.md` inside the converted app, plus `ejs2react-fixes.md`, a checklist of them. `MIGRATION_REPORT.html` links each page to its task. Paths in a task are relative to the converted app (`apps/server/views/x.ejs` → `apps/web/src/pages/X.tsx`). A page that didn't convert also asks for `ejs2react-fixes/<Page>.data.json`. Each task ends with `ejs2react verify … --app`. `--app` compares the page without `<html>`/`<head>`/`<body>` (the app owns them; `verifyComponent` got a `shell` option for this), reads every module under `apps/web/src/pages`, and, once the page verifies and type-checks, adds it to the app if it isn't there yet: an import and an entry in `views.ts` (or `views.js`), and its props in the server's `views.json`. Those props come from the data that proved it (`shapeOfData` in core), so the server sends exactly the fields that data has.
- **Alternatives:** the AI tool edits `views.ts` and `views.json` itself (it would have to write ejs2react's internal `Shape` JSON by hand, and a mistake there is silent); send all fields for a page added by hand (no list of fields: a user's password hash would go to the browser); a separate `register` command (one more step to forget; adding only after a passing check keeps an unproven page out of the app).
- **Why:** the proof and the wiring are one command, and the field list (the API's privacy rule, ADR-025) still comes from evidence, now the sample data instead of the template.
- **Limits:** a field that is `null` in every dataset has no type, so the server sends it whole; `verify --app` warns and names it. Data from JSON has no dates or helper functions, so a page that uses `app.locals` helpers or dates needs a person. `views.json` is read when the server starts: restart it after adding a page. `ejs2react check` is still the final proof in a browser.

## ADR-035: The built-in AI fixer: one OpenAI-compatible client, the loop in core, `file --ai`

- **Date:** 2026-11-28
- **Decision:** `file --ai ollama|openai --model <name> [--base-url <url>]` asks a model when ejs2react can't convert a template, or its component doesn't verify. The prompt is the handoff task (ADR-033) in chat form: the same template, partials, generated code, failing data and rules, plus "reply with one code block". Each answer goes through `verifyComponent` and, for TypeScript, the strict type check. The differences go back to the model, at most 3 tries. Only a proven answer is written. If the model gives up or can't be reached, the task is written to `ejs2react-fixes.md` for a person. The loop (`fixWithAi`) is in core, behind an `AiProvider` interface, so it stays browser-safe and is tested with a fake. The HTTP client is in the CLI: one client for ollama (`http://localhost:11434/v1`) and any OpenAI-compatible API (OpenAI, Groq, OpenRouter…), `POST <base>/chat/completions` with `temperature: 0`. On 429/503 it waits as `Retry-After` says, or backs off 1 s, 2 s, 4 s…, for at most 4 retries.
- **Also:** when the model writes the test data too (the template didn't convert, no `--data`), the data must render in the old template (EJS mustn't throw) and have 2 or more datasets, or the model is told to fix it. The CLI then says that the data is the AI's and should be read.
- **Settings:** flags and `EJS2REACT_AI_MODEL` / `EJS2REACT_AI_BASE_URL`. The key is only in `EJS2REACT_AI_KEY` (never a flag, so it isn't in shell history), and never printed. Not in `ejs2react.config.ts` yet: that's `init` question 8, which v1 doesn't ask.
- **Alternatives:** separate ollama and OpenAI clients (ollama serves the same API at `/v1`); the official `openai` package (a big dependency for one POST); the loop in the CLI (the playground couldn't reuse it); hard-coded free-tier limits (they change: follow the server's `Retry-After`).
- **Why:** "AI rewrites it, the tool proves it" without leaving the terminal, and the model never decides whether it's right: `verifyComponent` does.
- **Limits:** one file per answer (partials become functions in it). What's sent: the template, its partials, ejs2react's code, and the test data, which can be your `--data`, so only use a model you trust with those. Not tried against a real model in this session (no ollama or key on this machine): tested with a fake provider and a local fake server that speaks the API. `convert --ai` isn't built yet.

## ADR-036: `convert --ai`: AI-written pages are a third kind of page

- **Date:** 2026-11-28
- **Decision:** `convert --ai` runs the built-in fixer (ADR-035) on every page that didn't convert or doesn't verify, before the app is generated. The task is the page's handoff task (ADR-034) in chat form. A proven answer becomes a new `PageResult`, `status: "ai"`, holding the code, the proof, the data and the props. A page ejs2react converted keeps ejs2react's props. For a page it couldn't convert, the props are read off the AI's data (`shapeOfData`), so the server sends only those fields. From there it's a page like the others: `generate` writes it to `apps/web/src/pages/` and lists it in `views.ts` and `views.json`, and the report shows it as verified, says the AI wrote it, and shows the AI's data. Pages the model couldn't fix get a handoff task, with or without `--handoff`. Answers are type-checked in a temporary folder.
- **Alternatives:** generate the app first, then patch `views.ts`/`views.json` like `verify --app` (two ways to put a page in the app, and the report would need a second pass); mark the fixed page as "converted" (the report would hide who wrote it); fix pages in parallel (rate limits; one at a time is easy to follow).
- **Why:** one place decides what a page in the app is, so the report, the summary and `check` see AI pages without special cases, and `never` checks find every place that must handle the new status.
- **Limit:** an AI page is one file: a page ejs2react converted loses its partial components (they stay only if another page uses them).

## ADR-037: A page without a `<title>` has no title; `check` explains quirks mode

- **Date:** 2026-11-28
- **Decision:** the generated `apps/web/index.html` has no `<title>`. With React 19, a page's `<title>` is put into `<head>` and removed when the page changes, so a page without one leaves the document title empty, as the old page did. With React 18, the runtime copies the page's `<title>` into `document.title`, or clears it, after each render. It doesn't do this on React 19, because setting `document.title` would overwrite React's `<title>`. `check` now also reads each page's rendering mode. When the old page was drawn in quirks mode (no `<!DOCTYPE html>`) and the screenshots differ, it says so, and that adding the doctype to the template makes them match. The page still counts as different, because it looks different.
- **Alternatives:** keep the app name as the default title (a difference on every page without a `<title>`, and a stale title after in-app navigation on React 18); render the React app in quirks mode (a single-page app can't switch modes per page, and Vite's page needs a doctype); ignore pixel differences on quirks pages (hides a real difference).
- **Why:** found while browser-checking `convert --ai` on the shop app. `/done` (a bare `<p>`) differed in its title and, after that fix, by 254 pixels: the text sat 8px lower. Both are now explained or fixed.
- **Checked:** shop (React 19 and 18), route-separation (19 and 18, 7 pages each), blog (19 and 18, 10 each), todos (19, 5): all the same in Chrome, and `/done` the same once its template has a doctype.

## ADR-038: Setup question 8 (the AI fixer) is in `init` and `ejs2react.config.ts`

- **Date:** 2026-11-28
- **Decision:** the config has `ai: "off" | "handoff" | "ollama" | "openai"` (default `"off"`), `aiModel` and `aiBaseUrl`. `init` asks question 8 after 1–3. For a model it also asks the model name and, for an OpenAI-compatible API, the base URL, then says the key goes in `EJS2REACT_AI_KEY`. `--ai` accepts the same four values and, like every flag, wins over the file (`--ai off` turns a configured fixer off). `--model` and `--base-url` win over `aiModel` and `aiBaseUrl`. `file` and `convert` resolve the model client after loading the config. A model setting without a model is a usage error (exit 2) before any work.
- **The key is never in the file:** there's no key setting, and the strict schema refuses unknown keys, so `aiKey: "…"` is an error, not a silently committed secret.
- **Alternatives:** a nested `ai: { provider, model, baseUrl }` (flags are layered one key deep, so a nested object would be replaced whole by one flag); keeping the AI settings flag-only (they'd have to be typed on every run).
- **Why now:** CLAUDE.md held the later questions back until their features existed. The AI fixer exists (ADR-035, ADR-036), and question 8 configures only that. Questions 4–7 and 9 still wait for theirs.

## ADR-039: Page by page: a page that isn't converted stays an EJS page in the new app

- **Date:** 2026-11-28
- **Decision:** in a built app, a page load runs the original route on the server, instead of sending `index.html` for every URL. `res.render` decides per view:
  - **Converted view:** sends the React app with the page's answer inside it (`<script id="ejs2react-page" type="application/json">`, with `<` escaped). The runtime uses it once for the first render, so the route doesn't run a second time for `/api`.
  - **View that isn't converted:** renders with EJS exactly as before.
  - **Anything else** (redirects, `res.send`, Express's own 404) goes out as before, with its real status.
  - **Under `/api`:** a view that isn't converted answers `{ legacy, html }`. For a link, the runtime loads the page for real (`location.replace`), so its own scripts run. A guard (sessionStorage, 10 s) shows the HTML in the app instead if that would loop, as on Vite's dev server. A form's answer is shown in the app from that HTML, so the POST isn't sent twice.
  - **`check`:** a page without `#root` in the new app is compared whole and marked "(still EJS)".
- **Alternatives:** keep `index.html` for every URL (a page that isn't converted showed an error, so the app wasn't usable until every page was converted); decide by URL ahead of time (which view a URL renders is only known by running the route); run the route for the page load and again for `/api` (side effects twice; the inline data avoids that).
- **Why:** the plan's page-by-page mode, and it makes the converted app usable from day one. It also fixed something along the way: status codes and non-template answers (a 404 page, `res.send`) now come from the route on a page load, not from a 200 `index.html`.
- **Cost:** a link to a page that's still EJS runs its GET route twice: once under `/api` to learn the view, then for the real page load. GET routes are expected to be safe to repeat. The browser only goes back and forth between the two kinds of pages with full page loads.
- **Checked:** the shop app with a page that isn't converted (`/orders`) and links between all pages: `check` showed `/orders (still EJS)` the same as the old app. A Chrome script clicked React `/` → EJS `/orders` (a real page load) → React `/` (inline data used) → Back to `/orders`, and every step showed the right page. Regression: route-separation 19/18, blog 19, todos 18, auth, error-pages: 37 pages, all the same.

## ADR-040: Handlebars is a second front end to the same IR; the real engine renders the old side

- **Date:** 2026-11-28
- **Decision:** `.hbs` and `.handlebars` templates go through a Handlebars front end (`parsers/hbs/parse.ts`). It builds the same token list and control-flow skeleton (`Flow`) as the EJS tokenizer and block finder, and hands them to the shared HTML tree builder. Handlebars' blocks are explicit, so it doesn't need EJS's acorn step. Inference, generation, test data and verification are unchanged. The old side of the proof is rendered by the real Handlebars engine (`render-hbs.ts`, a fresh instance per render).
  - **Translation:** each mustache becomes the JavaScript the component needs. `{{#each users}}` makes the item the context, so `{{name}}` inside it is `user.name`. Also translated: `../` and `@root`, `@index`/`@first`/`@last`, block params, `{{#with}}`, `{{else if}}` chains, `{{^x}}`, `{{{raw}}}`, `~` and the standalone-line rule, helper calls (a prop, like EJS's app.locals helpers), subexpressions, and `lookup`.
  - **Empty lists:** in Handlebars an empty list is false. That rule is used only for values the template loops over, so `{{#if user}}` doesn't read `user.length`.
  - **Partials:** `{{> name}}` resolves next to the template or in a `partials/` folder, nearest first, and becomes a component. Inside `{{#each}}` it gets the item (`{...product}`). Inference gives that item the fields the partial reads, and a spread's keys aren't added to the page's props (this also applies to EJS includes with a spread).
  - **Helpers in the proof:** both sides call them with the mustache's arguments, plus `{ hash }` only when there are `key=value` pairs.
- **Not converted, reported:** other block helpers, `@key` (each over an object), partial blocks and inline partials, dynamic partial names, and a partial inside `<title>` or another text-only element (this also applies to EJS includes there).
- **Alternatives:** compile Handlebars to EJS and reuse everything (two translations to trust instead of one); use Handlebars' own AST (`Handlebars.parse`), which doesn't apply the whitespace rules to locations the HTML builder needs, and is a second dependency on internals. The front end is about 1,000 lines, so writing our own was the smaller risk.
- **Checked:** 9 tests on templates we wrote, verified against the real engine on full, empty and single datasets. The `express-handlebars` examples (BSD-3-Clause): 4 pages convert, type-check and verify, and 2 fail with the expected, located issues.
- **Not done:** app mode for Handlebars apps. Both `hbs` and `express-handlebars` wrap every page in a layout (`{{{body}}}`) by default, and `convert` doesn't model layouts yet.

## ADR-041: A library registry; libraries that work document-wide load once in index.html; questions 4–6

- **Date:** 2026-11-28
- **Decision:** `cli/src/app/libraries.ts` is a typed table (`as const satisfies Record<string, Library>`) of front-end libraries. It covers jQuery, Popper, Bootstrap JS and CSS, Font Awesome, Moment, Lodash/Underscore, Alpine, htmx, Chart.js, Select2 and DataTables. Each entry has a URL pattern, its npm names, a kind and a React alternative. `convert` detects them from the templates' `<script src>`/`<link href>` tags and from `package.json`.
  - **`global`** (works on any DOM, whenever it appears: event delegation, a MutationObserver): its scripts go into `apps/web/index.html` once, in the table's order (jQuery and Popper before what needs them).
  - **`per-page`** (a page starts it on its own elements) is listed for a person.
  - **`style`:** the `<link>` already works.
  - The report has a "Front-end libraries" section.
  - Setup questions 4 (CSS), 5 (Bootstrap JS, asked when found) and 6 (jQuery and plugins, asked when found) are in `init` and the config. Only "keep" is built. "modernize", "react-bootstrap" and "replace" are shown as planned and refused in the config with a clear message, like `output: "nextjs"` was.
- **Why:** React doesn't run a `<script src>` it renders, so a converted page's jQuery or Bootstrap JS never loaded, and its dropdowns stopped opening. The page still looked the same, so `check` couldn't tell.
- **Alternatives:** move every `<script src>` to index.html, including the app's own (its code usually expects the page's elements at load time, which React renders later, so it would run and quietly do nothing); rewrite to react-bootstrap or React plugins (each library is its own project; these are the planned answers); detect libraries by global names at run time (needs the old app running).
- **Checked:** our own Bootstrap 5 + jQuery app (CDN): `convert --check` showed the page the same, `index.html` got both scripts in order, and a Chrome script clicked the dropdown in the React app: `jQuery` and `bootstrap` were loaded, and the menu opened.
- **Limit:** relative script URLs (`js/x.js`, no leading `/`) are kept as written, and from index.html they resolve against the page's URL.

## ADR-042: Setup question 7: raw HTML is trusted, sanitized with DOMPurify, or left as a TODO

- **Date:** 2026-11-28
- **Decision:** a `rawHtml` setting (`"trust"` · `"sanitize"` · `"todo"`) decides how raw output (`<%- x %>`, `{{{x}}}`) is printed.
  - **`"sanitize"`:** `dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(String(x ?? "")) }}`, plus `import DOMPurify from "dompurify"`. `String(x ?? "")` keeps EJS's "nothing for null". The app gets `dompurify` as a dependency, and the CLI ships it so `tsc` can type-check the import.
  - **`"todo"`:** as before, with a `// TODO(ejs2react)` line in the tag.
  - **`init`:** asks question 7 only when a template prints raw HTML, and recommends `"sanitize"`.
  - **The default without a config:** stays `"trust"`, so existing runs don't change.
- **The proof:** the verifier gives the component a stand-in `dompurify` that returns its input. Sanitizing only removes dangerous markup, which the test data doesn't contain, and the real DOMPurify needs a DOM, which the server-side render doesn't have. In the browser (`check`) it's the real library.
- **Alternatives:** sanitize on the server (the API would change what the route sends, for every client); `isomorphic-dompurify` in the verifier (pulls jsdom into core, which must stay browser-safe); `"sanitize"` as the default for everyone (it can remove things a page needs, such as an embed or a script the app trusts, so it should be a choice someone makes).
- **Checked:** core tests for all three modes on EJS and on Handlebars `{{{x}}}`, each still verified. `file` with `rawHtml: "sanitize"` passes the strict type check. Express's `auth` example converted with `"sanitize"`: install, typecheck and build passed, and 4/4 pages were the same in Chrome.

## ADR-043: Setup question 9: the converted app uses the project's package manager

- **Date:** 2026-11-28
- **Decision:** `convert` finds the package manager from the project's `packageManager` field or its lockfile (`pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`). The `packageManager` setting (`init` question 9, recommending what it found) overrides it. npm, pnpm and yarn are built; Bun is detected but shown as planned, and npm is used with a note.
  - **The root `package.json` scripts:** npm `-w <dir>`, pnpm `--filter ./<dir>`, yarn `workspace <name>`.
  - **Workspaces:** pnpm gets `pnpm-workspace.yaml` (and no `workspaces` field, which it warns about). Yarn gets `.yarnrc.yml` with `nodeLinker: node-modules`, so Yarn 2+ doesn't use Plug'n'Play, which Vite and Express don't expect.
  - **Both workspaces get a `version`:** Yarn 1 skips a workspace without one.
  - **`ejs2react.json` records the manager,** so `check` installs, type-checks and builds with it.
  - **Instructions:** the README, the report and the `convert` summary use its commands.
- **Alternatives:** always npm (a pnpm project would get a second lockfile and a different install); `npx`-style detection at run time in `check` (the converted app may not have a lockfile yet).
- **Checked:** route-separation with a `pnpm-lock.yaml` (pnpm 10.12.1 through corepack) and with a `yarn.lock` (yarn 1.22.22 through corepack). For each, `convert --check` installed, type-checked and built with that manager, and 7/7 pages were the same in Chrome. Yarn 1 enforces `engines` (Node 22.22+), and this machine has Node 22.14, so that one run set `YARN_IGNORE_ENGINES=true` in the shell; the generated app doesn't ignore engines.

## ADR-044: Handlebars layouts are spliced into each page; Handlebars apps convert

- **Date:** 2026-11-28
- **Decision:** `convertTemplate` takes an optional `layout`. The layout is parsed with its partials, and the page's nodes replace the layout's `{{{body}}}`, so each page's component holds its layout, as EJS layout partials are spliced (ADR-021). The layout's own partials stay components, and the layout's data (`title`…) becomes the page's props. The old side renders the way hbs and express-handlebars do: the page, then the layout with the same data plus `body`.
  - **In app mode,** a Handlebars page gets the engines' default layout when it exists: `layout.<ext>` (hbs) or `layouts/main.<ext>` (express-handlebars) at the views root. Those files aren't pages.
  - **In `file` mode,** `--layout <file>` sets it.
  - **`convert` now reads `.hbs`/`.handlebars` files.** Before, it saw no Handlebars templates, and the app still worked only because unconverted pages are served as before (ADR-039).
  - **`check`'s label** for a page the new app doesn't render with React is now "(served as before)": that covers a view that isn't converted, and a response that isn't a page, such as Express's own 404.
- **Alternatives:** a shared `Layout` component taking `children` (nicer code, but the layout reads the page's data, so every page would pass its props through, and the proof would need a second kind of composition); converting the layout as a page (it isn't one).
- **Limits:** a per-render layout (`res.render(view, { layout: "other" })` or `layout: false`) isn't read, and the default layout is assumed. Helpers registered with `hbs.registerHelper` aren't moved to the browser (EJS's `app.locals` helpers are, ADR-028).
- **Checked:** core tests (page + layout verified, the layout's fields as props, no `{{{body}}}` reported). Fixtures: express-handlebars `basic` home inside `layouts/main` verifies; `advanced` with its layout fails on its `<title>` partial, as expected. A Handlebars Express app with the `hbs` package (layout, partial, a loop, two routes): `convert --check` showed both pages verified, built, and the same in Chrome.

## ADR-045: The Next.js target: the same Express app behind a server-rendered Next.js front end

- **Date:** 2026-11-28
- **Decision:** `output: "nextjs"` (setup question 1) writes `apps/web` as a Next.js 16 App Router app instead of Vite. `apps/server` is the same Express app with the same one-line middleware (ADR-025).
  - **`src/proxy.ts`** (Next 16's name for middleware) runs the original route once for every page load through `/api`, with the browser's cookies. A redirect goes back to the browser with the cookies the route set, so sessions and flash messages survive. A page's answer is passed to the page in a request header, up to 64 KB; above that, the page asks itself. Form posts, other non-GET requests and `/api` are proxied to Express as they are.
  - **`src/app/[[...path]]/page.tsx`** is a server component that renders the answer: a converted view through `src/ejs2react/view.tsx`, a client component, because helpers are functions and inline handlers need refs. Next still renders it on the server first. A view that isn't converted shows its HTML (page by page).
  - **Converted pages go in `src/views/`:** Next would take `src/pages/` for its Pages Router.
  - **Global libraries (ADR-041)** load from the root layout.
  - **`check`** runs `next start` next to the new Express server, compares body content, ignores Next's empty `<div hidden>` and `<next-route-announcer>`, and removes server-rendered React's empty text-separator comments before the screenshot.
  - **`init`** offers Next.js. React 18 and JavaScript output are refused for it for now.
- **Alternatives:** Next.js alone, rewriting Express routes as route handlers (the server code would have to be rewritten, and nothing would prove it still behaves the same); the page component fetching the route itself (a server component can't set cookies, so a session created or changed on a GET was lost; that's how `/restricted`'s "Access denied!" disappeared in the first run); a client-only Next app (no server rendering, no reason to pick Next).
- **Checked:** route-separation: 7/7 pages the same in Chrome. Express's `auth` example: 4/4 the same, and a Chrome script ran the whole flow through the Next app: "Access denied!" after a redirect, a wrong password, `tj`/`foobar`, the restricted page, logout, all as the original app is written to show.
- **Limits:** links are full page loads (no client-side navigation between pages); ~~status codes of pages are Next's (200)~~ (the app's own since ADR-081); a page that isn't converted shows its HTML inside the Next app, and its own scripts don't run; React 19 and TypeScript only.

## ADR-046: The AI fixer, tuned on a real model

- **Date:** 2026-11-29
- **Context:** the first runs against a real local model (ollama, `qwen2.5-coder:7b`). Before this, the loop had only met fakes.
- **Decisions:**
  - **Read the model's data as a literal, not only as JSON.** The model wrote `'"'` with single quotes inside its json block. When `JSON.parse` fails, the block is read with acorn as a literal-only JavaScript value (strings in any quotes, numbers, booleans, null, arrays, objects, trailing commas), built from the AST, so nothing runs. Code like `alert(1)` is refused.
  - **Say why data was refused.** Invalid JSON used to be reported as "no json block", and the model sent the same answer three times. Now the feedback gives the parser's error, or "must be an array of objects".
  - **Show both HTML outputs.** Along with the list of differences, the feedback has the template's and the component's HTML for the first failing dataset (3,000 characters each at most). A list like "extra `<p>`, missing `<p>`" says what, not where.
  - **Vary the temperature on retries:** 0, then 0.5, then 0.8. At temperature 0 the model sent the same wrong answer three times. `AiProvider.complete` gets an optional `{ attempt }`.
  - **`EJS2REACT_AI_LOG=<file>`** appends each prompt and reply to a file, so a person can see what the model was asked and answered. The key is never written.
- **Results (`qwen2.5-coder:7b`, local):**
  - a `while` list the rules can't convert, with the model writing the test data: verified on try 1;
  - a boolean that ejs2react's own code printed wrong: fixed with `String(done)` on try 1;
  - an orders table built in a `while`, with a partial and an empty-state message: not fixed. The model put "No orders yet." inside the table in all three tries in one run, and inside a table row in another. Each time the proof caught it, nothing was written, and the task went to `ejs2react-fixes.md` for a person.
- **Why:** the proof makes a wrong answer harmless. These changes make a right answer more likely: clear feedback, retries that can differ, and lenient reading of data.
- **Update, same day, with `qwen2.5-coder:14b` and a stronger proof:**
  - **ejs2react's own edge cases are added to the model's data.** The model's data says which fields the page has, so their types are read from it (`shapeOfData`). The usual full / empty / single datasets (empty lists, missing optionals, `& < > ' "`) are added to the model's. Only the model's own datasets count against it when the old template can't render them. Why: 14b's data for the orders page had no empty list, so "verified" didn't cover the "No orders yet" branch.
  - **`undefined` is read as a literal.** A 7b reply had `[null, undefined, true]`; any other name is still refused.
  - **Results with the stronger proof:**

    | Template                             | 7b                                                          | 14b                                                        |
    | ------------------------------------ | ----------------------------------------------------------- | ---------------------------------------------------------- |
    | `while` list, model writes data      | ✔ on try 3 (its own `true` caught, then a printed `"null"`) | ✔ on try 1                                                 |
    | boolean in ejs2react's code          | ✔ on try 1                                                  | ✔ on try 1                                                 |
    | orders table + partial + empty state | ✘ handed to a person                                        | ✔ on try 3 (its first two datasets were missing variables) |

## ADR-047: Phase 5 inference rules, from a real app (the marketplace)

- **Context:** the marketplace fixture (our own Express shop) compiled with 20 type errors after conversion, though the DOM matched. Each came from a pattern real templates use that inference didn't model.
- **Decision:** a handful of small rules, each with a test, instead of a new type system:
  - **Guards:** `if (x)`, `x && …`, `x ? … : …` and `x !== null` guard x in the branch they lead to. A value read outside any guard (`user.name`, or passed to `encodeURIComponent`) is **required**, even when a partial tests it. Why: EJS throws on `user.name` when user is undefined, so the template already assumes it's there; `user?` made the page's own unguarded reads fail tsc.
  - **`x !== null` → `T | null`**, not optional (`x == null` and `x === undefined` still mean optional). The empty test data sets it to `null`, so the null branch is proven.
  - **Computed keys:** `counts[c.slug]` makes `counts` a `Record<string, T>` (an `index` on the object type). The server runtime sends every key of such a table, because the page may read any of them.
  - **Shared types:** `a === b`, `a ?? b`, `a || b` share their scalar hints (`c.slug === category` makes category a string).
  - **Callbacks:** a function body returns its `return`; `map` returns a list of the callback's results; `reduce`'s second parameter is an element and a number start makes `+` add numbers; `Math.min/max(.apply)` make their list numbers.
  - **Helper arguments** are `string | number` when nothing else says (a weak hint that doesn't turn a date into a string).
  - **Generator:** `${x ?? ""}` in attribute text (EJS prints "" for undefined), `xs.find(…)!.prop` (EJS assumes it's found), `Record<string, string>` for a scriptlet's lookup object, and an inline partial keeps the space after it.
- **Alternatives:** run TypeScript's own inference on the template's JS (its control-flow analysis would give guards for free, but the data has no types to start from); emit `any` where unsure (compiles, but the CLAUDE.md rule against `any` applies to generated code too, and it hides real mistakes).
- **Why:** every rule matches what EJS itself does at runtime, so the types describe the template's real assumptions. The proof still decides correctness; the types only have to be honest enough to compile.

## ADR-048: A plain `switch` around HTML becomes an if / else if chain

- **Context:** JSX has no `switch`. The marketplace's orders page used one, and it was refused (`UNSUPPORTED_BLOCK`).
- **Decision:** `switch (x) { case a: … break; case b: case c: … break; default: … }` becomes `if (x === a) … else if (x === b || x === c) … else …`, only when it's a plain chain: every case ends with `break` (or is the last), no other `break` inside, `default` last and alone, and `x` has no calls (it's evaluated once per case). Anything else stays refused.
- **Alternatives:** an IIFE with the switch inside the JSX (valid, but unreadable generated code); a lookup object of JSX (only works when every case is a single expression).
- **Why:** `===` per case is exactly switch's comparison, the if chain is what a person would write, and the IR already has `if`, so the generator and the proof need no change. Fall-through is rare and easy to get subtly wrong, so it isn't guessed.

## ADR-049: Only proven, type-checked pages go into the React app

- **Context:** TeamHub (our hard test app) converted 2 of 17 pages. One page with a type error stopped `npm run build` for the whole app, and a page that differed from its template was still used. The runtime also sent an object of unknown shape whole: `/api/team` answered with every user's password field.
- **Decision:** a page goes into the React app only when it's proven (compared with data in it, not just the empty dataset), type-checks, and calls no helper that only exists on the server. Any other page stays EJS (ADR-039), the reason is printed, and ejs2react's version of it is written to `ejs2react-drafts/`, outside the app. The server never sends an object whose fields it doesn't know: it serves that page as EJS and warns once.
- **Decision (helpers):** a page needs the fields its helpers read. `isOverdue(task)` reads `task.due`, which the template never mentions, so the server dropped it and "late" vanished without an error. Inference now reads the helper's source with the call's arguments (through other functions of its file, and functions declared in the template). An object given to a function it can't read (an npm package) keeps the page EJS.
- **Alternatives:** put every page in and list the problems in the report (one bad page breaks the build, and a wrong page looks right); send unknown objects whole with a warning (leaks); send every field to be safe with helpers (leaks too).
- **Why:** the tool's promise is that what's in the app is proven. EJS is always a correct fallback.
- **Limit:** the proof uses generated data and stand-in helpers, so it couldn't see the missing `due`. Only the browser check (`--check`), which runs the real app, found it.

## ADR-050: A partial chosen by name becomes an if chain over the folder's partials

- **Context:** `include('widgets/' + widget.type)` picks a partial at run time; a React import can't.
- **Decision:** when the path is a fixed folder plus one expression, the template becomes `type === "chart" ? <Chart/> : type === "stats" ? … : null`, over every template in that folder. Test data uses those names (`oneOf`), so each branch can be compared.
- **Alternatives:** a lookup table of components (needs one props type for all of them); refusing (what it did before).
- **Limit:** a name with no template throws in EJS and shows nothing in React. `verify --app` doesn't collect these partials yet.

## ADR-051: A page sets its own `<html>` and `<body>` attributes

- **Context:** in app mode the document has its own `<body>`, so `<body class="app">` was dropped with a warning. TeamHub's layout is a grid on `body.app`: every page looked broken. The browser check compared the body's content, not its attributes, so only the screenshots showed it.
- **Decision:** the page component calls a small `useDocumentAttributes(html, body)` (a layout effect, written in the file), which sets the attributes while the page is shown and puts back what was there. `#root` is `display: contents`, so the page's elements are laid out as children of `<body>`. The browser check compares `<html>`/`<body>` attributes. `onload` and attributes inside an `if` still get a warning.
- **Alternatives:** write them in index.html (wrong when they depend on the page or the user); a wrapper `<div>` with the class (`body.app` rules don't match it).
- **Limit:** a CSS rule like `body > main` still doesn't match (`#root` is in between). With Next.js the attributes appear once the page's JavaScript runs. The render proof doesn't cover effects: the browser check does.
- **Also in the check:** the old page is loaded by a second visitor (own cookies) to learn what differs per visitor, such as a session's CSRF token; both sides' `style` is written by the browser before comparing; a path that answers with a file to save is compared as a file.
- **Next.js:** `proxy.ts` used to put an EJS page's body inside the app's document, without its styles and `<body>` attributes. It now sends anything that isn't a converted page (EJS, a feed, a download) out as the server sent it.

## ADR-052: The browser gets only what the old page read, and the proof uses the same data

- **Context:** a security review of our own output. EJS runs on the server, so `<% if (user.isAdmin) { %><%= salary %><% } %>` never showed the salary to others. The converted server sent every field the page _may_ read, so it did. The review also found: error details sent to visitors, `/api` answers a cache could keep, the app's own JSON taken for a page, an uploaded HTML file rendered, `javascript:` redirects followed, and AI-written code running with full access during the proof.
- **Decision (server):** for each request the server renders the EJS page with the data behind proxies that note what is read (`reads.cjs`), and sends only that. A field that is only asked about (`if (x)`) or listed (`Object.keys`) goes as an empty placeholder. If the watched render fails, the page is served as EJS.
- **Decision (proof):** React is also proven with exactly what `reads.cjs` would send, and with the app's real helpers when they answer the same twice. This found `Object.keys(errors).length` counting wrong on two fixture pages.
- **Decision (browser):** only answers marked `X-Ejs2react` are rendered. Anything else is loaded by the browser, a download is saved, and only http(s) redirects are followed.
- **Decision (generated and AI code):** during the proof it runs without `process`, globals, `eval`, `Function`, `import()` or Node modules.
- **Decision (secrets):** private keys and npm logins aren't copied, and that's printed; helpers holding a key stay on the server.
- **Alternatives:** work out the conditions statically (wrong as soon as a helper decides); a separate process for AI code (a real sandbox, but core must run in a browser too); render React on the server (sends less, but is a different product).
- **Cost:** a watched render of 20 rows took 0.09 ms instead of 0.03, 1000 rows 4.8 ms instead of 0.9.
- **Limit:** other engines (Handlebars) can't be watched: typed fields, with a warning. The isolation is hardening, not a sandbox.

## ADR-053: The Next.js front end is tested by attacking a built app

- **Context:** ADR-052's rules were copied to the Next.js version without attack tests. We wrote 14 (`next-security.test.ts`: builds the runtime, starts it, 5 seconds). 8 failed.
- **Found:** the app's security headers were dropped (helmet's CSP, `X-Frame-Options`), so a converted page could be framed; an uploaded HTML file opened in an `<iframe>` became a page of the app; a page over 64 KB was asked for a second time without `Authorization`, and with its URL encoded twice; a `javascript:` redirect was passed on.
- **Decision:** `proxy.ts` passes on every header the app sets, except those about the connection or our JSON. Files a page loads go straight to the Express server. The page component only renders what the proxy (or our server) says is a page, and is a 404 otherwise. What both share is in `src/ejs2react/ask.ts`.
- **CSP:** Next.js needs inline scripts. A strict `script-src` gets one nonce per request; a policy with `'unsafe-inline'` stays as it is, because a nonce would switch that off.
- **Alternatives:** test `proxy()` with fake requests (faster, but it wouldn't see what Next.js does before and after it); a list of headers to keep (a new one would be lost silently).
- **Cost:** `next` is a dev dependency of the repo.
- **Limit:** a page over 64 KB still runs its route twice, so its one-time message can be missing.

## ADR-054: A page's own scripts run once, and the next page is a real page load

- **Context:** React puts a `<script>` on the page without running it. Menus, counters and charts stopped working, with only a warning in the report. The open question was when to run a script again after an in-app link.
- **Decision:** never. These scripts expect a page that just loaded: top-level `const`s, listeners on `document`, timers. They run once React has the page on screen (`src/ejs2react/scripts.ts`): plain ones in order, then `defer` and modules. After that, links, forms and back/forward load pages for real. Pages without scripts keep in-app links.
  - `DOMContentLoaded` and `load` have already fired, so listeners for them are kept and called after the last script. `document.write` puts its text where the script is, instead of replacing the page.
  - Scripts that index.html loaded (jQuery, ADR-041) don't run again. A script inside raw HTML doesn't run: that text can come from a visitor.
- **Server:** a form the browser posts itself is answered with the React app too. A script's own `fetch()` of a page (`Sec-Fetch-Mode` isn't `navigate`) gets the EJS page's HTML, like before. In development, Vite passes form posts on to Express, which answers with the EJS page.
- **Next.js:** the browser ran the scripts before React started. React then found a changed page (error 418) and drew it again, without the changes. Pages now say `<PageScript>`, which is switched off in the HTML and run by the same code when React is ready. It's added after the proof and removed before a page is proven again.
- **Alternatives:** run the scripts again after every in-app link (`const` twice is an error, and `document` listeners pile up); rewrite them into `useEffect` (right in the long run, but it can't be proven automatically).
- **Cost:** an app with a script in its layout has no in-app links. Moving that script into React brings them back.
- **Limit:** an inline `type="module"` script isn't waited for.

## ADR-055: The first npm version is 0.1.0, and ships only what's used

- **Context:** ADR-010 planned an almost empty 0.0.1 to hold the name. The name is still free and the tool works, so that step has no use any more.
- **Decision:** publish `0.1.0`. The package holds the bundled CLI, the runtime templates and the types of the public API: `defineConfig`, `Ejs2ReactConfig`, `CLI_VERSION`. `createProgram` is internal now. `prepack` builds first, so an old build can't be published.
- **Found by installing the packed file in an empty project:** the types didn't load with `"module": "nodenext"` (imports without `.js`), and most of the 919 kB was source maps and unused types. It's 323 kB now.
- **Alternatives:** publish from CI with npm's trusted publishing (better later: it needs a first version to exist).

## ADR-056: Test data reaches inside objects, and `<%= %>` prints like EJS

- **Context:** a review of 0.1.0 got "Verified" for `<%= order.gift && order.note %>`, which shows `false` in EJS and nothing in React. The cause was bigger than that line: in every dataset an object's booleans were true and its lists had items. The else branch of `<% if (order.paid) %>` was never compared.
- **Decision (data):** two more datasets, "all false" (everything is there, booleans false, numbers 0) and "empty lists" (lists inside objects are empty). One that repeats another is left out.
- **Decision (code):** an expression that can be a boolean or a list by its form (`&&`, a comparison, `!`, `includes()`, `map()`) becomes `String(x ?? "")`. A plain `{user.name}` stays as it is.
- **Decision (plain values):** `<%= active %>` says nothing about its type, so the type stays `string | number`. `file` names these fields under "Verified". In a converted app the server sends a boolean, a list or a date as the text EJS prints. Not when the value is also tested or given to a function: the text "false" would count as true.
- **Alternatives:** `String(x ?? "")` around every value (right for everything, but every generated page gets hard to read); a boolean in the test data for every printed value (no page would pass).
- **Checked:** 175 templates from combined expressions, each "Verified" one compared again with 25 random datasets its types allow. The only differences: raw `<%- %>` output given HTML that isn't closed.
- **Limit:** combinations of values aren't all tried, only each value's kinds. In a converted app a printed value that is also tested and is `false` shows nothing where EJS prints "false".

## ADR-057: A second review: order, changed data, and routes that ran twice

- **Context:** a review of 0.1.1 with 91 templates and a harder app found six bugs. The worst: our own `// comment` swallowed the code after `express();` on the same line, a login check in the example.
- **Decision (server line):** a newline after it, unless the line ends there.
- **Decision (test data):** a full list has three different items, the first neither the lowest nor the highest. Any sort or reverse then changes the order.
- **Decision (changed data):** a component that may change its props starts with `props = ownCopy(props)`. Whether it may is read from its code; lists it made itself (`filter`, `[...x]`) don't count. The proof gives EJS and React their own data and draws React twice.
- **Decision (one run per link):** `/api` has to run the route to learn that the view is still EJS. The server keeps that HTML for the page load that follows: 10 seconds, one use, the same address, under a random id in an HttpOnly cookie. At most 50 pages of 512 KB.
- **Decision (attributes):** `title={x ?? ""}`. A `for…of` whose items could be letters goes through `Array.from`.
- **Alternatives:** refuse every template that calls `sort()` (many real pages do); write the kept HTML into the open document (no second request, but Back stops working); have `/api` answer without running the route (which view it renders is only known by running it).
- **Limit:** with several server processes, the page load may reach another one: the route runs again, like before.

## ADR-058: An `if` inside a tag, and blocks inside a script

- **Context:** the first real apps we didn't write (StreamFlow, DVinyl, a small shop; 198 templates). 0.1.2 refused 68 of them, 50 for an `if` in a tag that prints a value: `<div <% if (x) { %>data-id="<%= id %>"<% } %>>`.
- **Decision (attributes):** each attribute gets its condition: `data-id={x ? (id ?? "") : undefined}`. The two sides of an if/else can name the same attribute; they become one, because JSX allows a name once.
- **Decision (raw text):** `if` and loops inside `<script>`, `<style>`, `<title>` and `<textarea>` become one template literal.
- **Decision (names):** a page called `date.ejs` or `error.ejs` doesn't hide a global the code needs (`DateView`). The proof compares `<head>` in the order React writes it.
- **Alternatives:** two copies of the element, one per branch (its children twice, and 2ⁿ copies for n conditions).
- **Limit:** a tag name printed by EJS, and half a tag inside an `if`, are still refused.

## ADR-059: ejs-mate layouts, and helpers grouped in an object

- **Context:** `<% layout('main') %>` is common in Express apps, and so is `app.locals.helpers = { money, date }`.
- **Decision (layouts):** the page is put into its layout where the layout prints `body`, before converting. The proof renders the original in the same way. A layout with its own layout is refused.
- **Decision (server):** the engine is ejs-mate or ejs-locals, so the server looks up the EJS inside it to watch what a page reads (ADR-052).
- **Decision (helpers):** `helpers.money(x)` is a known call, named with a dot. The whole group is imported in the browser, under the same rules as single helpers.
- **Alternatives:** a layout as a React component with `children` (nicer, but `body` can be in an attribute or a script, and the proof would compare two different trees).

## ADR-060: Works in a browser, not only in the proof: StreamFlow

- **Context:** 11 of StreamFlow's 12 pages were proven, and only 3 of 25 steps were the same in Chrome. The proof compares HTML. These four bugs are about what happens after it.
- **Found (`/api`):** StreamFlow has 73 routes of its own under `/api`. Our server took them for page requests, so its clock, stats and donor list got a 404.
- **Decision (`/api`):** a request is ours only with `X-Ejs2react: 1`, which the converted pages send. Everything else under `/api` reaches the app's own route. Another site can't send that header with a visitor's cookies without asking first, so this is also stricter than before.
- **Alternatives:** another prefix, `/__ejs2react` (safe too, but proxies and docs already know `/api`); look for `/api` routes in the scan (wrong when they're added in a way we don't see).
- **Found (Tailwind's CDN script):** it keeps the list of classes in one variable. A change to the page while it works replaces that list, and most of the CSS is never made: hidden messages were visible. **Decision:** after a script that starts Tailwind or changes its config, the next one waits for its `<style>` (at most 3 seconds).
- **Found (stylesheets):** React leaves `<link rel="stylesheet">` inside the page, after the styles a script adds to `<head>`, so another rule won. **Decision:** before the scripts run, copies go in `<head>` and React's own are switched off. The scripts wait for them, like in a browser (at most 5 seconds).
- **Found (`onerror`):** React leaves out `src=""`, so an image's fallback never came. **Decision:** `imageHandlers` asks the image once whether it has already failed.
- **Limit:** a page without scripts of its own keeps its stylesheets where React puts them; nothing else adds styles there.

## ADR-061: Servers written in TypeScript

- **Context:** the scanner reads JavaScript with acorn, so `convert` stopped at "No `express()` call found" for an `app.ts`. DVinyl (an app we didn't write, 381 TypeScript files) is one of those.
- **Decision (reading):** types are replaced by spaces (`ts-blank-space`), so acorn can read the file and every position is still the original's. `convert` adds its line to the real `.ts` file and keeps the types. Enums, `private` in a constructor, `import x = require()` and `export =` aren't only types; they're simplified for reading only.
- **Decision (imports):** `"./user.js"` can be `user.ts`, and `paths` in tsconfig.json are followed. The compiled `outDir` and apps that tests start are ignored.
- **Decision (running):** the server's own scripts stay when they work. `node dist/app.js` works when `dist/` mirrors the entry's folder, and then `npm run build` builds the server too. Otherwise `tsx` starts it, and `convert` says so.
- **Decision (types):** `ejs2react/server.d.cts`, so `tsc` accepts our import in strict mode, with or without `esModuleInterop`.
- **Also for JavaScript:** `BASE + "/users"` is a known path (a setting from the environment counts as not set), `http.createServer(app)` is found with its port, and a router exported by name is followed.
- **Alternatives:** Node's `stripTypeScriptTypes` (experimental, and it stops at an enum); an acorn plugin (another parser to keep up with TypeScript); compile first and scan the result (positions change, so we couldn't edit the original).
- **Limit:** an app made in a class (`this.app = express()`) isn't found. Only the root tsconfig.json is read, without `extends`.

## ADR-062: Functions that stay on the server send their answers

- **Context:** no page of DVinyl could be React, because all of them call `t("login.title")`. That function needs the server: the language files, the visitor's language. The same goes for `asset("app.css")` or `can("edit")`.
- **Decision (server):** it already renders the EJS page to see which fields it reads (ADR-052). It now also notes what each function answered, by its arguments: `{ t: { '["login.title"]': ["Sign in"] } }`. That table goes with the page's data. The function, its other texts and the language files stay.
- **Decision (browser):** the component still calls `t("login.title")`. It gets a stand-in that looks the answer up (`answers.ts`, the same file on Vite and Next.js).
- **Decision (what may go in):** page data only goes into translation functions (`t`, `__`, `gettext`…, by name). `gravatar(user.email)` prints a hash; a component that calls it would need the address, and the EJS page never showed that. Every other function's arguments must be written in the template, or the page stays EJS (changed in ADR-070: the browser gets a placeholder).
- **Decision (what may come out):** text, numbers and booleans. A list or an object keeps the page EJS (changed in ADR-064: they're sent too, filtered). If that only shows at run time, or a function answers differently each time, that request gets the EJS page: the one just rendered, because running a one-time message again would lose it.
- **Decision (proof):** React is rendered with the same tables. A call that EJS didn't make fails the proof.
- **Alternatives:** send the language files (all texts, also those of admin pages; and only for i18next); a request per call (slow, and a component can't wait for it); answers in the order of the calls (React renders partials later than EJS does).
- **Also fixed:** three things that held back DVinyl's login page: the order of an icon link and stylesheets in `<head>`, `texts[error]` typed as a boolean, and `autocorrect`.
- **Checked:** an app with the real i18next, in English and German: 12 of 12 steps the same in Chrome on Vite and on Next.js. DVinyl: 6 of 33 pages are React (0 before), 26 of 28 steps the same; the other two are a random id and a colour that fades in later.
- **Limit:** a function called `t` that isn't a translation gets page data too. Handlebars pages aren't watched, so they keep needing helpers the browser has. DVinyl's other pages use `registry.getAll()` (a list of objects) or parts we refuse.

## ADR-063: Clicks wait for the page's own scripts

- **Context:** on a busy computer, a test clicked "Sign In" on DVinyl's converted login page before the page's script had started. That script sends the form; without it the browser did, as a GET, and the password was in the address (and so in the history and the server's log). An EJS page runs its scripts while it loads. A converted one shows first and runs them a moment later (ADR-054, ADR-060), so the gap is ours. 0.1.3 has it too.
- **Decision:** until the page's scripts have run, a click on a button and a form sent with Enter are kept, and done again afterwards. Twice on the same button counts once. Links to other pages and fields work at once.
- **Decision (Next.js):** its HTML is there even before React, so the code that keeps the clicks is a small script in `<head>`, with the nonce when the app has a strict policy. A page without scripts of its own isn't held.
- **Fixed later (2027-01-02):** holding started in an effect after the page was drawn: up to 10 ms in Firefox, 25 ms in Safari's engine, more on a slow phone. It starts before the page is drawn now. Chrome never showed it; WebKit did.
- **Alternatives:** hide the page until its scripts have run (every page appears later); run the scripts before the stylesheets (the bugs of ADR-060 again); keep forms only (a button whose script opens a dialog would do nothing).
- **Limit:** a script that never finishes loading keeps the buttons waiting too.

## ADR-064: Server-only functions may answer with lists and objects

- **Context:** Airlink's server pages build their menu with `global.uiComponentStore.getServerMenuItems()`. ADR-062 only sent text, so those pages stayed EJS.
- **Decision (what is sent):** a list or an object goes through the same filter as the page's data (ADR-052): the server wraps the answer while the EJS page renders, and sends only the fields and items this page read, for this visitor. Called twice with the same arguments, both reads are put together.
- **Decision (what isn't):** answers with a date or a function in them, a class of the app's, or a list that differs from call to call. Then the visitor gets the EJS page. The rule for what goes in stays: page data only into translation functions.
- **Decision (Node's globals):** an EJS template also sees Node's own `global` and `process`, and whatever the app puts there. If a page reads one that isn't in its data, the server takes it from there, again only the fields it reads (`process.env.NAME`, not the rest of the environment). Before, such a page passed the proof and then broke in the browser.
- **Alternatives:** send the whole answer (menu items may hold more than the page shows); let the browser ask for it (a request per call).

## ADR-065: HTML mistakes are read as browsers read them

- **Context:** 20 of Airlink's 87 pages have one `</div>` too many or too few. Browsers show them fine, and we refused them.
- **Decision:** for `div`, `section`, `main` and other plain blocks, at the top level of a page: a closing tag that closes nothing is ignored, and an element left open closes with the one around it. That's the HTML standard's own rule. The report says so for each one (`REPAIRED_HTML`, with the line).
- **Still an error:** inside an `if` or a loop (the tag may belong outside it), and for `<p>`, `<b>`, tables and others with rules of their own. A partial on its own too: it may close what its page opened, so it's put into the page first.
- **Why it's safe:** the proof reads the original with a parser that follows the standard, so a wrong guess shows up as a difference.
- **Also:** when a page stays unbalanced, the message names the real place. Before, it blamed the footer that closes `<body>`.

## ADR-066: What running Airlink in Chrome showed

- **Routes loaded from a folder:** Airlink reads `src/modules/` and mounts every file it finds. The scan now follows such a loader: 154 routes instead of 0.
- **Packages served by path:** `express.static("node_modules/monaco-editor/min")` found nothing, because npm puts a workspace's packages one level up. For apps that do this, a `postinstall` script links those packages into `apps/server/node_modules`. Alternative: npm's `install-strategy=nested`, which copies every package's own dependencies again.
- **Transitions:** the page is drawn before its stylesheets arrive, so everything with a CSS `transition` slid into place, and a script that measured it got a size from halfway. They're finished before the scripts run.
- **`document.readyState`** says `"loading"` while the page's scripts run, as it did on the EJS page. A script that starts at once when the page is ready now starts after the others again.
- **Space next to an inline box:** the space before `<div class="inline-flex">` is visible, so it stays, in the page and in the proof. Known from the class (Tailwind, Bootstrap) or the `style`; a rule in a stylesheet isn't seen.
- **Types:** attributes React's types don't know (`searchdata="…"`) go in through a spread. `JSON.parse(x)`, `encodeURIComponent(x)`, `x.slice()` next to text methods, `sort((a, b) => …)`, `new Date() - new Date(x)` and `x ? list() : []` are understood.
- **Limit (fixed in ADR-072):** spaces with a line break just inside an element are dropped (ADR-020). Inside `<form style="display: inline">` that's 5 pixels.

## ADR-067: express-ejs-layouts, and what four unseen apps got wrong

- **Context:** four apps we'd never seen, converted once with the tool as it was: 18 of 68 pages (Skyport 7 of 42, UniFi Voucher 2 of 11, TradeByte 9 of 15), and DynamoDB Admin wasn't recognised. TradeByte's 9 were wrong: it puts its pages in a layout with the package `express-ejs-layouts`, which we didn't know. We proved each page without its layout, and a link in the app showed the page's JSON. `ejs2react check` saw it; `convert` alone said "Verified".
- **Decision (convert):** the scan reads `app.set("layout", …)`, the `layout` of each `res.render`, and `extractScripts`, `extractStyles` and `extractMetas`. The page goes into its layout, as with Handlebars (ADR-044), with `contentFor` parts and moved scripts where the layout prints them. Layout files aren't pages. A layout computed at runtime keeps the page EJS.
- **Decision (server):** `views.json` says which layout a page was converted with. If a request asks for another one, it gets the EJS page.
- **Decision (proof):** the old side does what the package does. A test compares it with the real package.
- **Callbacks:** `res.render(view, data, callback)` gives the callback the EJS page's HTML. Before, an email made this way held our React page. If the app then sends exactly that HTML, the browser gets React.
- **Finding the app:** `require("express")()` and `given || express()`. Routes that a function adds to the app it's given (`setup(app)`).
- **Pages:** `texts[language]` with a key from a list. `include("components/nav")` found from the views folder. Content after `</body>` goes in the element that's still open, as in browsers. Closing tags like `</li>` that close nothing are ignored. Attributes from a template literal or a variable.
- **Alpine.js:** React can't write `@click`, so it becomes `x-on:click`, its long form. Only when the page uses Alpine: Vue has `@click` too.
- **`href="<%- id %>"`:** a quote in the data ends the attribute in the old page, and React keeps it inside. The test data for such a page has no quotes, and the report warns.
- **Now:** Skyport 35 of 42, UniFi Voucher 6 of 11, TradeByte 10 of 13 (its two layouts don't count as pages any more), DynamoDB Admin 0 of 7.
- **Stays EJS:** a `<div>` opened in an `if` and never closed; page data in server functions (`timeConvert(voucher)`); an extra `</div>` in a page that closes its layout's; types of lists written in the template (DynamoDB Admin).
- **Chrome:** Skyport and TradeByte were compared later (ADR-068). UniFi Voucher and DynamoDB Admin too (ADR-069).

## ADR-068: What running Skyport and TradeByte in Chrome showed

- **An app that lists `npm` as its own package:** TradeByte has `npm` 6 in its dependencies. The copy lands in `node_modules/.bin`, where our root scripts find it before the real one. npm 6 doesn't know `-w`, so `npm run dev`, `build` and `typecheck` called themselves without end. Now `npm`, `pnpm` and `yarn` are left out of `apps/server/package.json` when no code imports them, and the report says so. Alternative: scripts that don't call npm, but then each package manager needs its own.
- **`<table><tr>`:** a browser puts a `<tbody>` around the rows, React doesn't, so CSS like `tbody tr` missed them. We write the `<tbody>`, also around rows from a loop, an `if` or a partial. The proof couldn't see it: it reads React's HTML with a parser that adds the `<tbody>` too.
- **Two `<title>`s:** a browser shows the first, React 19 in the browser the last. A page with a title of its own inside a layout got the wrong one. Titles after one that's always there are left out. The proof now takes the first for EJS and the last for React, so a case we can't fix keeps its page EJS.
- **Limits (fixed in ADR-071 and ADR-072):** the space at the end of a link before more text is written after the link, so an underline is a space shorter; nothing moves. A `false` printed in an attribute (`src="<%= false %>"`) is `src="false"` in EJS and left out by React: a broken image in the one, none in the other.

## ADR-069: The file that starts the server

- **Context:** DynamoDB Admin converted fine and never started. `lib/backend.ts` makes the Express app, `bin/dynamodb-admin.ts` imports it and calls `listen()`. We took the first for both jobs: `dev` ran a file that only exports a function and stopped at once. Its own `start` runs a file made by Rollup, which holds our `server.cjs` too, so that looked for `views.json` in `dist/` and crashed.
- **Decision:** the scan has `startFile` next to `entry`: the entry if it calls `listen()`, else the nearest file that imports it (or imports a file that does) and calls `listen()`. Tests don't count. `start`, `dev` and `ejs2react check` use it. The port is also looked for there, and as the number next to `process.env.PORT`.
- **Bundlers:** when the build script names one, `start` runs the source with tsx, and `convert` says so. Alternative: copy `views.json` next to the bundle, but every bundler has its own way to do that.
- **Node.js version:** `engines` and the README take the original's minimum when it's newer than react-router's 22.22 (UniFi Voucher needs 24). A range with alternatives keeps ours.
- **Limit:** `bin/www` has no extension, so the scan doesn't read it. It works through the `start` script, as before.

## ADR-070: Placeholders for data given to server functions

- **Context:** `<%= duration(voucher.minutes) %>` kept a page EJS (ADR-062): the component makes the call too, so the browser would get `minutes`, and the old page never showed it.
- **Decision:** a value the page only hands to such a function goes as a placeholder (`ejs2react:hidden:1`). The browser looks the answer up with it. The same value has the same placeholder, for one request only.
- **Decision (what may go in now):** any page data. When the page also uses the value itself (`sealProps` finds that out), it's sent as it is, but only if the old page's HTML showed it to this visitor; otherwise that request gets the EJS page.
- **`Set` and `Map`:** `online.has(user.id)` is a function on the server like any other: its answers are sent, not the members.
- **Alternatives:** a hash of the value (short values can be guessed); answers by the order of the calls (React renders in another order).
- **Limit:** a function that gets a whole object, or gives one with functions or dates in it, keeps the page EJS (most of DVinyl). So does `Array.from(set)`.

## ADR-071: Data of another type than the template suggests

- **Context:** `<img src="<%= settings.logo %>">` looks like a text. If the app keeps `true` there, EJS prints `src="true"` and React leaves the attribute out. The proof couldn't see it: its test data has the type we inferred. Found while looking into Skyport's logo (which turned out to be missing: `src=""`, invisible in both). The same goes for a date or a list behind an `if` (`<% if (at) { %><%= at %>`).
- **Decision:** a value that's only printed and tested is marked `text` in `views.json`. If it turns out to be `true`, a date or a list, the browser gets the text EJS prints; a test gives the same answer for both. `false` and an empty list stay as they are, and so does a list with one text (a `connect-flash` message): React prints it the same.
- **Decision (when the value itself is needed too):** EJS hands each value it prints to its `escape` function, so the server knows when it printed an odd one. Then that request gets the EJS page, and the log names the field.
- **Values JSON doesn't have:** Airlink's backups have a `BigInt` size, and the new page was a 500. `BigInt`, `NaN`, `Infinity` and invalid dates travel marked, and are made again in the browser. Data that can't be sent at all gives the EJS page, not an error.
- **Alternatives:** `String(…)` around every value in the JSX (hard to read, and wrong for `null`); compare the two HTMLs on every request (slow).
- **Limit:** a boolean that reaches `<%= %>` through a variable or a partial's argument isn't recognised when the page also compares it. `<%- %>` isn't watched.

## ADR-072: Spaces, order and half-open elements, as a browser has them

- **Spaces (replaces the limits in ADR-020, ADR-066 and ADR-068):** `<a>Home </a><b>x</b>` lost its space in React, and the proof said it was fine, because it dropped spaces at the edges of elements on both sides. The proof now follows a line of text through links and other inline elements, as a browser does: one space between words, in the element it comes first in. The generator keeps every space that could show, also around partials, and next to lists and partials that may show nothing.
- **An `if` that opens an element and doesn't close it:** the page is read twice, once per answer, and the trees are put together: what's equal once, the rest in `saved ? … : …`. Each such `if` doubles the work, so there's a maximum.
- **A page that closes its layout's `<div>`:** the page and its layout are read as one document.
- **Still a limit:** ~~an element that a stylesheet rule makes inline isn't recognised~~ (it is since ADR-077). A page without a doctype was in the browser's quirks mode and isn't any more: 4 pixels in UniFi's `/voucher/v2`.

## ADR-073: Errors that are only about types

- **Context:** pages that rendered exactly the same stayed EJS because TypeScript refused them: a check it forgets inside a callback, an index of the wrong type.
- **Decision:** such errors get a `!` or, when that's not enough, `as any`. Neither changes the JavaScript, so the proof still holds. The report counts the `as any`s.
- **Alternatives:** `// @ts-nocheck` (hides everything after it); leave the page EJS (for an error no visitor can meet).

## ADR-074: The app's own build runs too

- **Context:** following our README, UniFi Voucher had no styles and Airlink didn't start: their stylesheet and compiled server come from their own `build` script, and ours only built the React app.
- **Decision:** `npm run build` at the root runs the app's `build` first when it makes files the app needs, then ours. A build that only compiles or bundles TypeScript is left out when the server runs from source (ADR-069).
- **Also (ADR-063):** a field changed before the page's scripts have run is told to them afterwards. UniFi's language menu did nothing when used too early.
- **Limit:** a build that needs a step before it, such as `prisma generate`, still needs it.

## ADR-075: What four unseen apps showed

- **Context:** the eight apps we test with had shaped the tool. Four apps it had never seen got 59 of 75 pages on the first try (an earlier set of four: 18 of 68). Fixed since: 67 of 67 (8 of the 75 "pages" were partials).
- **Holes in the proof, both closed:** a partial chosen by name was only shown with the first name it can have; now each is shown once. A page whose template fails on all filled test data counted as proven, because the empty data passed.
- **Decision:** an include with two or more names in its path becomes an if in an if, and a combination no template has is refused by name. Loops may count down.
- **Decision:** when a layout partial is spliced into a page, the page's arguments reach the partials in it, as EJS does. Only names their code uses are passed on: `content="width=device-width"` isn't a use of `width`.

## ADR-076: HTML mistakes, loops that stop and `include(body)`

- **Context:** eight more unseen apps, chosen from a list before looking at a template: 109 of 154 pages on the first try.
- **The proof's largest hole so far:** React's HTML was read back by an HTML parser, which repairs it. In the browser React makes the elements itself. `<p><b><pre>` and `<a><a>` passed, and the new page's tree wasn't the old one's. Now React's own elements are also compared with what a browser reads in them (`verify/nesting.ts`, `INVALID_NESTING`). 14 pages we had called proven weren't.
- **Decision:** where browsers have a simple rule, we follow it: a `</form>` that's too early or has no form, `</>`, a `<button>` or `<span>` that's never closed, a link in a link, a `<div>` straight in a table, a lone `</p>` (an empty paragraph). The rest stays EJS, with the reason.
- **Loops:** `break` becomes a list that ends there, when only the loop's own variables and the page's decide it. `for (; i <= a && i <= b; i++)` goes on from `i`, when nothing reads `i` afterwards.
- **`include(body)` in a layout:** it can be the pages that the app's own `res.render('layout', { body: 'home' })` calls name. One call that computes the name and it's refused: a page we don't know would show nothing. (First try: "any template next to it". DVinyl passes a path there.)
- **`javascript:` links and `value` on a `<select>`:** a ref puts them back, like inline handlers. React replaces the first with an error, and would choose an option for the second, which HTML doesn't.
- **Values without quotes:** `value=<%= id %>` ends at the first space. React keeps all of it; the proof uses texts without spaces there, and the report says so.
- **Limits:** a block in a table row inside a loop, a `<table>` or `<div>` that an `else if` opens and doesn't close, `moment(date).format(…)` as a function that stays on the server.

## ADR-077: The app's stylesheets say where a space shows

- **Context:** NutriKenya's "Edit Hide" became "EditHide" in Chrome. `.inline-form { display: inline }` makes the line break before the form a visible space. We knew only class names such as `inline-block`, and so did the proof.
- **Decision:** read the app's own `.css` files and `<style>`s for two things, `display: inline…` and `white-space: pre…`, and give them to the generator and the proof (`html/css.ts`). A rule counts when its classes are in a template. When an element only may have the class, the space stays: one too many never shows.
- **Alternatives:** keep every space (`{" "}` between all elements); measure in a browser (`convert` has none).
- **Limits:** stylesheets from a CDN aren't read, `.scss` neither; the selector's parents aren't checked (`.menu li` counts for each `<li>`).

## ADR-078: Functions on the server take whole objects

- **Context:** ADR-070 let a page hand single values to a function that stays on the server. `itemImageUrl(item)` or `t(key, { count })` gets an object, and most of DVinyl's pages call those.
- **Decision:** the server renders the EJS page first and watches what it reads. Each answer a function gave goes to the browser in a table, under its arguments as JSON. An object among the arguments is written as its place in the page's data (`ejs2react:ref`), not its contents. Dates, functions and odd values in an answer travel marked and are made again in the browser.
- **What may go:** what the old page's HTML showed this visitor. Anything else gets a placeholder; when the page needs the value itself, that request gets the EJS page.
- **Alternatives:** the browser calls the server for each answer (a page that flickers, and an endpoint anyone can ask anything); copy the function (it needs the database or the language files).

## ADR-079: Code that real templates have, and when to give the old page

- **Context:** the known apps had pages that stayed EJS for one line each: a function an object brings along (`item.plugin.cover(item)`), a random id, `presets[x] || presets.default`, a partial whose path is in a constant, a `Map` the template fills itself, data called `key`.
- **Decision:** each is converted as what it does, and the proof runs all of it. Functions of objects stay on the server, like helpers; random ids are made once per visit (`useState`); `key` and `ref` get another prop name, since React keeps those for itself.
- **Decision:** a page may be React for most data and EJS for some. The proof uses the same server code as the app, so it knows when: the report says with how many of the tests, and why. Such a page is only React when at least three quarters of its filled test data are.
- **Limit:** a `partial: "…"` the template computes isn't checked against the names we found.

## ADR-080: The proof looks for data that gets everywhere

- **Context:** "every page verified" was true for the test data only, and nobody could see what that data had skipped. In DVinyl it had missed many parts, mostly branches that need two things at once.
- **Decision:** the template counts which of its blocks run (`verify/reach.ts`). While some haven't, mixed data is tried (each field missing, empty, false, odd or filled, from a seed, so a run can be repeated), and data that gets somewhere new joins the proof. What nothing reached is in the report, by file and line. We don't call those parts proven.
- **What it found at once, all fixed:** a boolean or list in a variable (`const on = a > b; <%= on %>`) printed nothing in React; `maxlength` without a value became `NaN`; `JSON.stringify(list.filter(…))` sent the rows the filter had taken out.
- **Decision (least data):** for each field we know how the page uses it. Only asked whether it's there: the server sends `true`, not the object. Printed whole (`JSON.stringify(x)`): what the old page read of it. Only in `value=`, `data-*` or `aria-*`: as it is, because React writes booleans there like EJS.
- **Alternatives:** solve the conditions (an SMT solver, much code for the last few); ask for a coverage number per page (it says nothing about what to look at).
- **Limit:** a part that depends on today's date, on two lists that must match, or that can't happen at all stays on the list.

## ADR-081: A page that fails in the browser becomes the EJS page

- **Context:** a proof by tests can miss something. React takes the whole page away when a component fails, so one unexpected `null` would be a white page, where the old app worked.
- **Decision:** an error boundary around each page (Vite), `error.tsx` (Next.js). It sets a cookie for that path and loads the page again; the server answers once with the original EJS page, and logs which page failed. Missing answers of server functions throw, so they end there too. Once per page and visit, so it can't go round and round.
- **A page that answered a form:** loading it again would send the form twice, so the visitor gets a message instead.
- **Also:** a page loaded in an `<iframe>` gets the EJS page, as the old app gave it.
- **Alternatives:** an error message (the old app didn't have one); send the EJS HTML along with every page (twice the size, and the data we leave out would be in it).
- **Next.js, tried on two whole apps for the first time:** the React app didn't build (`views.ts` had notes for the server in it: now only what the browser uses, by an allow-list), a 404 page was a 200, and React drew pages with a `<title>` among other head tags twice. The README says what to set up for visitors' addresses, because Express only sees Next.js.
- **Limit:** an error in a click handler isn't a failed page; it's in the browser's console, as before.
