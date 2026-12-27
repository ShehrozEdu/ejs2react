# Changelog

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
