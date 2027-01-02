// The browser's copy (runtime/web/src/ejs2react/answers.ts) goes into the
// converted app; refs.ts is what the proof uses. Both must read the server's
// JSON in the same way, or the proof is about something else.
import { describe, expect, it } from "vitest";
import * as browser from "../../runtime/web/src/ejs2react/answers";
import * as proof from "./refs";

const ref = (n: number, value: unknown) => ({ "ejs2react:ref": n, value });
const standIn = (n: number) => () => n;

describe.each([
  ["the browser's", browser],
  ["the proof's", proof],
])("%s way to read the server's JSON", (_name, side) => {
  const open = (value: unknown): unknown => side.openRefs(value, standIn);

  it("takes the numbers off, and writes them in a call's key", () => {
    const user = open(ref(3, { name: "Ann", tags: ref(4, ["a"]) }));
    expect(user).toEqual({ name: "Ann", tags: ["a"] });
    expect(side.keyOf([user, { big: true }, "x", undefined])).toBe(
      '[{"ejs2react:ref":3},{"big":true},"x",null]',
    );
    const copy = side.sameRef(user as object, { ...(user as object) });
    expect(side.keyOf([copy])).toBe('[{"ejs2react:ref":3}]');
  });

  it("gives an object its own functions back, and dates", () => {
    const plugin = open({
      cover: { "ejs2react:method": 7 },
      at: { "ejs2react:date": "2026-01-02T00:00:00.000Z" },
      scan: { "ejs2react:function": true },
    }) as Record<string, unknown>;
    expect((plugin.cover as () => unknown)()).toBe(7);
    expect(plugin.at).toEqual(new Date("2026-01-02T00:00:00.000Z"));
    expect(plugin.scan).toBeTypeOf("function");
    expect(plugin.scan as () => unknown).toThrow(/only exists on the server/);
  });

  it("opens a date, and leaves an empty text or any other as it is", () => {
    const now = new Date(0);
    expect(side.openDate(now.toISOString())).toEqual(now);
    for (const text of ["", "soon", "2026-01-02", null, 5])
      expect(side.openDate(text)).toBe(text);
  });
});

it("a stand-in handed on is known by its name", () => {
  const { t } = browser.withAnswers({}, { t: {} });
  const named = proof.withName("t", () => "");
  for (const key of [browser.keyOf([t]), proof.keyOf([named])])
    expect(key).toBe('[{"ejs2react:named":"t"}]');
  // one that isn't, and nobody asks with
  expect(proof.keyOf([() => ""])).toBe("[null]");
});

it("the functions of an object: what they answered is under their number", () => {
  const answers = {
    "#0": { '[{"ejs2react:ref":1}]': [{ url: "/a.png" }] },
    plugin: { '["vinyl"]': [{ cover: { "ejs2react:method": 0 } }] },
  };
  const props = browser.withAnswers({}, answers);
  expect(props).not.toHaveProperty("#0");
  const plugin = (props.plugin as (kind: string) => unknown)("vinyl");
  const item = browser.openRefs(ref(1, {}), browser.methodsIn(answers));
  expect((plugin as { cover: (item: unknown) => unknown }).cover(item)).toEqual(
    { url: "/a.png" },
  );
});
