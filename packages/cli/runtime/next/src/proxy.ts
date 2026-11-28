// Added by ejs2react (ADR-045). Everything goes through the original Express
// routes, unchanged:
// - form posts and other non-GET requests, and /api: sent to the server as
//   they are (sessions, redirects and validation pages come from your code);
// - a page load: the route runs here, once. A redirect goes back to the
//   browser with the cookies the route set (a session, a flash message);
//   a page's answer goes on to the page component, which renders it.

import { NextResponse, type NextRequest } from "next/server";

const API = process.env.EJS2REACT_API ?? "http://localhost:__SERVER_PORT__";

/** Above this, the page asks the server itself (headers have a size limit). */
const MAX_ANSWER = 64 * 1024;

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const toServer =
    (request.method !== "GET" && request.method !== "HEAD") ||
    pathname === "/api" ||
    pathname.startsWith("/api/");
  if (toServer) return NextResponse.rewrite(new URL(pathname + search, API));
  // Next.js's own files and static files (public/) aren't pages
  if (pathname.startsWith("/_next/") || /\.[a-z0-9]+$/i.test(pathname))
    return NextResponse.next();

  const res = await fetch(`${API}/api${pathname}${search}`, {
    headers: {
      accept: "text/html",
      cookie: request.headers.get("cookie") ?? "",
    },
    redirect: "manual",
    cache: "no-store",
  });
  const body = await res.text();
  const cookies = res.headers.getSetCookie();
  // The cookies the route set count for this request too
  const cookie = [
    request.headers.get("cookie"),
    ...cookies.map((c) => c.split(";")[0]),
  ]
    .filter(Boolean)
    .join("; ");

  let out: NextResponse;
  const redirect = redirectOf(body);
  if (redirect !== undefined) {
    out = NextResponse.redirect(new URL(redirect, request.url));
  } else {
    const headers = new Headers(request.headers);
    headers.set("cookie", cookie);
    const answer = encodeURIComponent(
      JSON.stringify({
        status: res.status,
        type: res.headers.get("content-type") ?? "",
        body,
      }),
    );
    if (answer.length <= MAX_ANSWER) headers.set("x-ejs2react-answer", answer);
    out = NextResponse.next({ request: { headers } });
  }
  for (const c of cookies) out.headers.append("set-cookie", c);
  return out;
}

function redirectOf(body: string): string | undefined {
  try {
    const json: unknown = JSON.parse(body);
    return typeof json === "object" &&
      json !== null &&
      "redirect" in json &&
      typeof json.redirect === "string"
      ? json.redirect
      : undefined;
  } catch {
    return undefined;
  }
}
