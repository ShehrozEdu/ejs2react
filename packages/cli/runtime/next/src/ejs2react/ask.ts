// Added by ejs2react (ADR-053). What src/proxy.ts and the page share: how to
// ask the original server, and what never passes in either direction.

import { parsePage } from "./answers";

const API = process.env.EJS2REACT_API ?? "http://localhost:__SERVER_PORT__";

/** Set by the proxy only: a visitor who sends it could choose what the page shows. */
export const ANSWER = "x-ejs2react-answer";

/** What the app's own code may look at: who's asking, from where. */
const PASSED = [
  "accept-language",
  "authorization",
  "cookie",
  "referer",
  "user-agent",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
];

/** Always our server: new URL("//evil.example/x", API) would be another one. */
export function serverUrl(path: string, search: string): URL {
  const url = new URL(API);
  url.pathname = path;
  url.search = search;
  return url;
}

/** Run the original route for a page (under /api), as the same visitor. */
export function askRoute(
  path: string,
  search: string,
  visitor: Headers,
): Promise<Response> {
  const headers = new Headers({ accept: "text/html", "x-ejs2react": "1" });
  for (const name of PASSED) {
    const value = visitor.get(name);
    if (value !== null) headers.set(name, value);
  }
  return fetch(serverUrl(`/api${path}`, search), {
    headers,
    redirect: "manual",
    cache: "no-store",
  });
}

/** Our server code's answer; undefined for the app's own JSON, which could look like one. */
export function ourAnswer(
  res: Response,
  body: string,
): Record<string, unknown> | undefined {
  return res.headers.has("x-ejs2react") ? parseRecord(body) : undefined;
}

/** Where a redirect goes, or undefined for an address that would run code. */
export function redirectTarget(to: string, from: string): URL | undefined {
  if (!URL.canParse(to, from)) return undefined;
  const url = new URL(to, from);
  return /^(javascript|data|vbscript|blob):$/.test(url.protocol)
    ? undefined
    : url;
}

export function parseRecord(text: string): Record<string, unknown> | undefined {
  try {
    const value = parsePage(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
