import type { Loc } from "../ir/types";

/** Turns character offsets into `Loc`s (1-based line and column). */
export type Locator = (start: number, end: number) => Loc;

export function createLocator(source: string): Locator {
  // Offsets where each line starts. Line 1 starts at 0.
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") lineStarts.push(i + 1);
  }

  return (start, end) => {
    // Binary search for the last line that starts at or before `start`.
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if ((lineStarts[mid] ?? 0) <= start) lo = mid;
      else hi = mid - 1;
    }
    const lineStart = lineStarts[lo] ?? 0;
    return { line: lo + 1, column: start - lineStart + 1, start, end };
  };
}
