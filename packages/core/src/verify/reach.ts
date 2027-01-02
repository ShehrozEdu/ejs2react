// What the proof really saw. A page is proven with made-up data, and a part of
// it that no data gets to (`<% if (entry.ready && !entry.empty) { %>`) isn't
// proven at all. This counts the blocks and partials each dataset enters,
// and looks for more data while some are missing (ADR-080).

import ejs from "ejs";
import type { Frame } from "../parsers/layout";
import { normalizePath } from "../paths";
import type { Dataset } from "../testdata/make";
import { RANDOM, withRandom } from "./random";
import { renderEjs, type TemplateFiles } from "./render-ejs";

/** A part of a template that no data in the proof got to. */
export type Missed = { file: string; line?: number };

/** `<% … { %>`: what follows is only there when the code gets to it. */
const SCRIPTLET = /<%(?![%=#-])_?([\s\S]*?)[-_]?%>/g;
/** Data to try, and how many in a row may bring nothing before it stops. */
const MAX_TRIES = 1200;
const MAX_IN_VAIN = 250;

/** Each conversion's own names in the cache EJS keeps. */
let conversions = 0;

export class Reach {
  /** A block ("views/a.ejs:120", its place) or a partial ("views/b.ejs"). */
  private readonly all = new Map<string, Missed>();
  private readonly files: TemplateFiles;
  private readonly seen = new Map<string, ReadonlySet<string>>();

  constructor(
    private readonly entry: string,
    files: TemplateFiles,
    private readonly frame?: Frame,
  ) {
    const marked: Record<string, string> = {};
    for (const [path, source] of Object.entries(files)) {
      const file = normalizePath(path);
      if (file !== normalizePath(entry) && file !== frame?.path)
        this.all.set(file, { file });
      marked[file] = this.mark(file, source);
    }
    this.files = marked;
  }

  /** The template, telling `__reach` about each block it enters. */
  private mark(file: string, source: string): string {
    return source.replace(SCRIPTLET, (tag, code: string, at: number) => {
      const text = code.trimEnd();
      // (nothing may stand between `switch (x) {` and its first case)
      if (!text.endsWith("{") || /\bswitch\s*\([^{}]*\)\s*\{$/.test(text))
        return tag;
      const id = `${file}:${at}`;
      const line = source.slice(0, at).split("\n").length;
      this.all.set(id, { file, line });
      const end = tag.lastIndexOf("{") + 1;
      return `${tag.slice(0, end)} __reach(${JSON.stringify(id)}); ${tag.slice(end).trimStart()}`;
    });
  }

  /**
   * The datasets, and others that get to a part none of those did. `make`:
   * new data, or `from` with something in it changed.
   */
  more(
    datasets: readonly Dataset[],
    make: (seed: number, from?: Dataset) => Dataset,
  ): readonly Dataset[] {
    const keep = `reach-${(conversions += 1)}:`;
    const got = new Set<string>();
    const isNew = (d: Dataset): boolean => {
      const entered = this.enter(d, keep);
      const before = got.size;
      for (const id of entered) got.add(id);
      this.seen.set(d.name, entered);
      return got.size > before;
    };
    for (const d of datasets) isNew(d);
    const found: Dataset[] = [];
    let inVain = 0;
    for (
      let seed = 1;
      got.size < this.all.size && seed <= MAX_TRIES && inVain < MAX_IN_VAIN;
      seed += 1
    ) {
      // one in four all new; the others from what got furthest last
      const from = [...datasets, ...found].slice(-8);
      const d = make(
        seed,
        seed % 4 === 0 ? undefined : from[seed % from.length],
      );
      if (isNew(d)) {
        found.push(d);
        inVain = 0;
      } else inVain += 1;
    }
    for (const file of Object.keys(this.files)) ejs.cache.remove(keep + file);
    return [...datasets, ...this.fewest(datasets, found)];
  }

  /** Of those found, enough to get to all that they get to together. */
  private fewest(
    datasets: readonly Dataset[],
    found: readonly Dataset[],
  ): Dataset[] {
    const partsOf = (d: Dataset): ReadonlySet<string> =>
      this.seen.get(d.name) ?? new Set();
    const got = new Set(datasets.flatMap((d) => [...partsOf(d)]));
    const left = new Set(found);
    const out: Dataset[] = [];
    for (;;) {
      let best: Dataset | undefined;
      let most = 0;
      for (const d of left) {
        const more = [...partsOf(d)].filter((id) => !got.has(id)).length;
        if (more > most) [best, most] = [d, more];
      }
      if (!best) return out;
      for (const id of partsOf(best)) got.add(id);
      left.delete(best);
      out.push(best);
    }
  }

  /** The parts this data gets to; none when EJS fails on it. */
  private enter(d: Dataset, name: string): ReadonlySet<string> {
    const entered = new Set<string>();
    const html = withRandom(RANDOM, () =>
      renderEjs(
        this.entry,
        this.files,
        { ...copy(d.data), __reach: (id: string) => void entered.add(id) },
        this.frame,
        { name, included: (path) => void entered.add(path) },
      ),
    );
    // an object printed as text: no page means to, so the data makes no sense
    return html.ok && !html.value.includes("[object Object]")
      ? entered
      : new Set();
  }

  /** What no dataset that was proven equal got to. */
  missed(results: readonly { name: string; status: string }[]): Missed[] {
    const proven = new Set(
      results
        .filter((r) => r.status === "equal")
        .flatMap((r) => [...(this.seen.get(r.name) ?? [])]),
    );
    return [...this.all].flatMap(([id, part]) => (proven.has(id) ? [] : part));
  }
}

/** A template may change its data (`list.sort()`). */
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v: unknown) => copy(v)) as T;
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, copy(v)]),
    ) as T;
  return value;
}
