# 07 TeamHub (Express + EJS)

A project-management app written to stress-test ejs2react: 30 templates, 6 routers.

```
npm install
npm start      # http://localhost:3000, sign in with ada@example.com / secret
```

`DEMO_USER=ada@example.com` signs everyone in, so `ejs2react convert --check` can see the pages behind the login.

## Patterns that are hard to convert

- **Dynamic include:** `include('widgets/' + widget.type)` (dashboard)
- **Recursive partials:** comment threads, the org tree
- **HTML opened in one branch and closed in another:** `</tr><tr>` every 7 days (calendar)
- **`while` around HTML** (budget), **a template function** (workload), **`continue` in a loop** (sidebar)
- **`switch`** with shared cases, **`for…in`**, destructured parameters, nested template arrows
- **Helpers that return HTML:** `badge()`, `highlight()`, `nl2br()`, added with `Object.assign(app.locals, helpers)`
- **`locals.x` and `typeof x`** for optional data, `?.` and `??`
- **Forms:** PUT / PATCH / DELETE through method-override, a CSRF token, errors with kept values
- **Not HTML pages:** an RSS feed, a CSV download; a print page with its own `<style>`
- **Browser JavaScript** in `public/js/app.js` that touches the DOM
