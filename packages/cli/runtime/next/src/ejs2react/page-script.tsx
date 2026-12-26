"use client";
// Added by ejs2react (ADR-054). A <script> of the page itself. The browser
// would run it while it reads the page, and React, starting later, would
// find a changed page and draw it again without those changes. So it's
// switched off here, and view.tsx runs it when React is ready.

import type { ComponentProps } from "react";
import { ASYNC, TYPE } from "./scripts-run";

export function PageScript({ type, async, ...rest }: ComponentProps<"script">) {
  return (
    <script
      {...rest}
      type="text/ejs2react"
      {...{ [TYPE]: type ?? "", ...(async ? { [ASYNC]: "" } : {}) }}
    />
  );
}
