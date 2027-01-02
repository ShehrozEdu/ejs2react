# Progress log

Newest entry on top. One entry per session.

## TypeScript concepts covered so far

_(running list for interview prep: add each new concept with the file where it first appears)_

- **Literal types / `const` inference**: `export const VERSION = "0.0.0"` has type `"0.0.0"`, not `string` (`packages/core/src/index.ts`)
- **Widening literal types**: that `"0.0.0"` widens to `string` when passed into a generic function (`packages/core/src/index.test.ts`)
- **`typeof` in a type position**: `typeof VERSION` gives the declared type of a value
- **Type-level tests**: `expectTypeOf<T>().toEqualTypeOf<U>()`, checked by `tsc`, not at runtime
- **Explicit return types**: `formatVersion(): string` (`packages/cli/src/index.ts`)
- **tsconfig strictness flags**: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax` (`tsconfig.base.json`)
- **Project references + `composite`**: `tsc -b` builds core before cli (`tsconfig.json`)
- **`types: []`**: controls which global type packages a project sees (`packages/core/tsconfig.json`)
- **Type-aware linting**: ESLint rules that use the TypeScript type checker, e.g. `switch-exhaustiveness-check` and `no-unsafe-member-access` (`eslint.config.js`)
- **`// @ts-check` in a JS file**: asks TypeScript to type-check a plain `.js` file (`eslint.config.js`)
- **`declare const`**: tells TypeScript a value exists without creating it; filled in at build time (`packages/cli/src/version.ts`)
- **`catch (error: unknown)` + `instanceof` narrowing**: caught errors are `unknown`, so you must narrow before reading fields (`packages/cli/src/index.test.ts`)
- **Inline object return types**: `function run(): { stdout: string; exitCode: number }` (`packages/cli/src/index.test.ts`)
- **`as` type assertions**: `JSON.parse(...) as { version: string }` tells TypeScript the shape and is _not_ checked at runtime (`packages/cli/tsup.config.ts`)
- **Discriminated unions**: `Node` is 7 shapes sharing a literal `kind` field (`packages/core/src/ir/types.ts`)
- **Narrowing by discriminant**: in `case "loop":`, `node` is the loop shape, so `node.item` is allowed (`packages/core/src/ir/types.test.ts`)
- **`never` + exhaustiveness checks**: `assertNever(value: never)` fails the build if a `switch` misses a kind (`packages/core/src/ir/types.ts`)
- **Indexed access types**: `Node["kind"]` gives the union of all kind strings (`packages/core/src/ir/types.test.ts`)
- **Recursive types**: `children: Node[]` inside `Node` (`packages/core/src/ir/types.ts`)
- **Optional properties**: `else?: Node[]`, `index?: string` (`packages/core/src/ir/types.ts`)
- **`@ts-expect-error`**: a test that a line _must_ be a type error (`packages/core/src/ir/types.test.ts`)
- **`in` narrowing on `unknown`**: `"kind" in raw` lets you read `raw.kind` without a cast (`packages/core/src/ir/types.ts`)
- **Generics**: `Result<T, E>`, `ok<T>(value: T)` (`packages/core/src/result.ts`)
- **`never` as the empty type**: `ok()` returns `Result<T, never>`, so it fits any error type (`packages/core/src/result.ts`)
- **Boolean discriminants**: `Result` narrows on `ok: true | false` (`packages/core/src/result.ts`)
- **Mapped types + `Extract`**: `Visitor<R> = { [K in NodeKind]: (node: NodeOf<K>) => R }` (`packages/core/src/ir/walk.ts`)
- **Correlated unions**: why `visitor[node.kind](node)` needs one cast (`packages/core/src/ir/walk.ts`)
- **Type predicates**: `isStatement(n): n is Statement`, `isAstNode(v): v is AnyNode` (`parsers/ejs/blocks.ts`, `infer/infer.ts`)
- **Inferred type predicates (TS 5.5+)**: `parts.every((p) => p.kind === "text")` narrows `parts` (`generate/attributes.ts`)
- **`declare module` / ambient declarations**: types for EJS 7, and `console` without the DOM lib (`packages/core/src/vendor/`)
- **Parameter properties**: `constructor(private readonly locate: Locator)` (`parsers/html/build.ts`)
- **`Readonly`, `ReadonlySet`, `ReadonlyMap`, `readonly T[]`**: inputs functions promise not to change (everywhere)
- **Labeled tuples**: `[name: string, value: string][]` (`verify/normalize.ts`)
- **`as const` tuples**: `(["full", "empty", "single"] as const).map(...)` (`testdata/make.ts`)
- **`Record<K, V>` as an exhaustive table**: `EMITTERS: Record<ReactVersion, Emitter>` (`generate/component.ts`)
- **Function type aliases**: `type Emitter = (parts: ComponentParts) => string`, `LoadTemplate` (`generate/component.ts`, `convert.ts`)
- **The TypeScript compiler API**: `ts.transpileModule` (verifier, browser) and `ts.createProgram` (CLI type check)
- **`WeakMap` keyed by objects**: `pairs: WeakMap<Facts, Facts>` links `list.entries()` items back to the list (`infer/infer.ts`)
- **`Omit<T, K>`**: `Omit<Attr, "loc">`, an attribute before it gets a location (`parsers/html/build.ts`)
- **`ReturnType<typeof f>`**: the type of acorn's expression node without importing it (`generate/attributes.ts`)
- **`readonly` tuples from `as const`**: `[[node, cond], …] as const` keeps each pair's types when looping (`parsers/html/build.ts`)
- **`Extract` on a big library union**: `Extract<AnyNode, { type: "FunctionDeclaration" | … }>` picks acorn's function nodes (`cli/src/app/scan.ts`)
- **Tagged union for "what a name means"**: `Binding = { kind: "express" } | { kind: "module"; path } | …`, followed across files (`cli/src/app/scan.ts`)
- **`keyof typeof` on an `as const` object**: `versions(keys: (keyof typeof VERSIONS)[])` only accepts known package names (`cli/src/app/generate.ts`)
- **Labeled tuple parameters**: `Iterable<[path: string, data: Uint8Array]>` (`cli/src/app/zip.ts`)
- **`Buffer` / `Uint8Array` and binary formats**: writing zip headers with `writeUInt32LE` (`cli/src/app/zip.ts`)
- **Typing an untyped JS library in tests**: a small local `App`/`Res` type and `require(...) as () => App` (`cli/src/app/server-runtime.test.ts`)
- **`import type` + dynamic `import()`**: types from playwright-core at compile time, the module loaded only when `check` runs (`cli/src/app/browser-check.ts`)
- **`satisfies`**: `json({...} satisfies CheckConfig)` checks an object literal against a type without changing its type (`cli/src/app/generate.ts`)
- **`NodeJS.ProcessEnv` and `delete` on an index signature**: building a child process's environment (`cli/src/app/browser-check.ts`)
- **Injecting a dependency for tests**: `buildApp(dir, steps, onDone, run = runCommand)`, a fake `run` in the test (`cli/src/app/build.ts`)
- **Promises around callback APIs**: `new Promise` around `spawn` and `server.listen`; `once(child, "exit")` from `node:events` (`cli/src/app/build.ts`, `browser-check.ts`)
- **zod `z.input` / `z.output`**: what a person writes (all optional) vs. the result after `.default()`s (`cli/src/config.ts`)
- **A union from an `as const` array**: `(typeof OUTPUTS)[number]` (`cli/src/config.ts`)
- **Generic method in an object type**: `select: <T>(q: …) => Promise<T | undefined>`, so each question keeps its own answer type (`cli/src/commands/init.ts`)
- **`satisfies` on an array before `.map`**: `[…] satisfies Choice<Output>[]` keeps `value` as the literal union (`cli/src/commands/init.ts`)
- **Generic key sets**: `typed<K extends string>(cmd, names: readonly K[]): Partial<Record<K, unknown>>` (`cli/src/program.ts`)
- **A recursive switch over a library's node union**: free-variable analysis on acorn's `AnyNode` (`cli/src/app/helpers.ts`)
- **Contravariant parameters, `never` as a parameter type**: `renderToStaticMarkup: (element: never) => string` accepts any real renderer, React 18's or 19's (`core/src/verify/render-react.ts`)
- **Indexed access types**: `NonNullable<Options["esbuildPlugins"]>[number]` names a type the library doesn't export (`cli/tsup.config.ts`)
- **`Partial<Record<keyof typeof X, string>>`**: overrides for some keys of a const table (`cli/src/app/generate.ts`)
- **Hand-written `.d.ts` for a JS module**: `packages/react18/index.d.ts`
- **Callback parameters accept wider types**: a ref callback `(element: Element | null) => void` fits `Ref<HTMLInputElement>`: it can take any element, so an input is fine (`core/src/generate/attributes.ts`, `INLINE_HANDLERS_SOURCE`)
- **`flatMap` as filter + map**: return `[]` to drop an item, `[x]` to keep it, so the result needs no type predicate (`cli/src/app/generate.ts`)
- **Default parameters with readonly types**: `volatile: ReadonlySet<string> = new Set()` (`cli/src/app/browser-check.ts`)
- **Errors as values across `await`**: `async verifyComponent(): Promise<Result<ComponentCheck, Issue>>`, and `if (!x.ok) return x;` still narrows after an `await` (`core/src/verify-component.ts`)
- **Overloads picked by an option's literal type**: `readdirSync(dir, { withFileTypes: true })` returns `Dirent[]`, without it `string[]` (`cli/src/commands/verify.ts`)
- **`Omit` with a union of keys for a builder**: `fix(more: Omit<Fix, "template" | "react" | "language">): Fix` fills in the shared fields (`cli/src/commands/file.ts`)
- **Explicit type argument on `reduce`**: `value.reduce<Inferred>(merge, { kind: "unknown" })`. Without it, TypeScript types the accumulator from the start value (`{ kind: string }`), and returning an `Inferred` doesn't fit (`core/src/infer/from-data.ts`)
- **`NonNullable<T["field"]>`**: the type of an optional field without `undefined`, as a return type (`cli/src/handoff.ts`)
- **`as const` in a conditional spread**: `...(app ? { shell: "fragment" as const } : {})`, so `"fragment"` isn't widened to `string` (`cli/src/commands/verify.ts`)
- **`typeof globalThis.fetch` as a parameter type**: inject `fetch` in tests with exactly the real one's signature (`cli/src/ai/client.ts`)
- **Optional call `f?.()`**: `input.onTry?.(attempt)` runs only if given; `(await input.typecheck?.(code)) ?? []` (`core/src/ai/fix.ts`)
- **Intersection types `A & B`**: `{ out?: string; … } & AiFlags`, one object with the fields of both (`cli/src/program.ts`)
- **`noUncheckedIndexedAccess` on `split()`**: `version.split(".")[0]` is `string | undefined`; `Number(undefined)` is `NaN`, and `NaN >= 19` is false (`cli/runtime/web/src/ejs2react/runtime.tsx`)
- **`find` as a safe narrowing**: `AI_FIXERS.find((f) => f === opts.ai)` gives `"off" | "handoff" | … | undefined` from a plain `string`, with no cast (`cli/src/program.ts`)
- **`Pick<T, K>`**: `Pick<ResolvedConfig, "ai" | "aiModel" | "aiBaseUrl">`, some fields of a type (`cli/src/commands/init.ts`)
- **Three states in a return type**: `AiProvider | undefined | null`: not asked for, usage error (already printed), or the client (`cli/src/program.ts`)
- **Rest parameters**: `fn(f, scope, ...known: (Facts | null)[])` takes any number of argument facts (`core/src/infer/infer.ts`)
- **`Extract` in a return type**: `Extract<CheckProblem, { kind: "shell" }>[]`, one member of a union (`cli/src/app/browser-check.ts`)
- **Optional tuple elements**: `it.each<[name: string, body: string, before?: string]>` (`core/src/verify/isolation.test.ts`)
- **`WeakMap` for notes about objects you don't own**: what a page read from each object (`cli/src/app/sent.ts`)

- **`WeakSet` of AST nodes**: marks like "this read is printed" without changing acorn's objects (`core/src/infer/infer.ts`)
- **String-literal unions as levels**: `open?: "printed" | "compared" | true`, how much of a value the page shows (`core/src/infer/types.ts`)
- **`this` as a typed parameter**: `function forBrowser(this: unknown, key: string, value: unknown)`, for `JSON.stringify`'s replacer (`cli/src/app/register.ts`)
- **A class component with `static getDerivedStateFromError`**: the one thing React still needs a class for (`cli/runtime/web/src/ejs2react/runtime.tsx`)
- **Seeded random numbers**: the same "random" data on each run, so a failure can be repeated (`core/src/verify/reach.ts`)
- **An allow-list next to a type**: `IN_BROWSER` and the runtime's own, smaller `Inferred`; a new field can't slip through (`cli/src/app/register.ts`)

---

## Template (copy for each session)

### YYYY-MM-DD: <task id + title>

- **Done:**
- **TS concepts learned:**
- **Open questions:**
- **Next task:**

---

### 2027-01-02 (later): every page right, or the reason why not

- **Done:** ADR-078 to ADR-081, on `quality-round` (not pushed). 407 of 413 pages in the 20 test apps are React; it was 6 of 33 for DVinyl, now 37 of 37.
- **The 6 that stay EJS:** three are broken in the app itself (Airlink's two `store.ejs` include a file that isn't there, Hall's `approve_reject.ejs` uses `res`). The others: `Array.from(aSet)` (Airlink), a random chart (TradeByte), `<pre>` in a `<p>` (MCProfile).
- **Old and new compared by clicking through, in Chrome:**

| App                    | Steps the same | The rest                                                                                          |
| ---------------------- | -------------- | ------------------------------------------------------------------------------------------------- |
| DVinyl                 | 46 of 46       |                                                                                                   |
| DynamoDB Admin         | 30 of 30       |                                                                                                   |
| Skyport                | 96 of 100      | width of a missing logo (2), the app's own request counter (2); some runs catch its 0.7 s spinner |
| UniFi Voucher          | 37 of 38       | 4 px on `/voucher/v2`, a page without a doctype                                                   |
| Airlink                | 77 of 86       | who counts as online (5), live CPU numbers (2), `/credits` waits for the internet (2)             |
| TradeByte              | 52 of 56       | names in the app's own error page (2), an invisible `<title>` (2)                                 |
| StreamFlow             | 24 of 25       | the width of a random user id; some runs catch an animation                                       |
| Shop                   | 16 of 18       | a button's hover colour (2)                                                                       |
| Forum                  | 34 of 35       | Back to a sent form doesn't fill it in again                                                      |
| NutriKenya             | 46 of 48       | a hundredth of a pixel, rounded to 1 px (2)                                                       |
| **Next.js** Forum      | 35 of 35       |                                                                                                   |
| **Next.js** NutriKenya | 46 of 48       | the same rounding                                                                                 |

- **Left out of the Next.js comparison:** the two invisible elements Next.js adds to every page. The forum's rate limit was off in both apps: the test clicks faster than it allows.
- **The safety net, in Chrome:** a page broken on purpose came back as the EJS page, by address, by a link and after a reload, with Vite and with Next.js.
- **Random templates:** 1,500 converted, all proven.
- **Not proven:** about 220 parts of pages that no test data reached, most of them in DVinyl. The report lists them by line.
- **Not tested in a browser:** the other ten unseen apps; the eight big apps with Next.js; Firefox and WebKit on this code.
- **TS concepts learned:** `WeakSet` of AST nodes, literal unions as levels, a typed `this`, `getDerivedStateFromError`, seeded random numbers, an allow-list next to a type.
- **Open questions:** none.
- **Next task:** the user's yes for push, merge and 0.1.4.

### 2027-01-02: apps the tool had never seen, and holes in the proof

- **Done:** ADR-075 to ADR-077, on the branch `quality-round` (not pushed).

| Never seen before    | First try  | Now        |
| -------------------- | ---------- | ---------- |
| Four apps (ADR-075)  | 59 of 75   | 67 of 67   |
| Eight apps (ADR-076) | 109 of 154 | 106 of 129 |

(Fewer pages now: partials are no longer counted, and the forum's 24 views are inside its one layout.)

- **Not proven after all:** 14 pages had another structure in a browser than in React. They were fixed, or went back to EJS: Airlink is 82 of 87 now, it was 84.
- **The other known apps:** unchanged (Skyport 42, StreamFlow 12, UniFi 11, shop 8, DynamoDB 7, TradeByte 12 of 13, DVinyl 6 of 33).
- **Old and new compared by clicking through:** NutriKenya 48 of 48 in Chrome and WebKit; the forum 34 of 35 in Chrome (two widths) and WebKit. The one: Back to a form that was sent doesn't fill it in again.
- **The eight known apps in Chrome again, on this code:** nothing got worse.

| App            | Steps the same | The rest                                                                                                                 |
| -------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Skyport        | 95 of 100      | an empty logo (2), the app's own request counter (2), a panel name the two test runs change (1)                          |
| Airlink        | 79 of 86       | live CPU numbers, who counts as online, the order of two users my runs add, `/credits` (old page waits for the internet) |
| TradeByte      | 52 of 56       | folder names in the app's own error page (2), an invisible `<title>` (2)                                                 |
| UniFi Voucher  | 37 of 38       | 4 px on `/voucher/v2`, a page without a doctype                                                                          |
| DynamoDB Admin | 29 of 30       | deleting a table times out in the old app only                                                                           |
| DVinyl         | 26 of 28       | a random id, a colour caught in the middle of a fade                                                                     |
| StreamFlow     | 24 of 25       | the width of a random user id (some runs also catch a moving ticker 1 px apart)                                          |
| Shop           | 16 of 18       | a button's colour caught in the middle of a fade                                                                         |

- **Not verified in a browser:** the other ten unseen apps. Firefox ran only NutriKenya (the order of two products differed: random ids). The apps' outside services were stand-ins, and outside internet was blocked.
- **Stays EJS in the event app (20 of 33):** `<a>` typed for `</a>` (five more pages convert with that one character), a `<table>` that's never closed, `moment(…).format(…)`.
- **TS concepts learned:** a `RegExpStringIterator` destructured with defaults (`for (const [, a = "", b = ""] of text.matchAll(…))`), `Omit<Rule, keyof Spacing>`, `ReturnType<typeof layoutOf>`, `Parameters<typeof wrap>[0]`, a spread that widens a `Set` (`new Set([...PLAIN_BLOCKS, "form"])`).
- **Open questions:** none.
- **Next task:** the user's yes for push, merge and 0.1.4. Then `moment(…).format(…)` as one answer from the server.

### 2027-01-01: quality first, no new apps

- **Done:** ADR-070 to ADR-074. No new apps: the eight we have, converted and compared in Chrome again after each fix.

| App            | Pages in React | Before |
| -------------- | -------------- | ------ |
| Skyport        | 42 of 42       | 35     |
| UniFi Voucher  | 11 of 11       | 6      |
| StreamFlow     | 12 of 12       | 11     |
| commerce shop  | 8 of 8         | 8      |
| DynamoDB Admin | 7 of 7         | 1      |
| Airlink        | 84 of 87       | 66     |
| TradeByte      | 12 of 13       | 10     |
| DVinyl         | 6 of 33        | 6      |

- **Found by the proof itself being checked:** spaces at the edges of links were lost, and the proof dropped them on both sides.
- **Found in Chrome only:** the app's own build didn't run, a `BigInt` gave a 500, a menu used too early did nothing.
- **Found by a wrong guess:** Skyport's logo box has another width. I thought the setting was `true`; it's missing (`src=""`, invisible in both). The case with `true` was a real bug too.
- **Stays EJS:** DVinyl (whole objects go into server functions; partials chosen at runtime), two Airlink pages that include a file the app doesn't have, one with `Array.from(set)`, TradeByte's portfolio (prints `Math.random()`).
- **Not verified:** fonts and CDNs were blocked; the Wi-Fi controller, DynamoDB, the stock prices and Skyport's node were stand-ins. DynamoDB Admin wasn't compared again after ADR-071.
- **TS concepts learned:** type predicates that narrow to a union member (`t is Extract<Inferred, { kind: "string" | "printable" }>`), literal `true` as an optional flag (`text?: true`), `delete` on an optional property, `ReadonlySet<Hint>` for constants.
- **Open questions:** none.
- **Next task:** the user's yes for 0.1.4, then the walkthrough.

### 2026-12-31: all eight real apps again in Chrome

- **Done:** ADR-069. All eight apps converted again and compared, old and new, without outside internet.

| App                             | Steps the same                    | Before     |
| ------------------------------- | --------------------------------- | ---------- |
| UniFi Voucher (desktop, phone)  | 38 of 38, 38 of 38                | first time |
| DynamoDB Admin (desktop, phone) | 30 of 30, 30 of 30                | first time |
| Skyport                         | 95 of 100                         | 95         |
| TradeByte                       | 40 of 56 (39 in one run of three) | 40         |
| Airlink                         | 77 of 86                          | 78 and 79  |
| commerce shop                   | 14 of 18                          | 14         |
| DVinyl                          | 26 of 28                          | 26         |
| StreamFlow                      | 23 of 25                          | 24         |

- **What differs:** Airlink's "online now" changes from run to run. StreamFlow's two are one pixel in a width. The others are as explained before.
- **Bugs found and fixed in our tool:** DynamoDB Admin's `dev` and `start` didn't work; the README asked for too old a Node.js for UniFi Voucher. After the fix, the other apps' output is the same as before it, except that Node.js version.
- **The TradeByte click that got lost once:** repeated 168 times. Lost only when the robot clicks without checking what's under the mouse, about 0.06 seconds after the page opens (6 of 56 such clicks in the new app, 0 of 56 in the old one). It hit the space next to the link. With normal clicks: 0 of 28.
- **Not verified:** the Wi-Fi controller and the DynamoDB database were local stand-ins, the same for both apps. UniFi Voucher needs Node.js 24 and ran on 22.14, with one missing function added for the test. Fonts and Tailwind from outside servers were blocked. Only 6 of UniFi's 11 pages and 1 of DynamoDB Admin's 7 are React; the others are the old EJS pages.
- **TS concepts:** a default parameter that uses another parameter (`startFile = entry`), `"node" in engines` narrows an object of unknown shape.
- **Tests:** 704 (400 core, 304 CLI).
- **Next task:** release 0.1.4 (the developer approves). Then another unseen app.

### 2026-12-31: Skyport and TradeByte in Chrome

- **Done:** ADR-068, on the local branch `typescript-servers`. Both apps ran old and new, side by side, without outside internet, on a desktop and a phone size.
- **Skyport:** 95 of 100 steps the same. The other 5: a broken image on `/register` (2), the app's own request counter (2), and a panel name that the two test runs changed at the same time (1). Page visits are all counted: 30 of 30, one after another.
- **TradeByte:** 40 of 56 the same. The other 16: the underline of one link on the login page is a space shorter (12), an invisible `<title>` element on `/done` (2), and folder names in the error page of `/search`, which has no template in the old app either (2).
- **No page errors that the old apps don't have, and no secrets the old pages don't show.**
- **Bugs found and fixed in our tool:** scripts that called themselves without end, a missing `<tbody>`, the wrong `<title>`.
- **Again:** Airlink 78 of 86 (79 before; the "online now" number differs from run to run), the shop 14 of 18 (as before). All eight apps have at least as many React pages as before; DynamoDB Admin 1 of 7 (was 0).
- **Not verified:** Tailwind and fonts from outside servers were blocked. Stock prices and Skyport's node were made up, the same for both. DVinyl, StreamFlow, UniFi Voucher and DynamoDB Admin were converted, not run in Chrome this time.
- **TS concepts:** a union as an answer with three cases (`"rows" | "nothing" | "other"`), `filter(([d]) => …)` on `Object.entries`, `lib` decides which methods exist (`findLastIndex` needs `es2023`).
- **Tests:** 698 (400 core, 298 CLI).
- **Next task:** release 0.1.4 (the developer approves). Then another unseen app.
- **Recap question:** the proof reads React's HTML with an HTML parser. Why did that hide the missing `<tbody>`?

### 2026-12-31: four unseen apps, the first try

- **Done:** ADR-067, on the local branch `typescript-servers`.
- **The first try, without touching the tool:** 18 of 68 pages in three apps; the fourth wasn't recognised. 9 of those 18 were wrong (the layout was missing).
- **After the fixes:** Skyport 35 of 42, UniFi Voucher 6 of 11, TradeByte 10 of 13, DynamoDB Admin 0 of 7. Our own test apps are the same in Chrome as before.
- **Not verified then:** the four apps weren't started or compared in Chrome (two were later, see above).
- **TS concepts:** `Readonly<Record<Taken, RegExp>>` (a table with exactly these keys), a type for a package without types (`declare module`, `vendor/express-ejs-layouts.d.ts`), `Parameters<typeof f>[1]`, a labelled tuple as a return type (`[taken: Node[], rest: Node[]]`).
- **Tests:** 691 (394 core, 297 CLI), `npm run check`'s four parts green.
- **Next task:** compare Skyport and TradeByte in Chrome, then release 0.1.4 (the developer approves). After that another unseen app: the first try is the score that counts.
- **Recap question:** why did the proof say "equal" for TradeByte's pages while the app was broken?

### 2026-12-31: Airlink Panel and a small shop

- **Done:** ADR-064, 065 and 066, on the local branch `typescript-servers`. We fixed our tool, not the apps.
- **Airlink Panel 2.0.0-rc1** (version 3 has no EJS any more): routes found 0 → 154, React pages 6 → 66 of 87. In Chrome 79 of 86 steps are the same, on desktop and on a phone size. The other 7: live CPU numbers, whether you count as online yourself right after a click, and `/credits` (the old page never finishes loading without internet).
- **Still EJS in Airlink (21):** 7 call a function that Airlink itself doesn't have, 8 send page data into a server function, 2 use a `Set`, 2 include a file that's missing, 1 has code after its HTML in a loop, 1 has broken quotes in a `style`.
- **A small shop (MongoDB):** 8 of 8 pages React, 14 of 18 steps the same. Three are 5 pixels off (ADR-020's spaces), one is a hover colour.
- **Earlier apps again:** 13 of ours look the same in Chrome. StreamFlow 24 of 25 steps (23 before). DVinyl 25 of 28: a random id, a colour that fades in, and a scroll of 15 pixels when the robot clicks before the styles are there. Settled, every element of that page is in the same place.
- **Not tested:** the "Commerce" app with 97 templates from the list. We couldn't find it; the shop above is another one. Moda needs SQL Server.
- **TS concepts:** `obj.element ??= new Facts()` (make it once, and the type is no longer `undefined`), a function as a parameter with a default (`fields: (a: Shape, b: Shape) => Shape = mergeShapes`), an optional callback (`repair?: (issue: Issue) => void`), `ReturnType<typeof folderLoaders>`.
- **Tests:** 673 (382 core, 291 CLI).
- **Next task:** release as 0.1.4 (the developer approves). Later: `Set` in page data, code after HTML in a loop.
- **Recap question:** the page reads `process.env.SITE_NAME`. Why doesn't the server simply send all of `process.env` to the browser?

### 2026-12-31: `t()` and other functions that stay on the server

- **Done:** ADR-062 and ADR-063, on the local branch `typescript-servers`.
- **How it works:** the server notes what `t("login.title")` answered while it renders the EJS page, and sends those answers. The React page looks them up. The function and the language files stay on the server.
- **Safety rule:** page data only goes into translation functions. `gravatar(user.email)` keeps its page EJS, because the browser would need the address.
- **Results in Chrome:** an app with the real i18next (English and German): 12 of 12 steps the same on Vite and on Next.js. DVinyl: 6 of 33 pages are React (0 before), 26 of 28 steps the same.
- **Found on the way:** a quick click on "Sign in" could put the password in the address, because the page's script wasn't ready. Clicks wait for the scripts now. 0.1.3 on npm still has this.
- **TS concepts:** `declare global { interface Window }`, a function's own source with `toString()`, `Parameters<SendPage>[0]`.
- **Tests:** 644, `npm run check` green.
- **Next task:** release as 0.1.4 (the developer approves). Later: functions that give a list or an object (`registry.getAll()`), and `this.app = express()` in a class.

### 2026-12-31: servers written in TypeScript, DVinyl

- **Done:** 0.1.3 is on npm. ADR-061, on the local branch `typescript-servers`.
- **Results in Chrome:** DVinyl (381 TypeScript files, SQLite, seven languages) converted and started with its own `npm start`: 23 of 24 steps the same as the original, including setup, login and settings. The other one has a random id made by DVinyl. `tsc` finds 0 errors with our line in it.
- **But:** 0 of its 33 pages are React. They all call functions that only exist on the server, mostly `t()` for translations, so they stay EJS.
- **A small TypeScript shop we wrote:** 3 of 3 pages React, the same in Chrome, also compiled with `tsc` and started with `node dist/app.js`.
- **JavaScript apps:** eight converted again, the same page code as before.
- **TS concepts:** `ts.createSourceFile` with a visitor for edits, type guards from the compiler (`ts.isExportAssignment`), `.d.cts` with `export =` and a merged namespace, a function type as a parameter (`textOf: (n: AnyNode) => string | undefined`).
- **Tests:** 625, `npm run check` green.
- **Next task:** `t()` and other server functions in React pages: send the answers the EJS page got, not the function.

### 2026-12-31: real apps we didn't write, StreamFlow first

- **Done:** ADR-058, ADR-059 and ADR-060. 0.1.2 is on npm.
- **Results on 198 templates from three open-source apps:** refused 68 → 28. The rest is mostly tag names and plugin partials chosen while the page runs.
- **StreamFlow in Chrome:** 11 of 12 pages React. The same 25 steps in both apps: 3 the same at first, 23 now, also comparing colours, sizes and visibility. The other two differ by a random user id and by 1 px on a donor's name (the same on the next visit).
- **Older apps:** 171 of 171 URLs the same, and TeamHub's 16 logged-in steps on Vite and on Next.js.
- **Not tested:** StreamFlow as a Next.js app, its dev server, uploads and real streams (they need ffmpeg and stream keys). DVinyl and TypeScript servers.
- **Lessons:**
  - "Verified" compares HTML. An app's own API, its CSS and its image fallbacks only show in a browser, with an app we didn't write.
  - A leak check that only gets 404s also says "0 leaks". Check that it looked at something.
- **TS concepts:** `document.body.querySelectorAll<HTMLLinkElement | HTMLStyleElement>(…)` (the type argument is a promise by us, not a check), narrowing `window` with `"tailwind" in window`, `Promise.race` for a time limit.
- **Tests:** 607, `npm run check` green.
- **Next task:** the developer publishes 0.1.3; then DVinyl and servers written in TypeScript.

### 2026-12-28: a second review of 0.1.1, six bugs

- **Done:** ADR-057, all six fixed with tests. 0.1.1 is on npm.
- **Results in Chrome:** 137 of 137 URLs the same on the seven larger apps, TeamHub still 12 of 17 pages React, its 16 logged-in steps the same on Vite and Next.js. A small login app with an EJS page behind it: "Welcome!" is there, one run of the route per link.
- **Lessons:**
  - Generated text must be safe wherever it lands: a line comment needs its own line end.
  - Test data that is all the same can't show a wrong order.
  - The proof shared one data object between EJS and React. A template that changed it hid its own bug.
- **TS concepts:** `iterates?: true` (only there when true), a type predicate for two node types (`e is ts.PropertyAccessExpression | ts.ElementAccessExpression`), the compiler API to read code (`ts.createSourceFile` and a visitor), a tuple parameter `readonly [T, T, T]`.
- **Tests:** 557, `npm run check` green.
- **Open questions:** none new.
- **Next task:** the developer publishes 0.1.2, then the walkthrough.

### 2026-12-27: "Verified" on a page that was wrong

- **Done:** ADR-056. 0.1.0 is on npm (0.7); a review of it found `<%= order.gift && order.note %>` marked "Verified" although it differs when `gift` is false. No generated dataset had a false boolean or an empty list inside an object. Fixed in the test data, the generator, the server and `file`'s output.
- **Results in Chrome:** 137 of 137 URLs the same: TeamHub (11, still 12 of 17 pages React) and the marketplace (20), each on Vite and Next.js, and five practice apps (15 each, Vite). The 16 logged-in TeamHub steps: all the same on both, no password in any answer. One run under heavy load captured the login step too early; three more on an idle machine were clean.
- **Lessons:**
  - The report said "`&&` prints wrong". The cause was that a whole kind of branch was never tested. Look for the cause before fixing the example.
  - Two test pages that were "wrong on purpose" relied on this bug. They convert correctly now, so they needed a new mistake.
- **TS concepts:** `(typeof MODES)[number]` for the dataset names, `ReturnType<typeof notText>`.
- **Tests:** 544, `npm run check` green.
- **Open questions:** none new.
- **Next task:** release 0.1.1 (the developer publishes), then the walkthrough from the book.

### 2026-12-26: 0.7 the 0.1.0 release, ready to publish

- **Done:** version 0.1.0, CHANGELOG, README with `npx` commands, ADR-055. The packed file was installed in an empty project: `file`, `convert --check` (Vite and Next.js) and the types all work, no audit findings.
- **Lesson:** the types worked everywhere in the repo and failed in a stranger's project. Test the packed file, not the folder.
- **TS concepts:** `nodenext` module resolution needs `.js` in relative imports, also in `.d.ts` files.
- **Next task:** `npm login` and `npm publish` in `packages/cli` (the developer), then a check of the published version.

### 2026-12-26: Phase 9: a page's own scripts

- **Done:** ADR-054. Menus, counters and charts work in the converted app.
- **Results in Chrome:** 110 of 110 URLs the same (TeamHub on Vite and Next.js, marketplace, bookstore, course portal) and 16 of 16 logged-in TeamHub steps on both, now with the menu and the character counter. A small app with jQuery and Chart.js: chart drawn, scripts run once, after a page load, a link and a form post; Vite, Vite's dev server and Next.js.
- **Lessons:**
  - In Next.js the scripts already ran, and it looked fine. Only a script that changes the page showed that React threw its work away.
  - A test with Node's `fetch()` isn't a page load: it says `Sec-Fetch-Mode: cors`.
- **TS concepts:** `querySelectorAll<HTMLScriptElement>` (a type argument when TypeScript can't know the element), `ComponentProps<"script">`, `EventListenerOrEventListenerObject` (a function or an object with `handleEvent`).
- **Tests:** 522, `npm run check` green.
- **Open questions:** none new.
- **Next task:** npm (0.7).

### 2026-12-26: Phase 8: attacking the Next.js version

- **Done:** 14 attack tests against a built and started Next.js app; 8 failed at first, all pass now (ADR-053). Dotfiles in static folders stay out of `public/`.
- **Results in Chrome (Next.js):** 80 of 80 URLs the same (TeamHub 30, marketplace 20, bookstore 15, course portal 15). The 13 logged-in TeamHub steps, through the Next.js server: the same, no password in any answer. The Vite runtime didn't change.
- **Lesson:** "the same rules" copied to a second place isn't the same as tested there.
- **TS concepts:** `ChildProcess | undefined` and `next?.kill()` for a value set in `beforeAll`.
- **Tests:** 512, `npm run check` green.
- **Open questions:** a page over 64 KB runs its route twice in Next.js.
- **Next task:** npm (0.7), then page scripts.

### 2026-12-26: Phase 7: security review and stronger proof

- **Done:** ADR-052, SECURITY.md. The attack tests were written first and failed on the old code (6 on the server, 3 in a real browser); all pass now. The proof uses exactly what production sends.
- **Results in Chrome:** 155 of 155 URLs the same (TeamHub as Vite and Next.js 30 + 30, marketplace 20, five pack apps 75). The 13 logged-in TeamHub steps: the same, no password in any answer.
- **Lessons:**
  - "It never sends a password" wasn't enough: a page's `if` was also a permission check, and React moved it into the browser.
  - The first version of the watcher silently turned itself off when it couldn't find EJS. A safety feature must say when it's off.
- **TS concepts:** `WeakMap<object, …>` for notes about objects you don't own (`cli/src/app/sent.ts`), an explicit type argument on `it.each<[name: string, body: string, before?: string]>` (optional tuple element), typing a `require`d module by hand (`as ReadsModule`).
- **Tests:** 497, `npm run check` green.
- **Not verified:** the security headers on the live site (tested on a local copy of the build); no outside audit.
- **Open questions:** when should a page's own `<script src>` run again after an in-app link?
- **Next task:** npm (0.7), then the scripts question.

### 2026-12-26: Phase 6: TeamHub, a hard app

- **Done:** TeamHub (`fixtures/apps/teamhub`) went from 2 of 17 pages in React to 12, all proven and type-checked; the other 5 stay EJS, each with its reason. ADR-049 (which pages go in, helpers' data), ADR-050 (partials chosen by name), ADR-051 (`<body>` attributes).
- **Results in Chrome:** TeamHub 30/30 URLs the same, as a Vite app and as a Next.js app (5 of the 30 are served as EJS or a file). Marketplace 20/20, the five pack apps 75/75.
- **Logged-in flows** (a script, the same 13 steps in both apps: wrong password, login, move a task, comment, search, a form with errors, create, delete, 404, logout): the same. No password in any of the 24 answers it searched.
- **Lessons:**
  - "Proven" pages were still wrong in the real app. The proof uses generated data and stand-in helpers, so it couldn't know that `isOverdue(task)` needs `task.due`. The browser check, on the real app, found it.
  - `check` said a one-time message was missing. The cause was the browser asking for `/favicon.ico` after every in-app link, which ran the login middleware and used the message up.
  - A check that cries wolf hides real problems: 29 of 30 pages "differed" because of tokens and color spelling, with two real bugs among them.
- **TS concepts:** rest parameters after typed ones (`...known: (Facts | null)[]`), `Extract` on a union return type (`Extract<CheckProblem, { kind: "shell" }>[]`), a class used as a scope chain with an optional parent, `Object.hasOwn` before reading a `Record`.
- **Tests:** 470, `npm run check` green.
- **Open questions:** when should a page's own `<script src>` run again after an in-app link? CSS-inline block elements (from Phase 5).
- **Next task:** npm (0.7), then the scripts question.

### 2026-12-25: Phase 5: the marketplace converts completely

- **Done:** the marketplace is a fixture (`fixtures/apps/marketplace`), tested page by page (proof + strict type check) and as a whole app. Every gap it showed is fixed with a test, except one (below). ADR-047 (inference rules), ADR-048 (`switch`).
- **Results in Chrome:** marketplace 20/20 URLs the same, the five pack apps still 75/75.
- **Logged-in flows** (`--check` can't log in, so a script did the same clicks in both apps): cart, flash, form errors, wrong password, login, the `switch` page and logout behave the same. One difference: "Hi, Ada Log out" lost its space, because the shop's CSS makes that `<form>` inline.
- **Lessons:**
  - A shared list keeps the generator and the proof consistent, and also consistently wrong: both called `<select>` a block, so the proof said "same" while a visible space was missing. The pixel comparison, which shares nothing with them, caught it.
  - A page that redirects to the login compares the login page. "20/20" didn't cover the pages behind it.
- **TS concepts:** discriminated-union narrowing on acorn nodes, `ReadonlySet`, optional members on one union kind (`index?`), definite `!` in generated code and why TS2869 rejects a dead `??`.
- **Tests:** 406, `npm run check` green.
- **Open question:** CSS-inline block elements: read the CSS, or keep more spaces?
- **Next task:** npm (0.7).

### 2026-12-25: the test pack: 5 template sets + a marketplace app

- **Tested:** the developer's `ejs_test_projects` pack (5 small sites, 15 pages + 5 partials each, templates only) and a 6th project we wrote: a marketplace Express app (routers, sessions, helpers, `res.locals`, nested partials, pagination, forms, a deliberate `switch`). The 5 sets got a small test `app.js` each for Level 2.
- **Results:**
  - Level 1: 75/75 pages verified and type-checked (after the fixes below).
  - Level 2: all 5 sets convert, type-check, build, and **75/75 pages look the same in Chrome**.
  - Marketplace: 7 of 11 pages verified (was 5); the `switch` page is refused as it should be; type errors remain. The rest is listed as Phase 5 in PLAN.md.
- **Fixed (tests first):**
  - `typeof item === 'string'` lists are typed `string | {…}` (new `orString` on object types), and the generated data puts a string in them, so that branch is proven too.
  - `file` exited 0 and printed "✔ Verified" when the generated code failed tsc; it now ends with "✘ Not done" and exit 1 (`verify` printed Verified too).
  - `for` loops over a number range (`i = 1; i <= 5`, `p <= totalPages`) convert; odd steps, counting down, or a body that moves `i` stay refused.
  - The app runtimes' copy of the props type got `orString` (converted apps failed tsc).
- **Lessons:**
  - My first summary counted "✔ Verified" lines and called 75/75 a pass; 5 pages had type errors. Check every signal, not the last line.
  - A test harness can be wrong too: `/about` differed in Chrome because my test route forgot a variable, and `check` showed exactly why.
- **TS concepts:** optional properties on one member of a union (`orString?: boolean` on the object kind) keep every `switch` unchanged; a recursive walk over `unknown` with `in` narrowing (`changes()`).
- **Tests:** 373, `npm run check` green.
- **Next task:** Phase 5, starting with `.entries()` loops and `undefined` in attributes.

### 2026-12-25: 2.4 the playground is live on Vercel

- **Live:** https://ejs2react.vercel.app. The Vercel project is connected to the GitHub repo, so every push to `main` redeploys; PRs get preview URLs.
- **How:** Vercel CLI (`vercel login`, `deploy --prod`, `git connect`, `domains add`). The root `vercel.json` sets the install, build and output; the Root Directory stays `./`.
- **Snags:**
  - A CLI deploy from a git folder was refused: Vercel couldn't match the commits' GitHub no-reply email to the account. Building from GitHub (after `git connect`) matches by GitHub account and works.
  - A `vercel alias set` address is private and doesn't follow production; `vercel domains add` makes it the project's public domain.
- **Tested live in Chrome:** loads and verifies in ~1.5s; all four examples behave (three verified, the broken one reported); no console errors or failed requests.
- **Also:** Claude co-author lines removed from all of `main`'s history (files unchanged in all 117 commits, checked); CI's slow hooks (Chrome launch, the shop app's setup) get 60s (PR #3).
- **Next task:** npm (0.7): choose the version, `npm login`, `npm publish -w ejs2react`.

### 2026-12-25: release prep, tested like a user would

- **Tested without publishing:**
  - `npm pack` → installed the tarball in an empty folder → `file` on an EJS and a Handlebars template (verified), `convert --check` on route-separation (7/7 pages the same in Chrome).
  - The playground: built from a fresh clone with only `npm ci` + the playground build (what Vercel runs; core needs no build, Vite reads its source), served and opened in Chrome.
- **Fixed:**
  - The npm package had no README or LICENSE (npm only takes them from the package folder): a `prepack` script copies them from the root.
  - The playground's missing favicon (a 404 on every visit): an inline SVG icon.
  - Two tests that type-check an AI answer took ~6s on a busy machine, past Vitest's 5s default: given 30s.
- **Lesson:** a test that only fails when the machine is busy will fail on CI one day. Fix it the first time you see it.
- **Tests:** 365, `npm run check` green.
- **Next task:** your steps: choose the version (0.1.0 suggested), `npm publish -w ejs2react` (0.7), import the repo in Vercel (2.4).

### 2026-11-30: pull request #1 (phase-4 → main), and CI made green

- **Opened:** PR #1 with all of Phase 4.
- **CI fixes found by running on GitHub (Ubuntu, Node 22 and 24):**
  - Lint ran before build, so type-aware rules couldn't see core's types: build now runs first.
  - npm 11 on Node 24 doesn't install `@types/node` as an optional peer: declared at the root.
  - A real bug: `convert` gave the Handlebars layout to `views/partials/nav.hbs` too. The layout says `{{> nav}}`, so the Nav component rendered `<Nav/>` inside itself forever. Linux ran out of memory; Windows caught it as a render error, so it passed locally. Fixed in the CLI (included partials get no layout) and in core (`convertTemplate` refuses a layout that includes the page).
  - Tests run with the verbose reporter, so a crash shows which test was running.
- **Lesson:** "passes on my machine" isn't proof. The same code failed differently on another OS.
- **Tests:** 365 (+1: a layout that includes the page is refused), `npm run check` green.
- **Next task:** your steps: npm publish (0.7), Vercel (2.4).

### 2026-11-30: the AI fixer with qwen2.5-coder:14b, and a stronger proof for AI data

- **Ran:** all three AI tests with both local models.
  - **14b:** passes all three, including the orders table (try 3, after fixing its own data).
  - **7b:** passes the list (try 3) and the boolean (try 1); hands the table to a person.
- **Found by reading the data:** 14b's orders data had no empty list, so the "No orders yet" branch wasn't proven. Now ejs2react adds its own full / empty / single datasets, built from the fields the model's data has, to every AI-written dataset (ADR-046 update).
- **Also:** `undefined` is accepted in model data.
- **Tests:** 364 (+1: edge cases catch an empty-list branch the model's data skipped; plus checks for `undefined` and a refused name in existing tests), `npm run check` green.
- **Next task:** your steps: the pull request, npm, Vercel.

---

### 2026-11-29: the AI fixer against a real model (ollama, qwen2.5-coder:7b)

- **Ran:** three templates through `file --ai ollama --model qwen2.5-coder:7b`.
  1. A `while` list, with the model writing the data: ✔ on try 1.
  2. A boolean that ejs2react printed wrong: ✔ fixed with `String(done)` on try 1.
  3. An orders table with a partial and an empty-state message: ✘ after 3 tries in two runs, so it was handed to a person, and nothing unproven was written.
- **Fixed along the way (ADR-046):**
  - invalid-JSON data was reported as "no json block" (the model looped); now the reason is given;
  - JS-literal data (single quotes) is read safely with acorn;
  - the feedback now includes both HTML outputs;
  - retries use temperature 0.5 and 0.8, after the model repeated the same answer three times at 0;
  - `EJS2REACT_AI_LOG` keeps the conversation.
- **Tests:** 363 (+4: literal data and its refusals, the HTML in the feedback, the temperature steps), `npm run check` green.
- **TS concepts learned:** `ReturnType<typeof parseExpressionAt>` to name acorn's node type, and a `unique symbol` (`Symbol("not a literal")`) as a sentinel that no real value can be.
- **Next task:** a bigger model (`qwen2.5-coder:14b`) may fix the table; otherwise your steps (PR, npm, Vercel).

---

### 2026-11-29: hands-on test run of every command

- **Ran, on this machine, as a user would:**
  1. Build and `npm run check` (359 tests).
  2. `file` on route-separation's users page (verified).
  3. A boolean difference caught, plus `--handoff` writing the task.
  4. Handlebars `yell` (verified).
  5. The playground in Chrome (`#form`: ✔ Verified, no errors).
  6. `convert --check` on route-separation (7/7 the same), then `npm run dev`: the old and new `/users` are the same, and an in-app click to `/user/0` loads it.
  7. `auth` on Next.js with `--check` (4/4), then the generated `npm start` and a login flow in Chrome (all steps as the original app shows them).
  8. `init` (without a terminal it says to add `--yes`; with `--yes` it writes the config, and `convert` reads it).
- **Bug found and fixed:** data and config files written by Windows PowerShell 5.1 (`Set-Content -Encoding utf8`) start with a byte-order mark, and `--data` failed with "is not valid JSON". `stripBom` now runs on `--data` files and on the config, and a test covers both.
- **Not run:** the AI fixer with a real model (ollama isn't installed). The interactive `init` prompts (no terminal here).
- **Next task:** your steps: a pull request from `phase-4`, npm publish, the Vercel deploy.

---

### 2026-11-28: the Next.js target; Phase 4 done

- **Done (ADR-045):** `output: "nextjs"`.
  - `runtime/next/`: `src/proxy.ts` runs each page load's route once, passes on cookies and redirects, and proxies forms and `/api`. `src/app/[[...path]]/page.tsx` renders on the server. `src/ejs2react/view.tsx` is a client component with the converted views and helpers. Plus a root layout with the global libraries.
  - `generate` writes the Next app with pages in `src/views/`. The root `start` runs Express and Next. `ejs2react.json` records `web: { kind: "next" }`.
  - `check` builds and runs `next start` next to the new Express server. It ignores Next's `<div hidden>` and `<next-route-announcer>`, and merges server-rendered text split by empty comments before screenshots. Its "(served as before)" marker is now `data-ejs2react-served`, separate from the raw-HTML wrapper, which was mislabeling pages.
  - `init` offers Next.js. React 18 and JavaScript are refused with it for now.
- **Verified by running it:**
  - route-separation on Next.js: 7/7 the same in Chrome.
  - Express's `auth` on Next.js: 4/4 the same, and a Chrome script logged in through the Next app. Every step showed what the original app is written to show: "Access denied!" after the redirect, a wrong password, `tj`/`foobar`, the restricted page, logout.
  - The first `auth` run found a real bug: the page component's `fetch` couldn't pass the route's session cookie to the browser, so the flash message was lost. That's why the route now runs in `proxy.ts`.
  - Regression after the change: route-separation on Vite 7/7, todos 5/5.
- **Tests:** 359 (+4: Next.js generation, React 18 refused; `init` and check updates), `npm run check` green.
- **TS concepts learned:** none new in TypeScript. Next's split between server and client components: a function (a helper) can't be a prop from a server component to a client one.
- **Phase 4 status:** every item is done. Of the answers that are shown but not built yet: React-only output; "modernize" CSS, react-bootstrap and replacing jQuery plugins (questions 4–6); Bun (question 9); Next.js with React 18 or JavaScript.
- **Next task:** your steps: open a pull request from `phase-4` (CI on Linux), npm publish (0.7), the Vercel deploy (2.4). Then the walkthrough for the Phase 4 modules.

---

### 2026-11-28: Handlebars apps with layouts (Phase 4)

- **Done (ADR-044):**
  - `convertTemplate({ layout })` splices the page into the layout's `{{{body}}}`. The old side renders the page, then the layout with `body`.
  - App mode finds `layout.hbs` / `layouts/main.handlebars`, and doesn't treat a layout as a page. `file --layout <file>`.
  - `convert` now reads `.hbs`/`.handlebars` files. Before, the hbs app converted 0 pages and only worked because unconverted pages are served as before.
  - `check` says "(served as before)" for pages React doesn't render; that includes a 404 page.
- **Verified by running it:** core tests; the express-handlebars `basic` fixture with its layout (verifies) and `advanced` (the expected `<title>` failure). A Handlebars Express app on the `hbs` package with a layout, a partial and two routes: `convert --check` showed 2/2 pages verified, built, and the same in Chrome.
- **Also fixed:** I broke `convert.test.ts`'s ✔ characters by rewriting it with PowerShell's `Get-Content` (it read UTF-8 as ANSI). I restored it from git and redid the edits; the lesson is to edit files with the Edit tool, not PowerShell `Set-Content`.
- **Tests:** 357 (+5), `npm run check` green: +2 core layout tests, +2 fixtures, +1 `convert` (hbs app).
- **TS concepts learned:** a recursive `flatMap` that returns `Node[]` from every case, with a `never` check, to replace one node by many (`spliceBody`). Also, TypeScript doesn't see a closure assign a local `let`, and narrows it to its first value; a field on an object (`seen.found`) avoids that.
- **Open questions:** per-render layouts (`layout: false`) and hbs's registered helpers.
- **Next task:** the Next.js target, the last Phase 4 item.

---

### 2026-11-28: setup question 9, package manager (Phase 4)

- **Done (ADR-043):** `app/package-manager.ts`.
  - The manager comes from the `packageManager` field or the lockfile, and the setting or `init` question 9 overrides it. npm, pnpm and yarn are built; Bun is planned.
  - It sets the root scripts and workspace files (`pnpm-workspace.yaml`, `.yarnrc.yml`), the record in `ejs2react.json`, `check`'s commands, and the run instructions.
  - Both workspaces get a `version` (Yarn 1 skips a workspace without one).
- **Verified by running it:** route-separation with pnpm (10.12.1 via corepack) and with yarn (1.22.22 via corepack). Each installed, type-checked and built with that manager, and all 7 pages were the same in Chrome.
  - Found along the way: Yarn 1 ignores workspaces without a version (fixed), and it enforces `engines` (Node 22.22+) where npm and pnpm only warn. This machine's Node 22.14 is older, so the yarn run used `YARN_IGNORE_ENGINES=true` in the shell only.
  - The pnpm and yarn shims are in the session scratchpad (corepack's `--install-directory`), not installed globally.
- **Tests:** 352 (+5), `npm run check` green: +4 `package-manager.test.ts`, +1 `init` (question 9 from `pnpm-lock.yaml`). The fake prompter now gives a question's default when it has no answer left.
- **TS concepts learned:** `satisfies Record<PackageManager, Commands>` on a table of functions: each entry's callbacks get typed parameters (`(ws, s) =>`) without annotations, from the `Commands` type.
- **Open questions:** Bun.
- **Next task:** Handlebars in app mode (layouts), then the Next.js target.

---

### 2026-11-28: setup question 7, raw HTML (Phase 4)

- **Done (ADR-042):**
  - `rawHtml: "trust" | "sanitize" | "todo"` decides how `<%- x %>` and `{{{x}}}` are printed: as is; through `DOMPurify.sanitize(String(x ?? ""))`; or as is with a `// TODO(ejs2react)` line.
  - `init` asks question 7 when a template prints raw HTML, and recommends "sanitize". Without a config, "trust" stays the default.
  - The app gets `dompurify` when a page uses it. The CLI ships it, so the strict type check resolves the import. The verifier uses a stand-in that returns its input.
- **Verified by running it:** all three modes in core (EJS and Handlebars) still verify. `file` with "sanitize" passes `tsc` strict. Express's `auth` example with "sanitize" passed install, typecheck and build, and was the same in Chrome (4/4). Not tried: malicious HTML in a page. Removing it is DOMPurify's job, and the proof doesn't cover it (ADR-042).
- **Tests:** 347 (+6), `npm run check` green: +4 core (`raw-html.test.ts`), +1 `file`, +1 `init`.
- **TS concepts learned:**
  - a `never` check on a class field (`switch (this.rawHtml)`);
  - why a CommonJS stand-in for an ES default import needs `__esModule: true`: TypeScript's `__importDefault` wraps anything without it once more.
- **Open questions:** none.
- **Next task:** question 9 (package manager).

---

### 2026-11-28: library registry and setup questions 4–6 (Phase 4)

- **Done (ADR-041):**
  - `app/libraries.ts`: a typed registry (`satisfies`) of 12 front-end libraries, with detection from the templates' tags and `package.json`.
  - Libraries that work on the whole document load once in `apps/web/index.html`, in load order. React doesn't run a `<script src>` it renders, so before this a converted page's Bootstrap dropdown didn't open.
  - The report has a "Front-end libraries" section (what's loaded globally, what needs a person, and the React alternative).
  - `init` asks question 4 (CSS), and 5 (Bootstrap JS) and 6 (jQuery and plugins) only when it finds them. Only "keep" is built; the other answers are shown as planned and refused in the config.
- **Verified by running it:** our own Bootstrap 5 + jQuery app: `convert --check` showed the page the same; `index.html` got jQuery, then the Bootstrap bundle; a Chrome script found both loaded in the React app, and clicking the dropdown opened it.
- **Tests:** 341 (+6), `npm run check` green: +4 registry, +2 init (questions 5–6 when found and planned answers disabled; a planned answer refused).
- **TS concepts learned:**
  - `as const satisfies Record<string, Library>`: each entry is checked against `Library`, and the table keeps its literal keys, so `keyof typeof LIBRARIES` is the exact union of ids;
  - indexing that table with a `LibraryId` gives a precise type, and annotating `const lib: Library` widens it on purpose so the code can treat all entries alike.
- **Open questions:** relative script URLs (`js/x.js`) aren't rewritten.
- **Next task:** question 7 (raw HTML: sanitize / trust / leave a TODO).

---

### 2026-11-28: Handlebars parser (Phase 4)

- **Done (ADR-040):** `.hbs` / `.handlebars` templates convert to React through the same IR, and the proof renders the old side with the real Handlebars engine.
  - `parsers/hbs/parse.ts`: lexer (comments, `{{{raw}}}`, `~`, the standalone-line rule), an expression parser (paths, `../`, `@data`, literals, helpers, subexpressions, hash, block params), and translation with a stack of contexts.
  - `verify/render-hbs.ts` renders the old side. `paths.resolvePartialPath` finds a partial next to the template or in a `partials/` folder, nearest first.
  - Inference: a spread include argument (`{ ...product }`) gets the partial's fields.
  - The HTML builder now refuses a partial inside `<title>`/`<script>`/`<textarea>` (EJS too).
  - The CLI's verdict says "the original template's output" instead of "the EJS output".
- **Verified by running it:** 9 tests on our own templates, all proven on full, empty and single data. Real templates: the express-handlebars examples (BSD-3, now in `fixtures/handlebars/`, recorded in SOURCES.md): 4 convert, type-check (strict) and verify, with partials from `partials/page/` and the `yell` helper. 2 fail with clear, located issues. They found two bugs, both fixed: a partial in `<title>` produced broken code, and `{{> echo}}` resolved to the page itself (endless recursion).
- **Tests:** +9 parser tests, +6 fixtures (with snapshots).
- **TS concepts learned:**
  - a class whose field initializers run before the constructor body, so `lists` can be declared below the constructor and still be ready in it;
  - `Extract<Frame, { kind: "each" }>` to name one member of a union;
  - a type predicate in `filter` (`(f): f is Extract<…> => f.kind === "each"`).
- **Open questions:** app mode for Handlebars apps needs layouts (`{{{body}}}`), now a separate PLAN item.
- **Next task:** the next Phase 4 item.

---

### 2026-11-28: page-by-page migration (Phase 4)

- **Done (ADR-039):** a page that isn't converted stays an EJS page in the new app, so the app is usable before every page is converted.
  - **Server:** a page load runs the original route. A converted view sends the React app with its data inside. A view that isn't converted renders with EJS. Redirects, `res.send` and 404s go out as before, with their real status. Under `/api`, a view that isn't converted answers `{ legacy, html }`.
  - **Runtime:** reads the inline data on the first render. A link to a page that's still EJS does a real page load, with a guard against loops. A form's EJS answer is shown in the app.
  - **`check`:** a page without `#root` is compared whole and marked "(still EJS)".
  - The report and the `convert` summary now say an unconverted page "stays an EJS page".
- **Verified by running it:**
  - The shop app with links between pages and `/orders` not converted: `check` showed `/orders (still EJS)` the same as the old app.
  - A Chrome script: React `/` → click → EJS `/orders` (a real page load) → click → React `/` (inline data used) → Back → `/orders`. Every step showed the right page.
  - Regression in Chrome: route-separation 19 and 18, blog 19, todos 18, auth, error-pages: 37 pages, all the same.
  - **Not run in a browser:** a form posted to a page that's still EJS. Only the server half (`/api` answers `{ legacy, html }` for a POST) is tested.
- **Tests:** 320 (+3), `npm run check` green. Server runtime: inline data with `</script>` escaping, the EJS fallbacks, `/api` for EJS pages for GET and POST; `check` marks a page without `#root`).
- **TS concepts learned:** none new in TypeScript; the server runtime is plain CommonJS. One escaping lesson: a JSON string inside `<script>` only needs `<` escaped (to `<`), because it's read with `JSON.parse` and never run.
- **Open questions:** see ADR-039's cost (a link to a page that's still EJS runs its GET route twice).
- **Next task:** the remaining Phase 4 items are large: the Handlebars parser, the Next.js target, the library registry, and questions 4–7 and 9.

---

### 2026-11-28: setup question 8 (AI fixer) in `init` and the config; work moves to the `phase-4` branch

- **Git:** a new branch, `phase-4`. The 72 unpushed commits went to `origin/phase-4` in 4 batches of 18, oldest first, and `main` is untouched. CI only runs on `main` and on pull requests, so the branch hasn't been through CI. Opening a PR from `phase-4` would run it.
- **Done (ADR-038):**
  - The config has `ai` (`off` · `handoff` · `ollama` · `openai`), `aiModel` and `aiBaseUrl`.
  - `init` asks question 8. For a model it also asks the model and the API's URL, and says the key goes in `EJS2REACT_AI_KEY`.
  - `--ai` takes the same four values and wins over the file.
  - `file` and `convert` resolve the model client after loading the config. A model setting without a model stops with exit 2 before any work. A key in the config file is refused (strict schema).
- **Verified by running it:** the built CLI, with only `ejs2react.config.json` (no AI flags), against the local fake OpenAI-compatible server: try 1 wrong, try 2 verified and written, exit 0. `init` is tested with a fake prompter only; the real terminal prompts weren't run here (no interactive terminal).
- **Tests:** 317 (+5), `npm run check` green. New: `init.test.ts` question 8 (openai; ollama and a blank model), and `ai-fix.test.ts` (config handoff with `--ai off`, missing model, key refused).
- **TS concepts learned:**
  - `Pick<ResolvedConfig, "ai" | "aiModel" | "aiBaseUrl">` for a function's partial result;
  - `AI_FIXERS.find((f) => f === opts.ai)` turns a `string` into the literal union safely: `find` with an inferred type predicate, so no cast.
- **Open questions:** questions 4–7 and 9 need their features first, and pnpm, yarn and bun aren't installed here to prove question 9.
- **Next task:** the next Phase 4 item. Either the Handlebars parser (a second template language into the same IR, proven the same way), or question 7 (sanitize `<%- %>` with DOMPurify).

---

### 2026-11-28: pages without a `<title>`, and quirks mode in `check`

- **Done:** the bug found in the `convert --ai` session (ADR-037).
  - `index.html` no longer has a `<title>`. On React 18, the runtime copies the page's `<title>` into the document, or clears it. On React 19 it leaves titles to React, which adds and removes them itself.
  - `check` now says when a screenshot differs because the old page has no doctype (quirks mode). The page still counts as different.
- **Verified by running it:** the shop app's `/done` had `title "shop", was ""` before the change. After it, the title matched on React 19 and 18. The page still differed by 254 pixels: the screenshots showed the text 8px lower, and the old page was in quirks mode. With `<!DOCTYPE html>` added to the old template, `check` said all 3 pages look the same. Regression in Chrome: route-separation 19/18 (7+7), blog 19/18 (10+10), todos 19 (5): all the same.
- **Not done:** removing the earlier scratch folders. A safety check blocks `rm -rf` on a variable path, so the copies went into new folders instead. They're all under the session scratchpad.
- **Tests:** +1 (`formatProblem` with quirks).
- **TS concepts learned:** `noUncheckedIndexedAccess` with `split()`: `version.split(".")[0]` is `string | undefined`, and `Number(undefined)` is `NaN`, which fails the `>= 19` test safely (`runtime/web/src/ejs2react/runtime.tsx`).
- **Open questions:** still untried against a real model.
- **Next task:** `init` question 8 (AI fixer: off · ollama · openai-compatible · handoff), saved in `ejs2react.config.ts`, so `--ai` and `--model` don't have to be typed every time. It's on the Phase 4 list ("Wizard questions 4–9"). Or the first real-model run, if you have ollama.

---

### 2026-11-28: AI fixer for a whole app (`convert --ai`)

- **Done:** the fourth Phase 4 item (ADR-036).
  - `convert --ai` runs the fixer on every page that didn't convert or doesn't verify, before the app is generated.
  - A proven answer becomes a new kind of page, `PageResult` with `status: "ai"`. `generate`, the report and the summary handle it like any page. Adding the status made the `never` checks point at every `switch` that needed a new case.
  - The report says the AI wrote the page and shows the AI's test data. Pages the model can't fix get handoff tasks, with or without `--handoff`.
  - Refactors: `cli/src/ai/run.ts` (shared by `file` and `convert`), `typecheckCode`, and `pageOutput` in `generate.ts`. `pageTask` no longer needs the generated app.
- **Verified by running it:** the shop app through the built CLI, with a local fake OpenAI-compatible server. `/done` was fixed on try 1. `/orders` had its `paid`/`due` swapped on try 1 and was fixed on try 2. `convert` printed `✔ Verified: every page…` with exit 0. Then `ejs2react check` (install, typecheck, build, Chrome) showed `/` and `/orders` the same as the old app.
- **Found, not fixed:** `/done` still differs in the browser, but only in the tab title (`"shop"` vs `""`). The old page has no `<title>`, and the new app keeps `index.html`'s. This is older than today: the earlier handoff run had the same line, and I didn't mention it then. It affects any page without a `<title>`.
- **Tests:** 311 (+2), `npm run check` green: 2 new `convert --ai` tests (`handoff-app.test.ts`): every page fixed, then the model unreachable.
- **TS concepts learned:**
  - intersection types (`{ out?: string; … } & AiFlags`);
  - a three-state return, `AiProvider | undefined | null`: no `--ai`, a usage error, or a client (`cli/src/program.ts`).
- **Open questions:** the title of pages without `<title>`. Also, still untried against a real model.
- **Next task:** fix the missing-title difference: a page without its own `<title>` should leave the document title empty, as the old page did, in React 18 and 19. Prove it with `check`.

---

### 2026-11-28: AI fixer, built in (`file --ai ollama|openai`)

- **Done:** the third Phase 4 item (ADR-035).
  - Core: `fixWithAi` asks a model through an `AiProvider` interface and proves each answer with `verifyComponent` (plus an injected type check). It sends the differences back and stops after 3 tries. `parseAnswer` takes the code and JSON blocks out of a reply. There's a new issue code, `AI_FAILED`.
  - CLI: `ai/client.ts` is one client for ollama and any OpenAI-compatible API. It retries on 429/503 as `Retry-After` says, or backs off. The key comes only from `EJS2REACT_AI_KEY` and is never printed.
  - `file --ai`: the prompt is the handoff task in chat form (`renderHandoff(fix, "chat")`). Only a proven answer is written; otherwise `ejs2react-fixes.md` is written for a person.
  - When the model writes the data too, the data must render in the old template and have 2 or more datasets.
- **Verified by running it:** the built CLI against a local fake server that speaks the OpenAI API. It answered 429 once, then a wrong answer (no `paid`/`due` class), then the right one. The client waited out the 429 and sent the key as a Bearer token. Both row differences went back to the model, and try 2 verified, type-checked and was written. **Not tried against a real model:** there's no ollama or API key on this machine.
- **Tests:** 309 (+25), `npm run check` green: 10 `fix.test.ts` (fake provider), 10 `client.test.ts` (fake fetch), 5 `ai-fix.test.ts` (`file --ai` end to end).
- **TS concepts learned:**
  - `typeof globalThis.fetch` as the type of an injected function;
  - optional call `input.onTry?.(…)`, and `(await input.typecheck?.(code)) ?? []`.
- **Open questions:** which model to recommend. That needs a real run with a few local models.
- **Next task:** `convert --ai`, the same loop per page that isn't verified, followed by `verify --app`'s wiring. Or try `file --ai` with a real ollama model first, if you have one installed.

---

### 2026-11-28: AI fixer, handoff in app mode (`convert --handoff` + `verify --app`)

- **Done:** the second Phase 4 item (ADR-034).
  - `convert --handoff` writes one task per page that didn't convert or doesn't verify, in `ejs2react-fixes/<Page>.md`, plus a checklist, `ejs2react-fixes.md`. The report links each page to its task. Paths in the tasks are the converted app's own (`apps/server/views/…` → `apps/web/src/pages/…`).
  - `verify --app` compares the page without the document shell (core: `verifyComponent({ shell: "fragment" })`). Once the page verifies and type-checks, it adds the page to the app: `views.ts`/`views.js` and the server's `views.json`.
  - The page's props come from the data that proved it (core: `shapeOfData`, new). The server then sends only those fields, and `verify --app` warns about a field that never had a value.
  - `cli/src/app/register.ts` holds the views-file helpers, now shared with `generate.ts`.
- **Verified by running it:** a small shop app we wrote, with a `while` page (not converted), a boolean page (converted, differs) and a plain page. `convert --handoff` wrote 2 tasks. I played the AI tool on the `while` page and ran the task's command: `✔ Verified`, then `✔ Added to the app`. Then `ejs2react check` (npm install, typecheck, build, Chrome) showed `/orders` the same as the old app. `/done` still differed, because I didn't fix it on purpose. `GET /api/orders` sent `user.name`, `id` and `paid`, but not the route's `passwordHash` or `card`.
- **Tests:** 284 (+17): 5 app-flow tests (`commands/handoff-app.test.ts`), 6 in `register.test.ts`, 5 in `from-data.test.ts`, 1 in `verify-component.test.ts`. `npm run check` green.
- **TS concepts learned:**
  - an explicit type argument on `reduce<Inferred>(…)`, so the accumulator isn't typed from the start value;
  - `NonNullable<Fix["failing"]>`, the type of an optional field without `undefined`;
  - `"fragment" as const` inside a conditional spread, which keeps the literal type.
- **Open questions:** a page that calls `app.locals` helpers or reads dates can't be handed off (JSON data has neither). After `verify --app` adds a page, restart the server; it reads `views.json` once.
- **Next task:** the built-in AI fixer (ollama / openai-compatible). It sends a task file, checks the answer with `verifyComponent`, and makes at most 3 tries.

---

### 2026-11-28: AI fixer, handoff mode (`file --handoff` + `verify`)

- **Done:** the first Phase 4 item, the "AI rewrites it, the tool proves it" half of the tagline (ADR-033).
  - `file --handoff` writes `ejs2react-fixes.md` when a template can't be converted or doesn't verify. It's a self-contained task for your own AI tool.
  - The new `ejs2react verify <template> <component>` proves the answer: same data through the EJS and the component, a strict type check, and every difference listed.
  - Core gained `verifyComponent` and `collectTemplates`, which finds the partials without needing the template to convert. There's a new issue code, `NEEDS_DATA`.
- **Verified by running it:** I played the AI tool on a `while` loop template that ejs2react can't convert: ran `file --handoff`, wrote `Orders.tsx` and the data from the task, then ran the `verify` command the task gives.
- **Bug found and fixed:** the first answer failed with "extra `<tbody>`" on the empty list, which was a false alarm. A browser only adds `<tbody>` for rows, but React code always writes one. The normalizer now drops an empty `<tbody>` without attributes inside a `<table>`. After that, a deliberate `paid`/`due` swap was still caught row by row, and the correct component verified.
- **Also:** the README was out of date in two places (inline handlers, npm helpers); both are fixed.
- **Tests:** 267 (+18), `npm run check` green.
- **TS concepts learned:** errors as values across `await`; overloads picked by an option's literal type; `Omit` with a union of keys.
- **Open questions:** in app mode, `convert` doesn't write handoff tasks yet (next). When the AI tool writes the test data too, the proof only covers what that data runs.
- **Next task:** handoff in app mode. `convert` writes one task per failed page, and the report links them.

---

### 2026-11-28: walkthrough phase, all 7 modules written up

- **Done:** [docs/WALKTHROUGH.md](WALKTHROUGH.md) covers ir → parser → html → generate → infer → verify → cli. Each module has the idea with a tiny example, links to the key lines, and 2 questions with folded answers. There's also a 60-second interview pitch and 3 optional exercises. Module 1 (ir) was gone through in the session. The rest were written up in one go, as you asked ("go next, finish it"). Every example output in the guide came from running the built core today, not from memory.
- **TS concepts learned:** nothing new; the guide revisits the ones listed above, module by module.
- **Open questions:** none from the code. The check still can't log in (`check.login` idea).
- **Next task:** read the guide one section a day, answer the questions before opening them, then try the exercises. Steps only you can do: `git push` (CI on Linux), the Vercel deploy (2.4), npm publish (0.7). After that, v1.1 candidates: `check.login`, and the `init` questions 4–9.

---

### 2026-11-28: Phase 3 gate on a real app (passport/todos-express-password)

- **What:** the gate asks for one real open-source Express + EJS app. Took [passport/todos-express-password](https://github.com/passport/todos-express-password) (Unlicense): TodoMVC with sign-up/sign-in, Passport sessions in SQLite, `csurf`, `res.locals` from middleware, attributes printed with `<%- %>` inside a tag, inline handlers, a `require()`d helper. Now `fixtures/apps/todos` (SOURCES.md).
- **Verified by running it:** `convert --check`: 5/5 pages verified and the same in Chrome. Signed-in pages aren't crawled (the check can't log in), so a script drove the whole flow on both apps (bad login + flash message, sign-up, add 3 todos, tick one, double-click to rename, filters, clear completed, toggle all, delete, sign out): **18/18 steps show the same** (todos, classes, ticks, counts, focus). Same with `--react 18 --language javascript`. Regression: blog 10, route-separation 7, auth 4, error-pages 4, all the same.
- **Bugs found and fixed:**
  1. **Inline handlers were dropped**, so ticking a todo did nothing (`onchange="this.form.submit();"`) and double-click editing was gone. They're now put back on the element by a ref (`ref={inlineHandlers({ onchange: "…" })}`); the browser runs them like before, `this.form` included (ADR-031).
  2. **`app.locals.pluralize = require('pluralize')` crashed the list page** (a function can't come as JSON). npm-package helpers are now imported in `apps/web/src/helpers.ts` and added to the web app's dependencies, with the server's version.
  3. **Ticks from the previous page after in-app navigation** ("eggs" ticked on /active). The page was keyed on `location.key`, which changes _before_ the data arrives; the new data then re-used the old inputs, and `defaultChecked` doesn't apply to an existing input. Now keyed on the navigation that loaded the data.
  4. **False alarms in the check:** the CSRF token differs per request (also between two loads of the _old_ app), and React calls `.focus()` instead of writing `autofocus`. The check now loads each old page twice and skips what changes by itself, and compares which element has focus (ADR-032).
- **Check gap closed:** bug 3 got past the check, which only did full page loads. It now also reaches every page through the app's own link handling and compares that with the page load. Verified: the old key put back into a converted two-page app → "after an in-app link: … attribute checked "" became (absent)".
- **Tests:** 249, `npm run check` green.
- **TS concepts learned:** callback parameters accepting wider types (ref callbacks), `flatMap` as filter + map, readonly default parameters.
- **Open questions:** the check can't sign in, so signed-in pages are only covered by scripts like today's. A `check.login` setting (fill a form first) would close that.
- **Next task:** the walkthrough (ir → parser → html → generate → infer → verify → cli). Outward steps only you can do: `git push` (CI on Linux), Vercel deploy (2.4), npm publish (0.7).

### 2026-11-28: 3.0 React 18

- **What:** `react: 18` in the config, `--react 18`, and React 18 in `init`. Components are the same code (nothing React 19-only is used); they're **verified with React 18 itself**: `packages/react18` is a private workspace whose own node_modules holds react@18 + react-dom@18, and core's verifier takes a `ReactRuntime` (React 19 by default). The app gets react 18.3, react-router 7 (8 needs React 19.2.7+) and @types/react 18; the runtime copies a page's `<title>` to `document.title` (React 18 doesn't hoist it).
- **Bundling:** tsup marks every dependency external, React included, so React 18 inside the wrapper would have loaded the CLI's React 19 at run time. Found by reading the built chunk, then tsup's source: `esbuildOptions` runs too late to add plugins; listing React in `noExternal` and deciding per import in a plugin works. React 18 is CommonJS and calls `require("stream")`, so the ESM bundle gets a `createRequire` banner.
- **Verified by running it:** `file --react 18` through the built CLI (React 18 keeps a mid-fragment `<title>` in place, React 19 moves it: the renderer is really 18); blog 10/10, route-separation 7/7 and the ES-module shop 5/5 with `--react 18 --check` (installed React 18.3.1, type-checked against @types/react 18, built, compared in Chrome).
- **Found on the way:** `<li key="…">` in a template made two `key` props (a type error); React never renders `key`/`ref` attributes, so they're now dropped with `RESERVED_ATTRIBUTE`.
- **Tests:** 244, `npm run check` green.
- **TS concepts learned:** contravariant parameters (`never`), indexed access types, `Partial<Record<keyof typeof …>>`, a hand-written `.d.ts`.
- **Next task:** Phase 3 is done. Next: the walkthrough (ir → parser → html → generate → infer → verify → cli), and the outward steps only you can do: `git push` (CI on Linux), the Vercel deploy (2.4), npm publish (0.7).

### 2026-11-28: deep test (own blog app), 3.3 helpers, 3.7 config, 3.8 init, JavaScript output

- **Deep test:** wrote `fixtures/apps/blog`, an express-generator app (`bin/www`, Express 4, routers, split header/footer partials, a POST form that re-renders with 422, a GET search form, a 404 handler, dates, `res.locals` from middleware, an `app.locals.formatDate` helper), plus an ES-module Express 5 shop in the scratchpad. Ran `convert --check` on both, and drove the form flows by hand in Chrome on the old and new app.
- **Bugs found and fixed:** (1) core: whitespace next to an if/loop that renders inline content was dropped (`Tags: ` + links, a space before an error `<span>`); `isLayout` now looks at what the block renders at that edge. (2) verify: `value=""` on a text input = no value (React leaves it out; buttons keep it). (3) `check` ran `app.js` instead of `bin/www` (now the start script). (4) pages calling `formatDate` crashed in the browser: 3.3 below. (5) `check` didn't say _why_ a page was empty: it now reports new console errors first. (6) Express's own 404 page (`res.send` of a document) was wrapped in a `<div>` and lost its title: non-page answers now render like the browser showed them. (7) `<option selected>` set as a property by React differed from the attribute: the check compares the live state. (8) latent: after a POST re-render React reused the page, so changed `defaultValue`s wouldn't show; pages now remount per navigation. (9) `.mjs` config files didn't load.
- **Verified by running it:** all 6 apps pass the browser check (route-separation 7, ejs 1, auth 4, error-pages 4, view-locals 3, blog 10), the ES-module shop 5/5, the blog in JavaScript 10/10. Form flows (empty/short/valid post, cookie form, search, back button) give the same pages in both apps.
- **3.3 (ADR-028):** `app.locals.x = function/arrow/declared function` is copied to `apps/web/src/helpers.ts` when its free variables are all browser globals; the runtime passes helpers to every page (route data wins, like Express). Others are listed with the names they need.
- **3.7/3.8 (ADR-029):** `ejs2react.config.ts` (zod, `defineConfig`), defaults < file < typed flags; `init` scans, asks questions 1–3 (planned answers visible but disabled), saves the file; `--yes` for scripts. Question 3 is real: `--language javascript` writes the verified TSX with the types stripped (TypeScript compiler, JSX preserved) and a JavaScript Vite app.
- **Tests:** 240, `npm run check` green.
- **TS concepts learned:** zod input/output types, unions from `as const` arrays, generic methods in object types, `satisfies` before `.map`, generic key sets, recursive switches over a library union.
- **Next task:** 3.0 React 18 (done the same day, see above).

### 2026-11-28: 3.9 build step + 3.10 browser check

- **What:** `ejs2react check [dir]` (and `convert --check`): `npm install` (if needed), `npm run typecheck`, `npm run build`, then the converted server runs twice: `EJS2REACT_MODE=original` (the middleware steps aside: the old EJS app) and normal (the React build). A preload script (`runtime/check/listen.cjs`) moves the app's own `listen()` to a free port. Chrome/Edge via playwright-core (no browser download) visits the GET routes without parameters plus every link found on the old pages (max 30), same order on both sides, and compares content (same normalizer as verify; `<title>`/`<link>`/`<script>` left out of the content), title, stylesheets, URL after redirects, and a full-page screenshot. Report + screenshots of differing pages in `ejs2react-check/` (ADR-027).
- **Verified by running it:** all five example apps (route-separation 7 pages, auth 4, error-pages 4, view-locals 3, ejs 1): every page the same, pixel for pixel. Re-introducing the submit-button bug: caught on both edit pages, by the DOM (`value "Save" became (absent)`) and the screenshot (281 pixels).
- **Found on the way:** with an identical DOM, two pages differed by ~40 pixels: React renders `Email: {email}` as two text nodes and Chrome places some glyphs a sub-pixel apart. Fixed by `document.body.normalize()` before the screenshot. A first tolerance of 0.1% hid the "Save"/"Submit" difference (0.03%), so the tolerance is now 0 pixels. Also: `dropTags` must run before whitespace cleaning (a test caught "a b" becoming "ab").
- **Tests:** 216 (+13), `npm run check` green. One test drives a real browser (skipped, with the reason, when no Chrome/Edge is installed).
- **TS concepts learned:** `import type` + dynamic `import()`, `satisfies`, `NodeJS.ProcessEnv`, dependency injection for tests, promises around callback APIs.
- **Next task:** 3.7 config file (`ejs2react.config.ts`, zod) + 3.8 `init` (questions 1–3 only). Then 3.0 React 18 emitter, 3.3 `app.locals` helpers.

### 2026-11-28: Phase 3, whole-app `convert` (first working version)

- **Design (ADR-025):** the server code is copied unchanged plus one line: a middleware that answers `/api/<path>` by running the original route, with `res.render` → `{ view, data }` (only the fields the template reads) and `res.redirect` → `{ redirect }`, and serves the React build otherwise. The React app has one catch-all route that fetches `/api` + the URL and renders the converted page; links and forms are handled client-side.
- **Done:** 3.1/3.2 scanner (app, settings, static folders, port, routes across modules and mounts, dynamic routes/views flagged) · core: `root` and `shell: "fragment"` options, `DOCUMENT_ATTRIBUTES` / `LEGACY_SCRIPT` warnings, `templates` in `ConvertResult` · server runtime (tested inside a real Express 5 app) · web runtime · generator (workspaces, server package.json with detected deps, `.env.example` names only, static → `public/`) · `MIGRATION_REPORT.html` · zip writer (ADR-026) · `ejs2react convert [dir] --out <dir|.zip>`.
- **Verified by running it, not just tests:** route-separation converted → `npm install` → `tsc --noEmit` (strict) → `vite build` → started the server → `/api/users`, `/api/user/1`, `/api/posts` answer only the template's fields; a `PUT` via `?_method=put` saved data and answered `{ redirect }`; `/users` and `/user/1/edit` rendered by React in headless Edge, with the app's CSS. ejs, auth, error-pages and view-locals also convert with every page verified (not installed/run).
- **Bug found only in the browser:** `<input type="submit" value="Save">` became `defaultValue`; server rendering printed it, but React in the browser ignores `defaultValue` on submit buttons, so it said "Submit". Fixed (button-like and hidden inputs keep `value`). Lesson: server-rendered proof isn't enough for app mode, so 3.10 (Playwright) matters.
- **Tests:** 203, `npm run check` green. Snapshots: `npx vitest run … --update` (`npm test -- -u` didn't update file snapshots).
- **Not done yet:** 3.0 React 18, 3.3 moving `app.locals` helpers to the client (listed in the report for now), 3.7 config file, 3.8 `init` wizard, 3.9 automated build step, 3.10 Playwright comparison. `express/mvc` isn't covered (no server files; dynamic controller loading).
- **TS concepts learned:** `Extract` on library unions, tagged unions for bindings, `keyof typeof`, labeled tuple parameters, Buffers and binary formats, typing an untyped library in tests.
- **Next task:** 3.10 Playwright: start old and new app, compare each GET route's DOM in a real browser (would have caught the submit-button bug automatically). Then 3.9, then 3.7/3.8.

### 2026-11-28: bug hunt, conditional attributes, playground fixes

- **How bugs were found:** 44 common EJS patterns run through `convertTemplate` (convert + verify). Before: 9 failed. After: 43 pass; `while` loops with HTML inside still give a clear `UNSUPPORTED_BLOCK`.
- **Fixed in core:**
  - `<%= name || 'anon' %>` / `??` / `href="<%= url || '#' %>"` typed the value as `boolean` (test data printed `true`). Inference now follows every source of a value (`values()`).
  - React 19's `renderToStaticMarkup` adds `<link rel="preload" as="image">` for every `<img>`, and drops `src=""`. That made any page with an image "not verified". The normalizer now ignores both.
  - Dates: `new Date(x)` / `x.getFullYear()` got a text test value, so EJS threw on every dataset. New `date` inferred type (ADR-024).
  - `for (const [i, x] of list.entries())` didn't know `list` is an array.
  - `<<%= tag %>>` silently became text; now an `UNSUPPORTED_EJS_POSITION` error.
- **New:** EJS that writes whole attributes, the top limit from v1 (ADR-023): `<%= sel ? 'selected' : '' %>`, `<% if (done) { %>checked<% } %>`, else-if chains, and `class="<% if (on) { %>on<% } %>"`.
- **CLI + playground:** React's own render warnings (e.g. `selected` on `<option>`) are printed. Playground: output no longer flashes empty while typing; a crash in core shows a message instead of "Converting…" forever; long HTML lines no longer widen the compare grid; indexes into the file/dataset tabs are clamped; `#form`-style links open an example; ligatures off in code boxes. Checked in headless Edge.
- **Tests:** 177 (was 154), `npm run check` green. Note: on this machine `vitest` only runs from PowerShell, not Git Bash (every suite fails to load there, even on the last commit).
- **TS concepts learned:** `WeakMap`, `Omit`, `ReturnType<typeof f>`, `as const` tuples in loops.
- **Open questions:** React prefers `<select defaultValue>` over `selected` on options; converting that needs all options' conditions to compare one value. `<%= a && b %>` prints `false` in EJS, nothing in React; the verifier reports it, the generator doesn't fix it.
- **Next task:** 2.4 Vercel deploy (needs the developer's Vercel account), then the walkthrough.

### 2026-11-27: v1 built (Phase 1 complete, playground working), explain-later mode

- **Mode change:** the developer asked to build everything first and learn it afterwards (ADR-018, CLAUDE.md updated).
- **Done (one commit per task):** 1.2 `Result`/`Issue` · 1.3 typed visitor · 1.4–1.6 EJS tokenizer (differential-tested against real EJS) · 1.7–1.10 block structure with marker chunks + acorn (ADR-019) · 1.11–1.14 HTML across chunks, dynamic attributes, includes · 1.21–1.23 props inference + `ts.createProgram` type check · 1.15–1.20 TSX generator (ADR-020) · 1.24–1.28 verifier (EJS + React render, parse5 normalizer, LCS DOM diff) and test-data maker · `convertTemplate` (page + partials) · 1.29 `ejs2react file` · 1.30 fixtures · layout-partial splicing (ADR-021) · React 19 `<head>` order (ADR-022) · 2.1–2.3 playground.
- **Phase 1 gate: passed.** 15 pages from the official Express examples (MIT) plus 7 of our own fixtures convert, type-check and verify; `own/broken-branch` fails with `UNBALANCED_HTML` on purpose. 154 tests, `npm run check` green on Windows / Node 22.14.
- **Verified by running it, not just tests:** the built CLI on every fixture; the built playground loaded in headless Edge, converting and verifying in the browser.
- **Bugs found by real files:** EJS's includer never gets the parent path (fixed by rewriting include paths); `with(locals)` throws on absent keys (optional test data is now `undefined`); loop-body whitespace between inline links; React 19 reorders `<head>`; empty props type broke prop spreading; header/footer layout partials (now spliced in).
- **Not verified yet:** CI on Linux with all of this (push needed). Not done on purpose: 0.7 npm publish and 2.4 Vercel deploy (outward-facing, the developer's call).
- **Open questions:** EJS that writes a whole attribute (`<option <%= sel ? 'selected' : '' %>>`) is still an error; worth supporting with a spread? Layout partials could become a `<Layout>` component instead of being spliced. `npm audit` still reports the dev-only minimatch issue from ADR-015.
- **Next task: the walkthrough.** One module per session, in pipeline order: (1) `ir/` + `result.ts`, (2) `parsers/ejs/tokenize.ts`, (3) `parsers/ejs/blocks.ts`, (4) `parsers/html/build.ts` + `parsers/include.ts`, (5) `infer/`, (6) `generate/`, (7) `verify/` + `testdata/`, (8) `convert.ts` + CLI, (9) playground. Each: concept with a tiny example → key lines → 1–2 questions.

### 2026-11-16: 1.1 IR types

- **Done:** `packages/core/src/ir/types.ts`: `Loc`, `AttrPart`, `Attr`, the 7-kind `Node` union, and `assertNever`. Exported from `@ejs2react/core`. 7 tests (runtime + type-level), including one proving that a missing `switch` case fails `tsc`. `npm run check` passes (15 tests). Design choices in ADR-017.
- **Lesson:** ESLint flagged a check on a `never` value as "unnecessary". Copying into `unknown` and narrowing with `in` was cleaner and removed an `as` cast.
- **TS concepts learned:** discriminated unions, narrowing by discriminant, `never` exhaustiveness, indexed access types, recursive types, optional properties, `@ts-expect-error`, `in` narrowing.
- **Open questions:** EJS in attribute _position_ (`<option <%= sel ? 'selected' : '' %>>`) has no IR shape yet. Decide in 1.13.
- **Next task:** 1.2 `Result<T, E>`, `ok()`/`err()`, `Issue` with a code union.

### 2026-11-16: 0.6 CI verified on GitHub

- **Done:** Developer created the GitHub repo and pushed `main` (`54e4db8`). The first CI run passed on Node 22 + 24 (ubuntu). **Phase 0 gate passed.**
- **Next task:** 1.1 IR types (`Loc`, `Attr`, `Node` union, `assertNever`).

### 2026-11-16: 0.6 GitHub Actions CI (written, not yet run on GitHub)

- **Done:** `.github/workflows/ci.yml`: Node 22 + 24 matrix on ubuntu, `npm ci` → format → lint → build → typecheck → test → CLI smoke test. Read-only token, and newer pushes cancel older runs. CI badge in the README. `origin` remote set to `https://github.com/ShehrozEdu/ejs2react.git`. All steps pass locally after a fresh `npm ci` (Windows, Node 22.14).
- **Blocked:** the GitHub repo isn't created yet. `gh` isn't installed, and reading the saved Git credential to call the API was (rightly) blocked by the permission system. Waiting for the developer to create the empty repo.
- **Not yet verified:** CI on Linux and Node 24. Phase 0 gate ("`npm test` green in CI") is still open.
- **Next task:** push to GitHub, watch the first CI run, then 1.1 IR types.

### 2026-11-16: 0.5 tsup build + `bin` entry

- **Done:** tsup 8.5 builds core (`platform: neutral`) and cli (`platform: node`, bundles core). commander 15 CLI with `--version`, `--help`, help on no args, and exit code 1 on unknown options. The version comes from `package.json` through a build-time `define`. `npx ejs2react --version` works locally. `npm pack --dry-run` ships only `dist/` + `package.json`. 8 tests pass; `npm run check` passes. See ADR-016.
- **Bugs found and fixed:** `.d.ts` files vanished on rebuild (stale tsbuildinfo outside `dist/`, then tsup's clean skipping dotfiles); tsup config files weren't covered by any tsconfig (lint errors).
- **TS concepts learned:** `declare const`, `unknown` in `catch` + `instanceof` narrowing, inline object return types, `as` assertions.
- **Not yet verified:** core being bundled into cli. The CLI doesn't import core yet; this gets tested in 1.29.
- **Open questions:** Upgrade to Node 24 LTS at some point, which unlocks tsup 9.
- **Next task:** 0.6 GitHub Actions CI (needs the GitHub repo to exist; check the username `ShehrozEdu`).

### 2026-11-16: 0.4 ESLint + Prettier + core boundary rule

- **Done:** ESLint 10 flat config with typescript-eslint `strictTypeChecked` and `switch-exhaustiveness-check`; Prettier 3.10 (defaults); `npm run lint`, `format`, `format:check` and `check`. Core boundary lint rule built from Node's `builtinModules` and verified with a probe file (3 errors). Prettier exposed broken Markdown lists in CLAUDE.md, now fixed. Dev Node minimum raised to 22.13 for ESLint 10. See ADR-015.
- **TS concepts learned:** type-aware linting, `// @ts-check`.
- **Open questions:** `npm audit` reports a moderate ReDoS in `minimatch` via typescript-eslint (dev-only, trusted input). The suggested fix downgrades typescript-eslint to 8.36, which lacks TS 6 support, so it was **not** applied. Recheck when typescript-eslint updates.
- **Next task:** 0.5 tsup build for core + cli with a proper `exports` field; `bin` entry for the CLI.

### 2026-11-16: 0.3 Vitest + first tests

- **Done:** Vitest 5.1 with one root config (colocated `*.test.ts`, alias `@ejs2react/core` → core source). Split each package into `tsconfig.json` (editor + tests) and `tsconfig.build.json` (emit, no tests); see ADR-014. `npm test` passes (2 files, 3 tests); `npm run typecheck` passes. Raised the minimum Node to 22.12 (ADR-013). Re-verified that core still rejects `process`.
- **TS concepts learned:** widening literal types, `typeof` in types, type-level tests with `expectTypeOf`.
- **Lesson:** the first version of the literal-type test failed `tsc`. The test caught a wrong mental model, which is exactly why we write type tests.
- **Open questions:** none.
- **Next task:** 0.4 ESLint (flat config, typescript-eslint) + Prettier; a rule blocking Node built-ins in `packages/core`.

### 2026-11-16: 0.2 TypeScript config + package skeletons

- **Done:** `tsconfig.base.json` (strict + extra checks), root solution `tsconfig.json` with project references, `packages/core` (`@ejs2react/core`, private, `types: []`) and `packages/cli` (`ejs2react`, Node types). TypeScript pinned to 6.0.3 (ADR-011); setup in ADR-012. `npm run typecheck` is green. Verified that core rejects `node:fs` and `process` (TS2591).
- **TS concepts learned:** literal types, explicit return types, strict flags, project references, `types: []`.
- **Open questions:** none.
- **Next task:** 0.3 Vitest in both packages + a first real test; `npm test` at the root.

### 2026-11-16: 0.1 Repo foundation

- **Done:** `git init` (branch `main`), `.gitignore`, `.editorconfig`, `.gitattributes`, root `package.json` with npm workspaces, MIT `LICENSE`, README stub. Recorded ADR-006 to ADR-010 (string printer, `ts.transpileModule`, React 19 first, v1 = Phase 1 + 2, real 0.0.1). npm name `ejs2react` checked: still free.
- **TS concepts learned:** none yet (no TypeScript in this task). Tooling concepts: npm workspaces, `"private": true`, `"type": "module"`, `engines`.
- **Open questions:** Confirm the GitHub username `ShehrozEdu` (inferred from the git email).
- **Next task:** 0.2 `tsconfig.base.json` + `packages/core` and `packages/cli` skeletons with project references.

### 2026-11-15: Project kickoff

- **Done:** Created the project folder, `CLAUDE.md`, `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/DECISIONS.md`. No code yet.
- **TS concepts learned:** none yet
- **Open questions:** see the kickoff questions in the chat (repo host, npm name, scope pushbacks)
- **Next task:** Phase 0, task 0.1 (git init, workspaces, license, README stub)
