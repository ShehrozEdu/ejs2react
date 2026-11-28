import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig, type Options } from "tsup";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

type Plugin = NonNullable<Options["esbuildPlugins"]>[number];

/**
 * @ejs2react/react18 is bundled with its own React 18 (ADR-030). Its
 * `react`/`react-dom` imports (and react-dom's own `require("react")`) must
 * resolve inside packages/react18, not to the CLI's external React 19.
 */
const fromReact18 = createRequire(
  new URL("../react18/index.js", import.meta.url),
);
const REACT_IMPORT = /^react(-dom)?(\/.*)?$/;
const bundleReact18: Plugin = {
  name: "bundle-react-18",
  setup(build) {
    build.onResolve(
      { filter: REACT_IMPORT },
      (args) =>
        /[\\/]react18[\\/]/.test(args.importer)
          ? { path: fromReact18.resolve(args.path) } // bundled: React 18
          : { path: args.path, external: true }, // the CLI's React 19
    );
  },
};

export default defineConfig({
  entry: {
    index: "src/index.ts", // library API
    cli: "src/cli.ts", // the `bin` (its #! line makes tsup mark it executable)
  },
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  dts: false, // .d.ts files come from `tsc -b` (ADR-012)
  // Bundle core into the CLI, so only `ejs2react` is published (ADR-012).
  // `dependencies` (like commander) stay external and npm installs them.
  // React is listed too, so tsup's external rule skips it and the plugin
  // decides: React 18 inside @ejs2react/react18 is bundled, the rest stays
  // the CLI's external React 19.
  noExternal: ["@ejs2react/core", "@ejs2react/react18", REACT_IMPORT],
  esbuildPlugins: [bundleReact18],
  // React 18 is CommonJS and calls require("stream"); an ES module has no
  // `require`, so give the bundle one (esbuild's shim uses it when present).
  banner: {
    js: 'import { createRequire as __ejs2reactRequire } from "node:module";\nconst require = __ejs2reactRequire(import.meta.url);',
  },
  define: {
    __CLI_VERSION__: JSON.stringify(pkg.version),
  },
});
