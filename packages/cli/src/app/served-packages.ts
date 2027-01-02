// Packages the server reads by path: `express.static("node_modules/x/dist")`.

const SOURCE = /\.([cm]?js|[cm]?ts)$/;
// 'node_modules/x', and path.join(__dirname, '../node_modules', '@a/x/dist')
const PATH =
  /node_modules(?:["'`]\s*,\s*["'`]|[\\/]+)((?:@[\w.-]+[\\/]+)?[\w.-]+)/g;
const WHOLE = /["'`/]node_modules[\\/]?["'`]\s*\)/;
const SERVES = /\b(?:static|serveStatic|sendFile)\s*\(/;

/** Which of the server's `dependencies` those are, in alphabetical order. */
export function servedPackages(
  files: ReadonlyMap<string, Uint8Array>,
  dependencies: readonly string[],
): string[] {
  const decoder = new TextDecoder();
  const found = new Set<string>();
  for (const [path, bytes] of files) {
    if (!SOURCE.test(path)) continue;
    const source = decoder.decode(bytes);
    if (!source.includes("node_modules")) continue;
    // express.static("node_modules"): any of them
    if (WHOLE.test(source) && SERVES.test(source))
      return [...dependencies].sort();
    for (const [, name] of source.matchAll(PATH))
      if (name !== undefined) found.add(name.replace(/[\\/]+/g, "/"));
  }
  return dependencies.filter((d) => found.has(d)).sort();
}
