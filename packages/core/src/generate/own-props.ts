// React keeps `key` and `ref` for itself: a component never gets a prop with
// one of these names. A page with a `key` in its data gets it as `key_`.

const REACTS_OWN: ReadonlySet<string> = new Set(["key", "ref"]);

/** The prop a name of the page's data is: "title", but "key_". */
export const propName = (name: string): string =>
  REACTS_OWN.has(name) ? `${name}_` : name;

/** Data as props. (The same as `asProps` in the app's answers.ts.) */
export function asProps(
  data: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).map(([name, value]) => [propName(name), value]),
  );
}
