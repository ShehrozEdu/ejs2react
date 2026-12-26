// Public library API of the `ejs2react` package (for `import ... from "ejs2react"`).
// ".js": the published types must also load in projects with Node's own module
// resolution (`"module": "nodenext"`), which needs the extension.
export { CLI_VERSION } from "./version.js";
export { defineConfig } from "./config.js";
export type { Ejs2ReactConfig } from "./config.js";
