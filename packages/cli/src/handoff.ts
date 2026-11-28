// Handoff mode of the AI fixer (PLAN.md, ADR-033): when ejs2react can't
// convert a template, or its component doesn't render the same, it writes
// ejs2react-fixes.md: a self-contained task for the person's own AI tool.
// Whatever comes back is proven (or not) by `ejs2react verify`.

/** The file `file --handoff` writes, in the working folder. */
export const HANDOFF_FILE = "ejs2react-fixes.md";

export type Fix = {
  /** The page template, "/"-separated, relative to the working folder. */
  template: string;
  /** Why ejs2react couldn't do it: one line per problem. */
  problems: string[];
  /** The page and its partials: path → source. */
  sources: Readonly<Record<string, string>>;
  /** Where the component goes (and where ejs2react's own attempt is, if any). */
  component: string;
  /** ejs2react's own component, when it converted but didn't verify. */
  generated?: string;
  /** Datasets that rendered differently, with what differed. */
  failing?: { name: string; data: unknown; problems: string[] }[];
  /** Sample data: `given` = the person's --data, `write` = the AI writes it. */
  data?: { path: string; given: boolean };
  react: 18 | 19;
  language: "typescript" | "javascript";
};

/** The command that proves the answer. */
export function verifyCommand(fix: Fix): string {
  return [
    "npx ejs2react verify",
    fix.template,
    fix.component,
    ...(fix.data ? ["--data", fix.data.path] : []),
    ...(fix.react === 18 ? ["--react", "18"] : []),
  ].join(" ");
}

export function renderHandoff(fix: Fix): string {
  const lang =
    fix.language === "typescript"
      ? "TypeScript (.tsx, typed props)"
      : "JavaScript (.jsx, no types)";
  const out: string[] = [
    "# ejs2react: one template to convert",
    "",
    "ejs2react converts EJS templates to React and proves the result: it renders the old template and the new component with the same data and compares the DOM. It couldn't do this template on its own, so this is a task for you.",
    "",
    "## Task",
    "",
    `${fix.generated === undefined ? "Write" : "Fix"} \`${fix.component}\`: a React ${fix.react} function component in ${lang}, exported as \`default\`, that takes the template's data as its props and renders **the same HTML** as \`${fix.template}\` for any data.`,
  ];
  if (fix.data && !fix.data.given) {
    out.push(
      "",
      `Also write \`${fix.data.path}\`: a JSON array of 2–4 sample data objects that make the template run every branch (empty and non-empty lists, a missing optional value, text with \`<\`, \`&\`, \`"\` and \`'\`). Each object has a key for every variable the template reads (\`null\` for a missing value): EJS throws on a variable that isn't there.`,
    );
  }
  out.push("", "## Why ejs2react couldn't", "");
  for (const p of fix.problems) out.push(`- ${p}`);

  const [page, ...partials] = Object.entries(fix.sources);
  if (page) out.push("", `## \`${page[0]}\``, "", ...fence("ejs", page[1]));
  if (partials.length > 0) {
    out.push("", "## Partials it includes");
    for (const [path, source] of partials)
      out.push("", `### \`${path}\``, "", ...fence("ejs", source));
  }

  if (fix.generated !== undefined) {
    out.push(
      "",
      `## What ejs2react generated (\`${fix.component}\`)`,
      "",
      ...fence(fix.language === "typescript" ? "tsx" : "jsx", fix.generated),
    );
  }
  if (fix.failing && fix.failing.length > 0) {
    out.push("", "## Where it renders differently");
    for (const f of fix.failing) {
      out.push(
        "",
        `### Dataset "${f.name}"`,
        "",
        ...fence("json", JSON.stringify(f.data, null, 2)),
        "",
        "Old EJS → new React:",
        "",
        ...f.problems.map((p) => `- ${p}`),
      );
    }
  }

  out.push(
    "",
    "## Rules",
    "",
    "- The check compares the rendered DOM: tags, attributes and text must match. Whitespace a browser doesn't show, attribute order and entity spelling don't matter.",
    "- `<%= x %>` prints escaped text: render `{x}`. `<%- x %>` prints raw HTML: use `dangerouslySetInnerHTML`. React prints nothing for `true`, `false`, `null` and `undefined`, where EJS prints `true`/`false`: use `String(x)` when the template prints a boolean.",
    "- Imports: only `react` and relative files next to the component (partials can be their own components there). No other packages.",
    "- Form fields: `defaultValue` / `defaultChecked`, not `value` / `checked` without an `onChange`.",
    "- Don't change the template.",
    "",
    "## Check your answer",
    "",
    ...fence("sh", verifyCommand(fix)),
    "",
    "It prints `✔ Verified` when both render the same for every dataset. Otherwise it lists each difference: fix the component and run it again. After 3 tries, stop and leave a note for a person.",
    "",
  );
  return out.join("\n");
}

/** A fenced code block that survives backticks in the content. */
function fence(lang: string, code: string): string[] {
  const longest = Math.max(
    2,
    ...[...code.matchAll(/`+/g)].map((m) => m[0].length),
  );
  const ticks = "`".repeat(longest + 1);
  return [`${ticks}${lang}`, code.replace(/\n$/, ""), ticks];
}
