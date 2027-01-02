// Added by ejs2react (ADR-081): a page that fails in the browser. React takes
// all of it off the screen then. The server still has the EJS page, so the
// visitor gets that one instead of an empty or a wrong page.

const COOKIE = "ejs2react-old";

/**
 * Load this page again, as EJS. `false`: that can't work, so the page has to
 * say what's wrong itself. The server takes the cookie away when it sends the
 * EJS page. One that's still here was asked for and didn't help (Vite's dev
 * server has no EJS pages): asking again would go round and round.
 */
export function loadOldPage(): boolean {
  const asked = `${COOKIE}=${encodeURIComponent(window.location.pathname)}`;
  const isAsked = () => document.cookie.split("; ").includes(asked);
  if (isAsked()) return false;
  document.cookie = `${asked}; Path=/; Max-Age=10; SameSite=Strict`;
  if (!isAsked()) return false; // the browser keeps no cookies
  window.location.reload();
  return true;
}
