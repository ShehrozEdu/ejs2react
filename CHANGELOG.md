# Changelog

## Unreleased

- **Security fix: a form could be sent before the page's own script was ready.** On a converted page, a very quick click on "Sign in" could send the form without its script: as a GET, with the password in the address. Clicks on buttons and forms now wait for the page's scripts. Convert again if a script of yours sends a form.
- **Translations and other server-only functions:** a page that calls `t("login.title")` can be React now. The server sends the page the answers it needs, never the function or the language files. A function that hides page data (`gravatar(user.email)`) keeps its page EJS. A list or an object works too: only the fields the page reads are sent.
- Fixed: a page with an icon link after a stylesheet wasn't proven. `autocorrect`, `hreflang`, `popovertarget` and other rarer attributes get the names React's types accept.
- `verify --app` doesn't add a page that calls a function the browser doesn't have.
- **Servers written in TypeScript:** `convert` reads `app.ts`, follows `./x.js` imports and tsconfig `paths`, and keeps your types and scripts.
- Routes under a constant (`BASE_URL + "/users"`) and routers exported by name are listed. `http.createServer(app)` is recognised.
- **HTML mistakes:** a page with one `</div>` too many or too few is converted the way browsers read it, with a warning that names the line.
- **Fixed: scripts that measure the page.** Styles with a CSS `transition` were still moving when the page's script ran, so it got wrong sizes. `document.readyState` is `"loading"` until the page's scripts have run, like in EJS.
- **Fixed: files served from `node_modules`** (`express.static("node_modules/bootstrap/dist")`) were a 404 in the converted app.
- **Fixed: a page that reads `process.env.X` or `global.x`** passed the proof and then broke in the browser.
- Routes in files that the app loads from a folder are found.
- The space before a `<div class="inline-flex">` stays.
- Attributes React's types don't know, dates subtracted from each other, `JSON.parse()` and `encodeURIComponent()` no longer keep a page EJS.
- **Fixed: apps with `express-ejs-layouts`.** Pages were converted without their layout and marked as verified, and links between them showed raw data. The layout is part of the page now, with `contentFor` and `extractScripts`.
- **Fixed: `res.render(view, data, callback)`.** The callback (for an email, say) got the React page instead of the HTML.
- Apps that start with `require("express")()`, and routes added by a function that gets the app, are found.
- Partials that EJS finds from the views folder, Alpine's `@click`, `texts[language]`, and attributes from a template literal are converted.
- **Fixed: `npm run dev` never started** when the app lists `npm`, `pnpm` or `yarn` among its own packages.
- Rows directly in a `<table>` get the `<tbody>` a browser adds, so CSS for `tbody` works.
- A page with two `<title>`s shows the first, as before.
- **Fixed: TypeScript apps where one file makes the server and another starts it.** `npm run dev` ran the wrong file and stopped at once. The port is read from the file that starts it too.
- **Fixed: TypeScript servers built with a bundler** (Rollup, esbuild, webpack…) crashed at `npm start`. They run from source with tsx now, and the report says so.
- The converted app asks for the Node.js version the original asks for, when that's newer than ours.
- **Fixed: lost spaces.** A space at the edge of a link, or next to a partial or a list, could be missing in React, and the proof didn't notice. It does now.
- **Fixed: data of another type than expected.** `src="<%= logo %>"` with `logo: true` lost its attribute, and dates could be printed differently. Such a value goes as the text EJS prints, or that request gets the EJS page.
- **Fixed: `BigInt`, `NaN` and invalid dates** in the page's data gave an error 500 or `null`.
- **Fixed: `npm run build`** also runs the app's own build, for its stylesheet or compiled server.
- **Fixed:** a menu or field changed before the page's scripts were ready did nothing.
- **More pages convert:** page data in functions that stay on the server (the browser gets a placeholder, never the value), an `if` that opens an element and doesn't close it, a page that closes its layout's `<div>`, `data-` attributes named by the data, SVG attributes, and pages held back only by type errors.
- **Fixed: pages marked as verified with another structure in the browser.** HTML that a browser corrects (`<p><pre>`, a link in a link) was corrected in both before they were compared, but React doesn't correct it. Convert again: such a page is now right, or stays EJS with the reason.
- **Fixed: a page could be verified with empty data only**, when its template failed on everything else.
- **Fixed: lost spaces where a stylesheet decides.** `.row-form { display: inline }` and `white-space: pre-wrap` in the app's own CSS count now.
- **Layouts with `include(body)`** are React, with the pages your `res.render` calls name. So are partials chosen by two names.
- **More HTML mistakes** are read as browsers read them: `</form>` in the wrong place, elements in a table that don't belong there, `</p>` without a `<p>`. `<a>` typed for `</a>` is pointed out.
- `break` in a loop, loops that count down, and the usual `for (; i <= last && i <= pages; i++)` pagination.
- **Fixed:** `javascript:` links did nothing but give an error; `<select value="…">` chose an option that the old page didn't.
- **A page that fails in the browser becomes the old EJS page.** The server sends it instead of an empty page, and logs which page it was.
- **The report lists what no test data reached**, by file and line. Those parts aren't proven, and the tool now looks much harder for data that gets there.
- **Functions on the server take objects:** `itemImageUrl(item)`, `t(key, { count })`, and functions that objects bring along (`item.plugin.cover(item)`).
- **Less data leaves the server:** `JSON.stringify(rows.filter(…))` sends only the rows the old page had, and something that's only asked about (`if (user)`) goes as `true`.
- **Fixed: a boolean or a list in a variable** (`const on = a > b; <%= on %>`) printed nothing, and `maxlength` without a value became `NaN`.
- Pages of routes made in a loop were left out without a word. They're converted now.
- Random ids, lookup tables with a default, `Map`s and groups the template makes, partial paths in a constant, data called `key` or `ref`.
- **Next.js:** some apps didn't build, a 404 page was sent as 200, and some pages were drawn twice. The README says how to keep rate limits per visitor working.

## 0.1.3

- **Fixed: an app with its own `/api` routes.** The converted server answered them as if they were pages. Now only requests from the converted pages are (they send `X-Ejs2react: 1`).
- **Fixed: missing styles with Tailwind's CDN script**, and stylesheets that lost to a style they used to win from.
- An image's `onerror` works when its `src` is empty or it failed early.
- An `if` inside a tag can print values: `<div <% if (x) { %>data-id="<%= id %>"<% } %>>`. So can `if` and loops inside `<script>`, `<style>`, `<title>` and `<textarea>`.
- `ejs-mate` layouts: `<% layout('main') %>`.
- Helpers grouped in an object: `app.locals.helpers = { money }`.
- Fewer pages held back by type errors that weren't real.

## 0.1.2

- **Security fix: `convert` could switch off code in the server.** The line it adds ends in a comment. Code after `const app = express();` on the same line, such as `app.use(requireLogin)`, became part of that comment. If you converted an app with 0.1.1 or older, check that line in `apps/server`.
- **Fixed: "Verified" with a list in the wrong order.** The items of a test list were all the same. They differ now, so a `reverse()` or `sort()` at the wrong moment is seen.
- A page that changes its data (`posts.reverse()`) works on its own copy, so drawing it again shows the same. The proof draws each page twice.
- `for (const c of text)` works when the value is a string.
- A link to a page that's still EJS runs its route once, so a "Welcome!" message isn't lost.
- An attribute that is `null` is `title=""`, like in EJS. `aria-expanded="<%= open %>"` and the like take a boolean.

## 0.1.1

- **Fixed: "Verified" on a page that could be wrong.** The generated test data never had a false boolean, a 0 or an empty list inside an object, so `<% if (order.paid) %>` was only compared with `paid: true`. Two more datasets cover them.
- `<%= a && b %>`, `<%= n > 1 %>` and `<%= !x %>` print `true` and `false` like EJS does.
- `convert`: a boolean, a list or a date the page only prints reaches the browser as the text EJS prints.
- `file` names the fields it took to be text or numbers.

## 0.1.0

First release.

- `ejs2react file`: one EJS or Handlebars template to a typed React component, type-checked and proven against the original.
- `ejs2react convert`: a whole Express app to React (Vite or Next.js) and the same Express server. Pages that can't be proven stay EJS. `--check` compares both apps in Chrome.
- `ejs2react verify`, `--handoff`, `--ai`: a fix by an AI model or a person is proven too.
- `ejs2react init`: the setup questions.
