# ejs2react

[![CI](https://github.com/ShehrozEdu/ejs2react/actions/workflows/ci.yml/badge.svg)](https://github.com/ShehrozEdu/ejs2react/actions/workflows/ci.yml)

> Migrate Express + EJS apps to React, and **prove** the converted pages render the same.

**Try it in your browser:** [ejs2react.vercel.app](https://ejs2react.vercel.app). Paste an EJS template, get a React component and the proof.

**Status:** early (0.1). One template (`file`) and whole Express apps (`convert`) work on the apps we test with, checked page by page in Chrome. Read the [limits](#honest-limits) first, and review the result like any other change. Progress: [docs/PROGRESS.md](https://github.com/ShehrozEdu/ejs2react/blob/main/docs/PROGRESS.md).

## The idea

Tools that turn HTML into JSX only fix syntax. They don't understand EJS logic (`<% if %>`, loops, includes), and they can't tell you whether the result is correct.

ejs2react converts each EJS template into a typed React component. Then it **verifies** the result: it renders the old template (with the real EJS engine) and the new component (with `react-dom/server`) using the same data, normalizes both HTML outputs, and diffs the DOM trees.

_AI rewrites it, the tool proves it._ ejs2react converts with rules. What it can't convert goes to a model (`--ai`) or becomes a task for your own AI tool (`--handoff`), and either way the answer is proven before it counts.

## Usage

```bash
# one template, in your Express app's folder (Node 22.12 or newer)
npx ejs2react file views/users/index.ejs

# the whole app: a new folder next to it, your app isn't changed
npx ejs2react convert --out ../my-app-react --check
```

Real output (the page uses `header`/`footer` layout partials from the Express examples):

```text
✔ views/users/index.ejs → ejs2react-out\Index.tsx

✔ Type check passed (tsc, strict).

Verification (generated test data):
  ✔ full: same DOM
  ✔ empty: same DOM
  ✔ single: same DOM

✔ Verified: the React output matches the original template's output for every dataset that rendered.
```

| Option              | Meaning                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `-d, --data <json>` | Your own sample data: a JSON object, or an array of objects. Default: generated data.  |
| `-o, --out <dir>`   | Where to write the `.tsx` files (default `ejs2react-out`).                             |
| `--no-verify`       | Only convert.                                                                          |
| `--no-typecheck`    | Skip type-checking the output.                                                         |
| `--handoff`         | If it can't convert or verify: write `ejs2react-fixes.md` for your own AI tool.        |
| `--ai <provider>`   | If it can't convert or verify: ask `ollama` or an `openai`-compatible API (see below). |

Exit code: `0` verified, `1` a conversion error or a difference, `2` bad usage.

### When ejs2react can't do it: your AI rewrites it, the tool proves it

```bash
npx ejs2react file views/orders.ejs --handoff
```

```text
✘ Could not convert views/orders.ejs
  views/orders.ejs:3:17  UNSUPPORTED_BLOCK  This `while` contains HTML, which can't be converted yet. …

✎ Wrote ejs2react-fixes.md: a task for your own AI tool. When it has written ejs2react-out/Orders.tsx, prove it with:
  npx ejs2react verify views/orders.ejs ejs2react-out/Orders.tsx --data ejs2react-out/Orders.data.json
```

`ejs2react-fixes.md` holds the template, its partials, why it failed, and the rules the check applies (with the generated code, the data and each difference when the component converted but doesn't verify). Give it to any AI tool. `verify` then renders the EJS and the answer with the same data, type-checks it, and shows each difference until there are none:

```text
Verification (your data):
  ✘ data[0]: 2 difference(s)
      table > tbody > tr[1]: attribute class "paid" became "due"
      table > tbody > tr[2]: attribute class "due" became "paid"
  ✔ data[1]: same DOM
```

Or let ejs2react ask a model itself, with ollama or any OpenAI-compatible API (OpenAI, Groq, OpenRouter…):

```bash
npx ejs2react file views/orders.ejs --ai ollama --model qwen2.5-coder
EJS2REACT_AI_KEY=… npx ejs2react file views/orders.ejs --ai openai --base-url https://api.groq.com/openai/v1 --model llama-3.3-70b-versatile
```

Each answer is rendered, compared and type-checked, and the differences go back to the model, at most 3 tries. Set `EJS2REACT_AI_LOG=<file>` to keep the conversation. When the model writes the test data, ejs2react adds its own edge cases (empty lists, missing values, `& < > ' "`). Tried with ollama: `qwen2.5-coder:14b` fixed all three test templates, `qwen2.5-coder:7b` two of three; the one it couldn't fix was handed to a person (ADR-046). Only a proven answer is written; otherwise you get `ejs2react-fixes.md`. The key is read only from `EJS2REACT_AI_KEY`. What's sent: the template, its partials, ejs2react's own code and the test data (your `--data`, if you gave it) (ADR-035).

`verify` works for any component, AI-written or not. It generates the test data when ejs2react can read the template; otherwise it needs `--data` (the task asks the AI tool to write it). Nothing is sent anywhere: the AI tool is yours (ADR-033).

### A whole app

```bash
npx ejs2react convert path/to/express-app --out converted   # or --out app.zip
cd converted && npm install && npm run dev
```

`convert` finds the Express app (JavaScript or TypeScript), converts and verifies every view, and writes a React + Express project with `MIGRATION_REPORT.html`. It uses the project's package manager (npm, pnpm or yarn, from its lockfile). Your server code is copied unchanged plus one line: a middleware that answers `/api/<path>` with the data your route would have rendered (only the fields the template reads) and serves the React build. The React app asks `/api` for each URL and renders the converted page, so routes, sessions, middleware and error handlers keep working (ADR-025). A page ejs2react couldn't convert stays an EJS page in the new app: the server renders it as before, and links to and from it work, so you can move to React one page at a time (ADR-039).

Add `--check` (or run `ejs2react check` in the new folder) to install, type-check and build it, then run the old and the new app side by side and compare every page in Chrome or Edge: content, title, stylesheets, redirects, browser errors and a pixel-exact screenshot (ADR-027). The apps we test with pass: five Express examples and a small blog (29 pages), and four larger apps we wrote to be difficult. Results per run are in [docs/PROGRESS.md](https://github.com/ShehrozEdu/ejs2react/blob/main/docs/PROGRESS.md).

Only pages that are proven and type-check go into the React app; the others stay EJS, with the reason and a draft in `ejs2react-drafts/` (ADR-049).

Helper functions in `app.locals` (like `formatDate`) are copied to the browser when they only use what a browser has (ADR-028). A function that only works on the server, like i18next's `t("login.title")`, stays there: the server sends each page the answers it needs (ADR-062).

Front-end libraries are recognized from the templates' script and link tags: jQuery, Bootstrap's bundle and others that work on the whole page load once in the new app's `index.html` (React doesn't run a `<script src>` it renders), and plugins a page has to start itself (Chart.js, Select2, DataTables…) are listed in the report with their React alternatives (ADR-041).

Add `--handoff` and every page that didn't convert or doesn't verify gets a task for your own AI tool: `ejs2react-fixes.md` lists them, and the report links each page to its task. Each task ends with the command that proves the answer, run in the new folder:

```bash
npx ejs2react verify apps/server/views/orders.ejs apps/web/src/pages/Orders.tsx --app --data ejs2react-fixes/Orders.data.json
```

`--app` compares the page without `<html>`/`<body>` (the app has those) and, once it verifies, adds it to the app: `views.ts` renders it, and the server sends it only the fields its test data has (ADR-034).

Or `convert --ai ollama|openai --model <name>`: a model fixes each of those pages during the conversion, with the same proof and at most 3 tries per page. Pages it can't fix get a task file. The report marks every page the AI wrote and shows the AI's test data (ADR-036).

### Settings

```bash
npx ejs2react init path/to/express-app        # asks 4 questions, saves ejs2react.config.ts
npx ejs2react convert path/to/express-app --language javascript   # flags win over the file
```

`ejs2react.config.ts` sets `output`, `react`, `language`, `out`, `verify` and the AI fixer: `ai` (`"off"`, `"handoff"`, `"ollama"` or `"openai"`), `aiModel`, `aiBaseUrl` (validated, so typos are errors; the API key is never in it, only in `EJS2REACT_AI_KEY`). `language: "javascript"` writes `.jsx`: the verified TSX with the types removed. `react: 18` verifies with React 18 itself and gives the app React 18 + react-router 7 (ADR-030). `output: "nextjs"` writes a Next.js 16 front end instead of Vite: every page is rendered on the server, and the Express app keeps the API, form posts, sessions and redirects (ADR-045). React-only output is planned; `init` shows it, but it can't be picked yet.

### Playground

Live at **[ejs2react.vercel.app](https://ejs2react.vercel.app)** (deployed from `main` on every push). To run it locally, `npm run dev -w @ejs2react/playground` opens a page where you paste EJS and see the TSX, the proof and both HTML outputs side by side. Everything (parser, generator, EJS, TypeScript, React) runs in the browser.

![The playground: an EJS form on the left, verified on the right](https://raw.githubusercontent.com/ShehrozEdu/ejs2react/main/docs/playground.png)

A link like `…/#form` opens one of the examples directly.

## What it handles

- `<%= %>`, `<%- %>`, `<% %>`, comments, `<%%` literals, `-%>` / `<%_ _%>` trimming (tested against real EJS output)
- `if / else if / else`, `for…of`, `for…in`, `.forEach` / `.map`, counted `for (let i…)` loops → ternaries and `.map` with keys
- EJS inside attribute values, boolean attributes, `class`/`for`/`style`/`tabindex`… mapping, form fields as `defaultValue`
- Attributes written by EJS: `<%= sel ? 'selected' : '' %>` and `<% if (done) { %>checked<% } %>` become `selected={…}`, `defaultChecked={…}`
- `include()` (and the old `<% include x %>`): balanced partials become components; header/footer _layout_ partials are spliced into the page
- Props types inferred from how the template uses its data (including `||` defaults and dates); generated code type-checks under `strict`
- Test data that hits each branch: full, empty, single, with `& < > ' "` in strings
- **Handlebars** (`.hbs`, `.handlebars`) too: `{{#if}}`/`{{else if}}`/`{{#unless}}`, `{{#each}}` (with `@index`, `../`, block params, `{{else}}`), `{{#with}}`, `{{{raw}}}`, `~`, partials as components, helpers as props, proven against the real Handlebars engine. Other block helpers and `@key` are reported, not guessed. Layouts (`{{{body}}}`) are spliced into each page: `convert` finds hbs's `layout.hbs` and express-handlebars' `layouts/main`, and `file` takes `--layout <file>` (ADR-044).

The fixtures include 15 pages from the official Express examples (MIT). All of them convert, type-check and verify (see [fixtures/SOURCES.md](https://github.com/ShehrozEdu/ejs2react/blob/main/fixtures/SOURCES.md)).

## Honest limits

- This is proof by testing, not mathematical proof: the pages match for the tested inputs. The report lists the parts of each page that no test data reached (ADR-080).
- Some EJS can't become JSX, such as an element opened inside one `if` and closed after it, a tag name from EJS, or attributes built at runtime (`<input <%= attrs %>>`). The tool reports these with file and line and never guesses.
- `selected` on `<option>` is kept as is. It renders the same, but React warns and prefers `<select defaultValue>`; the CLI shows that warning.
- A value the template only prints (`<%= x %>`) is taken to be text or a number, and typed so. React shows a boolean, a list or a date differently (EJS: `true`, `a,b`). `file` names these fields; prove them with `--data`. In a converted app the server sends them as the text EJS prints, except when the page also tests the value or gives it to a function (ADR-056).
- Inline `onclick="…"` handlers are kept as strings and put back on the element by a ref, with a warning that suggests a React prop (ADR-031). Raw `<%- %>` output becomes `dangerouslySetInnerHTML` with a warning; with `rawHtml: "sanitize"` (`init` question 7) it goes through DOMPurify first, and `"todo"` leaves a TODO in the code (ADR-042).
- Templates ejs2react can't convert (a `while` around HTML, say) aren't guessed: `--handoff` writes the task for your AI tool, and `verify` proves its answer. When the AI's test data comes from the AI too, read it: the proof only covers the branches that data runs. In app mode that data also decides which fields the server sends the page; `verify --app` warns about a field that never has a value (if it turns out to be an object, the page is served as EJS).
- A template without `<!DOCTYPE html>` is drawn in quirks mode, and the React app can't be: margins and sizes can differ. `check` says when that's the reason; adding the doctype to the template fixes it.
- Whitespace is compared the way a browser shows it: a space next to a block element, or at an element's edge, doesn't count.
- A page's own scripts (`<script src="/js/app.js">`, inline `<script>`) run once React has the page on screen, in the same order as before. From then on, links and forms on that page are real page loads, like in the old app; pages without scripts keep React's in-app links. If React draws part of a page again (after you add state to it), it doesn't know about changes a script made there. A `<script>` inside raw HTML (`<%- html %>`) doesn't run in the Vite app (ADR-054).
- A CSS rule like `body > main` doesn't match in the React app: `<div id="root">` is in between (ADR-051).
- App mode (`convert`) is new. The browser check visits GET pages only; forms aren't submitted (form flows were checked by hand on the blog app). Helpers that are npm packages (`require('pluralize')`) are imported in the React app; helpers that need server code (a config object, `fs`) stay on the server, which sends their answers. Page data goes into such a function too; data the old page didn't show is a placeholder in the browser. When that can't be done for some data, that request gets the EJS page (ADR-070, ADR-078).
- A page that fails in the browser is loaded again as the EJS page, and the server logs which one (ADR-081). After a form post the visitor gets a message instead, because loading it again would send the form twice.
- Back to a form that was already sent doesn't fill it in again in the Vite app.

## Security

Converting an app shouldn't make it less safe. The converted server sends the browser only the fields the EJS page read for that request, and each risk we found has a test. `convert` runs the project's own code, so only use it on code you trust. Every page `/x` also answers at `/api/x`: a proxy rule that blocks one must block both. Details and known limits: [SECURITY.md](https://github.com/ShehrozEdu/ejs2react/blob/main/SECURITY.md).

## Docs

- [Plan and roadmap](https://github.com/ShehrozEdu/ejs2react/blob/main/docs/PLAN.md)
- [Design decisions](https://github.com/ShehrozEdu/ejs2react/blob/main/docs/DECISIONS.md)

## License

[MIT](https://github.com/ShehrozEdu/ejs2react/blob/main/LICENSE)
