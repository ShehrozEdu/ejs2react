// Added by ejs2react (ADR-054): runs a converted page's own <script>s.
//
// React puts a <script> on the page without running it. These scripts were
// written for a page that just loaded, so they run once, in the order the
// browser would run them, when React has the page on screen. After that, the
// next page is a real page load (see runtime.tsx): nothing runs twice, and
// no listener or timer of one page is left behind on another.

import { holdClicks } from "./hold";

let started = false;
/** They haven't all run yet. */
let running = false;

/** Has a page's own script run here? Then links and forms load pages for real. */
export function scriptsHaveRun(): boolean {
  return started;
}

/** Next.js: what type and async were, before PageScript switched it off. */
export const TYPE = "data-ejs2react-type";
export const ASYNC = "data-ejs2react-async";

const seen = new WeakSet<HTMLScriptElement>();

/** Run these scripts, which React just put on the page. */
export function runPageScripts(rendered: HTMLScriptElement[]): void {
  // React 19 moves <script async src> into <head> and loads it itself
  for (const s of document.head.querySelectorAll("script[async][src]"))
    if (isReacts(s)) started = true;

  // React puts what's in a <template> inside it, a browser in its `content`:
  // that's where a script looks, and where it isn't part of the page
  for (const t of document.querySelectorAll("template"))
    if (isReacts(t) && !t.content.hasChildNodes())
      t.content.append(...t.childNodes);

  // jQuery and such: index.html (or the layout) has loaded them already
  const others = [...document.scripts].filter((s) => !rendered.includes(s));
  const isLoaded = (s: HTMLScriptElement) =>
    s.src !== "" && others.some((o) => o.src === s.src);
  const scripts = rendered.filter(
    (s) => !seen.has(s) && isJavaScript(s) && isReacts(s) && !isLoaded(s),
  );
  if (scripts.length === 0) {
    if (!running) window.ejs2reactReady?.(); // Next.js: nothing to wait for
    return;
  }
  for (const s of scripts) seen.add(s);
  started = true;
  // defer and type="module" wait for the whole page; the others don't
  const waits = (s: HTMLScriptElement) =>
    typeOf(s) === "module" || (s.defer && s.src !== "");
  running = true;
  holdClicks("");
  void run([
    ...scripts.filter((s) => !waits(s)),
    ...scripts.filter((s) => waits(s)),
  ]).finally(() => {
    running = false;
    window.ejs2reactReady?.();
  });
}

async function run(scripts: HTMLScriptElement[]): Promise<void> {
  const release = holdLoadEvents();
  await stylesToHead();
  finishTransitions();
  const write = document.write.bind(document);
  for (const script of scripts) {
    const copy = document.createElement("script");
    for (const { name, value } of script.attributes)
      if (name !== TYPE && name !== ASYNC) copy.setAttribute(name, value);
    copy.type = typeOf(script);
    copy.nonce = script.nonce;
    copy.text = script.text;
    // On a page that has loaded, document.write() would replace all of it
    document.write = (...html: string[]) => {
      copy.insertAdjacentHTML("beforebegin", html.join(""));
    };
    const done = new Promise((resolve) => {
      copy.addEventListener("load", resolve);
      copy.addEventListener("error", resolve);
    });
    const tailwind = tailwindConfig();
    if (copy.src === "") runInPlace(script, copy);
    else script.after(copy);
    if (copy.src === "") {
      // it has run
    } else if (isAsync(script))
      void done.then(() => {
        copy.remove();
      });
    else {
      await done;
      copy.remove();
    }
    if (tailwindConfig() !== tailwind) await nextStyle();
  }
  document.write = write;
  release();
}

/**
 * An inline script runs as soon as it's on the page. It stands where the one
 * in the page stood, for `document.currentScript.previousElementSibling`.
 */
function runInPlace(script: HTMLScriptElement, copy: HTMLScriptElement): void {
  const { parentNode: parent, nextSibling: next } = script;
  script.replaceWith(copy);
  // React's own goes back. (The script may have moved or removed itself.)
  if (copy.parentNode === parent) copy.replaceWith(script);
  else {
    copy.remove();
    parent?.insertBefore(script, next?.parentNode === parent ? next : null);
  }
}

const HEAD_TAGS = /^(base|link|meta|noscript|script|style|title)$/i;

/** An element at the top of the page, with nothing visible before it: it was in <head>. */
function wasInHead(s: Element): boolean {
  const { parentElement: parent } = s;
  if (parent !== document.body && parent?.id !== "root") return false;
  for (let e = s.previousElementSibling; e; e = e.previousElementSibling)
    if (!HEAD_TAGS.test(e.tagName) && !(e.hasAttribute("hidden") && !e.id))
      return false;
  return true;
}

/**
 * The page's stylesheets were in <head>, but React leaves them inside the
 * page. Then a style that a script adds to <head> (Tailwind's) comes before
 * them and loses, where it used to win. So copies go in <head>, and the
 * originals, which stay React's, are switched off when the copies are there.
 * The scripts wait for this, like a browser's scripts wait for stylesheets.
 */
async function stylesToHead(): Promise<void> {
  const styles = [
    ...document.body.querySelectorAll<HTMLLinkElement | HTMLStyleElement>(
      'link[rel="stylesheet" i], style',
    ),
  ].filter((s) => isReacts(s) && wasInHead(s));
  await Promise.all(
    styles.map(async (style) => {
      const copy = style.cloneNode(true) as typeof style;
      const loaded = atMost(
        5_000,
        new Promise((resolve) => {
          copy.addEventListener("load", resolve);
          copy.addEventListener("error", resolve);
        }),
      );
      document.head.append(copy);
      if (style instanceof HTMLLinkElement) {
        if (!style.disabled) await loaded;
        style.disabled = true;
      } else style.type = "text/plain";
    }),
  );
}

/**
 * The page was drawn before its stylesheets came, so everything with a CSS
 * `transition` now slides to its place, and a script that measures it gets a
 * size from halfway. An EJS page has its styles first and doesn't move.
 */
function finishTransitions(): void {
  for (const animation of document.getAnimations())
    if (animation instanceof CSSTransition) animation.finish();
}

const atMost = (ms: number, wait: Promise<unknown>) =>
  Promise.race([wait, new Promise((resolve) => setTimeout(resolve, ms))]);

/** The settings of Tailwind's CDN script (it makes the CSS in the browser), as text. */
function tailwindConfig(): string | undefined {
  if (!("tailwind" in window) || !isObject(window.tailwind)) return undefined;
  try {
    return JSON.stringify(window.tailwind.config);
  } catch {
    return "";
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/**
 * Tailwind's CSS takes a moment, when it starts and after `tailwind.config =`.
 * A change to the page meanwhile (our next <script>, or a class it adds)
 * makes it forget the classes it was working on, and their CSS is never made.
 * Once its <style> is written, that's safe.
 */
async function nextStyle(): Promise<void> {
  let observer: MutationObserver | undefined;
  await atMost(
    3_000,
    new Promise<void>((resolve) => {
      observer = new MutationObserver((changes) => {
        const isStyle = (n: Node) => n instanceof HTMLStyleElement;
        if (
          changes.some(
            (c) => isStyle(c.target) || [...c.addedNodes].some(isStyle),
          )
        )
          resolve();
      });
      observer.observe(document.head, { childList: true, subtree: true });
    }),
  );
  observer?.disconnect();
}

/**
 * A script that waits for DOMContentLoaded or load would wait forever: they
 * have fired. Keep those listeners, and call them when the scripts have run.
 * Until then document.readyState says "loading", as it did on the EJS page:
 * `if (document.readyState === "loading") … else start()` starts at the end.
 */
function holdLoadEvents(): () => void {
  let released = false;
  const mine = pretendState("loading");
  const held: { type: string; call: () => void }[] = [];
  const onload = window.onload;
  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if (!LOAD_EVENTS.has(type) || !listener) {
        if (listener) add(type, listener, options);
        return;
      }
      const call = () => {
        try {
          if (typeof listener === "function")
            listener.call(target, new Event(type));
          else listener.handleEvent(new Event(type));
        } catch (e: unknown) {
          reportError(e); // the others still run, like in the browser
        }
      };
      if (released) setTimeout(call);
      else held.push({ type, call });
    };
  }
  return () => {
    released = true;
    const fire = (type: string): void => {
      for (const h of held) if (h.type === type) h.call();
    };
    mine("interactive");
    fire("readystatechange");
    fire("DOMContentLoaded");
    mine(undefined); // the browser's own answer again
    fire("readystatechange");
    fire("load");
    // window.onload = …, set when the browser had already fired it
    if (window.onload !== onload && document.readyState === "complete")
      window.onload?.call(window, new Event("load"));
  };
}

const LOAD_EVENTS = new Set(["DOMContentLoaded", "load", "readystatechange"]);

let newest = 0;
/** What document.readyState says; the next page's scripts may have begun. */
function pretendState(
  state: DocumentReadyState,
): (state: DocumentReadyState | undefined) => void {
  const id = ++newest;
  const say = (state: DocumentReadyState | undefined): void => {
    if (id !== newest) return;
    if (state === undefined) Reflect.deleteProperty(document, "readyState");
    else
      Object.defineProperty(document, "readyState", {
        configurable: true,
        get: () => state,
      });
  };
  say(state);
  return say;
}

/** Not data in a <script type="application/json">, nor a template. */
function isJavaScript(s: HTMLScriptElement): boolean {
  return (
    !s.noModule &&
    /^(|module|(text|application)\/(javascript|ecmascript|x-javascript))$/i.test(
      typeOf(s).trim(),
    )
  );
}

/**
 * Part of the page's own template. A <script> inside raw HTML (`<%- html %>`)
 * stays off: React doesn't make that element, so it has no mark of React's.
 */
function isReacts(s: Element): boolean {
  return Object.keys(s).some((key) => key.startsWith("__react"));
}

const typeOf = (s: HTMLScriptElement) => s.getAttribute(TYPE) ?? s.type;
const isAsync = (s: HTMLScriptElement) =>
  s.hasAttribute("async") || s.hasAttribute(ASYNC);
