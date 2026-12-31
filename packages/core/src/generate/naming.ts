// Component names from template paths.

/**
 * Names that the page's own code may need: a component `Date` (date.ejs)
 * would hide the real one, and `new Date()` would fail.
 */
const TAKEN = new Set([
  "Array",
  "Boolean",
  "Date",
  "Fragment",
  "Intl",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "URL",
]);

/** "views/partials/user-card.ejs" → "UserCard" */
export function componentName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  const base = file.replace(/\.[^.]+$/, "");
  const name = base
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
  if (name === "") return "Template";
  if (TAKEN.has(name)) return `${name}View`;
  return /^[0-9]/.test(name) ? `Page${name}` : name;
}
