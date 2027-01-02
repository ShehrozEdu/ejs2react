// Added by ejs2react (ADR-045, ADR-053). Everything goes through the original
// Express routes, unchanged:
// - form posts and other non-GET requests, /api, and files a page loads: sent
//   to the server as they are (sessions, redirects, downloads and validation
//   pages come from your code);
// - a page load: the route runs here, once. A redirect goes back to the
//   browser with the cookies the route set (a session, a flash message);
//   a converted page's data goes on to the page component, which renders it;
//   anything else (a view that's still EJS, a feed, a download) goes out as
//   the server sent it.
// The headers the app sets (helmet's, say) go out with all of them.

import { NextResponse, type NextRequest } from "next/server";
import {
  ANSWER,
  askRoute,
  ourAnswer,
  redirectTarget,
  serverUrl,
} from "./ejs2react/ask";

/** Above this, the page asks the server itself (headers have a size limit). */
const MAX_ANSWER = 64 * 1024;

const CSP = "content-security-policy";

/** About this connection or our JSON, not about the page the visitor gets. */
const NOT_PASSED = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "date",
  "keep-alive",
  "set-cookie", // added one by one
  "transfer-encoding",
  "x-ejs2react",
]);
/** About our JSON's text: a page made from it has its own. */
const ABOUT_JSON = ["content-type", "etag", "last-modified"];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.delete(ANSWER);
  headers.delete(CSP); // Next.js reads a nonce from it: only ours counts
  // Next.js's own files
  if (pathname.startsWith("/_next/") || pathname.startsWith("/__nextjs"))
    return NextResponse.next({ request: { headers } });
  // A file a page loads isn't a page: an image, or someone's upload in an
  // <iframe>. /feed.xml or /report.csv opened by itself is a route like any other.
  const dest = request.headers.get("sec-fetch-dest") ?? "document";
  if (
    (request.method !== "GET" && request.method !== "HEAD") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    (/\.[a-z0-9]+$/i.test(pathname) && dest !== "document")
  )
    return NextResponse.rewrite(serverUrl(pathname, search), {
      request: { headers },
    });

  const res = await askRoute(pathname, search, request.headers);
  const bytes = await res.arrayBuffer();
  const body = new TextDecoder().decode(bytes);
  const json = ourAnswer(res, body);
  const cookies = res.headers.getSetCookie();
  const type = res.headers.get("content-type") ?? "";

  let out: NextResponse;
  if (typeof json?.redirect === "string") {
    const to = redirectTarget(json.redirect, request.url);
    out = to
      ? NextResponse.redirect(to)
      : new NextResponse("This redirect isn't to a web address.", {
          status: 502,
        });
  } else if (
    typeof json?.legacy === "string" &&
    typeof json.html === "string"
  ) {
    // still EJS: the page itself, so its styles and scripts work as before
    // (a route that set a type, like a feed's, keeps it)
    const sent = sentHeaders(res, ABOUT_JSON);
    sent.set(
      "content-type",
      type.includes("json") ? "text/html; charset=utf-8" : type,
    );
    out = new NextResponse(json.html, { status: res.status, headers: sent });
  } else if (
    typeof json?.view !== "string" &&
    typeof json?.error !== "string"
  ) {
    // not a page: res.send(…), a file
    const empty = [204, 205, 304].includes(res.status);
    out = new NextResponse(empty ? null : bytes, {
      status: res.status,
      headers: sentHeaders(res),
    });
  } else {
    // The cookies the route set count for this request too
    headers.set(
      "cookie",
      [request.headers.get("cookie"), ...cookies.map((c) => c.split(";")[0])]
        .filter(Boolean)
        .join("; "),
    );
    const answer = encodeURIComponent(JSON.stringify({ body }));
    headers.set(
      ANSWER,
      answer.length <= MAX_ANSWER
        ? answer
        : encodeURIComponent(JSON.stringify({ pathname, search })),
    );
    const sent = sentHeaders(res, [...ABOUT_JSON, "cache-control"]);
    const policy = sent.get(CSP);
    if (policy !== null) {
      // Next.js's inline scripts need a nonce to run under a strict policy
      const nonce = btoa(crypto.randomUUID());
      const allowed = allowNonce(policy, nonce);
      if (allowed !== policy) headers.set(CSP, `script-src 'nonce-${nonce}'`);
      sent.set(CSP, allowed);
    }
    out = NextResponse.next({
      request: { headers },
      headers: sent,
      status: res.status, // a "not found" page of the app's is a 404
    });
  }
  for (const c of cookies) out.headers.append("set-cookie", c);
  return out;
}

/** The headers the app set, for the visitor's browser. */
function sentHeaders(res: Response, except: string[] = []): Headers {
  const sent = new Headers();
  for (const [name, value] of res.headers)
    if (!NOT_PASSED.has(name) && !except.includes(name)) sent.set(name, value);
  return sent;
}

/**
 * The app's own policy, plus this one nonce for scripts. A policy that allows
 * every inline script stays as it is: a nonce would switch that off.
 */
function allowNonce(header: string, nonce: string): string {
  return header
    .split(",")
    .map((policy) => {
      const rules = policy
        .split(";")
        .map((r) => r.trim())
        .filter(Boolean);
      const name = (rule: string) => rule.split(/\s+/)[0]?.toLowerCase();
      const own = rules.filter((r) =>
        ["script-src", "script-src-elem"].includes(name(r) ?? ""),
      );
      const fallback = rules.find((r) => name(r) === "default-src");
      const add = (rule: string) => {
        const strict = /'(nonce-|sha\d+-|strict-dynamic')/i.test(rule);
        if (/'unsafe-inline'/i.test(rule) && !strict) return rule;
        const dev =
          process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
        return `${rule.replace(/\s+'none'/i, "")} 'nonce-${nonce}'${dev}`;
      };
      if (own.length > 0)
        return rules.map((r) => (own.includes(r) ? add(r) : r)).join("; ");
      if (!fallback) return policy.trim();
      const scripts = fallback.replace(/^\S+/, "script-src");
      const added = add(scripts);
      return added === scripts ? policy.trim() : [...rules, added].join("; ");
    })
    .join(", ");
}
