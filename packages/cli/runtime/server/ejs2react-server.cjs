"use strict";
// Added by ejs2react. The app's own routes keep running unchanged; this
// middleware only changes what they send:
//
//   /api/<path>   → runs the original route for /<path>. `res.render(view, data)`
//                   answers { view, data } as JSON (only the fields the template
//                   reads), `res.redirect(url)` answers { redirect: url }.
//   anything else → the React build (apps/web/dist), once it's built.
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
      serveBuild(req, res, next);
      return;
    }
    next();
  });
};

function isApi(url) {
  return url === "/api" || url.startsWith("/api/") || url.startsWith("/api?");
}

/** Strip /api and make render/redirect answer JSON for this request. */
function apiMode(req, res) {
  const rest = req.url.slice("/api".length);
  req.url = rest.startsWith("/") ? rest : `/${rest}`;
  req.originalUrl = req.url;

  res.render = function render(view, options, callback) {
    const done = typeof options === "function" ? options : callback;
    const own = typeof options === "function" || !options ? {} : options;
    const body = pageBody(req.app, res, view, own);
    if (typeof done === "function") {
      done(null, JSON.stringify(body));
      return;
    }
    if (body.error) res.status(500);
    res.json(body);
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
  return { view: file, data: pickFields(data, entry.props) };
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
function pickFields(value, fields) {
  const out = {};
  if (value === null || typeof value !== "object") return out;
  for (const key of Object.keys(fields)) {
    const v = value[key];
    if (v !== undefined) out[key] = pick(v, fields[key].type);
  }
  return out;
}

function pick(value, type) {
  if (value === null || value === undefined) return value;
  switch (type.kind) {
    case "object":
      return typeof value === "object" ? pickFields(value, type.fields) : value;
    case "array":
      return Array.isArray(value) ? value.map((v) => pick(v, type.of)) : value;
    case "date":
      return value instanceof Date ? value.toISOString() : value;
    case "function":
      return undefined; // helpers can't travel as JSON (see the report)
    default:
      return value;
  }
}

/** Files from the React build, and index.html for every page URL. */
function serveBuild(req, res, next) {
  let file;
  try {
    file = path.join(WEB_DIST, decodeURIComponent(req.path));
  } catch {
    next();
    return;
  }
  if (file.startsWith(WEB_DIST + path.sep) && isFile(file)) {
    res.sendFile(file);
    return;
  }
  if ((req.headers.accept || "").includes("text/html")) {
    res.sendFile(path.join(WEB_DIST, "index.html"));
    return;
  }
  next();
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
