"use client";
// Added by ejs2react (ADR-081): a converted page that fails. The server still
// has the EJS page: src/proxy.ts sends that one when it's asked for it.

import { useEffect, useState } from "react";
import { loadOldPage } from "../ejs2react/old-page";

export default function PageError() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!loadOldPage()) setFailed(true);
  }, []);
  if (!failed) return null;
  return (
    <p style={{ color: "crimson", padding: 16 }}>
      This page couldn&apos;t be shown. The browser&apos;s console says why.
    </p>
  );
}
