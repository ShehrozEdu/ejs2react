// Handoff mode of the AI fixer (PLAN.md, ADR-033): when ejs2react can't
// convert a template, or its component doesn't render the same, it writes
// ejs2react-fixes.md: a self-contained task for the person's own AI tool.
// Whatever comes back is proven (or not) by `ejs2react verify`.

import { formatDiff, type Dataset, type VerifyReport } from "@ejs2react/core";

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
  /** A page of an app `convert` wrote: verified as a fragment, then added to the app. */
  app?: boolean;
};

/** The command that proves the answer. */
export function verifyCommand(fix: Fix): string {
  return [
    "npx ejs2react verify",
    fix.template,
    fix.component,
    ...(fix.app ? ["--app"] : []),
    ...(fix.data ? ["--data", fix.data.path] : []),
    ...(fix.react === 18 ? ["--react", "18"] : []),
  ].join(" ");
}

/** Datasets a component got wrong, with what differed: the "failing" of a Fix. */
export function failingDatasets(
  report: VerifyReport,
  datasets: readonly Dataset[],
): NonNullable<Fix["failing"]> {
  const data = new Map(datasets.map((d) => [d.name, d.data]));
  return report.results.flatMap((r) => {
    switch (r.status) {
      case "different":
        return [
          {
            name: r.name,
            data: data.get(r.name),
            problems: r.diffs.map(formatDiff),
          },
        ];
      case "react-failed":
        return [
          { name: r.name, data: data.get(r.name), problems: [r.issue.message] },
        ];
      case "equal":
      case "old-page":
      case "skipped":
        return [];
      default: {
        const never: never = r;
        return never;
      }
    }
  });
}

/**
 * The task as Markdown. "files" (default): for a person's AI tool, which
 * writes files and runs `verify`. "chat": the prompt of the built-in fixer,
 * which wants code blocks back and checks them itself.
 */
export function renderHandoff(
  fix: Fix,
  answer: "files" | "chat" = "files",
): string {
  const chat = answer === "chat";
  const block = fix.language === "typescript" ? "tsx" : "jsx";
  const lang =
    fix.language === "typescript"
      ? "TypeScript (.tsx, typed props)"
      : "JavaScript (.jsx, no types)";
  const what = fix.app ? "page" : "template";
  const out: string[] = [
    `# ejs2react: one ${what} to convert`,
    "",
    `ejs2react converts EJS templates to React and proves the result: it renders the old template and the new component with the same data and compares the DOM. It couldn't do this ${what} on its own, so this is a task for you.`,
    "",
    "## Task",
    "",
    `${fix.generated === undefined ? "Write" : "Fix"} \`${fix.component}\`: a React ${fix.react} function component in ${lang}, exported as \`default\`, that takes the template's data as its props and renders **the same HTML** as \`${fix.template}\` for any data.`,
  ];
  if (fix.app)
    out.push(
      "",
      `It's a page of a React app (Vite + React, data from the Express API), so the app supplies \`<html>\`, \`<head>\` and \`<body>\`: render what's inside them.${fix.react === 19 ? " `<title>`, `<meta>` and `<link>` can stay in the component; React puts them in the head." : ""}`,
    );
  if (fix.data && !fix.data.given) {
    out.push(
      "",
      `Also ${chat ? "give the sample data" : `write \`${fix.data.path}\``}: a JSON array of 2–4 sample data objects that make the template run every branch (empty and non-empty lists, a missing optional value, text with \`<\`, \`&\`, \`"\` and \`'\`). Each object has a key for every variable the template reads (\`null\` for a missing value): EJS throws on a variable that isn't there.`,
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
      ...fence(block, fix.generated),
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
    chat
      ? "- One file: import only from `react` (write partials as functions in the same file). No other packages."
      : "- Imports: only `react` and relative files next to the component (partials can be their own components there). No other packages.",
    "- Form fields: `defaultValue` / `defaultChecked`, not `value` / `checked` without an `onChange`.",
    "- Don't change the template.",
  );
  if (chat) {
    out.push(
      "",
      "## Answer",
      "",
      `Reply with the whole component in one \`\`\`${block} block${fix.data && !fix.data.given ? ", then the data in one ```json block" : ""}. No other text. ejs2react checks the answer and tells you what still differs.`,
      "",
    );
    return out.join("\n");
  }
  out.push(
    "",
    "## Check your answer",
    "",
    ...fence("sh", verifyCommand(fix)),
    "",
    `It prints \`✔ Verified\` when both render the same for every dataset. Otherwise it lists each difference: fix the component and run it again. After 3 tries, stop and leave a note for a person.${fix.app ? " Once it verifies, `--app` adds the page to the app if it isn't there yet (`views` file and the server's field list): the server then sends exactly the fields your data has, so give every field the template reads a real value somewhere in the data." : ""}`,
    "",
  );
  return out.join("\n");
}

/** One task file per page, for `convert --handoff`. */
export type PageTask = { file: string; fix: Fix };

/** ejs2react-fixes.md of a converted app: the list of tasks. */
export function renderHandoffIndex(tasks: readonly PageTask[]): string {
  return [
    "# ejs2react: pages for your AI tool",
    "",
    `ejs2react converted this app but couldn't convert or prove ${tasks.length} page(s). Each task below is self-contained: give it to your AI tool, then run its check command from this folder. The check renders the old EJS and the new page with the same data and prints \`✔ Verified\` only when the DOM is the same.`,
    "",
    ...tasks.map(
      (t) =>
        `- [ ] [\`${t.fix.template}\`](${t.file}): ${t.fix.generated === undefined ? "not converted" : "renders differently"}. Check: \`${verifyCommand(t.fix)}\``,
    ),
    "",
    "When every page verifies, run `npx ejs2react check` to compare the old and the new app in a browser.",
    "",
  ].join("\n");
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
