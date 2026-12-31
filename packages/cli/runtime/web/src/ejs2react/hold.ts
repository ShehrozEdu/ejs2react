// Added by ejs2react (ADR-063). A page is on screen a moment before its own
// scripts have run (scripts.ts). A form that its script sends would be sent by
// the browser instead: often as a GET, with a password in the address. So a
// click on a button, or a form sent with Enter, waits for the scripts. So does
// the news that a field changed: a script that sends the form when a language
// is chosen would never hear of it.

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
  const held = new Map<string, Map<EventTarget, () => void>>();
  const types = ["input", "change", "click", "submit"];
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
    const again = held.get(e.type) ?? new Map<EventTarget, () => void>();
    held.set(e.type, again);
    if (e.type === "input" || e.type === "change") {
      // the field has its new value already, only the news waits
      e.stopImmediatePropagation();
      again.set(target, () => {
        if (target.isConnected)
          target.dispatchEvent(new Event(e.type, { bubbles: true }));
      });
      return;
    }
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
    again.set(target, () => {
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
    for (const type of types) window.removeEventListener(type, onEvent, true);
    window.ejs2reactReady = undefined;
    // what was typed or chosen first, then the button
    for (const type of types)
      for (const again of held.get(type)?.values() ?? []) again();
  };
  for (const type of types) window.addEventListener(type, onEvent, true);
  // after what the scripts themselves left for a moment later (jQuery's ready)
  window.ejs2reactReady = () => setTimeout(release);
}
