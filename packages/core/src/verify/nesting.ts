// React's HTML is compared as a browser would read it. But in the browser
// React doesn't write HTML: it makes the elements itself, one in the other. A
// browser reading `<p><pre>` ends the <p> first; React puts the <pre> in it.
// So the comparison only holds when reading React's HTML moves nothing. (It's
// given React's own elements: raw HTML is read by the browser in both pages.)

import {
  parse,
  parseFragment,
  type DefaultTreeAdapterTypes as P5,
} from "parse5";
import { isDocument } from "./normalize";

/** What a browser would move in this HTML, in words; undefined: nothing. */
export function movedByBrowser(html: string): string | undefined {
  const written = asWritten(html);
  const root = isDocument(html) ? parse(html) : parseFragment(html);
  return difference(written, plain(root.childNodes), []);
}

type Plain = { tag: string; children: Plain[] };

/** Elements a browser adds itself: not something that moved. */
const ADDED = new Set(["html", "head", "body"]);

function difference(
  written: readonly Plain[],
  read: readonly Plain[],
  path: readonly string[],
): string | undefined {
  for (let i = 0; i < Math.max(written.length, read.length); i++) {
    const a = written[i];
    const b = read[i];
    if (a && b && a.tag === b.tag) {
      const inner = difference(a.children, b.children, [...path, a.tag]);
      if (inner) return inner;
      continue;
    }
    const at = path.length > 0 ? ` in <${path.slice(-3).join("> <")}>` : "";
    return a
      ? `<${a.tag}>${at} isn't allowed there`
      : `a browser adds a <${b?.tag ?? "?"}>${at}`;
  }
  return undefined;
}

// ── as a browser reads it ──────────────────────────────────────────────────

function plain(nodes: readonly P5.ChildNode[]): Plain[] {
  return nodes.flatMap((n): Plain[] => {
    if (!("tagName" in n)) return [];
    const kids = "content" in n ? n.content.childNodes : n.childNodes;
    const children = plain(kids);
    const tag = n.tagName.toLowerCase();
    return ADDED.has(tag) ? children : [{ tag, children }];
  });
}

// ── as written: each end tag closes the last one open ──────────────────────

const TAG =
  /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const TEXT_ONLY =
  /^(script|style|textarea|title|noscript|iframe|noembed|noframes|xmp)$/;
const VOID =
  /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;

function asWritten(html: string): Plain[] {
  const root: Plain = { tag: "", children: [] };
  const open: Plain[] = [root];
  TAG.lastIndex = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    const [, end, name, attrs = ""] = m;
    if (name === undefined) continue;
    const tag = name.toLowerCase();
    if (end) {
      if (open.length > 1) open.pop(); // always the right one: React wrote it
      continue;
    }
    const el: Plain = { tag, children: [] };
    open.at(-1)?.children.push(el);
    if (VOID.test(tag) || attrs.endsWith("/")) continue;
    open.push(el);
    const inSvg = open.some((e) => e.tag === "svg");
    if (TEXT_ONLY.test(tag) && !(inSvg && /^(title|style)$/.test(tag))) {
      const close = html.toLowerCase().indexOf(`</${tag}`, TAG.lastIndex);
      if (close >= 0) TAG.lastIndex = close;
    }
  }
  return withoutAdded(root.children);
}

const withoutAdded = (nodes: readonly Plain[]): Plain[] =>
  nodes.flatMap((n) => {
    const children = withoutAdded(n.children);
    return ADDED.has(n.tag) ? children : [{ tag: n.tag, children }];
  });
