// Added by ejs2react (ADR-054): runs a converted page's own <script>s.
//
// React puts a <script> on the page without running it. These scripts were
// written for a page that just loaded, so they run once, in the order the
// browser would run them, when React has the page on screen. After that, the
// next page is a real page load (see runtime.tsx): nothing runs twice, and
// no listener or timer of one page is left behind on another.

let started = false;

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

  // jQuery and such: index.html (or the layout) has loaded them already
  const others = [...document.scripts].filter((s) => !rendered.includes(s));
  const isLoaded = (s: HTMLScriptElement) =>
    s.src !== "" && others.some((o) => o.src === s.src);
  const scripts = rendered.filter(
    (s) => !seen.has(s) && isJavaScript(s) && isReacts(s) && !isLoaded(s),
  );
  if (scripts.length === 0) return;
  for (const s of scripts) seen.add(s);
  started = true;
  // defer and type="module" wait for the whole page; the others don't
  const waits = (s: HTMLScriptElement) =>
    typeOf(s) === "module" || (s.defer && s.src !== "");
  void run([
    ...scripts.filter((s) => !waits(s)),
    ...scripts.filter((s) => waits(s)),
  ]);
}

async function run(scripts: HTMLScriptElement[]): Promise<void> {
  const release = holdLoadEvents();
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
    script.after(copy); // an inline script runs right here
    if (copy.src === "") copy.remove();
    else if (isAsync(script))
      void done.then(() => {
        copy.remove();
      });
    else {
      await done;
      copy.remove();
    }
  }
  document.write = write;
  release();
}

/**
 * A script that waits for DOMContentLoaded or load would wait forever: they
 * have fired. Keep those listeners, and call them when the scripts have run.
 */
function holdLoadEvents(): () => void {
  let released = false;
  const held: { type: string; call: () => void }[] = [];
  const onload = window.onload;
  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if ((type !== "DOMContentLoaded" && type !== "load") || !listener) {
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
    for (const h of held) if (h.type === "DOMContentLoaded") h.call();
    for (const h of held) if (h.type === "load") h.call();
    // window.onload = …, set when the browser had already fired it
    if (window.onload !== onload && document.readyState === "complete")
      window.onload?.call(window, new Event("load"));
  };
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
