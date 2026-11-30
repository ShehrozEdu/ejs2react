// React 18 for the verifier (ADR-030). These imports resolve to this
// package's own node_modules (react@18), not the workspace's React 19.
// Default imports: React 18 is CommonJS, so its module.exports is the default.
import React from "react";
import jsxRuntime from "react/jsx-runtime";
import ReactDOMServer from "react-dom/server";

/** @type {import("./index").ReactRuntime} */
export const REACT_18 = {
  version: React.version,
  React,
  jsxRuntime,
  createElement: React.createElement,
  renderToStaticMarkup: ReactDOMServer.renderToStaticMarkup,
};
