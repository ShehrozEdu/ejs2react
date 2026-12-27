# ejs2react: plan

## 1. The product

**In one sentence:** `npx ejs2react` scans an Express + EJS project, converts each template to a typed React component, turns `res.render()` routes into a JSON API, checks the old output against the new, and produces one zip that runs with `npm install && npm run dev`, plus a migration report.

**What's new:** "AI rewrites it, the tool proves it." Existing HTML-to-JSX converters only fix syntax and don't understand EJS logic. Our edge is **verification**: render the old template and the new component with the same test data, normalize both HTML outputs, then diff the DOM trees. At the app level, Playwright compares real pages.

### Commands (final shape)

```bash
npx ejs2react init                       # scan + questions, saves ejs2react.config.ts
npx ejs2react convert --out app.zip      # whole app → zip
npx ejs2react file views/x.ejs --data sample.json   # one template (Level 1)
npx ejs2react verify views/x.ejs X.tsx   # prove a component someone (or an AI) wrote
npx ejs2react check ./converted-app      # re-run the browser check on a converted app
```

Settings are layered: defaults → `ejs2react.config.ts` (validated with zod, `defineConfig()` helper) → CLI flags.

### Setup questions (`init`, via @clack/prompts)

The tool scans first, then asks each question with a recommended default already selected:

1. **Output:** React + Express (default when Express routes are found) · Next.js (App Router) · React only
2. **React version:** 19 (default) · 18
3. **Language:** TypeScript (default, `.tsx`) · JavaScript (`.jsx`)
4. Styling: keep existing CSS (default) · modernize (later)
5. Bootstrap JS: keep bundle · react-bootstrap
6. jQuery plugins: replace known ones · keep as legacy
7. Raw HTML `<%- %>`: sanitize with DOMPurify (default) · dangerouslySetInnerHTML · leave TODO
8. AI fixer: off · ollama · openai-compatible (Groq, Gemini, OpenRouter) · handoff
9. Package manager: detected from the lockfile

**v1 implements only questions 1–3. Phase 4 added 4–6 (ADR-041), 7 (ADR-042), 8 (ADR-038) and 9 (ADR-043).**

### Pipeline (6 stages)

1. **Scan** (cli): read the Express files with acorn; resolve `app.use('/prefix', router)` mount paths; map each URL to its `res.render(view, data)`; detect libraries from `<link>`/`<script>` tags, CDN URLs and `package.json`.
2. **Parse** (core): EJS text → IR tree.
3. **Classify** (core): sort each piece of code into one of four groups. **View logic** becomes JSX. **Helpers** move to `utils/`. **Server data** is lifted into props, and the call moves to an API route or a Server Component. **Side effects** become a TODO and are never converted. Detection works on the AST and flags `require`, `import`, `await`, `process`, `fs`, `req`/`res`, `session`, model-like calls (`User.find`) and anything not on a safe list (`Math`, `JSON`, `Date`, array methods). The server list is configurable.
4. **Generate** (core): IR → TSX using the chosen strategies (React 18 vs 19, Vite vs Next). Always generate TSX with a string printer (ADR-006); for JS output, strip the types with `ts.transpileModule` (ADR-007). Format with Prettier (standalone build, browser-safe). Phase 1 supports React 19 only (ADR-008).
5. **Verify** (core + cli):
   - The test-data maker builds inputs from the inferred types so that every branch runs (empty arrays, `null`, strings with `<&'"`).
   - Render the old template with `ejs.render` and the new component with `react-dom/server` `renderToStaticMarkup`, using the matching React version through npm aliases (`"react18": "npm:react@18"`).
   - Normalize both outputs: whitespace, attribute order, entity encoding (`&#39;` vs `&#x27;`), boolean attributes, self-closing tags.
   - Parse both with parse5 and diff them node by node.
   - At the app level, Playwright compares the DOM and a screenshot for each route.
6. **Build and zip** (cli): run `npm install`, `tsc --noEmit` and `vite build`; start the old and new apps and compare their routes; write `MIGRATION_REPORT.html`; zip with `archiver`. Never include `.env`, `.git` or `node_modules`.

**AI fixer (later phase):** used only for snippets the rules couldn't convert. It sends **one small snippet** plus context. The result goes back through the verifier, with at most 3 retries before it becomes a TODO.

```ts
interface AiProvider {
  fix(req: {
    snippet: string;
    context: string;
    diff?: string;
  }): Promise<string>;
}
```

`ollama` and `openai-compatible` share one client; only the base URL and model differ. `handoff` mode writes `ejs2react-fixes.md` for the user's own AI tool, and `verify` checks the result. Never hard-code free-tier limits. Handle 429 with backoff. Never send secrets.

### Output zip (React + Express target)

```
converted-app.zip
├─ README.md
├─ MIGRATION_REPORT.html   ← per page: verified / TODO, diffs, screenshots
├─ package.json            ← npm workspaces, "dev" runs both
├─ .env.example            ← names only
├─ apps/web/               ← Vite + React Router
│  ├─ src/App.tsx, pages/, components/ (from partials), layouts/, lib/api.ts, utils/, legacy/
│  └─ public/              ← from express.static
├─ apps/server/            ← Express as API: res.render → res.json under /api
│  └─ routes/, middleware/ (kept), models/ services/ db/ (copied untouched)
└─ packages/shared/types.ts
```

**Backend rule: move code, don't rewrite it.**

| From (Express + EJS)                | To (React + API)                                |
| ----------------------------------- | ----------------------------------------------- |
| `res.render(view, data)`            | `res.json(data)` under `/api`                   |
| View-engine setup                   | Removed                                         |
| `res.redirect` after a POST         | `{ redirect }`, and React navigates             |
| Validation re-render                | `422` JSON                                      |
| `app.locals` / `res.locals`         | `/api/bootstrap` + React context                |
| Auth redirect                       | `401` + route guard                             |
| Flash messages                      | Toast                                           |
| `404.ejs` / `500.ejs`               | NotFound route + error boundary                 |
| CSRF token                          | `/api/csrf` + header                            |
| Inline `<script>` / jQuery DOM code | `legacy/`, loaded in `useEffect`, flagged       |
| `process.env` printed in a template | Stop and ask; never move secrets to the browser |

Session cookies keep working because the app stays same-origin: the Vite proxy handles this in dev, and in production Express serves the build.

**Styling:** keep the app's own CSS and class names by default (no UI library), so screenshots can match. Known libraries map through a JSON **library registry**:

| Library    | Replacement      |
| ---------- | ---------------- |
| Chart.js   | react-chartjs-2  |
| DataTables | TanStack Table   |
| select2    | react-select     |
| datepicker | react-day-picker |
| toastr     | react-hot-toast  |

Unknown plugins get a `legacy/` wrapper.

### Honest limits (these go in the README)

- This is proof by testing, not mathematical proof: the pages are shown equal for the tested inputs.
- The verifier proves the view. Moved server code is listed as "moved, please review".
- Some EJS can't become JSX, such as an element opened inside one `if` and closed in another. Detect it and flag it; never guess.
- Routes built at runtime can't be resolved statically. Flag them.

## 2. Architecture

npm workspaces monorepo:

```
packages/
  core/          ← browser-safe: ir/, parsers/, classify/, generate/, verify/ (render + diff), testdata/
  cli/           ← commander + @clack/prompts, scanner, fs, Playwright, zip
apps/
  playground/    ← Vite site: paste EJS → see TSX + HTML diff, runs fully in the browser
fixtures/        ← input .ejs + sample data + expected output, SOURCES.md
docs/            ← PLAN.md, PROGRESS.md, DECISIONS.md
```

**Stack:** TypeScript 6.0 (ADR-011), Node 22.12+ (ADR-013), Vitest, tsup (ESM + `.d.ts`), acorn (+ `@types/estree`), parse5, ejs, react/react-dom (18 and 19 via aliases), prettier, zod, commander, @clack/prompts, Playwright, archiver.

### The IR (everything depends on it)

```ts
type Node =
  | { kind: "element"; tag: string; attrs: Attr[]; children: Node[]; loc: Loc }
  | { kind: "text"; value: string; loc: Loc }
  | { kind: "expr"; code: string; escaped: boolean; loc: Loc } // <%= %> vs <%- %>
  | { kind: "if"; test: string; then: Node[]; else?: Node[]; loc: Loc }
  | {
      kind: "loop";
      list: string;
      item: string;
      index?: string;
      body: Node[];
      loc: Loc;
    }
  | { kind: "include"; path: string; args?: string; loc: Loc }
  | { kind: "code"; code: string; loc: Loc }; // unclassified scriptlet
```

Every `switch` on `kind` ends with a `never` exhaustiveness check. Source locations are kept so the report can point at the original line.

### Parser notes

- EJS tags: `<%=` escaped, `<%-` raw, `<%` scriptlet, `<%#` comment, `<%_ … _%>` and `-%>` whitespace trimming, `<%%` literal. Tokenize into text and tag tokens first.
- Block structure (suggested approach, to be discussed before we commit to it):
  1. Join the scriptlets in order into one JS source, replacing each text/output chunk between them with a marker call such as `__chunk(3)`.
  2. Parse that source with acorn.
  3. Walk the AST (`IfStatement`, `for…of`, `.forEach(function(item){…})`, `.map`) to recover the nesting.
  4. Put each chunk where its marker sits.
- HTML can be split across chunks (`<ul>` in one, `</ul>` in another). Tokenize the HTML, then build the element tree with a stack across the control-flow structure. If an element opens in one branch and closes outside it, emit an `UNBALANCED_HTML` issue.

### TypeScript skills this project must exercise

- Discriminated unions + `never` checks
- A typed tree walker using mapped types and `Extract<Node, { kind: K }>`
- Inferred types represented as data and merged (`Inferred = string | number | array of | object with fields | unknown`, plus optional), then printed as `type Props`
- zod `z.infer` + `defineConfig()`
- `Record<ReactVersion, Emitter>` strategies
- `satisfies` for the library registry
- `Result<T, Issue>`
- The TypeScript compiler API: `ts.createProgram` to type-check generated code as another layer of proof, and `ts.transpileModule` for JS output (ADR-006, ADR-007)
- Project references, tsup, a proper `exports` field

## 3. Roadmap (checklist of daily tasks, 30–90 min each)

Each task ends with a passing test (or a green check) and a commit.

### Phase 0: setup

- [x] 0.1 `git init`, `.gitignore`, `.editorconfig`, root `package.json` with npm workspaces, MIT `LICENSE`, README stub
- [x] 0.2 `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, ESM, `Bundler`) + `packages/core` and `packages/cli` skeletons with project references
- [x] 0.3 Vitest in both packages + one trivial passing test; `npm test` and `npm run typecheck` at the root
- [x] 0.4 ESLint (flat config, typescript-eslint) + Prettier; a rule that blocks Node built-ins in `packages/core`
- [x] 0.5 tsup build for core + cli with a proper `exports` field; `bin` entry for the CLI
- [x] 0.6 GitHub Actions CI: install, lint, typecheck, test on Node 22 + 24
- [x] 0.7 Published as `0.1.0` on 2026-12-27 (ADR-055). Original plan: check the npm name again (free on 2026-11-16), then publish a minimal working `ejs2react@0.0.1` (`--version`/`--help` only, ADR-010). Before publishing: get README + LICENSE into `packages/cli` (npm only includes them from the package folder), and check with `npm pack --dry-run -w ejs2react`.
- **Gate:** `npm test` is green in CI. ✅ Passed 2026-11-16 (first push, Node 22 + 24 on ubuntu).

### Phase 1: Level 1 core (single template)

**IR**

- [x] 1.1 `Loc`, `Attr`, `Node` union in `ir/types.ts`; `assertNever` helper
- [x] 1.2 `Result<T, E>`, `ok()`/`err()`, `Issue` with a code union (`UNBALANCED_HTML`, `UNCLOSED_TAG`, …)
- [x] 1.3 Typed tree walker / visitor using a mapped type over `Node["kind"]` and `Extract`

**EJS tokenizer**

- [x] 1.4 Tokenize text + `<%= %>` / `<%- %>` / `<% %>` with line/column locations
- [x] 1.5 `<%#` comments, `<%%` literals, unclosed-tag issue
- [x] 1.6 Whitespace trimming: `-%>`, `<%_`, `_%>`

**Block structure**

- [x] 1.7 Design spike: marker-chunk + acorn vs. hand-written brace matcher; write an ADR
- [x] 1.8 Build the marker JS source and parse it with acorn; map errors back to EJS locations
- [x] 1.9 `if` / `else if` / `else` → `if` nodes
- [x] 1.10 `for…of`, `forEach(function…)`, arrow `forEach`, `for (let i…)` → `loop` nodes; others → `code` + issue

**HTML across chunks**

- [x] 1.11 Small HTML tokenizer for text chunks (tags, attrs, void elements, comments)
- [x] 1.12 Stack-based element tree across the control flow; `UNBALANCED_HTML`
- [x] 1.13 EJS inside attribute values (`class="<%= x %>"`) → dynamic attrs

**Includes**

- [x] 1.14 `include('partial', { ... })` and the legacy `<% include x %>` → `include` nodes

**Generator**

- [x] 1.15 IR → JSX string printer: elements, text escaping, `{expr}`
- [x] 1.16 Attribute mapping: `className`, `htmlFor`, event names, boolean attrs, style string → object
- [x] 1.17 `if` → ternary (never `&&`); `loop` → `.map` with `key`
- [x] 1.18 Raw `<%- %>` → `dangerouslySetInnerHTML` (v1 default) + flag
- [x] 1.19 Component wrapper, imports for includes, Prettier formatting
- [x] 1.20 `Record<ReactVersion, Emitter>` strategy type (React 19 emitter only; 18 comes in Phase 3, see ADR-008)

**Type inference**

- [x] 1.21 `Inferred` type as data; infer from member access, loops, comparisons
- [x] 1.22 Merge rules (optional, unions, arrays of objects)
- [x] 1.23 Print `type Props`; type-check generated TSX with `ts.createProgram` (cli side)

**Verifier**

- [x] 1.24 Render the old template with `ejs.render` (custom include resolver, browser-safe)
- [x] 1.25 Render the new component: transpile the TSX in memory → `renderToStaticMarkup`
- [x] 1.26 Normalizer: whitespace, attribute order, entities, boolean attrs, self-closing
- [x] 1.27 parse5 DOM diff node by node, with readable diff output

**Test-data maker**

- [x] 1.28 Generate inputs from `Inferred` that hit every branch (empty/non-empty, null, `<&'"`)

**CLI**

- [x] 1.29 `ejs2react file <path> --data <json>` with commander; writes `.tsx` + prints the verify result
- [x] 1.30 Collect 10 open-source fixtures into `fixtures/` + `SOURCES.md`; a snapshot test per fixture
- **Gate:** 10 open-source templates convert and verify, or fail with a clear issue. ✅ Passed 2026-11-27: 15 Express example pages (MIT) convert, type-check and verify (`packages/cli/src/fixtures.test.ts`).

### Phase 2: playground

- [x] 2.1 Vite + React app in `apps/playground` importing `core`
- [x] 2.2 Editor (EJS + sample JSON) → TSX output pane
- [x] 2.3 Live HTML diff view
- [x] 2.4 Deploy to Vercel: live at https://ejs2react.vercel.app, built from `main` on every push (2026-12-25). README has the link and a screenshot (no GIF).
- **Gate:** a public demo link in the README, plus a GIF.

### Phase 3: Level 2 app mode (= v2, see ADR-009)

- [x] 3.0 React 18 emitter + React 18 renderer in the verifier (ADR-008, ADR-030: a workspace package instead of npm aliases)
- [x] 3.1 Route scanner: find `res.render` calls with acorn (follows handlers into other modules)
- [x] 3.2 Mount-path resolution for `app.use('/prefix', router)`; flag dynamic routes
- [x] 3.3 Code classifier (view logic / helper / server data / side effect) + configurable server list. Mostly replaced by ADR-025 (server code stays where it is); `app.locals` helpers that only use browser globals are copied to the client (ADR-028), the others are listed in the report
- [x] 3.4 Lift server data into props; `res.render` → `res.json` under `/api` (runtime middleware, ADR-025)
- [x] 3.5 Router + layout generation (React Router): one catch-all route, links and forms handled client-side; layouts stay spliced (ADR-021)
- [x] 3.6 Vite proxy + Express serving the build
- [x] 3.7 Config: zod schema, `defineConfig()`, layering defaults → file → flags (ADR-029)
- [x] 3.8 `init` wizard (questions 1–3) with @clack/prompts; planned answers shown disabled; JavaScript output built
- [x] 3.9 Build step: `npm install`, `tsc --noEmit`, `vite build` (`ejs2react check`, `convert --check`)
- [x] 3.10 Playwright route comparison (DOM + screenshot): old and new app side by side, GET routes + links crawled (ADR-027)
- [x] 3.11 `MIGRATION_REPORT.html` (routes, pages with per-dataset results, server changes, scanner notes)
- [x] 3.12 Zip (own small writer instead of archiver, ADR-026; excludes `.env`, `.git`, `node_modules`)
- **Gate:** one real open-source Express + EJS app migrates and runs, and its report shows which routes passed. ✅ Passed 2026-11-28: passport/todos-express-password (Unlicense, `fixtures/apps/todos`): 5/5 pages the same in Chrome, and the signed-in flow (18 steps) the same in both apps.

### Phase 4: later

- [x] AI fixer, handoff for one template: `file --handoff` writes `ejs2react-fixes.md`, `verify <template> <component>` proves the answer (2026-11-28, ADR-033)
- [x] AI fixer, handoff in app mode: `convert --handoff` writes one task per page it couldn't convert or verify, `verify --app` proves and adds it (2026-11-28, ADR-034)
- [x] AI fixer, built in, for one template: `file --ai ollama|openai`, each answer checked by `verifyComponent`, at most 3 tries (2026-11-28, ADR-035)
- [x] AI fixer, built in, for a whole app: `convert --ai`, every page that isn't verified, proven before it goes in the app (2026-11-28, ADR-036)
- [x] Wizard question 8 (AI fixer: off · handoff · ollama · openai), saved in the config (2026-11-28, ADR-038)
- [x] Wizard questions 4–6 (CSS, Bootstrap JS, jQuery plugins): "keep" built, the other answers shown as planned (2026-11-28, ADR-041)
- [x] Wizard question 7 (raw HTML: sanitize with DOMPurify · trust · TODO) (2026-11-28, ADR-042)
- [x] Wizard question 9 (package manager from the lockfile: npm, pnpm, yarn; Bun planned) (2026-11-28, ADR-043)
- [x] Library registry (`satisfies`): detection, document-wide libraries loaded once in index.html, the report's libraries section (2026-11-28, ADR-041)
- [x] Next.js target: `output: "nextjs"`, server-rendered pages, Express kept for the API and forms (2026-11-28, ADR-045)
- [x] Handlebars parser (a new parser producing the same IR): `file`/`verify` on `.hbs`, proven against the real engine (2026-11-28, ADR-040)
- [x] Handlebars in app mode: layouts (`{{{body}}}`, hbs's layout.hbs, express-handlebars' layouts/main) spliced into each page (2026-11-28, ADR-044)
- [x] Page-by-page migration: a page that isn't converted stays an EJS page in the new app (2026-11-28, ADR-039)

### Phase 5: hardening on real apps (found by the test pack, 2026-12-25)

The ejs_test_projects pack (5 template sets + a marketplace app we wrote) found these. All but the last are fixed, each with a test; the inference rules are ADR-047. The marketplace is a fixture now (`fixtures/apps/marketplace`), checked page by page and as a whole app.

- [x] `typeof x === 'string'` lists: `string | {…}` types, and the string branch proven (`orString`)
- [x] A type error fails `file` (exit 1) and never prints "✔ Verified"
- [x] `for` over a range of numbers (`i = 1; i <= 5`, `p <= totalPages`)
- [x] `for (const [i, x] of xs.entries())`: the generator prints `xs.entries().map(…)`, which doesn't exist; print `xs.map((x, i) => …)`
- [x] An attribute with text + `<%= undefined %>`: EJS prints "", the template literal prints "undefined" (`href="/p/<%= p.slug %>"`)
- [x] `xs.find(…).name`: EJS assumes it's found; the TSX needs `!` to compile (same throw when it isn't)
- [x] A local `const` holding `xs.filter(…)` loses the element type (`inCategory.map(p => p.slug)` doesn't type `slug` on xs)
- [x] A value only passed to a helper (`formatPrice(o.total)`) is `unknown`, then fails arithmetic elsewhere
- [x] A page that reads `user.name` unguarded gets `user?` because a partial tests `user`: unguarded use in the page should win
- [x] A local lookup object indexed by data (`labels[o.status]`) needs `Record<string, string>`
- [x] `x !== null` makes x optional (`undefined`), not `T | null`
- [x] A value tested _and_ compared with a string (`category ? … : …`, `c.slug === category`) is typed boolean instead of string
- [x] Whitespace after an included inline partial (`<span>` stars) was dropped (it showed up next to a comment on the product page; the comment was innocent)
- [x] When the pages that include a partial fail, `convert` lists the partial as a page
- [x] `switch` around HTML: a plain one becomes an if / else if chain (ADR-048)
- [x] The space next to a `<select>` was dropped, and the proof missed it (the generator and normalizer shared a wrong "block" list); found by the pixel comparison
- [ ] A block element made inline by CSS (`form { display: inline }`): the space next to it is dropped (ADR-020, known limits). Needs a decision: read the CSS, or keep more spaces
- [ ] `--check` can't log in, so pages behind a login only compare the redirect

### Phase 6: a hard app (TeamHub, 2026-12-26)

TeamHub (`fixtures/apps/teamhub`) went from 2 of 17 pages in React to 12, all proven; the other 5 stay EJS.

- [x] The server never sends an object whose fields it doesn't know (passwords in `/api/team`)
- [x] Only proven, type-checked pages go into the app; one bad page can't break the build (ADR-049)
- [x] The fields a helper reads count as the page's data (`isOverdue(task)` needs `task.due`) (ADR-049)
- [x] `<html>`/`<body>` attributes, and `#root` with no box of its own (ADR-051)
- [x] Partials chosen by name (ADR-050), partials that include themselves, `continue` in loops
- [x] `Object.assign(app.locals, helpers)`, `URLSearchParams`, lost spaces, type errors
- [x] The browser check: per-visitor tokens, colors written differently, file downloads, `<body>` attributes
- [x] No icon in the app: index.html says so, or the browser's `/favicon.ico` requests use up one-time messages
- [x] Next.js: a page that stays EJS, a feed or a download goes out as the server sent it
- [x] Run a page's own `<script>`s (Phase 9, ADR-054)
- [ ] `while` around HTML; a function that writes HTML; `</tr><tr>` inside an `if`; `<%= x && 'checked' %>` between attributes
- [ ] `verify --app` for a page with partials chosen by name

### Phase 7: security review and stronger proof (2026-12-26)

- [x] The server sends only what the EJS page read for this request (ADR-052)
- [x] React is proven with that data, and with the app's real helpers
- [x] Browser runtime: marked answers only, no `javascript:` redirects, downloads saved
- [x] AI and generated code can't reach the machine during the proof
- [x] Private keys and API keys stay out of the new project; security headers on the playground; `npm audit` clean
- [ ] Watch pages of other engines (Handlebars) too
- [ ] An outside review, before anyone uses it for something sensitive
- [x] Attack tests on a built Next.js app; 8 holes closed (ADR-053)
- [ ] Next.js: a page over 64 KB runs its route once

### Phase 9: a page's own scripts (2026-12-26)

- [x] They run once, in order, in the Vite and Next.js apps; then real page loads (ADR-054)
- [x] Forms posted by the browser itself get the React app
- [ ] Suggest a `useEffect` version of a small script, for in-app links
