# Fixture sources

Every fixture is either written by us or copied from an open-source project. CLAUDE.md does not allow any other source (in particular, no employer code).

## Written for ejs2react (MIT, same as this repo)

| Folder             | What it covers                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `own/blog`         | Full document, layout partials (`head`, `header`, `footer`), include args, loops over partials, `forEach` with an inline nav, optional `user`, raw HTML body, comments with `i % 2` classes |
| `own/forms`        | Form fields, `required`/`autofocus`/`checked`, `<select>` options from a loop, `<textarea>` content, `tabindex`, error list                                                                 |
| `own/orders`       | `<table>` with `thead`/`tbody`/`tfoot`, counted `for (let i…)` loop, `else if` chains, `toFixed`, a top-level `const` scriptlet                                                             |
| `own/dashboard`    | Nested loops, dynamic inline `style`, an SVG partial (`viewBox`, `stroke-width`), `<pre>` whitespace                                                                                        |
| `own/split-layout` | Expected failure: a header partial opens `<body>` and a footer partial closes it (`UNBALANCED_HTML`)                                                                                        |

`expected/` folders hold the generated `.tsx` as file snapshots (`npx vitest -u` updates them).

## Open-source fixtures

Not collected yet. Each one needs: repo URL, license, commit, and the original path.
