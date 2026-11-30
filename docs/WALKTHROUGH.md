# Walkthrough: every module, explained

Interview prep for ejs2react. One section per module, in pipeline order:
**ir → parser → html → generate → infer → verify → cli**. Part 2 covers Phase 4: **AI fixer → page by page → Handlebars → libraries and setup → Next.js**.

Each section has the idea with a tiny example, the key lines (click through and read them), and 1–2 questions. Answers are folded under the questions: answer first, then open them. Every example output below was produced by running the real code (2026-11-28).

```
EJS source
  │  parser   tokenize (EJS tags) → blocks (if/loops, via acorn) ─┐
  │  html     state machine over the chunks → IR tree  ◄──────────┘
  ▼
IR (Node[])
  │  infer     how the data is used → Props type (Shape)
  │  generate  IR → JSX string → Prettier → .tsx
  ▼
React component ──► verify: render old EJS + new React with the same test data,
                    normalize both DOMs, diff them
cli: files, config, whole-app scan, server/web project, browser check (Node only)
```

---

## 1. IR: `packages/core/src/ir/`

**Idea.** The IR is a tree that sits between EJS and React. The parser only produces it, and the generator only consumes it. A Handlebars parser later would produce the same tree.

`<b class="btn <%= size %>"><%= name %></b>` becomes:

```ts
{ kind: "element", tag: "b",
  attrs: [{ name: "class", value: [{ kind: "text", value: "btn " }, { kind: "expr", code: "size", escaped: true }] }],
  children: [{ kind: "expr", code: "name", escaped: true }] }
```

**Key lines:**

- [types.ts:43-62](../packages/core/src/ir/types.ts#L43-L62): `Node` is a **discriminated union**. Checking `kind` narrows the type, so after `if (n.kind === "loop")` you may read `n.item`.
- [types.ts:72](../packages/core/src/ir/types.ts#L72): `assertNever(value: never)` sits in every `default:`. If a kind isn't handled, the value isn't `never` and the build fails. At runtime it throws, the one deliberate exception to "errors are values".
- [walk.ts:4-20](../packages/core/src/ir/walk.ts#L4-L20):
  - `Node["kind"]` is an indexed access type.
  - `NodeOf<K> = Extract<Node, { kind: K }>` picks out one shape.
  - `Visitor<R>` is a mapped type with one handler per kind.
  - `visit` needs one cast, because TypeScript can't link `node.kind` to the matching handler (a correlated union).
- [result.ts](../packages/core/src/result.ts): `Result<T, E>` narrows on `ok`. `ok()` returns `Result<T, never>`, and `err()` returns `Result<never, E>`.

**Q1.** You add `| { kind: "comment"; text: string; loc: Loc }` to `Node` and change nothing else. What does `tsc` say?

<details><summary>Answer</summary>

Every `switch` on `kind` errors at its `assertNever(node)` line, because `node` is now the comment shape, not `never`. Every object written as a `Visitor<R>` errors too, because the `comment` handler is missing. The compiler gives you the to-do list.

</details>

**Q2.** Why does `ok()` return `Result<T, never>` and not `Result<T, unknown>`?

<details><summary>Answer</summary>

`never` can be assigned to every type, so `Result<T, never>` fits a function declared to return `Result<T, Issue>`. `unknown` can't be assigned to `Issue`, so that version would not compile.

</details>

---

## 2. Parser: `packages/core/src/parsers/` (EJS side)

**Idea.** There are three passes:

1. **Tokenize** EJS tags into text, output and scriptlet tokens.
2. **Find the blocks**: work out which text sits inside which `if` or loop.
3. **Build the HTML tree** (section 3).

Step 2 uses a trick (ADR-019). Each text or output token is replaced by a marker call `__chunk(i);`, and the result is joined with the scriptlet code into one JS program. That program is parsed with **acorn** (a real JS parser). Wherever a marker lands in the AST, that's where the chunk belongs. Nobody has to write a parser for `{` and `}`.

```ejs
<% if (user) { %><b><%= user.name %></b><% } %>
```

Tokens: `0 scriptlet " if (user) { "`, `1 text "<b>"`, `2 output user.name`, `3 text "</b>"`, `4 scriptlet " } "`. The marker program:

```js
if (user) {
  __chunk(1);
  __chunk(2);
  __chunk(3);
}
```

acorn finds an `IfStatement` with markers 1–3 in its body, so the result is `if(test "user") → [chunk 1, 2, 3]`. The final IR:

```json
[
  {
    "kind": "if",
    "test": "user",
    "then": [
      {
        "kind": "element",
        "tag": "b",
        "children": [{ "kind": "expr", "code": "user.name", "escaped": true }]
      }
    ]
  }
]
```

**Key lines:**

- [tokenize.ts:25](../packages/core/src/parsers/ejs/tokenize.ts#L25): one regex with every EJS delimiter. The longer ones come first, so `<%=` isn't read as `<%`.
- [tokenize.ts:114](../packages/core/src/parsers/ejs/tokenize.ts#L114): EJS has no nesting, so the next delimiter after an open tag must be a close tag. Otherwise the result is `UNCLOSED_TAG`.
- [tokenize.ts:151](../packages/core/src/parsers/ejs/tokenize.ts#L151): `const never: never = tag` is the same exhaustiveness idea, applied to a union of strings. `isOpenTag(tag): tag is OpenTag` is a **type predicate**.
- [blocks.ts:64](../packages/core/src/parsers/ejs/blocks.ts#L64) and [blocks.ts:85](../packages/core/src/parsers/ejs/blocks.ts#L85): build the marker program, then parse it.
  - acorn throws on bad syntax. The `try/catch` turns that into a `JS_SYNTAX_ERROR` value.
  - `toSource` maps the error position back to the template's own line and column.
- [blocks.ts:137](../packages/core/src/parsers/ejs/blocks.ts#L137): `statement()` decides what each JS statement becomes:
  - a marker becomes a chunk;
  - code with no marker inside becomes a plain `code` node;
  - `if`, `for…of`, `for…in`, a counted `for`, and `forEach`/`map` become `if`/`loop` flows;
  - anything else is `UNSUPPORTED_BLOCK`.
- [locate.ts](../packages/core/src/parsers/locate.ts): a character offset becomes a 1-based line and column, using a binary search over the offsets where lines start.
- [parse.ts:20](../packages/core/src/parsers/parse.ts#L20): the pipeline. Each step does `if (!x.ok) return x;`.

**Q1.** Why does `<% while (x) { %><li>a</li><% } %>` fail, while `<% while (x) { i++ } %>` converts fine?

<details><summary>Answer</summary>

The second `while` has no `__chunk` marker inside, so it's kept as a plain `code` node. The first one wraps HTML, and a `while` that produces HTML has no JSX form yet, so the result is `UNSUPPORTED_BLOCK`. Both outputs are real:

```
{"code":"UNSUPPORTED_BLOCK","message":"This `while` contains HTML, which can't be converted yet. …"}
[{"kind":"code","code":"while (x) { i++ }"}, {"kind":"element","tag":"p",…}]
```

</details>

**Q2.** In `parseTemplate`, `if (!tokens.ok) return tokens;` returns a `Result<EjsToken[], Issue>` from a function declared as `Result<Node[], Issue>`. Why does that compile?

<details><summary>Answer</summary>

It's narrowing. After `!tokens.ok`, `tokens` is `{ ok: false; error: Issue }`. That shape has no `T` in it, so it's also a valid `Result<Node[], Issue>`.

</details>

---

## 3. HTML: `packages/core/src/parsers/html/build.ts` + `src/html/elements.ts`

**Idea.** In EJS, HTML is cut into pieces. `<ul>` can sit in one chunk and `</ul>` in another, and `class="btn <%= size %>"` is text, then output, then text. So the HTML reader is a **character-by-character state machine** whose state carries over from one chunk to the next. An output token that arrives in the `attrValueDouble` state becomes part of an attribute value. One that arrives in `data` becomes a child node.

Each if/loop branch gets **its own builder with its own element stack**. JSX needs every element to open and close inside the same branch, and a separate stack makes a violation easy to detect.

```
<a class="btn <%= size %>">Go</a>
  → attrs: [{ name: "class", value: [text "btn ", expr size] }]

<input <% if (on) { %>checked<% } %>>
  → attrs: [{ name: "checked", value: null, when: "on" }]     (a conditional attribute)

<% if (a) { %><div><% } %></div>
  → UNBALANCED_HTML: "<div> (line 1) opens inside an if/loop block but closes outside it."
```

**Key lines:**

- [build.ts:103](../packages/core/src/parsers/html/build.ts#L103): `type State` is a union of string literals that does the job of an enum.
- [build.ts:141](../packages/core/src/parsers/html/build.ts#L141): `buildSequence` switches on the Flow kind and ends with `const never: never = f`. If/loop bodies recurse, and each body gets a new `SequenceBuilder`, so each has a new stack.
- [build.ts:210](../packages/core/src/parsers/html/build.ts#L210): `SequenceBuilder` stores the first error in `this.error`. The per-character methods don't each return a `Result`. Instead, `buildSequence` checks `if (b.error) return err(b.error)` after every flow. That keeps errors as values without wrapping every character.
- [build.ts:256](../packages/core/src/parsers/html/build.ts#L256): an `if` inside a tag.
  - Between attributes, it becomes conditional attributes (`when`).
  - Inside an attribute value, it becomes a ternary string, built with `reduceRight`.
- [build.ts:604](../packages/core/src/parsers/html/build.ts#L604): `openTag` follows the browser's rules:
  - implied end tags (`AUTO_CLOSE`: `<li>a<li>b` makes two siblings);
  - void elements are never pushed onto the stack;
  - `<script>`, `<style>`, `<textarea>` and `<title>` switch to raw text.
- [build.ts:552](../packages/core/src/parsers/html/build.ts#L552): `finish()` reports `UNBALANCED_HTML` for anything still open whose end tag can't be left out.
- [elements.ts](../packages/core/src/html/elements.ts): `BLOCK_ELEMENTS`, `BOOLEAN_ATTRIBUTES` and `PRESERVE_WHITESPACE` are shared by the generator and the verifier's normalizer, so both sides apply the same whitespace rules. They're typed `ReadonlySet`.
- `constructor(private readonly locate: Locator, …)` uses **parameter properties**: declaring and assigning a field in one go.

**Q1.** Why does every if/loop branch get its own `SequenceBuilder`?

<details><summary>Answer</summary>

A branch becomes one JSX expression (`cond ? <div>…</div> : null`), so an element can't start in the branch and end after it. With its own stack, anything still open when the branch ends is caught by `finish()`, and that is the `UNBALANCED_HTML` error.

</details>

**Q2.** What does `<ul><li>a<li>b</ul>` become, and which tables make that work?

<details><summary>Answer</summary>

It becomes a `<ul>` with two sibling `<li>`s. `AUTO_CLOSE.li = ["li"]` closes the first `<li>` when the second one opens. `OPTIONAL_END` contains `li`, so `</ul>` may close over the open `<li>` without an error.

</details>

---

## 4. Generate: `packages/core/src/generate/`

**Idea.** The generator turns the IR into a **JSX string** (ADR-006: a string printer, not an AST builder). Prettier then formats it. If Prettier can't parse the result, the generator is wrong, and the error is `GENERATE_FAILED`. The work is split across three files:

- `jsx.ts` prints nodes.
- `attributes.ts` prints attributes.
- `component.ts` assembles the file.

```ejs
<% if (users.length === 0) { %><p>No users</p><% } else { %><p><%= users.length %> users</p><% } %>
```

```tsx
return users.length === 0 ? <p>No users</p> : <p>{users.length} users</p>;
```

**Key lines:**

- [jsx.ts:86](../packages/core/src/generate/jsx.ts#L86): `child()` switches on `Node["kind"]` and ends with `assertNever`. This is where the IR design pays off.
- [jsx.ts:162](../packages/core/src/generate/jsx.ts#L162): `if` becomes `test ? then : else`, never `&&`.
- [jsx.ts:169](../packages/core/src/generate/jsx.ts#L169): a loop becomes `list.map((item, index) => …)` with `key={index}`. A single root element gets the key itself; several roots get a `<Fragment key>`, which also adds the import.
- [jsx.ts:131](../packages/core/src/generate/jsx.ts#L131): `hoisted()` handles code nodes.
  - `<% const total = items.length %>` becomes a statement before `return`.
  - Code that isn't a declaration gets a `KEPT_CODE` warning.
  - Inside a branch, the code goes into an IIFE `(() => { …; return … })()`.
- [jsx.ts:195](../packages/core/src/generate/jsx.ts#L195): `element()` handles the special cases:
  - `<script>`/`<style>` get `dangerouslySetInnerHTML`;
  - `<textarea>` content becomes `defaultValue`;
  - a lone `<%- raw %>` becomes the element's innerHTML;
  - inline handlers are collected into `ref={inlineHandlers({…})}` (ADR-031).
- [attributes.ts:86](../packages/core/src/generate/attributes.ts#L86): `printAttribute`, one rule after another:
  - `on*` handlers go to a ref;
  - `key`/`ref` attributes are dropped with a warning;
  - boolean attributes are printed bare;
  - names are renamed (`class` → `className`);
  - form values become uncontrolled (`value` → `defaultValue`);
  - numeric props get numbers (`tabIndex={1}`);
  - names that aren't valid JSX get the `{...{ "@x": … }}` spread.
- [component.ts:71](../packages/core/src/generate/component.ts#L71): `EMITTERS: Record<ReactVersion, Emitter>`. Add `"20"` to `ReactVersion` and this table stops compiling until you write its emitter.
- [component.ts:103](../packages/core/src/generate/component.ts#L103): `generateComponent` infers the props, prints the body, emits the file, then runs `prettier.format`. Prettier's error is caught, so the function still returns a `Result`.

**Q1.** Why `cond ? <p/> : null` and not `cond && <p/>`?

<details><summary>Answer</summary>

If `cond` is `0`, `0 && <p/>` evaluates to `0`, and React prints "0" on the page. EJS prints nothing. A ternary with `null` prints nothing as well.

</details>

**Q2.** Why does `<input value="<%= q %>">` become `defaultValue={q}`, while `<input type="submit" value="Save">` keeps `value`?

<details><summary>Answer</summary>

In React, `value` without `onChange` makes a read-only controlled field, so the user can't type into it. `defaultValue` is an initial value, which is how HTML treats `value`. Submit, reset, button, image and hidden inputs aren't edited by the user, and React in the browser ignores `defaultValue` on submit/reset buttons, so they keep `value`. This is the real output:

```tsx
<input defaultValue={q} />
<input type="submit" value="Save" />
```

</details>

---

## 5. Infer: `packages/core/src/infer/` + `src/testdata/make.ts`

**Idea.** The props type comes from **how the template uses the data**:

1. Every JS expression in the IR is parsed with acorn.
2. Each use leaves **facts** on a data path. `users` is looped over, `users[].name` is printed, `count > 0` means a number, and `if (user)` tests `user`.
3. The facts are resolved into `Inferred`, a type stored as plain data, which is then printed as TypeScript.

The same `Inferred` also produces the test data.

```ejs
<% users.forEach(function (u) { %><li><%= u.name %></li><% }) %><% if (count > 0) { %>x<% } %>
```

```ts
{
  count: number;
  users: {
    name: string | number;
  }
  [];
}
```

**Key lines:**

- [infer.ts:32](../packages/core/src/infer/infer.ts#L32): `class Facts` holds mutable evidence: a `hints` Set, a `fields` Map, an `element` (for arrays) and a `tested` flag. `items()` uses `??=` to create the element on first use.
- [infer.ts:173](../packages/core/src/infer/infer.ts#L173): `Scope` keeps locals. The loop item `u` is declared as an **alias** of `users`' element Facts, so `u.name` records a fact on `users[].name`. `lookup` walks up the parent scopes. Locals never become props.
- [infer.ts:220](../packages/core/src/infer/infer.ts#L220): `node()` switches on the IR kind, with `assertNever`. The position decides the usage: printed, attribute, tested or looped.
- [infer.ts:312](../packages/core/src/infer/infer.ts#L312): `values()`. In `name || "anon"`, `name` is both printed and tested, which makes it `name?: string | number`.
- [infer.ts:424](../packages/core/src/infer/infer.ts#L424): `use()` reads facts from the AST:
  - an identifier becomes a root fact (unless it's a local or a global);
  - `a.b` becomes a field;
  - `.length` becomes the `lengthy` hint;
  - method names give hints: `toUpperCase` means string, `toFixed` number, `getFullYear` date;
  - a call `f(x)` means `f` is a function.
- [infer.ts:687](../packages/core/src/infer/infer.ts#L687): `resolve()` turns hints into one type, in priority order. A field is optional when it's tested and isn't a boolean.
- [types.ts:4](../packages/core/src/infer/types.ts#L4) and [types.ts:91](../packages/core/src/infer/types.ts#L91):
  - the `Inferred` union, with `printType` switching over it (using `never`);
  - `printable` prints as `string | number`;
  - `function` prints as `(...args: any[]) => any`, the one `any` in the output, with a comment explaining why.
- [types.ts:30](../packages/core/src/infer/types.ts#L30) and [types.ts:74](../packages/core/src/infer/types.ts#L74):
  - `mergeInferred` combines two pieces of evidence about the same value;
  - `combineShapes` merges a page with its partials, which share the same data.
- [make.ts:16](../packages/core/src/testdata/make.ts#L16): three datasets.
  - `full`: everything filled, with `TRICKY_STRING = Tom & "Jerry" <b>'s</b>` to test escaping.
  - `empty`: empty lists, `false`, and optional values left `undefined`.
  - `single`: one of each.

  Optional keys stay present as `undefined`, because EJS runs inside `with (locals)`, where a missing key throws a ReferenceError.

**Q1.** `<% if (user) { %><%= user.name %><% } %>`: what is `user`'s type?

<details><summary>Answer</summary>

`user?: { name: string | number }`. It has a field, so it's an object. It's tested and isn't a boolean, so it's optional. `name` is only ever printed, so it's `string | number`. This is the real output.

</details>

**Q2.** Why is `Facts` a mutable class while `Inferred` is plain, immutable data?

<details><summary>Answer</summary>

Evidence comes from many places that must share one object per data path. The loop item `u` and `users`' element are the same `Facts` object, and a mutable object makes that sharing easy. The result, on the other hand, is something to print, merge, compare in tests and generate test data from, and plain data is easy to do all of that with.

</details>

---

## 6. Verify: `packages/core/src/verify/`

**Idea.** The old template and the new component are rendered with the **same data** and compared:

- **Old side:** the real EJS engine renders the template.
- **New side:** the generated TSX is transpiled in memory, run with a tiny module loader, and rendered with `renderToStaticMarkup`.
- **Normalize:** both HTML strings are parsed with parse5, the way a browser would parse them, and then cleaned up with the same steps.
- **Diff:** the two trees are compared node by node.

All of this is browser-safe, so the playground runs it.

```
EJS:   <ul>\n  <li>a</li>\n  <li>b</li>\n</ul>
React: <ul><li>a</li><li>B</li><li>c</li></ul>
diffs: ul > li[2] > text(): text "b" became "B"
       ul > li[3]: extra <li>
```

The whitespace difference is gone after normalizing, because a browser doesn't show it. Only the visible differences are left.

**Key lines:**

- [verify.ts:29](../packages/core/src/verify/verify.ts#L29): `DatasetResult` has four statuses. A dataset is `skipped` when the **old** template throws, because then there's nothing to compare.
- [verify.ts:93](../packages/core/src/verify/verify.ts#L93): `verified` requires at least one comparison and all comparisons equal. Zero comparisons is not "verified" (the rule "never invent results").
- [render-ejs.ts:13](../packages/core/src/verify/render-ejs.ts#L13):
  - templates come in as a path → source map;
  - a custom `includer` serves partials from that map, so no `fs` is needed;
  - `rewriteIncludes` makes include paths absolute from the root.
- [render-react.ts:61](../packages/core/src/verify/render-react.ts#L61): a CommonJS loader in about 30 lines.
  - `ts.transpileModule` turns each TSX module into JS.
  - `new Function("require", "module", "exports", js)` runs it.
  - `require` maps `react`, `react/jsx-runtime` and relative paths.
  - Each module is cached _before_ it runs, so import cycles work.
  - `console.error` is captured, because that's where React reports its warnings. It's restored in `finally`.
- [render-react.ts:29](../packages/core/src/verify/render-react.ts#L29): in `ReactRuntime`, the field `renderToStaticMarkup: (element: never) => string` uses **contravariance**: a function that takes `never` accepts any real renderer, React 18's or 19's.
- [normalize.ts:46](../packages/core/src/verify/normalize.ts#L46): normalizing does these things:
  - parse5 parses like a browser, so `<p><div>` gets fixed up the same way on both sides;
  - `cleanChildren` collapses and trims whitespace only where it isn't visible;
  - boolean attributes and styles are normalized;
  - `<head>` children are put in a fixed order;
  - `dropInjectedPreloads` removes the image preloads that React 19 adds.
- [diff.ts:89](../packages/core/src/verify/diff.ts#L89): `align()` runs an LCS (longest common subsequence) on child signatures, so one extra `<li>` gives one diff instead of shifting every later one. `childPath` builds readable paths like `ul > li[2]`.
- [convert.ts:89](../packages/core/src/convert.ts#L89): `convertTemplate` ties all of Level 1 together:
  1. parse the page and its partials;
  2. infer props per template, partials included;
  3. generate one component per template;
  4. verify.

**Q1.** Why compare parsed and normalized trees instead of the two HTML strings?

<details><summary>Answer</summary>

The strings differ in ways nobody can see: `disabled=""` vs `disabled`, `&#39;` vs `&#x27;`, line breaks between blocks. Parsing like a browser and comparing trees leaves only differences a user could see. Both sides go through **the same** steps, so normalizing can't hide a change that exists on one side only.

</details>

**Q2.** With one dataset, the old EJS template throws. What's the status, and is the page "verified"?

<details><summary>Answer</summary>

The status is `skipped`, and the dataset isn't counted as compared. If every dataset is skipped, `verified` is `false`. Nothing was proven, so the tool doesn't claim anything.

</details>

---

## 7. CLI: `packages/cli/`

**Idea.** The CLI is a Node-only shell around core. It reads files, loads the config, writes output and runs browsers. Core never touches `fs`. It gets everything through parameters, such as `ConvertInput.load`.

There are four commands (`init`, `file`, `convert`, `check`). Each is a `runX(…, io): Promise<number>` that returns the exit code.

App mode (`convert`) runs these steps:

1. **Scan:** a static analysis of the Express code with acorn, which follows `require`s across files.
2. **Convert:** core converts every template.
3. **Generate the project:** `apps/server` (the original app plus one inserted line) and `apps/web` (Vite plus a small runtime).
4. **Write** a folder or a zip.

`check` then opens the old app and the new one in Chrome and compares them.

**Key lines:**

- [cli.ts](../packages/cli/src/cli.ts): the `bin` entry. It's three lines with a top-level `await`; all the logic lives in `program.ts`, where tests can reach it.
- [program.ts:42](../packages/cli/src/program.ts#L42): `typed<K extends string>()` collects only the flags the person actually typed (`getOptionValueSource === "cli"`), so a flag's default can't override the config file.
- [config.ts:15](../packages/cli/src/config.ts#L15): the zod schema covers `init` questions 1–3. `.strict()` turns a typo into an error. `z.input` is what a person writes (everything optional); `z.output` is the result after defaults.
- [file.ts:36](../packages/cli/src/commands/file.ts#L36): `runFile` does Level 1:
  - calls `convertTemplate` with a `load` that uses `readFileSync`;
  - writes the `.tsx` files;
  - type-checks them for real ([typecheck.ts:24](../packages/cli/src/typecheck.ts#L24), `ts.createProgram`);
  - prints the diffs;
  - returns 0 (it worked), 1 (conversion failed or not verified) or 2 (bad usage).
- [convert.ts:54](../packages/cli/src/commands/convert.ts#L54): `runConvert` has six numbered steps: read, scan, convert, generate, write, summary. It never copies `.env`, `node_modules` or `.git`.
- [scan.ts:97](../packages/cli/src/app/scan.ts#L97): `Binding` is a tagged union for "what does this name mean". It can be `express`, a router, a module, an import or a value, and the scanner follows it from file to file. Anything only known at runtime is reported (`DYNAMIC_ROUTE`), never guessed.
- [generate.ts:76](../packages/cli/src/app/generate.ts#L76): `generateApp` builds the output as `Map<path, contents>`. The only edit to the user's server is `require("./ejs2react/server.cjs")(app);`, inserted right after `const app = express()`.
- [ejs2react-server.cjs:56](../packages/cli/runtime/server/ejs2react-server.cjs#L56): the server runtime.
  - It replaces `res.render`, so `/api/<path>` runs the **original** route and answers `{ view, data }` as JSON.
  - Every other request gets the React build.
  - `EJS2REACT_MODE=original` turns all of it off, and the old app runs exactly as before.
- [browser-check.ts:336](../packages/cli/src/app/browser-check.ts#L336): `checkPages` compares each page in Playwright (ADR-032):
  - loads the old page twice and ignores what changes by itself (CSRF tokens);
  - loads the new page;
  - reaches each page again through an in-app link click;
  - compares DOM, title, stylesheets, focus and pixels, with a tolerance equal to the old page's own self-diff.

**Q1.** Core has to read partial templates but may not import `fs`. How does it get them?

<details><summary>Answer</summary>

Through a parameter. `ConvertInput.load: LoadTemplate` is a callback `(path) => string | undefined`. The CLI passes one that calls `readFileSync`, and the playground passes one that reads the open editor tabs. Core only depends on the function's type (dependency inversion).

</details>

**Q2.** Why do the `runX` functions take `io` and return a number, instead of calling `console.log` and `process.exit`?

<details><summary>Answer</summary>

So tests can call them directly. A test passes `print: (l) => lines.push(l)`, then checks the returned exit code and the lines, with no child process. `process.exit` would also stop the test runner itself. Only `cli.ts` touches the real process.

</details>

---

# Part 2: Phase 4

Five more sections, for what came after v1: **AI fixer → page by page → Handlebars → libraries and setup → Next.js**. Same format. Each has its ADR in `docs/DECISIONS.md` (033–046).

---

## 8. AI fixer: `packages/core/src/ai/fix.ts` + `packages/cli/src/ai/`

**Idea.** "AI rewrites it, the tool proves it." When the rules can't convert a template, or the component they made renders differently, a model writes the component. The model **never decides whether it's right**: the same `verifyComponent` that checks ejs2react's own output checks the answer, plus a strict type check. The differences go back to the model, up to 3 tries. Only a proven answer is written; otherwise the task goes to `ejs2react-fixes.md` for a person.

```
try 1/3: ✘ 2 problem(s), first: data[3]: ul > li[3] > text(): missing "true"
try 2/3: ✘ 2 problem(s), first: data[3]: ul > li[1] > text(): extra "null"
try 3/3: ✔ verified
```

That's a real run with ollama `qwen2.5-coder:7b`: its own test data had `true`, which its first component didn't print.

**Key lines:**

- [fix.ts:26](../packages/core/src/ai/fix.ts#L26): `AiProvider` is one method, `complete(messages, { attempt })`. Core knows nothing about HTTP, so it stays browser-safe, and tests use a fake that returns scripted replies.
- [fix.ts:93](../packages/core/src/ai/fix.ts#L93): `fixWithAi` is the loop: ask, `parseAnswer`, `check`, and on failure push the model's answer and the feedback onto the conversation. The model sees what it wrote last time.
- [fix.ts:134](../packages/core/src/ai/fix.ts#L134): `check` runs one answer through the same proof as `ejs2react verify`. `AiData` is a union: `given` (your data), `inferred` (ejs2react's), or `ai` (the model writes it, and it must render in the old template).
- [fix.ts:387](../packages/core/src/ai/fix.ts#L387): `edgeCases`. The model's data says which fields the page has (`shapeOfData`); ejs2react adds its own full / empty / single datasets. Found by reading a real answer: the model's data never had an empty list.
- [fix.ts:276](../packages/core/src/ai/fix.ts#L276) and [fix.ts:318](../packages/core/src/ai/fix.ts#L318): `parseAnswer` takes the code block and the data block. When the data isn't valid JSON, `literalValue` reads it with acorn as a literal-only value (any quotes, trailing commas, `undefined`) and refuses anything else. Nothing runs.
- [fix.ts:232](../packages/core/src/ai/fix.ts#L232): `feedback` lists the differences **and** shows both HTML outputs for the first failing dataset. "extra `<p>`, missing `<p>`" says what; the HTML shows where.
- [client.ts:78](../packages/cli/src/ai/client.ts#L78): one client for ollama and any OpenAI-compatible API: `POST <base>/chat/completions`. On 429/503 it waits as `Retry-After` says ([client.ts:166](../packages/cli/src/ai/client.ts#L166)) or backs off. [client.ts:161](../packages/cli/src/ai/client.ts#L161): temperature 0 on try 1, then 0.5 and 0.8, because at 0 a small model repeats the same wrong answer.
- [client.ts:22](../packages/cli/src/ai/client.ts#L22): settings from flags, then the config, then `EJS2REACT_AI_*` variables. The key only comes from `EJS2REACT_AI_KEY`.
- [handoff.ts:80](../packages/cli/src/handoff.ts#L80): the same task text serves two readers. `"files"` is for your own AI tool, which runs `verify`; `"chat"` is the built-in loop's prompt, asking for code blocks.
- [verify-component.ts:47](../packages/core/src/verify-component.ts#L47): `verifyComponent` proves a component someone else wrote. [verify-component.ts:82](../packages/core/src/verify-component.ts#L82): `collectTemplates` finds partials by reading only the include calls, so it works on a template that doesn't convert.

**Q1.** The model writes both the component and the test data. Why isn't "the component renders the same with the model's data" enough?

<details><summary>Answer</summary>

Because the model chose which cases to test. A component can be wrong only for an empty list, and the model may never send one. That really happened with `qwen2.5-coder:14b`. So ejs2react adds its own edge cases (empty lists, one item, missing values, `& < > ' "`), built from the fields in the model's data. Only the model's own datasets count against it when the old template can't render them.

</details>

**Q2.** Why does the loop live in core, behind an interface, and not in the CLI where the HTTP client is?

<details><summary>Answer</summary>

Dependency inversion. The loop's logic (ask, prove, give feedback, stop at 3) doesn't depend on how a model is reached. With `AiProvider` it's tested with fakes, it stays browser-safe (the playground could use it with a local model), and the CLI only supplies the HTTP part.

</details>

---

## 9. Page by page: `packages/cli/runtime/server/ejs2react-server.cjs` + `runtime/web/`

**Idea.** A view that wasn't converted stays an EJS page in the new app, so the app works before every page is converted. On a full page load the server runs the route first and decides per view: a converted view gets the React app **with its data inside the HTML**; anything else (an unconverted view, a redirect, `res.send`, a 404) goes out as before, with its real status.

```
GET /users    → route runs → res.render("users")  → converted   → React app + data inside
GET /orders   → route runs → res.render("orders") → not yet     → the EJS page, as before
in-app link   → GET /api/orders → { legacy: "views/orders.ejs", html } → real page load
```

**Key lines:**

- [ejs2react-server.cjs:57](../packages/cli/runtime/server/ejs2react-server.cjs#L57): `pageMode` swaps `res.render` for one page load only. An unconverted view calls the original `render`. A converted one sends `index.html` with a JSON `<script>` holding the answer, so the route doesn't run twice.
- [ejs2react-server.cjs:89](../packages/cli/runtime/server/ejs2react-server.cjs#L89): `safeJson` escapes `<`, so `</script>` in the data can't end the script it sits in. It's read with `JSON.parse`, never run, so nothing else needs escaping.
- [ejs2react-server.cjs:99](../packages/cli/runtime/server/ejs2react-server.cjs#L99): `apiMode`: under `/api`, `res.render` answers `{ view, data }`, or `{ legacy, html }` for a view that's still EJS.
- [ejs2react-server.cjs:175](../packages/cli/runtime/server/ejs2react-server.cjs#L175): `pickFields` sends only the fields the template reads.
- [runtime.tsx:108](../packages/cli/runtime/web/src/ejs2react/runtime.tsx#L108): `takeInlinePage` uses the data from the HTML once, for that URL.
- [runtime.tsx:133](../packages/cli/runtime/web/src/ejs2react/runtime.tsx#L133): `loadLegacyPage` does a real page load for an EJS page, with a 10-second `sessionStorage` marker against loops. On Vite's dev server every URL returns the React app, so a reload would loop forever.

**Q1.** Before this, page loads just got `index.html`. Why run the route on the server first?

<details><summary>Answer</summary>

Which view a URL renders is only known by running its route, and that decides between React and EJS. It also fixed status codes: a 404 page or a redirect used to arrive as a 200 React page. The data goes inside the HTML so the route still runs once per load.

</details>

**Q2.** A form posts to a page that's still EJS. Why is its answer shown inside the React app, not loaded as a real page?

<details><summary>Answer</summary>

A real page load would send the POST again: a second order, a second payment. The `/api` answer already holds the rendered HTML, so the runtime shows it. Its own scripts don't run, which is a stated limit.

</details>

---

## 10. Handlebars: `packages/core/src/parsers/hbs/parse.ts` + `verify/render-hbs.ts`

**Idea.** A second front end to **the same IR**. It builds the same tokens and `Flow` tree as the EJS tokenizer and block finder, then hands them to the shared HTML builder. Inference, generation, test data and the proof are reused unchanged. Handlebars' blocks are explicit, so it doesn't need the acorn trick. The hard part is **context**: inside `{{#each users}}`, `{{name}}` means `user.name`.

```
{{#each orders}}<li>{{@index}} {{customer.name}} at {{../shop}}</li>{{else}}<li>None</li>{{/each}}
→ if (Array.isArray(orders) ? orders.length > 0 : orders)
    orders.map((order, index) => <li>{index} {order.customer.name} at {shop}</li>)
  else <li>None</li>
```

**Key lines:**

- [parse.ts:24](../packages/core/src/parsers/hbs/parse.ts#L24): `parseHandlebars` runs three steps (lex, build flows, `buildTree`); `parseTemplate` picks it by file extension.
- [parse.ts:68](../packages/core/src/parsers/hbs/parse.ts#L68) and [parse.ts:215](../packages/core/src/parsers/hbs/parse.ts#L215): the lexer, and Handlebars' whitespace rules: `~` trims, and a block tag alone on its line takes the line with it ("standalone").
- [parse.ts:318](../packages/core/src/parsers/hbs/parse.ts#L318): `parseCall` reads `helper a "b" key=c as |x y|` into a small AST: paths, literals, sub-expressions, hash pairs, block params.
- [parse.ts:406](../packages/core/src/parsers/hbs/parse.ts#L406) and [parse.ts:648](../packages/core/src/parsers/hbs/parse.ts#L648): `Frame` is a stack of contexts (root, each, with); `path()` turns `../x`, `@index`, `@root.x` and block params into JavaScript.
- [parse.ts:787](../packages/core/src/parsers/hbs/parse.ts#L787): `block()` handles `if`, `unless`, `each` (with `{{else}}`), `with` and `{{^x}}`. Any other block helper is reported, not guessed.
- [parse.ts:1007](../packages/core/src/parsers/hbs/parse.ts#L1007): `truthy`: in Handlebars an empty list is false. The guard is only used for values the template loops over, so `{{#if user}}` doesn't read `user.length`.
- [parse.ts:740](../packages/core/src/parsers/hbs/parse.ts#L740): `{{> card}}` becomes `include("card", { ...product })` inside a loop, because the partial's context is the item.
- [render-hbs.ts:12](../packages/core/src/verify/render-hbs.ts#L12): the old side is the real Handlebars engine. [render-hbs.ts:73](../packages/core/src/verify/render-hbs.ts#L73): `asHelper` calls helpers the way the generated code does, so both sides call them the same way.
- [paths.ts:37](../packages/core/src/paths.ts#L37): `resolvePartialPath`: next to the template, or in a `partials/` folder, nearest first. A page is never its own partial (that bug was endless recursion).
- [convert.ts:302](../packages/core/src/convert.ts#L302): `spliceBody` puts the page where the layout says `{{{body}}}`.

**Q1.** Why translate `{{name}}` to JavaScript at parse time, instead of teaching the generator about Handlebars?

<details><summary>Answer</summary>

Everything after the parser works on the IR, whose expressions are JavaScript. Translating context once at the edge (`name` inside `each users` → `user.name`) means inference, generation and the proof needed no change at all. That's the payoff of one IR with several front ends.

</details>

**Q2.** Why does the `{{#if}}` translation only sometimes add `Array.isArray(x) ? x.length > 0 : x`?

<details><summary>Answer</summary>

It's needed for correctness: Handlebars treats `[]` as false, JavaScript doesn't. But on a value that isn't a list, inference would see `user.length` and give `user` a field it doesn't have. So it's only added for values the template also loops over, which is the usual `{{#if items}}` + `{{#each items}}` pattern. Any mistake still shows up in the proof's empty dataset.

</details>

---

## 11. Libraries and setup: `cli/src/app/libraries.ts`, `config.ts`, `init.ts`, `package-manager.ts`

**Idea.** Two problems a real app hits after conversion. First, **React doesn't run a `<script src>` it renders**, so a page's jQuery or Bootstrap JS never loaded. A Bootstrap dropdown stopped opening, and the page still _looked_ the same. Second, a migration has choices (CSS, Bootstrap, raw HTML, AI, package manager), so `init` asks them and saves them, validated.

```
detectLibraries → jquery (global), bootstrapJs (global), chartJs (per-page)
index.html     ← <script src="/js/jquery.min.js">, then the Bootstrap bundle
report         ← "Chart.js: needs a person (start it in a useEffect); React instead: react-chartjs-2"
```

**Key lines:**

- [libraries.ts:32](../packages/cli/src/app/libraries.ts#L32): `LIBRARIES = { … } as const satisfies Record<string, Library>`. Each entry is checked against `Library`, and the keys stay literal types, so `keyof typeof LIBRARIES` is exactly the ids. The table's order is the load order.
- [libraries.ts:140](../packages/cli/src/app/libraries.ts#L140) and [libraries.ts:186](../packages/cli/src/app/libraries.ts#L186): detection from `<script src>`/`<link href>` and `package.json`; `globalScripts` gives each script once, in load order.
- [config.ts:20](../packages/cli/src/config.ts#L20): the zod schema for every setting, `.strict()`, so a typo or a key written into the config (`aiKey`) is an error, not silently ignored.
- [settings.ts:6](../packages/cli/src/commands/settings.ts#L6): `unsupported` refuses a planned answer (`react-bootstrap`, Bun, Next.js with React 18) with a clear message instead of half-working.
- [package-manager.ts:19](../packages/cli/src/app/package-manager.ts#L19) and [package-manager.ts:53](../packages/cli/src/app/package-manager.ts#L53): `COMMANDS` per manager (`satisfies Record<PackageManager, Commands>` types the callbacks' parameters), and detection from the lockfile.
- [jsx.ts:293](../packages/core/src/generate/jsx.ts#L293): question 7, `innerHtml`: raw output is trusted, sanitized (`DOMPurify.sanitize(String(x ?? ""))`) or marked with a TODO.

**Q1.** Why load only "global" libraries in `index.html`, not every `<script src>` the templates have?

<details><summary>Answer</summary>

A global library works on any DOM, whenever it appears: jQuery, Bootstrap 5's data attributes (it listens on the whole document), Alpine (it watches the DOM). The app's own scripts usually look for the page's elements once, at load time. React renders later, so they'd run and quietly do nothing, which is worse than a clear note in the report.

</details>

**Q2.** What does `satisfies` give the registry that a type annotation `: Record<string, Library>` wouldn't?

<details><summary>Answer</summary>

With an annotation, the table's type _is_ `Record<string, Library>`: the ids become plain `string`, and a typo in `LIBRARIES.jquerry` compiles. With `satisfies`, each entry is still checked against `Library`, but the table keeps its own inferred type. `keyof typeof LIBRARIES` is then the exact union of ids, so a wrong id is a compile error.

</details>

---

## 12. Next.js target: `packages/cli/runtime/next/`

**Idea.** The same Express app with Next.js as the front end: every page is rendered on the server. Express keeps the API, form posts, sessions and redirects. The design was decided by a bug: **a server component can't set cookies**. When the page fetched the route itself, a session cookie set during that request never reached the browser, and the "Access denied!" flash message vanished after a redirect.

```
GET /restricted → proxy.ts runs the route (with cookies)
               → { redirect: "/login" } + Set-Cookie → redirect + Set-Cookie to the browser
GET /login     → proxy.ts runs the route → answer in a request header → page.tsx renders it
POST /login    → proxy.ts → Express, as is
```

**Key lines:**

- [proxy.ts:16](../packages/cli/runtime/next/src/proxy.ts#L16): `proxy` (Next 16's name for middleware). Non-GET requests and `/api` go to Express as they are. A page load runs the route here once: a redirect goes back with its cookies, and a page's answer goes on to the page in the `x-ejs2react-answer` header (up to 64 KB, else the page asks itself).
- [page.tsx:19](../packages/cli/runtime/next/src/app/[[...path]]/page.tsx#L19): the catch-all server component reads the answer and renders `<View>` for a converted view, or the HTML for anything else.
- [view.tsx:33](../packages/cli/runtime/next/src/ejs2react/view.tsx#L33): `"use client"`. The converted components run here because helper functions can't be passed from a server component to a client one, and inline handlers need refs. Next still renders them on the server first.
- [browser-check.ts:304](../packages/cli/src/app/browser-check.ts#L304): `startNext` runs `next start` next to the new Express server for `check`. The check ignores Next's empty `<div hidden>` and `<next-route-announcer>`, and removes server-rendered React's empty `<!-- -->` text separators before screenshots.

**Q1.** Why does the route run in `proxy.ts` and not in the page component, which could also fetch from Express?

<details><summary>Answer</summary>

A server component can render but can't set cookies, so a `Set-Cookie` from the route (a new session, a flash message) was lost. The proxy can set cookies on its response. Running the route there keeps sessions working, and passing the answer to the page in a header keeps it to one run per page load.

</details>

**Q2.** Converted pages live in `src/views/` in the Next app, but in `src/pages/` in the Vite app. Why?

<details><summary>Answer</summary>

In Next.js, a `src/pages/` folder is the Pages Router: every file there becomes a route. The converted components aren't routes; one catch-all route renders them. So in the Next app they go in `src/views/`, and the generator, `verify --app` and `addView` all take the folder into account.

</details>

---

## The 60-second pitch (for interviews)

> ejs2react converts Express + EJS apps to React and **proves** the result renders the same.
>
> **How it converts.** A tokenizer splits the EJS tags. Control flow is found by turning the template into one JS program with marker calls and parsing it with acorn. A state machine then rebuilds the HTML across those pieces into a typed tree, a discriminated union with exhaustive switches. From that tree it infers the props types from how the data is used, prints JSX and formats it with Prettier.
>
> **How it proves.** It renders the original with the real EJS engine and the new component with React, using generated test data that hits every branch, including empty lists and HTML-special characters. It normalizes both DOMs the way a browser would and diffs them with an LCS.
>
> **Design.** Core is browser-safe, so the same verifier runs in the playground. Errors are values (`Result<T, Issue>` with coded issues). For whole apps it scans the Express routes statically, keeps the server and adds a JSON API to it, and checks every page in a real browser against the original.
>
> **What the rules can't do.** A model writes it (ollama or any OpenAI-compatible API), and the same proof decides whether the answer counts, with the differences fed back for up to three tries. Unconverted pages keep working as EJS, so apps move to React one page at a time. Handlebars is a second parser into the same IR, and there's a Next.js target with server-rendered pages.

## Optional exercises

1. **IR:** add a `"comment"` kind to `Node`, run `npm run typecheck` and read the errors (then revert). Q1 of section 1, for real.
2. **Generate:** in `component.test.ts`, write a test for `<p><%= n %></p>` where `n` is used as `n > 0` too. Predict the props type first.
3. **Verify:** in a test, change one generated component by hand (e.g. drop a `className`) and see what `verify` reports.
4. **AI fixer:** in `fix.test.ts`, write a fake provider whose first answer forgets the empty-list branch and whose data never has an empty list. Predict which dataset catches it, then run it.
5. **Handlebars:** convert `{{#with author}}{{name}}{{/with}}` with `parseHandlebars` + `debugPrint` and explain the IR you get.
6. **Real model:** run `file --ai ollama --model qwen2.5-coder:7b` on one of your own templates with `EJS2REACT_AI_LOG=log.txt`, and read what the model was told after each try.
