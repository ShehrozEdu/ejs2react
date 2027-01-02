export type Answers = Record<string, Record<string, readonly unknown[]>>;
/** The page's props, with a stand-in for each function the server answered. */
export declare function withAnswers(
  props: Record<string, unknown>,
  answers: Answers | undefined,
): Record<string, unknown>;
/** A copy of an object is still that object. */
export declare function sameRef<T extends object>(from: object, to: T): T;
/** A call's arguments, written like the server wrote them. */
export declare function keyOf(args: readonly unknown[]): string;
/** Take the numbers off the data, and remember them. */
export declare function openRefs(value: unknown): unknown;
/**
 * Read the server's JSON. It marks what JSON doesn't have as
 * { "ejs2react:value": "…" }: a BigInt ("5n"), NaN, Infinity, an invalid date.
 */
export declare function parsePage(text: string): unknown;
/** The answers in the server's JSON, if there are any. */
export declare function readAnswers(json: unknown): Answers | undefined;
//# sourceMappingURL=answers.d.ts.map
