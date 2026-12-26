# Security

## Report a problem

Please don't open a public issue. On GitHub: **Security → Report a vulnerability**.

## The promise

Converting an app must not make it less safe than it was. It can't make it safer either: a missing login check in the Express app is still missing afterwards.

| Risk of moving from EJS to React                             | What ejs2react does                                                                                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Data the EJS page used on the server is now sent to browsers | The server renders the EJS page, watches which fields it reads **for this request**, and sends only those                           |
| An object with unknown fields could hold a password hash     | It's never sent: that page is served as EJS                                                                                         |
| A shared cache keeps one user's data                         | `/api` answers are `private, no-store`                                                                                              |
| The app's own JSON, or an upload, is taken for a page        | The browser only renders answers the ejs2react server marked; downloads are saved, never shown                                      |
| A redirect to `javascript:…`                                 | Only `http:` and `https:` addresses are followed                                                                                    |
| A template error shows file paths to visitors                | Errors go to the app's own error handler                                                                                            |
| Secrets end up in the new project or in the browser's code   | `.env`, private keys and npm logins aren't copied (you're told which); a helper with something like an API key in it isn't moved    |
| Code written by an AI model runs during the proof            | It gets no `process`, network, `eval`, `Function` or Node modules                                                                   |
| The Next.js server drops the headers the app set (helmet)    | They go out with every page. A strict `Content-Security-Policy` gets a one-time nonce, so only Next.js's own inline scripts may run |
| Next.js shows an uploaded HTML file as a page                | Files go out exactly as the Express server sent them                                                                                |
| A dotfile (`.htpasswd`) in a static folder                   | `express.static` doesn't serve it, so it isn't copied to `public/`                                                                  |

Each row has a test. Most are in `packages/cli/src/app/*security.test.ts` and `packages/core/src/verify/isolation.test.ts`.

## What you need to do

- **Only convert code you trust.** `convert` runs the project's templates, and `--check` starts its server, like `npm install` and `npm start` would. The limits on AI code are hardening, not a full sandbox.
- **Rules on paths must cover `/api` too.** Every page `/x` also answers at `/api/x`. Middleware in Express applies to both. A rule in front of Express (nginx, Cloudflare) that blocks `/admin` must also block `/api/admin`.
- **Next.js: rules by IP address.** Express now sits behind the Next.js server, so `req.ip` is that server's address. Don't trust "localhost" as an admin check. For rate limits, set Express's `trust proxy`, and keep the Express port closed to the outside.
- **Review the diff before you deploy,** as with any change to a login or a payment page.

## Known limits

- A page not rendered by the `ejs` package itself (Handlebars, for example) can't be watched. The server then sends every field the page **may** read, also those behind an `if`, and prints a warning.
- The secret checks look for known file names and key formats. They can miss one.
- `ejs2react` hasn't had an outside security audit.
