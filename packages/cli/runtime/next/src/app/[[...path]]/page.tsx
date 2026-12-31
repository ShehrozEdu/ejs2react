// Added by ejs2react (ADR-045): every converted page. src/proxy.ts asked the
// original Express route what the URL shows; this renders the component for
// that view. Anything that isn't a converted page never gets here: the proxy
// sends it out as the server did.

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { readAnswers } from "../../ejs2react/answers";
import {
  ANSWER,
  askRoute,
  isRecord,
  ourAnswer,
  parseRecord,
  redirectTarget,
} from "../../ejs2react/ask";
import { View } from "../../ejs2react/view";

// Every request runs the route: pages depend on sessions and data
export const dynamic = "force-dynamic";

export default async function Page() {
  const head = await headers();
  const passed = parseRecord(decodeURIComponent(head.get(ANSWER) ?? ""));
  let json: Record<string, unknown> | undefined;
  if (typeof passed?.body === "string") json = parseRecord(passed.body);
  else if (
    typeof passed?.pathname === "string" &&
    typeof passed.search === "string"
  ) {
    // Too big for a header: asked again, as the same visitor
    const res = await askRoute(passed.pathname, passed.search, head);
    json = ourAnswer(res, await res.text());
  }
  if (
    typeof json?.redirect === "string" &&
    redirectTarget(json.redirect, "http://localhost")
  )
    redirect(json.redirect);
  if (typeof json?.view === "string" && isRecord(json.data))
    return (
      <View
        view={json.view}
        data={json.data}
        answers={readAnswers(json.answers)}
      />
    );
  if (typeof json?.error === "string")
    return <p style={{ color: "crimson", padding: 16 }}>{json.error}</p>;
  notFound();
}
