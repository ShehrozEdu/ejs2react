// What the app's own stylesheets say about the space around and in an
// element. `<a>Edit</a>⏎<form class="row-form">` has a visible space when
// `.row-form { display: inline }`, and none when the form is a block. Only
// these two things are read; everything else in the CSS stays as it is.

/** What an element is like, for its white space. */
export type Spacing = {
  /** "inline": in the line of text; "box": in the line, as one box. */
  display?: "inline" | "box";
  /** `white-space: pre-wrap` and others: line breaks and spaces show. */
  pre?: true;
};

type Rule = Spacing & {
  tag?: string;
  id?: string;
  classes: readonly string[];
};

/** Rules by what an element must have: ".row-form", "#main" or "form". */
export type SpacingRules = ReadonlyMap<string, readonly Rule[]>;

/** One `tag#id.class` of a selector, without `:hover` and `[attributes]`. */
function compound(text: string): Omit<Rule, keyof Spacing> | undefined {
  const plain = text
    .replace(/\[[^\]]*\]/g, "")
    .replace(/(?<!\\)::?[\w-]+(\([^)]*\))?/g, "");
  const tag = /^[a-z][\w-]*/i.exec(plain)?.[0].toLowerCase();
  const id = /#((?:[\w-]|\\.)+)/.exec(plain)?.[1];
  const classes = [...plain.matchAll(/\.((?:[\w-]|\\.)+)/g)].map((m) =>
    (m[1] ?? "").replace(/\\(.)/g, "$1"),
  );
  if (tag === undefined && id === undefined && classes.length === 0)
    return undefined;
  return {
    classes,
    ...(tag === undefined ? {} : { tag }),
    ...(id === undefined ? {} : { id }),
  };
}

function spacingIn(declarations: string): Spacing {
  const display =
    /(?:^|[;\s])display\s*:\s*inline(-(?:block|flex|grid|table))?\s*(?:!|;|$)/i.exec(
      declarations,
    );
  const pre =
    /(?:^|[;\s])white-space\s*:\s*(?:pre|pre-wrap|pre-line|break-spaces)\s*(?:!|;|$)/i.test(
      declarations,
    );
  return {
    ...(display ? { display: display[1] ? "box" : "inline" } : {}),
    ...(pre ? { pre } : {}),
  };
}

/**
 * The rules in this CSS that say something about space. `used`: does any
 * template have this class or id? `.list-inline > li` in a library's CSS says
 * nothing about an app that has no .list-inline.
 */
export function spacingRules(
  css: readonly string[],
  used: (name: string) => boolean = () => true,
): SpacingRules {
  const rules = new Map<string, Rule[]>();
  for (const sheet of css) {
    // the innermost braces: rules inside @media count too
    const text = sheet.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors = "", declarations = ""] of text.matchAll(
      /([^{}]+)\{([^{}]*)\}/g,
    )) {
      const spacing = spacingIn(declarations);
      if (!spacing.display && !spacing.pre) continue;
      for (const selector of selectors.split(",")) {
        if (/::|:(before|after)\b/.test(selector)) continue;
        const parts = selector
          .trim()
          .split(/[\s>+~]+/)
          .map(compound);
        const last = parts.at(-1);
        const names = parts.flatMap((p) => [
          ...(p?.classes ?? []),
          ...(p?.id === undefined ? [] : [p.id]),
        ]);
        if (!last || !names.every(used)) continue;
        const [first] = last.classes;
        const key = first
          ? `.${first}`
          : last.id !== undefined
            ? `#${last.id}`
            : (last.tag ?? "");
        rules.set(key, [...(rules.get(key) ?? []), { ...last, ...spacing }]);
      }
    }
  }
  return rules;
}

/** Tailwind's and Bootstrap's own names for it. */
const PRE_CLASS =
  /(?:^|\s)(?:[\w-]+:)*whitespace-(?:pre|pre-wrap|pre-line|break-spaces)(?=\s|$)/;

/** What the CSS (and its own style) say about this element. */
export function spacingOf(
  rules: SpacingRules,
  tag: string,
  attribute: (name: string) => string,
): Spacing {
  const classes = attribute("class").split(/\s+/).filter(Boolean);
  const id = attribute("id").trim();
  const found: Spacing = {};
  for (const key of [tag, `#${id}`, ...classes.map((c) => `.${c}`)])
    for (const r of rules.get(key) ?? []) {
      if (r.tag !== undefined && r.tag !== tag) continue;
      if (r.id !== undefined && r.id !== id) continue;
      if (!r.classes.every((c) => classes.includes(c))) continue;
      if (r.display) found.display = r.display;
      if (r.pre) found.pre = true;
    }
  const own = spacingIn(attribute("style"));
  if (own.pre || PRE_CLASS.test(attribute("class"))) found.pre = true;
  return found;
}
