// Added by ejs2react (ADR-063). A page is on screen a moment before its own
// scripts have run (scripts.ts). A form that its script sends would be sent by
// the browser instead: often as a GET, with a password in the address. So a
// click on a button, or a form sent with Enter, waits for the scripts.

declare global {
  interface Window {
    /** Set while clicks wait. Call it when the page's scripts have run. */
    ejs2reactReady?: (() => void) | undefined;
  }
}

/**
 * Start waiting. `scripts`: a selector for scripts that haven't run; when the
 * page turns out to have none, nothing waits. "": there are some.
 * (Next.js puts this function's code in the HTML, so it can't use any name
 * from outside.)
 */
export function holdClicks(scripts: string): void {
  if (window.ejs2reactReady) return;
  const held = new Map<EventTarget, () => void>();
  const onEvent = (e: Event) => {
    const { target } = e;
    if (!e.isTrusted || !(target instanceof Element)) return;
    // a page without scripts of its own works as it is
    if (
      scripts !== "" &&
      document.readyState !== "loading" &&
      !document.querySelector(scripts)
    )
      return;
    if (e.type === "click") {
      // a link to another page, a field: these need no script
      const link = target.closest("a[href]");
      if (link && !/^(#|javascript:)/i.test(link.getAttribute("href") ?? ""))
        return;
      const field = target.closest("input, select, textarea, label");
      if (
        field &&
        !/^(submit|button|image|reset)$/i.test(field.getAttribute("type") ?? "")
      )
        return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    // twice on the same button: once
    held.set(target, () => {
      if (!target.isConnected) return;
      if (e.type === "click")
        target.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
          }),
        );
      else if (target instanceof HTMLFormElement) target.requestSubmit();
    });
  };
  const release = () => {
    window.removeEventListener("click", onEvent, true);
    window.removeEventListener("submit", onEvent, true);
    window.ejs2reactReady = undefined;
    for (const again of held.values()) again();
  };
  window.addEventListener("click", onEvent, true);
  window.addEventListener("submit", onEvent, true);
  // after what the scripts themselves left for a moment later (jQuery's ready)
  window.ejs2reactReady = () => setTimeout(release);
}
