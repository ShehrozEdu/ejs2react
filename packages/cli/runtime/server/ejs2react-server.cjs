"use strict";
// Added by ejs2react. The app's own routes keep running unchanged; this
// middleware only changes what they send:
//
//   /api/<path>   → only when the converted pages ask (they send X-Ejs2react;
//                   anything else under /api is the app's own, ADR-060):
//                   runs the original route for /<path>. `res.render(view, data)`
//                   answers { view, data } as JSON (only the fields the template
//                   read for this request, see reads.cjs), `res.redirect(url)` answers { redirect: url }. A view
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

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  readBy,
  pickFields,
  sealFields,
  Seals,
  takeAnswers,
  UntypedError,
  AnswerError,
  ChoiceError,
  PrintedError,
  toWire,
  checkRefs,
} = require("./reads.cjs");

/** The server's project root (this file lives in <root>/ejs2react/). */
const ROOT = path.join(__dirname, "..");

/**
 * { webDist, views: { "views/users.ejs": { props: Shape, answers? } } }, written
 * by ejs2react. `answers`: its functions that only exist here (ADR-062);
 * `methods`: names of those its objects bring along (ADR-079).
 */
const CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, "views.json"), "utf8"),
);

const WEB_DIST = path.resolve(ROOT, CONFIG.webDist);
const HAS_BUILD = fs.existsSync(path.join(WEB_DIST, "index.html"));

/** Call right after `const app = express()`. */
module.exports = function ejs2react(app) {
  if (process.env.EJS2REACT_MODE === "original") return;
  app.use(function ejs2reactRouter(req, res, next) {
    if (isOurs(req)) {
      apiMode(req, res);
      next();
      return;
    }
    if (HAS_BUILD) {
      const read = req.method === "GET" || req.method === "HEAD";
      if (read && serveFile(req, res)) return;
      if (isPageLoad(req)) {
        if (req.method === "GET" && sendKept(req, res)) return;
        // Also a form a page posts for real (its own scripts have run)
        pageMode(req, res);
      }
    }
    next();
  });
};

// For `import ejs2react from` in TypeScript without esModuleInterop
module.exports.default = module.exports;

/**
 * A page load: the route runs as it always did. Only a converted view
 * changes: it sends the React app, with the page's data inside, so the
 * browser doesn't ask /api (and the route doesn't run) a second time.
 */
function pageMode(req, res) {
  const render = res.render;
  replaceRender(res, function pageRender(view, options, callback) {
    const own = typeof options === "function" || !options ? {} : options;
    const frame = frameOf(req.app, res, own, callback);
    const done = frame
      ? frame.done
      : typeof options === "function"
        ? options
        : callback;
    const file = lookupView(req.app, view);
    if (!file || !sameFrame(CONFIG.views[file], frame))
      return render.call(res, view, options, callback); // still EJS
    const body = pageBody(req.app, res, view, own, frame);
    if (typeof done === "function") {
      if (giveHtml(res, body, done)) return;
      return render.call(res, view, options, callback);
    }
    if (body.untyped && body.html === undefined)
      return render.call(res, view, options, callback);
    res.type("html").send(body.html ?? reactPage(body));
  });
  const send = res.send;
  res.send = function pageSend(content) {
    const body = givenBack(res, content);
    return send.call(this, body ? reactPage(body) : content);
  };

  const reactPage = (body) =>
    // a function: in a string, `$'` in someone's text would mean something
    indexHtml().replace(
      "</head>",
      () =>
        `<script id="ejs2react-page" type="application/json">${safeJson({
          url: req.originalUrl,
          status: res.statusCode,
          ...(req.method === "GET" ? {} : { posted: true }),
          ...body,
        })}</script></head>`,
    );
}

// ── res.render(view, data, callback) ────────────────────────────────────────
// The app wants the HTML itself: for an email, or to send it a line later. It
// gets the EJS page. If it then sends exactly that, the browser gets React.

/** What watching a page rendered, by its answer. */
const HTML = new WeakMap();
/** The HTML a callback got, and our answer for the same page. */
const GIVEN = new WeakMap();

function giveHtml(res, body, done) {
  const html = body.html ?? HTML.get(body);
  if (html === undefined) return false; // not watched, or it failed
  if (!body.untyped) GIVEN.set(res, { html, body });
  done(null, html);
  return true;
}

function givenBack(res, content) {
  const given = GIVEN.get(res);
  return given && given.html === content ? given.body : undefined;
}

// ── express-ejs-layouts (ADR-067) ───────────────────────────────────────────
// It puts its own res.render around ours: ours gives it the page's HTML, and
// it renders the layout with that. A converted page has its layout inside, so
// ours answers right away, for the whole page.

/** The callback of the res.render that's running: the app's own. */
const ASKED = new WeakMap();

/** Set res.render. If a package puts its own around it later, note who calls. */
function replaceRender(res, ours) {
  let render = ours;
  Object.defineProperty(res, "render", {
    configurable: true,
    enumerable: true,
    get: () => render,
    set: (outer) => {
      render = function outerRender(view, options, callback) {
        if (ASKED.has(res)) return outer.call(this, view, options, callback);
        ASKED.set(res, {
          done: typeof options === "function" ? options : callback,
        });
        try {
          return outer.call(this, view, options, callback);
        } finally {
          ASKED.delete(res);
        }
      };
    },
  });
}

/** The layout this page is about to be put in; undefined: none. */
function frameOf(app, res, own, callback) {
  if (typeof own.contentFor !== "function" || typeof callback !== "function")
    return undefined;
  const name = own.layout || res.locals.layout || app.get("layout");
  const takes = ["script", "style", "meta"].filter((what) => {
    const option = `extract${what[0].toUpperCase()}${what.slice(1)}s`;
    return (own[option] ?? app.get(`layout ${option}`)) === true;
  });
  return {
    path: lookupView(app, name === true || !name ? "layout" : name),
    takes,
    done: ASKED.get(res)?.done,
  };
}

/** Is the page converted, with the layout this request wants? */
function sameFrame(entry, frame) {
  return (
    entry !== undefined &&
    entry.frame?.path === frame?.path &&
    String(entry.frame?.takes ?? []) === String(frame?.takes ?? [])
  );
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

/**
 * The browser opens a page. A script's fetch() of some HTML gets the EJS, and
 * so does an <iframe>: the page around it may read what's in it as soon as it
 * has loaded, and React isn't done by then.
 */
function isPageLoad(req) {
  const mode = req.headers["sec-fetch-mode"] || "navigate";
  const to = req.headers["sec-fetch-dest"] || "document";
  return (
    mode === "navigate" &&
    to === "document" &&
    (req.headers.accept || "").includes("text/html")
  );
}

/**
 * A request from the converted pages. Without the header, /api/… is a route
 * of the app itself, answered as it always was. (Another site can't send this
 * header along with a visitor's cookies: the browser asks us first.)
 */
function isOurs(req) {
  return req.headers["x-ejs2react"] === "1" && /^\/api(?:[/?]|$)/.test(req.url);
}

// A link to a page that's still EJS (ADR-057): the browser asks /api, hears
// it's EJS, and loads the page for real. The route must run only once: a
// "Welcome!" message, or a counter, is used up by the first run. So its HTML
// waits here for that load: one use, a few seconds, for that browser only.
const KEPT = new Map();
const KEPT_COOKIE = "ejs2react-page";
const KEPT_MS = 10_000;
const KEPT_MAX = 50;
const KEPT_LENGTH = 512 * 1024;
/** About our answer, or added anew to each one. */
const NOT_KEPT = new Set([
  "connection",
  "content-length",
  "date",
  "etag",
  "set-cookie",
  "transfer-encoding",
  "x-ejs2react",
]);

function keep(req, res, html) {
  if (!HAS_BUILD || req.method !== "GET" || html.length > KEPT_LENGTH) return;
  const now = Date.now();
  for (const [id, page] of KEPT)
    if (page.until < now || KEPT.size >= KEPT_MAX) KEPT.delete(id);
  const id = crypto.randomBytes(16).toString("hex");
  KEPT.set(id, {
    url: req.originalUrl,
    html,
    status: res.statusCode,
    headers: Object.entries(res.getHeaders()).filter(
      ([name]) => !NOT_KEPT.has(name),
    ),
    until: now + KEPT_MS,
  });
  keptCookie(req, res, id, KEPT_MS / 1000);
}

function keptCookie(req, res, id, seconds) {
  res.append(
    "Set-Cookie",
    `${KEPT_COOKIE}=${id}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${req.secure ? "; Secure" : ""}`,
  );
}

/** Answer with the page the last /api request left here, if it's this one. */
function sendKept(req, res) {
  const id = /(?:^|;\s*)ejs2react-page=([0-9a-f]{32})/.exec(
    req.headers.cookie || "",
  )?.[1];
  const page = id && KEPT.get(id);
  if (!page) return false; // another server process has it: the route runs
  KEPT.delete(id);
  if (page.url !== req.originalUrl || page.until < Date.now()) return false;
  for (const [name, value] of page.headers) res.setHeader(name, value);
  keptCookie(req, res, "", 0);
  res.status(page.status);
  if (!res.get("Content-Type")) res.type("html");
  res.send(page.html);
  return true;
}

/** Strip /api and make render/redirect answer JSON for this request. */
function apiMode(req, res) {
  const rest = req.url.slice("/api".length);
  req.url = rest.startsWith("/") ? rest : `/${rest}`;
  req.originalUrl = req.url;
  // A person's data: no cache keeps it, no browser reads it as a page
  res.set("Cache-Control", "private, no-store");
  res.set("X-Content-Type-Options", "nosniff");
  // Marks our answers. The app's own res.json(…) could look like one, with a
  // visitor's text in it.
  const ours = () => res.set("X-Ejs2react", "1");

  const answer = (body) => {
    if (body.error) res.status(500);
    ours();
    res.json(body);
  };
  const render = res.render;
  replaceRender(res, function apiRender(view, options, callback) {
    const own = typeof options === "function" || !options ? {} : options;
    const frame = frameOf(req.app, res, own, callback);
    const done = frame
      ? frame.done
      : typeof options === "function"
        ? options
        : callback;
    const file = lookupView(req.app, view);
    const body =
      file && !sameFrame(CONFIG.views[file], frame)
        ? undefined
        : pageBody(req.app, res, view, own, frame);
    if (typeof done === "function") {
      if (body && !body.error && giveHtml(res, body, done)) return;
      return render.call(res, view, options, callback);
    }
    // Only the page's own HTML; its layout comes through here next
    if (frame && (!body || (body.untyped && body.html === undefined)))
      return render.call(res, view, options, callback);
    if (!body || body.untyped) {
      // Still EJS: render it as before. The browser loads the page itself
      // (a link) or shows this HTML (a form's answer, so it isn't sent twice).
      const legacy = (err, html) => {
        // like Express: the app's error handler answers, not our message
        if (err) return req.next(err);
        keep(req, res, html);
        answer({ legacy: file, html });
      };
      if (body?.html === undefined) render.call(res, view, own, legacy);
      else legacy(null, body.html);
      return;
    }
    answer(body);
  });

  // res.send("<h1>…"): not a page of ours either, so it's loaded for real too
  const send = res.send;
  res.send = function apiSend(body) {
    const react = givenBack(res, body);
    if (react) {
      answer(react);
      return this;
    }
    const type = String(res.get("Content-Type") || "text/html");
    if (
      typeof body === "string" &&
      type.startsWith("text/html") &&
      !res.get("X-Ejs2react") &&
      !res.get("Content-Disposition")
    )
      keep(req, res, body);
    return send.call(this, body);
  };

  res.redirect = function redirect(a, b) {
    const url = typeof a === "number" ? b : a;
    res.location(url);
    ours();
    res.json({ redirect: res.get("Location") });
  };
}

/** What the page needs: the template's path and the data it reads. */
function pageBody(app, res, view, own, frame) {
  const file = lookupView(app, view);
  if (!file) return { error: `ejs2react: can't find the view "${view}".` };
  const entry = CONFIG.views[file];
  if (!entry)
    return {
      error: `ejs2react: the view ${file} wasn't converted (see MIGRATION_REPORT.html).`,
    };
  if (wantsOld(res.req, res)) {
    warnFailed(file);
    return { untyped: true };
  }
  // The same merge Express does before rendering: app.locals < res.locals < data
  const data = Object.assign({}, app.locals, res.locals, own);
  // An EJS template also sees Node's globals: process.env.X, global.shop, and
  // what the app put there. The browser has none of them.
  for (const key of Object.keys(entry.props))
    if (!(key in data) && key in globalThis) data[key] = globalThis[key];
  let seen;
  try {
    seen = watch(app, file, data, frame, entry);
  } catch {
    // The template failed on this data. Let the app render it as it always
    // did: the same page, or the same error in the app's own error handler.
    return { untyped: true };
  }
  // Its functions' answers are only known from watching the EJS page
  if (entry.answers && !seen) return { untyped: true };
  try {
    const seals = new Seals(seen);
    const picked = pickFields(data, entry.props, seen?.reads);
    if (entry.answers) sealFields(picked, entry.props, seals);
    const answers =
      entry.answers && takeAnswers(data, entry.answers, seen, seals);
    const body = {
      view: file,
      data: toWire(picked),
    };
    if (seen) HTML.set(body, seen.html);
    if (answers) {
      body.answers = toWire(answers);
      checkRefs(body.data, body.answers);
    }
    return body;
  } catch (e) {
    if (!(e instanceof AnswerError)) {
      // data that can't be sent (its own toJSON fails, say): the EJS page
      if (e instanceof PrintedError) warnPrinted(file, e.message);
      else if (e instanceof ChoiceError) warnChoice(file, e.message);
      else warnUntyped(file, e.path?.join("."));
      return { untyped: true, html: seen?.html };
    }
    // The page as it was rendered just now: a function that uses something
    // up (a one-time message, a counter) must not run again.
    warnAnswer(file, e.message);
    return { untyped: true, html: seen.html };
  }
}

/**
 * The page failed in this browser, which then asks for the EJS one (ADR-081,
 * old-page.ts). Once: the cookie goes with the answer.
 */
const OLD_COOKIE = "ejs2react-old";
function wantsOld(req, res) {
  const path = /(?:^|;\s*)ejs2react-old=([^;]+)/.exec(
    req.headers.cookie || "",
  )?.[1];
  if (req.method !== "GET" || path === undefined) return false;
  const [pathname] = req.originalUrl.split("?");
  if (path !== encodeURIComponent(pathname)) return false;
  res.append(
    "Set-Cookie",
    `${OLD_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`,
  );
  return true;
}

/**
 * The EJS behind a view engine: the very module Express loaded, wherever it's
 * installed. Undefined when the engine isn't EJS.
 */
const EJS = new Map();
function ejsOf(engine) {
  if (EJS.has(engine)) return EJS.get(engine);
  const is = (m) =>
    m &&
    typeof m.compile === "function" &&
    (m.renderFile === engine || m.__express === engine);
  let ejs;
  for (const { exports } of Object.values(require.cache).filter(Boolean)) {
    // (a getter in some module's exports may throw)
    try {
      ejs = is(exports)
        ? exports
        : is(exports?.default)
          ? exports.default
          : ejs;
    } catch {
      continue;
    }
    if (ejs) break;
  }
  ejs ??= ejsInside(engine);
  EJS.set(engine, ejs);
  return ejs;
}

/** ejs-mate and ejs-locals add layouts to EJS: the EJS package they use. */
function ejsInside(engine) {
  const wrapper = Object.values(require.cache).find(
    (m) =>
      m?.exports === engine &&
      /[\\/]node_modules[\\/](ejs-mate|ejs-locals)[\\/]/.test(m.filename),
  );
  return wrapper?.children
    .map((m) => m.exports)
    .find((e) => e?.name === "ejs" && typeof e.compile === "function");
}

const SOURCES = new Map();
function templateSource(file) {
  let source = SOURCES.get(file);
  if (source === undefined) {
    source = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (process.env.NODE_ENV === "production") SOURCES.set(file, source);
  }
  return source;
}

/**
 * Render the EJS page to see what it reads (reads.cjs). Undefined for
 * another engine (Handlebars): then the fields in views.json decide.
 */
function watch(app, file, data, frame, { answers = {}, methods }) {
  const absolute = path.join(ROOT, file);
  const ejs = ejsOf(app.engines[path.extname(absolute)]);
  if (!ejs) {
    if (!/\.(hbs|handlebars)$/.test(file)) warnUnwatched(file);
    return undefined;
  }
  const folders = [app.get("views")].flat();
  const files = {
    load: templateSource,
    answered: Object.keys(answers),
    methods,
    ...(frame
      ? { frame: { path: path.join(ROOT, frame.path), takes: frame.takes } }
      : {}),
    // ejs-mate looks for a layout in the views folders
    ...(app.engines[path.extname(absolute)] === ejs.renderFile ||
    app.engines[path.extname(absolute)] === ejs.__express
      ? {}
      : {
          layout: (name) => {
            const file = path.extname(name) ? name : `${name}.ejs`;
            const found = folders.map((f) => path.join(f, file)).find(isFile);
            if (!found) throw new Error(`layout("${name}"): not found`);
            return found;
          },
        }),
    // like EJS: next to the template, else in the views folders
    resolve: (include, from) => {
      const places = include.startsWith("/")
        ? folders.map((f) => path.join(f, include))
        : [
            path.resolve(path.dirname(from), include),
            ...folders.map((f) => path.resolve(f, include)),
          ];
      const found = places
        .map((p) => (path.extname(p) ? p : `${p}.ejs`))
        .find(isFile);
      if (!found) throw new Error(`include("${include}"): not found`);
      return found;
    },
  };
  return readBy(ejs, absolute, files, data, app.get("view options") ?? {});
}

const warned = new Set();
function warnFailed(file) {
  console.warn(
    `ejs2react: ${file} failed in a visitor's browser, which then got the EJS page. Its console says why.`,
  );
}

function warnUnwatched(file) {
  if (warned.has(file)) return;
  warned.add(file);
  console.warn(
    `ejs2react: ${file} isn't rendered by the ejs package itself, so ejs2react can't see what it reads for a request. The browser gets every field the page may read, also those behind an if (see ejs2react/views.json).`,
  );
}

/** `field`: "settings.theme" */
function warnUntyped(file, field) {
  if (warned.has(file)) return;
  warned.add(file);
  console.warn(
    `ejs2react: ${file} is served as EJS: its data has an object${field ? ` (${field})` : ""} whose fields ejs2react couldn't work out, and it never sends one whole. Give it a type in ejs2react/views.json (and apps/web/src/views).`,
  );
}

function warnPrinted(file, field) {
  if (warned.has(file)) return;
  warned.add(file);
  console.warn(
    `ejs2react: ${file} is served as EJS when "${field}" is true, false, a date or a list: the page prints it, and React prints those differently. Write String(…) around it in the page, or give it as text.`,
  );
}

function warnChoice(file, name) {
  if (warned.has(file)) return;
  warned.add(file);
  console.warn(
    `ejs2react: ${file} is served as EJS when its data names the partial "${name}": that one wasn't in the app when it was converted. Convert again to have it.`,
  );
}

function warnAnswer(file, problem) {
  if (warned.has(file)) return;
  warned.add(file);
  console.warn(
    `ejs2react: ${file} is served as EJS: it calls a function that only exists on the server, and the browser can't look up its answers. ${problem}.`,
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
