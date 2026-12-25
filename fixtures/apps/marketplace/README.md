# 06 Marketplace (Express + EJS)

A small shop written to test ejs2react on a real Express app, not just templates.

```
npm install
npm start            # http://localhost:3000   (demo login: ada@example.com / secret)
```

## What it exercises

- **App structure:** routers in `routes/`, `express-session`, `app.locals` helpers (`formatPrice`, `formatDate`), a middleware that sets `res.locals` (`currentUser`, `cartCount`, `flash`, `categories`), static CSS, 404 and 500 handlers.
- **Partials:** a page frame (`head` + `foot`), a product grid that includes a product card that includes the star rating (three levels), pagination.
- **EJS features:** `if / else if / else`, `forEach`, `for` with a counter, `for…of` over `entries()`, `reduce`, `filter`, `find`, `map().join()`, `Object.keys` / `Object.entries`, `??`, nested ternaries, `<%- %>` raw HTML, `<%# %>` comments, `-%>` and `<%_ _%>` whitespace trimming, `const` in a scriptlet.
- **Forms:** a contact form that re-renders with errors and the old values (`selected`, `checked`, `<textarea>`), login with `next`, POST + redirect, a flash message.
- **An inline `<script>`** with JSON from the server (product detail).
- **Login-protected pages:** `/account` and `/account/orders` redirect to the login page.
- **Deliberately unsupported:** `views/account/orders.ejs` wraps HTML in a `switch`. JSX has no form for it, so ejs2react should report it instead of guessing.
