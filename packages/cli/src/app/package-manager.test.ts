import { describe, expect, it } from "vitest";
import {
  detectPackageManager,
  rootScripts,
  unusedPackageManagers,
  workspaceFiles,
} from "./package-manager";

const has =
  (...files: string[]) =>
  (f: string) =>
    files.includes(f);

describe("detectPackageManager", () => {
  it("reads the lockfile; the packageManager field wins", () => {
    expect(detectPackageManager(has("package-lock.json"))).toBe("npm");
    expect(detectPackageManager(has("pnpm-lock.yaml"))).toBe("pnpm");
    expect(detectPackageManager(has("yarn.lock", "package-lock.json"))).toBe(
      "yarn",
    );
    expect(detectPackageManager(has("bun.lockb"))).toBe("bun");
    expect(detectPackageManager(has())).toBeUndefined();
    expect(detectPackageManager(has("package-lock.json"), "pnpm@10.12.1")).toBe(
      "pnpm",
    );
  });
});

describe("the converted app's scripts and files", () => {
  const server = { dir: "apps/server", name: "shop-server" };
  const web = { dir: "apps/web", name: "shop-web" };

  it("npm: workspaces with -w", () => {
    expect(rootScripts("npm", server, web)).toEqual({
      dev: 'concurrently -n server,web -c blue,magenta "npm run dev -w apps/server" "npm run dev -w apps/web"',
      build: "npm run build -w apps/web",
      start: "npm run start -w apps/server",
      typecheck: "npm run typecheck -w apps/web",
    });
    expect(workspaceFiles("npm", ["apps/server", "apps/web"]).size).toBe(0);
  });

  it("pnpm: --filter, and pnpm-workspace.yaml", () => {
    expect(rootScripts("pnpm", server, web).build).toBe(
      "pnpm --filter ./apps/web run build",
    );
    expect(workspaceFiles("pnpm", ["apps/server", "apps/web"])).toEqual(
      new Map([
        ["pnpm-workspace.yaml", "packages:\n  - apps/server\n  - apps/web\n"],
      ]),
    );
  });

  it("yarn: workspaces by package name, and node_modules (not Plug'n'Play)", () => {
    expect(rootScripts("yarn", server, web).start).toBe(
      "yarn workspace shop-server run start",
    );
    expect(workspaceFiles("yarn", [])).toEqual(
      new Map([[".yarnrc.yml", "nodeLinker: node-modules\n"]]),
    );
  });
});

describe("unusedPackageManagers", () => {
  it("npm in the app's own packages would replace the real npm in scripts", () => {
    const listed = {
      express: "^4",
      npm: "^6.14.7",
      yarn: "^1",
      "npm-run": "1",
    };
    expect(unusedPackageManagers(listed, ["express"])).toEqual(["npm", "yarn"]);
    // code that calls it needs it
    expect(unusedPackageManagers(listed, ["npm"])).toEqual(["yarn"]);
    expect(unusedPackageManagers({ express: "^4" }, [])).toEqual([]);
  });
});
