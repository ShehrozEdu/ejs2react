# Fixture sources

Every fixture is either written by us or copied from an open-source project. CLAUDE.md does not allow any other source (in particular, no employer code).

## Written for ejs2react (MIT, same as this repo)

| Folder              | What it covers                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `own/blog`          | Full document, layout partials (`head`, `header`, `footer`), include args, loops over partials, `forEach` with an inline nav, optional `user`, raw HTML body, comments with `i % 2` classes |
| `own/forms`         | Form fields, `required`/`autofocus`/`checked`, `<select>` options from a loop, `<textarea>` content, `tabindex`, error list                                                                 |
| `own/orders`        | `<table>` with `thead`/`tbody`/`tfoot`, counted `for (let i…)` loop, `else if` chains, `toFixed`, a top-level `const` scriptlet                                                             |
| `own/dashboard`     | Nested loops, dynamic inline `style`, an SVG partial (`viewBox`, `stroke-width`), `<pre>` whitespace                                                                                        |
| `own/split-layout`  | A header partial opens `<html>`/`<body>`/`<div>`, a footer partial closes them: spliced into the page (ADR-021)                                                                             |
| `own/broken-branch` | Expected failure: an element opened in an `if` branch and closed after the `if` (`UNBALANCED_HTML`)                                                                                         |

`expected/` folders hold the generated `.tsx` as file snapshots (`npx vitest -u` updates them).

## Open-source fixtures

### expressjs/express examples

- **Repo:** https://github.com/expressjs/express
- **License:** MIT (copied to `express/LICENSE`)
- **Commit:** `43fca52d28a422c8be48fd489cbd4f2d6152bab6`
- **Original paths:** `examples/<name>/…` → `fixtures/express/<name>/…`, files unchanged

| Folder                     | Pages                                                                           | What it covers                                                               |
| -------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `express/auth`             | `views/login.ejs`                                                               | head/foot layout partials with include args, raw `<%- message %>`, `<style>` |
| `express/ejs`              | `views/users.html`                                                              | `.html` templates, header/footer layout, `&lt;` entities around output       |
| `express/error-pages`      | `views/index.ejs`, `404.ejs`, `500.ejs`                                         | full documents, `settings['verbose errors']`, `<pre>` stack                  |
| `express/mvc`              | `controllers/pet/views/edit.ejs`, `show.ejs`, `views/404.ejs`, `5xx.ejs`        | titles with output, form values, React 19 `<head>` ordering                  |
| `express/route-separation` | `views/index.ejs`, `posts/index.ejs`, `users/index.ejs`, `edit.ejs`, `view.ejs` | `../header` includes from subfolders, `<dl>` from a loop, forEach with index |
| `express/view-locals`      | `views/index.ejs`                                                               | `<li>` outside a list, a no-op `<% user.age %>` scriptlet                    |

That's 15 open-source pages; all convert, type-check and verify.

For app mode (`ejs2react convert`), the server files of `route-separation`, `ejs`, `auth`, `error-pages` and `view-locals` (`*.js`, plus `public/` stylesheets) were added from the same commit, unchanged. They're input data for the scanner, not run by the tests. `express/mvc` has no server files (it loads controllers with `fs.readdirSync`, which a static scan can't follow).

### passport/todos-express-password

- **Repo:** https://github.com/passport/todos-express-password
- **License:** Unlicense (public domain; copied to `apps/todos/LICENSE`)
- **Commit:** `0505c28e2295ec2c642dc9e8e0f6107e7ba0f8aa` (2023-02-25)
- **Copied:** `app.js`, `db.js`, `package.json`, `bin/`, `routes/`, `views/`, `public/`, `LICENSE` → `fixtures/apps/todos/`, files unchanged (left out: `README.md`, `.github/`)

| Folder       | What it covers                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/todos` | A real app (TodoMVC with sign-in): Passport sessions in SQLite, `csurf` tokens, `res.locals` from middleware, `<li <%- … ? 'class="completed"' : '' %>>`, inline `onchange`/`ondblclick` handlers, `app.locals.pluralize = require('pluralize')` |

### Our own apps

Written for ejs2react (MIT, like the rest of the repo), to cover what the Express examples don't.

| Folder             | What it covers                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/blog`        | express-generator layout (`bin/www`, `routes/*.js`), Express 4, header/footer partials that split `<html>`, an `app.locals` helper, `res.locals` from middleware, a POST form that re-renders with 422 and errors, a GET search form, a 404 handler, dates                                                                                                                                                |
| `apps/marketplace` | A shop (2026-12-25, from the developer's test pack): routers, `express-session`, `app.locals` helpers, `res.locals` (user, cart count, flash), partials three levels deep, number-range `for` loops, `.entries()`, `reduce`/`filter`/`find`, a form re-rendered with errors, an inline `<script>` with JSON, login-protected pages. `account/orders.ejs` wraps HTML in a `switch` (an if / else if chain) |
| `apps/teamhub`     | Project management, made to be hard (2026-12-25): `Object.assign(app.locals, …)` helpers in another file, a CSRF token per session, partials chosen by name, partials that include themselves, `continue` in loops, lookup tables, `<body class>` that the layout needs, users with a password field. 5 of its 17 pages can't be converted and must stay EJS                                              |

### express-handlebars/express-handlebars examples (Handlebars, ADR-040)

- **Repo:** https://github.com/express-handlebars/express-handlebars
- **License:** BSD-3-Clause (copied to `handlebars/express-handlebars/LICENSE`)
- **Commit:** `6a50ed9a77392b2a448eb363879f4747f324da31` (taken 2026-11-28)
- **Original paths:** `examples/<name>/…` → `fixtures/handlebars/express-handlebars/<name>/…`, the `.handlebars` files only, unchanged

| Page                                                | Expected                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `basic/views/home.handlebars`                       | converts, type-checks, verifies                                                                                    |
| `basic/views/layouts/main.handlebars`               | converts, verifies (`{{{body}}}` becomes `dangerouslySetInnerHTML`, with a warning)                                |
| `advanced/views/home.handlebars`, `yell.handlebars` | verify, with `page/title` and `page/nav` from `partials/` as components, and the `yell` helper                     |
| `advanced/views/layouts/main.handlebars`            | expected failure: a partial inside `<title>` (`UNSUPPORTED_EJS_POSITION`)                                          |
| `advanced/views/echo.handlebars`                    | expected failure: `{{> echo}}` comes from `shared/templates`, which the app registers itself (`INCLUDE_NOT_FOUND`) |
