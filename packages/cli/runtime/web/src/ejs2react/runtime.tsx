// Added by ejs2react: runs the converted pages in the browser.
//
// Every URL is handled by one route. It asks the server for the same URL
// under /api; the original Express route answers with the view it would have
// rendered and its data, and the matching component renders it. Links and
// forms inside the pages are handled here too, so the old <a href> and
// <form action> keep working without a full page load.

import {
  Component as ReactComponent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  version,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  BrowserRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import {
  parsePage,
  readAnswers,
  withAnswers,
  openDate,
  openRefs,
  methodsIn,
  sameRef,
  type Answers,
} from "./answers";
import { holdClicks } from "./hold";
import { loadOldPage } from "./old-page";
import { runPageScripts, scriptsHaveRun } from "./scripts";

/** The inferred type of a value (the same data ejs2react's core produces). */
export type Inferred =
  | { kind: "unknown"; whole?: boolean }
  | {
      kind: "string";
      oneOf?: readonly string[];
      partial?: boolean;
      values?: readonly (string | number)[];
      text?: boolean;
      asIs?: boolean;
    }
  | { kind: "number" }
  | { kind: "boolean"; tested?: boolean }
  | {
      kind: "printable";
      opaque?: string;
      used?: boolean;
      text?: boolean;
      asIs?: boolean;
    }
  | { kind: "date" }
  | { kind: "function"; result?: Inferred; takesData?: boolean }
  | { kind: "array"; of: Inferred; whole?: boolean }
  // A copy of core's Inferred type. orString: may also be a plain string;
  // orList: or a list;
  // index: the values of any key (a lookup table, counts[c.slug]);
  // whole: the page prints all of it; id: what a "self" inside refers to
  | {
      kind: "object";
      fields: Shape;
      orString?: boolean;
      orList?: Inferred;
      index?: Inferred;
      whole?: boolean;
      opaque?: string;
      id?: string;
    }
  | { kind: "self"; id: string };

export type Shape = Record<
  string,
  { type: Inferred; optional: boolean; nullable?: boolean }
>;

export type ViewEntry = {
  // Each page has its own props type; this table holds all of them, and the
  // data comes from the server, so the props can't be checked here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: ComponentType<any>;
  props: Shape;
};

type Page =
  | {
      kind: "view";
      view: string;
      data: Record<string, unknown>;
      /** What its server-only functions gave (answers.ts). */
      answers: Answers | undefined;
      status: number;
      /** A form's answer, from a real form post: loading it again isn't one. */
      posted?: boolean;
    }
  /** Not a page: res.send(html), an error page, plain text. */
  | { kind: "other"; body: string; type: string; status: number }
  /** A file to save (an export, someone's upload): never shown as a page. */
  | { kind: "file"; body: Blob; name: string }
  /** A view that's still EJS (page by page, ADR-039): its rendered HTML. */
  | { kind: "legacy"; view: string; html: string }
  | { kind: "error"; message: string };

type Answer = Page | { kind: "redirect"; to: string };

/** Ask the original route (under /api) what this URL shows. */
async function request(url: string, init?: RequestInit): Promise<Answer> {
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      ...init,
      credentials: "same-origin",
      // "text/html": routes that use res.format() pick their page branch.
      // X-Ejs2react: this is us, not the app's own /api
      headers: { Accept: "text/html", "X-Ejs2react": "1", ...init?.headers },
    });
  } catch (e: unknown) {
    return {
      kind: "error",
      message: `The server didn't answer (${e instanceof Error ? e.message : String(e)}). Is it running?`,
    };
  }
  const disposition = res.headers.get("Content-Disposition") ?? "";
  if (/^\s*attachment/i.test(disposition))
    return {
      kind: "file",
      body: await res.blob(),
      name: fileName(disposition),
    };
  const body = await res.text();
  // Only our server code's answers are read as one. The app's own JSON could
  // look the same, with a visitor's text in it.
  const json = res.headers.has("X-Ejs2react") ? parseJson(body) : undefined;
  if (isRecord(json) && typeof json.redirect === "string")
    return { kind: "redirect", to: json.redirect };
  if (isRecord(json) && typeof json.view === "string" && isRecord(json.data))
    return {
      kind: "view",
      view: json.view,
      data: json.data,
      answers: readAnswers(json.answers),
      status: res.status,
    };
  if (
    isRecord(json) &&
    typeof json.legacy === "string" &&
    typeof json.html === "string"
  )
    return { kind: "legacy", view: json.legacy, html: json.html };
  if (isRecord(json) && typeof json.error === "string")
    return { kind: "error", message: json.error };
  return {
    kind: "other",
    body,
    type: res.headers.get("Content-Type") ?? "",
    status: res.status,
  };
}

/**
 * The first page's answer, when the server put it in the HTML (a page load
 * of a built app): used once, for that URL, instead of asking /api.
 */
function takeInlinePage(url: string): Page | undefined {
  const script = document.getElementById("ejs2react-page");
  if (!script) return undefined;
  script.remove();
  const json = parseJson(script.textContent ?? "");
  if (
    !isRecord(json) ||
    json.url !== url ||
    typeof json.view !== "string" ||
    !isRecord(json.data)
  )
    return undefined;
  return {
    kind: "view",
    view: json.view,
    data: json.data,
    answers: readAnswers(json.answers),
    status: typeof json.status === "number" ? json.status : 200,
    posted: json.posted === true,
  };
}

/** A page that fails: the visitor gets its EJS page (old-page.ts). */
class OldPageInstead extends ReactComponent<
  { posted: boolean; children: ReactNode },
  { failed: "no" | "loading" | "yes" }
> {
  override state = { failed: "no" as const };
  static getDerivedStateFromError() {
    return { failed: "loading" };
  }
  override componentDidCatch() {
    if (this.props.posted || !loadOldPage()) this.setState({ failed: "yes" });
  }
  override render() {
    const { failed } = this.state as { failed: "no" | "loading" | "yes" };
    if (failed === "no") return this.props.children;
    if (failed === "loading") return null;
    return (
      <p style={{ color: "crimson", padding: 16 }}>
        This page couldn&apos;t be shown. The browser&apos;s console says why.
      </p>
    );
  }
}

/** attachment; filename="report.csv" → report.csv */
function fileName(disposition: string): string {
  const name = /filename="?([^";]+)/i.exec(disposition)?.[1];
  return name?.trim() ?? "download";
}

/** Save a file, the way the browser does when the server sends one. */
function save(file: Extract<Page, { kind: "file" }>): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file.body);
  link.download = file.name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
  }, 60_000);
}

/**
 * A link to a page that's still EJS, or to something that isn't a page: load
 * it for real, so its own scripts and its security headers count. If that lands here again (Vite's dev server answers every URL with
 * the React app), show its HTML in the app instead of reloading forever.
 */
function loadLegacyPage(url: string): boolean {
  const key = `ejs2react:legacy:${url}`;
  try {
    const last = Number(sessionStorage.getItem(key));
    if (Date.now() - last < 10_000) {
      sessionStorage.removeItem(key);
      return false;
    }
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return false; // no storage: no way to notice a loop, so don't risk one
  }
  // with the origin: a path like "//evil.com" alone would leave the site
  window.location.replace(window.location.origin + url);
  return true;
}

/** React 19 and later put a component's <title> into <head> themselves. */
const HOISTS_TITLE = Number(version.split(".")[0]) >= 19;

type AppProps = {
  views: Record<string, ViewEntry>;
  /** app.locals helper functions (src/helpers.ts): JSON can't carry them. */
  helpers: Record<string, unknown>;
};

export function Ejs2ReactApp({ views, helpers }: AppProps) {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="*"
          element={<CurrentPage views={views} helpers={helpers} />}
        />
      </Routes>
    </BrowserRouter>
  );
}

function CurrentPage({ views, helpers }: AppProps) {
  const location = useLocation();
  const navigate = useNavigate();
  // The page on screen, and the navigation (location.key) that loaded it.
  const [shown, setShown] = useState<{ page: Page; key: string }>();
  const url = location.pathname + location.search;
  // A form's answer, shown at the form's URL (see onSubmit)
  const posted = (location.state as { page?: Page } | null)?.page;
  const { key } = location;
  const loaded = useRef<string>(undefined); // the URL on screen

  useEffect(() => {
    // The page's own scripts have run: the next page is a real page load.
    // (Back and forward end up here; links and forms don't, see below.)
    if (scriptsHaveRun() && !posted) {
      // only the #part changed, or the page's script made this entry itself
      if (url !== loaded.current && isRouterEntry(window.history.state))
        window.location.reload();
      return;
    }
    loaded.current = url;
    if (posted) {
      setShown({ page: posted, key });
      return;
    }
    const inline = takeInlinePage(url);
    if (inline) {
      setShown({ page: inline, key });
      return;
    }
    let cancelled = false;
    void request(url).then((answer) => {
      if (cancelled) return;
      if (answer.kind === "redirect") go(answer.to, navigate, true);
      else if (answer.kind === "file") save(answer);
      else if (
        (answer.kind === "legacy" || answer.kind === "other") &&
        loadLegacyPage(url)
      )
        return;
      else {
        setShown({ page: answer, key });
        if (!location.hash) window.scrollTo(0, 0);
      }
    });
    return () => {
      cancelled = true;
    };
    // key: clicking the same link again reloads the page, like before
  }, [url, key, location.hash, posted, navigate]);

  // A page's <title>: React 19 moves it into <head>, and takes it out again
  // when the page changes, so a page without one has no title, like before.
  // React 18 renders it where it is, inside the page, where the browser
  // ignores it: copy it into the document, or clear the last page's.
  // (Not on React 19: setting document.title would overwrite its <title>.)
  useLayoutEffect(() => {
    if (HOISTS_TITLE) return;
    document.title = document.querySelector("#root title")?.textContent ?? "";
  });

  // Clicks wait for the page's scripts from before it's on screen: a layout
  // effect runs before the browser draws, the effect below some time after.
  useLayoutEffect(() => {
    if (
      shown?.page.kind === "view" &&
      document.querySelector("#root script") !== null
    )
      holdClicks("");
  }, [shown]);

  // The page is on screen: run its own <script>s, once (scripts.ts)
  useEffect(() => {
    const root = document.getElementById("root");
    if (root && shown?.page.kind === "view")
      runPageScripts([...root.querySelectorAll("script")]);
  }, [shown]);

  // Links and forms in the converted pages
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      if (scriptsHaveRun()) return; // a real page load
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link =
        e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      if (link.target && link.target !== "_self") return;
      if (link.hasAttribute("download")) return;
      const to = new URL(link.href);
      if (to.origin !== window.location.origin || isFile(to.pathname)) return;
      e.preventDefault();
      void navigate(to.pathname + to.search + to.hash);
    };

    const onSubmit = (e: SubmitEvent) => {
      if (scriptsHaveRun()) return; // a real form post, answered with a page
      const form = e.target;
      if (!(form instanceof HTMLFormElement) || e.defaultPrevented) return;
      if (form.target && form.target !== "_self") return;
      const action = new URL(form.action || window.location.href);
      if (action.origin !== window.location.origin) return;
      const method = (
        e.submitter?.getAttribute("formmethod") ?? form.method
      ).toLowerCase();
      e.preventDefault();
      const data = new FormData(form, e.submitter);
      const target = action.pathname + action.search;
      if (method === "get") {
        const query = new URLSearchParams();
        for (const [k, v] of data)
          if (typeof v === "string") query.append(k, v);
        void navigate(`${action.pathname}?${query.toString()}`);
        return;
      }
      const body =
        form.enctype === "multipart/form-data"
          ? data
          : new URLSearchParams(
              [...data].filter(
                (pair): pair is [string, string] => typeof pair[1] === "string",
              ),
            );
      void request(target, { method: "POST", body }).then((answer) => {
        if (answer.kind === "redirect") go(answer.to, navigate, false);
        else if (answer.kind === "file") save(answer);
        else void navigate(target, { state: { page: answer } });
      });
    };

    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
    };
  }, [navigate]);

  if (!shown) return null;
  const { page } = shown;
  if (page.kind === "file") return null; // saved, never shown
  if (page.kind === "error")
    return <p style={{ color: "crimson", padding: 16 }}>{page.message}</p>;
  if (page.kind === "other") return <OtherAnswer page={page} />;
  // A form's answer that's still EJS (or the dev server): its HTML, in place
  if (page.kind === "legacy")
    return (
      <OtherAnswer
        page={{
          kind: "other",
          body: page.html,
          type: "text/html",
          status: 200,
        }}
      />
    );
  const entry = views[page.view];
  if (!entry)
    return (
      <p style={{ color: "crimson", padding: 16 }}>
        The view {page.view} wasn&apos;t converted (see MIGRATION_REPORT.html).
      </p>
    );
  const Component = entry.component;
  // like Express: app.locals (here: its helpers) < the route's data.
  // key: every load (a navigation's answer, a form's answer) mounts the page
  // afresh, like a page load did, so inputs show the server's defaultValue
  // and defaultChecked again. It's the key of the navigation that loaded
  // this data, not the current one: while the next page loads, the old one
  // stays as it is, and then the new data gets new inputs.
  const props = {
    ...helpers,
    ...reviveFields(openData(page.data, page.answers), entry.props),
  };
  return (
    <OldPageInstead
      key={shown.key}
      posted={posted !== undefined || page.posted === true}
    >
      <Component {...withAnswers(props, page.answers)} />
    </OldPageInstead>
  );
}

/**
 * A route that didn't render a template (res.send, Express's own 404 page):
 * shown the way the browser showed it before. HTML keeps its title and
 * styles; anything else is text, in a <pre> like the browser's text view.
 * The wrapper has `display: contents` (no box of its own) and a marker
 * attribute that ejs2react's checks ignore.
 */
function OtherAnswer({ page }: { page: Extract<Page, { kind: "other" }> }) {
  if (!page.type.includes("html"))
    return (
      <pre style={{ wordWrap: "break-word", whiteSpace: "pre-wrap" }}>
        {page.body}
      </pre>
    );
  return <HtmlAnswer html={page.body} />;
}

function HtmlAnswer({ html }: { html: string }) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // its <body class="…"> goes on the document's own <body> while it's shown
  useLayoutEffect(() => {
    const { attributes } = new DOMParser().parseFromString(
      html,
      "text/html",
    ).body;
    const set = [...attributes].filter((a) => !a.name.startsWith("on"));
    for (const a of set) document.body.setAttribute(a.name, a.value);
    return () => {
      for (const a of set) document.body.removeAttribute(a.name);
    };
  }, [html]);
  const styles = [
    ...doc.head.querySelectorAll('style, link[rel="stylesheet"]'),
  ].map((e) => e.outerHTML);
  return (
    <>
      {doc.title ? <title>{doc.title}</title> : null}
      <div
        data-ejs2react-raw=""
        data-ejs2react-served=""
        style={{ display: "contents" }}
        dangerouslySetInnerHTML={{
          __html: styles.join("") + doc.body.innerHTML,
        }}
      />
    </>
  );
}

/** Same-origin redirects stay in the app; others leave it. */
function go(
  to: string,
  navigate: ReturnType<typeof useNavigate>,
  replace: boolean,
): void {
  const url = new URL(to, window.location.href);
  if (url.origin !== window.location.origin) {
    // A browser doesn't follow a redirect to javascript:, but assign() runs
    // it: `/login?next=javascript:…` would run a stranger's code here.
    if (/^https?:$/.test(url.protocol)) window.location.assign(url.href);
    return;
  }
  if (scriptsHaveRun()) {
    window.history.pushState(null, "", url);
    window.location.reload();
    return;
  }
  void navigate(url.pathname + url.search + url.hash, { replace });
}

/** react-router numbers its history entries; a page script's have no idx. */
function isRouterEntry(state: unknown): boolean {
  return isRecord(state) && typeof state.idx === "number";
}

/** /style.css, /files/a.pdf: real files, not pages. */
function isFile(pathname: string): boolean {
  return /\.[a-z0-9]{1,8}$/i.test(pathname);
}

/** JSON turns Dates into strings: turn them back where the props say "date". */
function reviveFields(
  data: Record<string, unknown>,
  shape: Shape,
  trees: Record<string, Inferred> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const [key, field] of Object.entries(shape)) {
    if (key in out) out[key] = revive(out[key], field.type, trees);
  }
  return sameRef(data, out);
}

function revive(
  value: unknown,
  type: Inferred,
  trees: Record<string, Inferred>,
): unknown {
  if (value === null || value === undefined) return value;
  switch (type.kind) {
    case "date":
      return openDate(value);
    case "array":
      return Array.isArray(value)
        ? sameRef(
            value,
            value.map((v: unknown) => revive(v, type.of, trees)),
          )
        : value;
    case "self": {
      const tree = trees[type.id]; // the object around it with this id
      return tree ? revive(value, tree, trees) : value;
    }
    case "object": {
      if (type.orList && Array.isArray(value))
        return revive(value, type.orList, trees);
      if (!isRecord(value)) return value;
      const { fields, index } = type;
      const inner = type.id ? { ...trees, [type.id]: type } : trees;
      const out = reviveFields(value, fields, inner);
      // a lookup table: every other key has the index's type
      if (index)
        for (const key of Object.keys(out))
          if (!(key in fields)) out[key] = revive(out[key], index, inner);
      return out;
    }
    default:
      return value;
  }
}

function parseJson(text: string): unknown {
  try {
    return parsePage(text);
  } catch {
    return undefined;
  }
}

/** The numbers on objects that go to server-only functions (answers.ts). */
function openData(
  data: Record<string, unknown>,
  answers: Answers | undefined,
): Record<string, unknown> {
  const open = openRefs(data, methodsIn(answers));
  return isRecord(open) ? open : data;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
