// Component names from template paths.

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
  return /^[0-9]/.test(name) ? `Page${name}` : name;
}
