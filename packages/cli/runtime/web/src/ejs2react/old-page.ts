// Added by ejs2react (ADR-081): a page that fails in the browser. React takes
// all of it off the screen then. The server still has the EJS page, so the
// visitor gets that one instead of an empty or a wrong page.

const COOKIE = "ejs2react-old";

/**
 * Load this page again, as EJS. `false`: it was tried just now and didn't
 * help (Vite's dev server has no EJS pages), so the page has to say what's
 * wrong itself.
 */
export function loadOldPage(): boolean {
  const { pathname } = window.location;
  const key = `ejs2react:old:${pathname}`;
  try {
    if (Date.now() - Number(sessionStorage.getItem(key)) < 10_000) return false;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return false; // no storage: no way to notice a loop
  }
  // The server takes it away again with the page
  document.cookie = `${COOKIE}=${encodeURIComponent(pathname)}; Path=/; Max-Age=10; SameSite=Strict`;
  window.location.reload();
  return true;
}
