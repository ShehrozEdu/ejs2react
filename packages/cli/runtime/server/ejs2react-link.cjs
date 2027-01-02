"use strict";
// Added by ejs2react (ADR-066). Your server reads these packages by their
// path (`express.static("node_modules/bootstrap/dist")`), but in a workspace
// npm installs them one level up. After each install, this puts a link where
// your code looks. Usage: node link.cjs <package>...

const fs = require("node:fs");
const path = require("node:path");

const server = path.resolve(__dirname, "..");

/** The package's folder in a node_modules above the server. */
function installed(name) {
  for (
    let dir = path.dirname(server);
    dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    const folder = path.join(dir, "node_modules", name);
    if (fs.existsSync(folder)) return folder;
  }
  return undefined;
}

for (const name of process.argv.slice(2)) {
  const link = path.join(server, "node_modules", name);
  if (fs.existsSync(link)) continue; // installed here (pnpm), or linked before
  const folder = installed(name);
  if (!folder) continue;
  fs.mkdirSync(path.dirname(link), { recursive: true });
  // a link to a folder that's gone
  if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink())
    fs.unlinkSync(link);
  // "junction": on Windows, a link that needs no administrator
  fs.symlinkSync(folder, link, "junction");
}
