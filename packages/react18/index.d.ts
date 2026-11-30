// The same shape as `ReactRuntime` in @ejs2react/core (written out here so
// this package doesn't depend on core).
export type ReactRuntime = {
  /** e.g. "18.3.1" */
  version: string;
  /** What `require("react")` returns inside the generated code. */
  React: unknown;
  /** What `require("react/jsx-runtime")` returns. */
  jsxRuntime: unknown;
  createElement: (type: unknown, props: unknown) => unknown;
  renderToStaticMarkup: (element: never) => string;
};

export declare const REACT_18: ReactRuntime;
