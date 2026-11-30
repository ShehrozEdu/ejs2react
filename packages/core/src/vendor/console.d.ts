// Core compiles with only the ES2022 lib (no DOM, no Node types: ADR-002),
// so `console` isn't declared. Browsers and Node both have it; we declare
// the one method the verifier uses (it captures React's warnings).
declare const console: {
  error: (...data: unknown[]) => void;
};
