// Added by ejs2react (ADR-045). Everything goes through the original Express
// routes, unchanged:
// - form posts and other non-GET requests, and /api: sent to the server as
//   they are (sessions, redirects and validation pages come from your code);
// - a page load: the route runs here, once. A redirect goes back to the
//   browser with the cookies the route set (a session, a flash message);
//   a converted page's data goes on to the page component, which renders it;
//   anything else (a view that's still EJS, a feed, a download) goes out as
//   the server sent it.

import { NextResponse, type NextRequest } from "next/server";

const API = process.env.EJS2REACT_API ?? "http://localhost:__SERVER_PORT__";

/** Set here only: a visitor who sends it could choose what the page shows. */
const ANSWER = "x-ejs2react-answer";

/** What the app's own code may look at: who's asking, from where. */
const PASSED = [
  "accept-language",
  "authorization",
  "referer",
  "user-agent",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
];

/** Above this, the page asks the server itself (headers have a size limit). */
const MAX_ANSWER = 64 * 1024;

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.delete(ANSWER);
  const toServer =
    (request.method !== "GET" && request.method !== "HEAD") ||
    pathname === "/api" ||
    pathname.startsWith("/api/");
  if (toServer) return NextResponse.rewrite(new URL(pathname + search, API));
  // Next.js's own files, and the files a page loads (public/), aren't pages.
  // /feed.xml or /report.csv opened by itself is a route like any other.
  const dest = request.headers.get("sec-fetch-dest") ?? "document";
  if (
    pathname.startsWith("/_next/") ||
    (/\.[a-z0-9]+$/i.test(pathname) && dest !== "document")
  )
    return NextResponse.next({ request: { headers } });

  const passed: Record<string, string> = {};
  for (const name of PASSED) {
    const value = request.headers.get(name);
    if (value !== null) passed[name] = value;
  }
  const res = await fetch(`${API}/api${pathname}${search}`, {
    headers: {
      ...passed,
      accept: "text/html",
      cookie: request.headers.get("cookie") ?? "",
    },
    redirect: "manual",
    cache: "no-store",
  });
  const bytes = await res.arrayBuffer();
  const body = new TextDecoder().decode(bytes);
  // Only our server code's answers: the app's own JSON could look like one
  const json = res.headers.has("x-ejs2react") ? parseRecord(body) : undefined;
  const cookies = res.headers.getSetCookie();
  // The cookies the route set count for this request too
  const cookie = [
    request.headers.get("cookie"),
    ...cookies.map((c) => c.split(";")[0]),
  ]
    .filter(Boolean)
    .join("; ");

  let out: NextResponse;
  const type = res.headers.get("content-type") ?? "";
  if (typeof json?.redirect === "string") {
    out = NextResponse.redirect(new URL(json.redirect, request.url));
  } else if (
    typeof json?.legacy === "string" &&
    typeof json.html === "string"
  ) {
    // still EJS: the page itself, so its styles and scripts work as before
    // (a route that set a type, like a feed's, keeps it)
    out = new NextResponse(json.html, {
      status: res.status,
      headers: {
        "content-type": type.includes("json")
          ? "text/html; charset=utf-8"
          : type,
      },
    });
  } else if (
    typeof json?.view !== "string" &&
    typeof json?.error !== "string"
  ) {
    // not a page: res.send(…), a file
    const sent = new Headers();
    for (const name of [
      "content-type",
      "content-disposition",
      "cache-control",
      "content-security-policy",
      "x-content-type-options",
    ]) {
      const value = res.headers.get(name);
      if (value !== null) sent.set(name, value);
    }
    out = new NextResponse(bytes, { status: res.status, headers: sent });
  } else {
    headers.set("cookie", cookie);
    const answer = encodeURIComponent(
      JSON.stringify({
        status: res.status,
        type,
        body,
      }),
    );
    if (answer.length <= MAX_ANSWER) headers.set(ANSWER, answer);
    out = NextResponse.next({ request: { headers } });
  }
  for (const c of cookies) out.headers.append("set-cookie", c);
  return out;
}

function parseRecord(body: string): Record<string, unknown> | undefined {
  if (!body.startsWith("{")) return undefined;
  try {
    return JSON.parse(body) as Record<string, unknown>; // it starts with "{"
  } catch {
    return undefined;
  }
}
