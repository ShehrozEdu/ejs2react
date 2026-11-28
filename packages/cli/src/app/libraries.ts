// The library registry (PLAN.md Phase 4, ADR-041): front-end libraries an
// EJS app loads with <script>/<link> tags, how the converted app keeps them
// working, and what React has instead.
//
// Why it matters: React doesn't run a <script src> it renders, so a page's
// jQuery or Bootstrap JS never loads in the new app. Libraries that work
// for the whole document (event delegation, a MutationObserver) are loaded
// once in index.html; libraries that a page has to start itself are listed
// for a person.

/** How a library behaves in a React app. */
export type LibraryKind =
  /** Works on any DOM, whenever it appears: load it once, globally. */
  | "global"
  /** Each page starts it on its elements ($(…).select2()): needs a useEffect. */
  | "per-page"
  /** A stylesheet or font: the page's <link> keeps working. */
  | "style";

export type Library = {
  name: string;
  /** A script or stylesheet URL that loads it (CDN or local file name). */
  url: RegExp;
  /** Its npm package names. */
  npm: readonly string[];
  kind: LibraryKind;
  /** What a React app uses instead, for the report. */
  react?: string;
};

// Listed in load order: a library comes after the ones it needs.
export const LIBRARIES = {
  jquery: {
    name: "jQuery",
    url: /\/jquery(\.slim)?([.-]\d[\w.-]*)?(\.min)?\.js(\?|$)/i,
    npm: ["jquery"],
    kind: "global",
    react:
      "Most jQuery code becomes React state, effects and refs; keep it while pages still use it.",
  },
  popper: {
    name: "Popper",
    url: /\/popper(\.min)?\.js(\?|$)|@popperjs/i,
    npm: ["@popperjs/core", "popper.js"],
    kind: "global",
  },
  bootstrapJs: {
    name: "Bootstrap JS",
    url: /\/bootstrap(\.bundle)?(\.min)?\.js(\?|$)/i,
    npm: [],
    kind: "global",
    react:
      "react-bootstrap (components instead of data-bs-* attributes). Bootstrap 5's data attributes work as they are: it listens on the whole document.",
  },
  bootstrapCss: {
    name: "Bootstrap CSS",
    url: /\/bootstrap(\.min)?\.css(\?|$)/i,
    npm: ["bootstrap"],
    kind: "style",
  },
  fontAwesome: {
    name: "Font Awesome",
    url: /font-?awesome|fontawesome/i,
    npm: ["@fortawesome/fontawesome-free", "font-awesome"],
    kind: "style",
    react: "@fortawesome/react-fontawesome",
  },
  moment: {
    name: "Moment.js",
    url: /\/moment(-with-locales)?(\.min)?\.js(\?|$)/i,
    npm: ["moment"],
    kind: "global",
    react: "date-fns or Day.js, imported where they're used",
  },
  lodash: {
    name: "Lodash",
    url: /\/(lodash|underscore)(\.core)?(\.min)?\.js(\?|$)/i,
    npm: ["lodash", "underscore"],
    kind: "global",
    react: "import the functions from lodash-es where they're used",
  },
  alpine: {
    name: "Alpine.js",
    url: /alpinejs|\/alpine(\.min)?\.js(\?|$)/i,
    npm: ["alpinejs"],
    kind: "global",
    react:
      "React state; Alpine still starts on what React renders (it watches the DOM)",
  },
  htmx: {
    name: "htmx",
    url: /\/htmx(\.min)?\.js(\?|$)|htmx\.org/i,
    npm: ["htmx.org"],
    kind: "per-page",
    react:
      "fetch + state in the component; htmx only sees elements React adds after htmx.process(element)",
  },
  chartJs: {
    name: "Chart.js",
    url: /\/chart(\.umd)?(\.min)?\.js(\?|$)|chart\.js/i,
    npm: ["chart.js"],
    kind: "per-page",
    react: "react-chartjs-2",
  },
  select2: {
    name: "Select2",
    url: /select2/i,
    npm: ["select2"],
    kind: "per-page",
    react: "react-select",
  },
  dataTables: {
    name: "DataTables",
    url: /datatables/i,
    npm: ["datatables.net"],
    kind: "per-page",
    react: "TanStack Table",
  },
} as const satisfies Record<string, Library>;

/** A registry key, e.g. "jquery": the union of the table's keys. */
export type LibraryId = keyof typeof LIBRARIES;

export type DetectedLibrary = {
  id: LibraryId;
  library: Library;
  /** The tags that load it: the URL and the template it's in. */
  tags: { url: string; template: string; type: "script" | "link" }[];
  /** Listed in package.json (dependencies or devDependencies). */
  inPackage: boolean;
};

const TAG =
  /<(script)\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\2[^>]*>|<(link)\b[^>]*?\bhref\s*=\s*(["'])(.*?)\5[^>]*>/gi;

/**
 * The registry's libraries an app uses: from its templates' <script src> and
 * <link href> tags (in document order), and its package.json.
 */
export function detectLibraries(
  templates: ReadonlyMap<string, string>,
  packageDeps: readonly string[],
): DetectedLibrary[] {
  const found = new Map<LibraryId, DetectedLibrary>();
  const entry = (id: LibraryId): DetectedLibrary => {
    let d = found.get(id);
    if (!d) {
      d = { id, library: LIBRARIES[id], tags: [], inPackage: false };
      found.set(id, d);
    }
    return d;
  };
  for (const [template, source] of templates)
    for (const m of source.matchAll(TAG)) {
      const type = m[1] ? "script" : "link";
      const url = (m[3] ?? m[6] ?? "").trim();
      // a URL written by the template (<%= cdn %>/x.js) isn't known here
      if (!url || /<%|\{\{/.test(url)) continue;
      const id = matchUrl(url, type);
      if (id) entry(id).tags.push({ url, template, type });
    }
  for (const dep of packageDeps)
    for (const id of ids())
      if (LIBRARIES[id].npm.some((n) => n === dep)) entry(id).inPackage = true;
  return [...found.values()];
}

function ids(): LibraryId[] {
  // Object.keys gives string[]; the table's own keys are exactly LibraryId
  return Object.keys(LIBRARIES) as LibraryId[];
}

function matchUrl(url: string, type: "script" | "link"): LibraryId | undefined {
  return ids().find((id) => {
    const lib: Library = LIBRARIES[id];
    // a stylesheet entry never matches a script, and the other way round
    if ((lib.kind === "style") !== (type === "link")) return false;
    return lib.url.test(url);
  });
}

/**
 * The <script> tags for index.html: every "global" library's scripts, once,
 * in the order the templates load them (jQuery before its plugins).
 */
export function globalScripts(libraries: readonly DetectedLibrary[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  // the table's order is the load order: jQuery, Popper, then what needs them
  const order = ids();
  const sorted = [...libraries].sort(
    (a, b) => order.indexOf(a.id) - order.indexOf(b.id),
  );
  for (const d of sorted) {
    if (d.library.kind !== "global") continue;
    for (const t of d.tags) {
      if (t.type !== "script" || seen.has(t.url)) continue;
      seen.add(t.url);
      out.push(t.url);
    }
  }
  return out;
}
