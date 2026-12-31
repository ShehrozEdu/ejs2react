// Setup question 9 (ADR-043): the converted app uses the package manager the
// original project uses, found from its lockfile. The root package.json's
// scripts, the workspace setup and `ejs2react check`'s commands follow it.

export const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn"] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** A workspace of the converted app: its folder and its package name. */
export type Workspace = { dir: string; name: string };

type Commands = {
  install: string;
  /** Run a root script. */
  run: (script: string) => string;
  /** Run a script in one workspace. */
  inWorkspace: (ws: Workspace, script: string) => string;
};

export const COMMANDS = {
  npm: {
    install: "npm install --no-audit --no-fund",
    run: (s) => `npm run ${s}`,
    inWorkspace: (ws, s) => `npm run ${s} -w ${ws.dir}`,
  },
  pnpm: {
    install: "pnpm install",
    run: (s) => `pnpm run ${s}`,
    inWorkspace: (ws, s) => `pnpm --filter ./${ws.dir} run ${s}`,
  },
  yarn: {
    // Yarn 1 enforces `engines` (Node 22.22+), where npm and pnpm only warn
    install: "yarn install",
    run: (s) => `yarn run ${s}`,
    inWorkspace: (ws, s) => `yarn workspace ${ws.name} run ${s}`,
  },
} satisfies Record<PackageManager, Commands>;

/** Lockfiles, in the order they're checked. */
const LOCKFILES: readonly [string, PackageManager | "bun"][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
];

/**
 * The package manager a project uses, from its lockfile (or the
 * `packageManager` field). Bun isn't supported yet: it's reported, and npm
 * is used.
 */
export function detectPackageManager(
  has: (file: string) => boolean,
  packageManagerField?: string,
): PackageManager | "bun" | undefined {
  const field = /^(npm|pnpm|yarn|bun)@/.exec(packageManagerField ?? "")?.[1];
  if (
    field === "npm" ||
    field === "pnpm" ||
    field === "yarn" ||
    field === "bun"
  )
    return field;
  return LOCKFILES.find(([file]) => has(file))?.[1];
}

/**
 * Package managers listed as an app's own packages and not used by its code.
 * One of those is put in node_modules/.bin, where a script finds it before
 * the real one. npm 6 doesn't know `-w`, so `npm run dev` would run itself
 * again and again (ADR-068).
 */
export function unusedPackageManagers(
  listed: Readonly<Record<string, string>>,
  imported: readonly string[],
): string[] {
  return PACKAGE_MANAGERS.filter((m) => m in listed && !imported.includes(m));
}

/** The root package.json's scripts for the converted app. */
export function rootScripts(
  pm: PackageManager,
  server: Workspace,
  web: Workspace,
  /** Next.js serves the pages itself, so `start` runs both (ADR-045). */
  nextjs = false,
  /** A TypeScript server that `start` runs compiled (ADR-061). */
  buildServer = false,
): Record<string, string> {
  const c = COMMANDS[pm];
  const both = (script: string) =>
    `concurrently -n server,web -c blue,magenta "${c.inWorkspace(server, script)}" "${c.inWorkspace(web, script)}"`;
  return {
    dev: both("dev"),
    build: [...(buildServer ? [server] : []), web]
      .map((w) => c.inWorkspace(w, "build"))
      .join(" && "),
    start: nextjs ? both("start") : c.inWorkspace(server, "start"),
    typecheck: c.inWorkspace(web, "typecheck"),
  };
}

/** Files a package manager needs at the app's root, besides package.json. */
export function workspaceFiles(
  pm: PackageManager,
  dirs: readonly string[],
): Map<string, string> {
  switch (pm) {
    case "npm":
      return new Map();
    case "pnpm":
      // pnpm reads workspaces from here, not from package.json
      return new Map([
        [
          "pnpm-workspace.yaml",
          `packages:\n${dirs.map((d) => `  - ${d}\n`).join("")}`,
        ],
      ]);
    case "yarn":
      // Yarn 2+ would use Plug'n'Play: Vite and Express want node_modules
      return new Map([[".yarnrc.yml", "nodeLinker: node-modules\n"]]);
    default: {
      const never: never = pm;
      return never;
    }
  }
}
