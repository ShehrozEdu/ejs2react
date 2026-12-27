# Changelog

## Unreleased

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
