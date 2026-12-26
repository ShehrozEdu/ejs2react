"use strict";
// Added by ejs2react. The app's own routes keep running unchanged; this
// middleware only changes what they send:
//
//   /api/<path>   → runs the original route for /<path>. `res.render(view, data)`
//                   answers { view, data } as JSON (only the fields the template
//                   reads), `res.redirect(url)` answers { redirect: url }. A view
//                   that wasn't converted answers { legacy, html }: its EJS page.
//   a page        → once the React app is built, the original route runs: a
//                   converted view sends the React app with its data inside,
//                   anything else (a view that's still EJS, a redirect,
//                   res.send) goes out as before. So an app can move to React
//                   one page at a time (ADR-039).
//   a file        → from the React build (apps/web/dist).
//
// EJS2REACT_MODE=original turns this off: the app runs exactly as before,
// with its EJS pages (`ejs2react check` compares the two in a browser).
//
// See MIGRATION_REPORT.html for what was converted.

const fs = require("node:fs");
const path = require("node:path");

/** The server's project root (this file lives in <root>/ejs2react/). */
const ROOT = path.join(__dirname, "..");

/** { webDist, views: { "views/users.ejs": { props: Shape } } }, written by ejs2react. */
const CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, "views.json"), "utf8"),
);

const WEB_DIST = path.resolve(ROOT, CONFIG.webDist);
const HAS_BUILD = fs.existsSync(path.join(WEB_DIST, "index.html"));

/** Call right after `const app = express()`. */
module.exports = function ejs2react(app) {
  if (process.env.EJS2REACT_MODE === "original") return;
  app.use(function ejs2reactRouter(req, res, next) {
    if (isApi(req.url)) {
      apiMode(req, res);
      next();
      return;
    }
    if (HAS_BUILD && (req.method === "GET" || req.method === "HEAD")) {
      if (serveFile(req, res)) return;
      if ((req.headers.accept || "").includes("text/html")) pageMode(req, res);
    }
    next();
  });
};

/**
 * A page load: the route runs as it always did. Only a converted view
 * changes: it sends the React app, with the page's data inside, so the
 * browser doesn't ask /api (and the route doesn't run) a second time.
 */
function pageMode(req, res) {
  const render = res.render;
  res.render = function pageRender(view, options, callback) {
    const done = typeof options === "function" ? options : callback;
    const own = typeof options === "function" || !options ? {} : options;
    const file = lookupView(req.app, view);
    if (!file || !CONFIG.views[file])
      return render.call(res, view, options, callback); // still EJS
    const body = pageBody(req.app, res, view, own);
    if (body.untyped) return render.call(res, view, options, callback);
    const html = indexHtml().replace(
      "</head>",
      `<script id="ejs2react-page" type="application/json">${safeJson({
        url: req.originalUrl,
        status: res.statusCode,
        ...body,
      })}</script></head>`,
    );
    if (typeof done === "function") {
      done(null, html);
      return;
    }
    res.type("html").send(html);
  };
}

let INDEX_HTML;
function indexHtml() {
  INDEX_HTML ??= fs.readFileSync(path.join(WEB_DIST, "index.html"), "utf8");
  return INDEX_HTML;
}

/** JSON that can sit inside a <script> element (no "</script>"). */
function safeJson(value) {
  // Read with JSON.parse, never run as JS: only "<" needs escaping.
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function isApi(url) {
  return url === "/api" || url.startsWith("/api/") || url.startsWith("/api?");
}

/** Strip /api and make render/redirect answer JSON for this request. */
function apiMode(req, res) {
  const rest = req.url.slice("/api".length);
  req.url = rest.startsWith("/") ? rest : `/${rest}`;
  req.originalUrl = req.url;

  const render = res.render;
  res.render = function apiRender(view, options, callback) {
    const done = typeof options === "function" ? options : callback;
    const own = typeof options === "function" || !options ? {} : options;
    const answer = (body) => {
      if (typeof done === "function") {
        done(null, JSON.stringify(body));
        return;
      }
      if (body.error) res.status(500);
      res.json(body);
    };
    const file = lookupView(req.app, view);
    const body =
      file && !CONFIG.views[file]
        ? undefined
        : pageBody(req.app, res, view, own);
    if (!body || body.untyped) {
      // Still EJS: render it as before. The browser loads the page itself
      // (a link) or shows this HTML (a form's answer, so it isn't sent twice).
      render.call(res, view, own, (err, html) => {
        answer(
          err
            ? { error: `ejs2react: ${file} (still EJS) failed: ${err.message}` }
            : { legacy: file, html },
        );
      });
      return;
    }
    answer(body);
  };

  res.redirect = function redirect(a, b) {
    const url = typeof a === "number" ? b : a;
    res.location(url);
    res.json({ redirect: res.get("Location") });
  };
}

/** What the page needs: the template's path and the data it reads. */
function pageBody(app, res, view, own) {
  const file = lookupView(app, view);
  if (!file) return { error: `ejs2react: can't find the view "${view}".` };
  const entry = CONFIG.views[file];
  if (!entry)
    return {
      error: `ejs2react: the view ${file} wasn't converted (see MIGRATION_REPORT.html).`,
    };
  // The same merge Express does before rendering: app.locals < res.locals < data
  const data = Object.assign({}, app.locals, res.locals, own);
  try {
    return { view: file, data: pickFields(data, entry.props) };
  } catch (e) {
    if (!(e instanceof UntypedError)) throw e;
    warnUntyped(file);
    return { untyped: true };
  }
}

/**
 * A page's data holds an object where ejs2react doesn't know which fields
 * the page reads. Sending it whole could send a password hash, so the page
 * is served as EJS instead: right, and nothing extra leaves the server.
 */
class UntypedError extends Error {}

const warned = new Set();
function warnUntyped(file) {
  if (warned.has(file)) return;
  warned.add(file);
  console.warn(
    `ejs2react: ${file} is served as EJS: its data has an object whose fields ejs2react couldn't work out, and it never sends one whole. Give it a type in ejs2react/views.json (and apps/web/src/views).`,
  );
}

/** Express's own view lookup, so "users" finds users.ejs or users/index.ejs. */
function lookupView(app, name) {
  const View = app.get("view");
  let view;
  try {
    view = new View(name, {
      defaultEngine: app.get("view engine"),
      root: app.get("views"),
      engines: app.engines,
    });
  } catch {
    return undefined;
  }
  if (!view.path) return undefined;
  return path.relative(ROOT, view.path).split(path.sep).join("/");
}

/**
 * Copy only the fields the template reads (its inferred props), so the API
 * never sends more than the old page showed: no password hashes on a user
 * object, no app settings. Dates become ISO strings; the browser revives them.
 */
function pickFields(value, fields, trees = {}) {
  const out = {};
  if (value === null || typeof value !== "object") return out;
  for (const key of Object.keys(fields)) {
    const v = value[key];
    if (v !== undefined) out[key] = pick(v, fields[key].type, trees);
  }
  return out;
}

function pick(value, type, trees) {
  if (value === null || value === undefined) return value;
  // <%- JSON.stringify(x) %>: the page prints all of it, so all of it goes
  if (type.whole) return value;
  switch (type.kind) {
    case "self": // a tree: the object around it with this id, again
      return trees[type.id] ? pick(value, trees[type.id], trees) : plain(value);
    case "object":
      if (type.id) trees = { ...trees, [type.id]: type };
      if (typeof value !== "object") return value; // string | object: a string
      // a lookup table read with a computed key (counts[c.slug]): the page
      // may read any key, so every key goes
      if (type.index) {
        const out = {};
        for (const [key, v] of Object.entries(value))
          out[key] = pick(
            v,
            type.fields[key] ? type.fields[key].type : type.index,
            trees,
          );
        return out;
      }
      return pickFields(value, type.fields, trees);
    case "array":
      return Array.isArray(value)
        ? value.map((v) => pick(v, type.of, trees))
        : plain(value);
    case "date":
      return plain(value);
    case "function":
      return undefined; // helpers can't travel as JSON (see the report)
    default:
      return plain(value);
  }
}

/** A value with no object in it, as JSON sends it (a Date, an ObjectId: text). */
function plain(value) {
  if (value === null || typeof value !== "object") return value;
  if (typeof value.toJSON === "function") {
    const json = value.toJSON();
    // toJSON that answers an object (a Mongoose document) has fields too
    if (json !== null && typeof json === "object") throw new UntypedError();
    return json;
  }
  if (Array.isArray(value)) return value.map(plain);
  if (Object.keys(value).length === 0) return value;
  throw new UntypedError();
}

/** A file from the React build, if there is one at this path (true: sent). */
function serveFile(req, res) {
  let file;
  try {
    file = path.join(WEB_DIST, decodeURIComponent(req.path));
  } catch {
    return false;
  }
  if (!file.startsWith(WEB_DIST + path.sep) || !isFile(file)) return false;
  res.sendFile(file);
  return true;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
