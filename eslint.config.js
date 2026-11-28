// @ts-check
import { builtinModules } from "node:module";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import tseslint from "typescript-eslint";

const CORE_IS_BROWSER_SAFE =
  "packages/core must run in the browser (ADR-002). Move Node-only code to packages/cli, or pass the data in.";

export default defineConfig([
  // fixtures/**/expected: generated output kept as snapshots, not our source
  globalIgnores([
    "**/dist/",
    "**/coverage/",
    "fixtures/**/expected/",
    // third-party example apps (input data for the scanner), not our source
    "fixtures/express/**/*.js",
    "fixtures/apps/**",
    // a 15-line JS wrapper that exists only for its own node_modules (React 18, ADR-030)
    "packages/react18/",
    // templates copied into converted apps: the server one is tested by running it
    // (server-runtime.test.ts), the web ones are type-checked inside the generated app
    "packages/cli/runtime/",
    "**/ejs2react-out/",
    ".tmp-out/",
  ]),

  // Base rules for every JS/TS file
  js.configs.recommended,

  // Strict, type-aware TypeScript rules (they use our tsconfig files)
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        // Finds the nearest tsconfig.json for each file automatically.
        // Root config files aren't in any tsconfig, so they get a default one.
        projectService: {
          allowDefaultProject: ["*.js", "*.ts"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Every `switch` over a union (like IR `kind`) must handle every case.
      // A `default:` counts as handling the rest, so switches over big foreign
      // unions (acorn's ~30 statement types) can pick a few. IR switches are
      // still exhaustive: their `default: assertNever(node)` fails `tsc`
      // if a kind is missing.
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true },
      ],
      // `onClick={() => setTab("x")}` is the normal React idiom.
      "@typescript-eslint/no-confusing-void-expression": [
        "error",
        { ignoreArrowShorthand: true },
      ],
      // Numbers in template strings are fine: `line ${loc.line}`
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true },
      ],
    },
  },

  // The browser-safe boundary for core (second guard next to `types: []`)
  {
    files: ["packages/core/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: builtinModules.map((name) => ({
            name,
            message: CORE_IS_BROWSER_SAFE,
          })),
          patterns: [{ group: ["node:*"], message: CORE_IS_BROWSER_SAFE }],
        },
      ],
      "no-restricted-globals": [
        "error",
        ...[
          "process",
          "Buffer",
          "require",
          "__dirname",
          "__filename",
          "global",
        ].map((name) => ({ name, message: CORE_IS_BROWSER_SAFE })),
      ],
    },
  },

  // Plain JS files (like this one) skip the type-aware rules
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Must be last: turns off rules that would fight with Prettier's formatting
  prettier,
]);
