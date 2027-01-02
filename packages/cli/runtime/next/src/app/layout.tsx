// Added by ejs2react (ADR-045). The document every page renders into. Each
// converted page sets its own <title> (React puts it in <head>).

import { headers } from "next/headers";
import type { ReactNode } from "react";
import { holdClicks } from "../ejs2react/hold";
import { HAS_ICON, SCRIPTS } from "../ejs2react/scripts";
import { TYPE } from "../ejs2react/scripts-run";

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Set by src/proxy.ts when the app has a strict policy for scripts
  const policy = (await headers()).get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  return (
    <html lang="en">
      <head>
        {HAS_ICON ? null : <link rel="icon" href="data:," />}
        {/* The HTML is there before React: clicks wait for the page's scripts */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `(${holdClicks.toString()})("script[${TYPE}]")`,
          }}
        />
      </head>
      <body>
        {children}
        {/* Libraries that work on the whole page, once (ADR-041) */}
        {SCRIPTS.map((src) => (
          <script key={src} src={src} />
        ))}
      </body>
    </html>
  );
}
