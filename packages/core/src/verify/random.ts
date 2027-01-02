// A page with a random id (`'box' + Math.random()`): EJS makes one per
// request, and so does React per page. To compare the two, both get the same
// "random" number while they render.

/** Run `body` with a `Math.random` that always gives this. */
export function withRandom<T>(value: number, body: () => T): T {
  const original = Math.random;
  Math.random = () => value;
  try {
    return body(); // synchronous, so nothing else notices
  } finally {
    Math.random = original;
  }
}

export const RANDOM = 0.7234567891234;
export const ANOTHER = 0.3198765432198;

/**
 * Is there a random value that's made again each time React draws the page?
 * Those in `useState(() => …)` are made once (generate/component.ts).
 */
export function drawsAtRandom(code: string): boolean {
  return /\bMath\.random\(/.test(
    code.replace(/useState\(\s*\(\) =>[\s\S]*?\);/g, ""),
  );
}
