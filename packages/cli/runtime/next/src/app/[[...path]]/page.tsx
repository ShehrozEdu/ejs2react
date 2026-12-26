// Added by ejs2react (ADR-045): every URL is one server-rendered page. It asks
// the original Express route (under /api, with the browser's cookies) what the
// URL shows, then renders the converted component for that view.

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { View } from "../../ejs2react/view";

const API = process.env.EJS2REACT_API ?? "http://localhost:__SERVER_PORT__";

// Every request runs the route: pages depend on sessions and data
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function Page({ params, searchParams }: Props) {
  const { path = [] } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams))
    for (const v of [value].flat()) if (v !== undefined) query.append(key, v);
  const search = query.toString();
  const url = `/${path.map(encodeURIComponent).join("/")}${search ? `?${search}` : ""}`;

  // The route's answer: from src/proxy.ts, which ran it for this request
  // (and passed its cookies to the browser), or asked here when it's too big
  const head = await headers();
  const passed = parseJson(
    decodeURIComponent(head.get("x-ejs2react-answer") ?? ""),
  );
  let body: string;
  let type: string;
  let ours = true; // the proxy only passes on our server code's answers
  if (isRecord(passed) && typeof passed.body === "string") {
    body = passed.body;
    type = typeof passed.type === "string" ? passed.type : "";
  } else {
    const res = await fetch(`${API}/api${url}`, {
      headers: { accept: "text/html", cookie: head.get("cookie") ?? "" },
      redirect: "manual",
      cache: "no-store",
    });
    body = await res.text();
    type = res.headers.get("content-type") ?? "";
    ours = res.headers.has("x-ejs2react");
  }
  const json = ours ? parseJson(body) : undefined;
  if (isRecord(json) && typeof json.redirect === "string")
    redirect(json.redirect);
  if (isRecord(json) && typeof json.view === "string" && isRecord(json.data))
    return <View view={json.view} data={json.data} />;
  // A view that isn't converted yet, or a response that isn't a page: its HTML
  if (
    isRecord(json) &&
    typeof json.legacy === "string" &&
    typeof json.html === "string"
  )
    return <Html html={json.html} />;
  if (isRecord(json) && typeof json.error === "string")
    return <p style={{ color: "crimson", padding: 16 }}>{json.error}</p>;
  return type.includes("html") ? (
    <Html html={body} />
  ) : (
    <pre style={{ whiteSpace: "pre-wrap" }}>{body}</pre>
  );
}

/** A whole HTML page's title and body, shown inside the app. */
function Html({ html }: { html: string }) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return (
    <>
      {title ? <title>{decode(title)}</title> : null}
      {/* data-ejs2react-served: not rendered by React, `check` says so */}
      <div
        data-ejs2react-raw=""
        data-ejs2react-served=""
        style={{ display: "contents" }}
        dangerouslySetInnerHTML={{ __html: body }}
      />
    </>
  );
}

function decode(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
