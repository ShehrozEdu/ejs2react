import { Command } from "commander";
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

  return program;
}
