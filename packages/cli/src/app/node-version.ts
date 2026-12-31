// The Node.js version the converted app needs: react-router 8 asks for 22.22,
// and the original server may ask for a newer one.

const OURS = "22.22";

/**
 * `engines.node` of the original package.json → the lowest version that runs
 * both. Ranges with alternatives ("^20 || >=24") or without a clear minimum
 * keep ours: the server's own package.json still says what it asks for.
 */
export function minimumNode(engines: unknown): string {
  const wanted =
    typeof engines === "object" && engines !== null && "node" in engines
      ? engines.node
      : undefined;
  if (typeof wanted !== "string") return OURS;
  const m = /^\s*(?:>=|\^|~|=|v)?\s*v?(\d+)(?:\.(\d+))?[.\dx*]*\s*$/.exec(
    wanted,
  );
  if (!m) return OURS;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? 0);
  if (major < 22 || (major === 22 && minor <= 22)) return OURS;
  return minor === 0 ? `${major}` : `${major}.${minor}`;
}
