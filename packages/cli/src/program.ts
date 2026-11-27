import { Command } from "commander";
import { runCheck } from "./commands/check";
import { runConvert } from "./commands/convert";
import { runFile, type Io } from "./commands/file";
import { CLI_VERSION } from "./version";

/**
 * Builds the `ejs2react` command-line program.
 * A function (not a module-level object) so each test gets a fresh program.
 * `io` lets tests capture output; by default it prints to the console.
 */
export function createProgram(
  io: Io = {
    cwd: process.cwd(),
    print: (line) => {
      console.log(line);
    },
  },
): Command {
  const program = new Command();

  program
    .name("ejs2react")
    .description(
      "Migrate Express + EJS apps to React, and prove the converted pages render the same.",
    )
    .version(CLI_VERSION, "-v, --version", "print the version")
    .helpOption("-h, --help", "show help")
    .action(() => {
      program.help();
    });

  program
    .command("file")
    .description(
      "convert one EJS template (and its partials) to React, then verify it",
    )
    .argument("<template>", "path to the .ejs page")
    .option(
      "-d, --data <json>",
      "sample data: a JSON object, or an array of objects (default: generated)",
    )
    .option("-o, --out <dir>", "where to write the .tsx files", "ejs2react-out")
    .option("--no-verify", "skip rendering and comparing old vs new")
    .option("--no-typecheck", "skip type-checking the generated code")
    .action(
      async (
        template: string,
        opts: {
          data?: string;
          out: string;
          verify: boolean;
          typecheck: boolean;
        },
      ) => {
        process.exitCode = await runFile(template, opts, io);
      },
    );

  program
    .command("convert")
    .description(
      "convert a whole Express + EJS app to React + an Express API, verify every page, and write MIGRATION_REPORT.html",
    )
    .argument("[dir]", "the app's folder", ".")
    .option(
      "-o, --out <path>",
      "a folder, or a path ending in .zip",
      "ejs2react-app",
    )
    .option("--no-verify", "skip rendering and comparing old vs new")
    .option("--force", "write into an output folder that isn't empty")
    .option(
      "--check",
      "then install, type-check and build the new app, and compare every page with the old one in a browser",
    )
    .action(
      async (
        dir: string,
        opts: {
          out: string;
          verify: boolean;
          force?: boolean;
          check?: boolean;
        },
      ) => {
        process.exitCode = await runConvert(
          dir,
          {
            out: opts.out,
            verify: opts.verify,
            force: opts.force ?? false,
            check: opts.check ?? false,
          },
          io,
        );
      },
    );

  program
    .command("check")
    .description(
      "on an app `convert` wrote: install, type-check and build it, then compare every page of the old and the new app in a browser",
    )
    .argument("[dir]", "the converted app's folder", ".")
    .option("--no-build", "skip npm install, typecheck and build")
    .option("--max-pages <n>", "how many pages to visit at most", "30")
    .action(async (dir: string, opts: { build: boolean; maxPages: string }) => {
      const maxPages = Number(opts.maxPages);
      if (!Number.isInteger(maxPages) || maxPages < 1) {
        io.print("✘ --max-pages needs a whole number of 1 or more.");
        process.exitCode = 2;
        return;
      }
      process.exitCode = await runCheck(
        dir,
        { build: opts.build, maxPages },
        io,
      );
    });

  return program;
}
