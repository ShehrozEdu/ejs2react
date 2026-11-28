// Added by ejs2react (ADR-045). The document every page renders into. Each
// converted page sets its own <title> (React puts it in <head>).

import type { ReactNode } from "react";
import { SCRIPTS } from "../ejs2react/scripts";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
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
