import { describe, expect, it } from "vitest";
import { convertTemplate } from "../convert";

async function convert(source: string) {
  const r = await convertTemplate({
    entry: "page.ejs",
    load: (p) => (p === "page.ejs" ? source : undefined),
  });
  if (!r.ok) throw new Error(r.error.message);
  return {
    code: r.value.files[0]?.component.code ?? "",
    verified: r.value.report?.verified,
  };
}

describe("attributes inside an <svg>", () => {
  it("names with a colon are written React's way", async () => {
    const { code, verified } = await convert(
      `<svg xmlns:xlink="http://www.w3.org/1999/xlink" xml:space="preserve"><use xlink:href="#a" xlink:title="b"/></svg>`,
    );
    expect(code).toContain('xmlnsXlink="http://www.w3.org/1999/xlink"');
    expect(code).toContain('xlinkTitle="b"');
    expect(verified).toBe(true);
  });

  it("a name React's types don't know goes through a spread", async () => {
    const { code, verified } = await convert(
      `<svg clasversion="1.1" fill="red"></svg>`,
    );
    expect(code).toContain('{...{ clasversion: "1.1" }}');
    expect(code).toContain('fill="red"');
    expect(verified).toBe(true);
  });

  it("means what it means to a browser, however it's written", async () => {
    // HTML reads viewbox as viewBox, and strokeWidth as strokewidth (nothing)
    const { code, verified } = await convert(
      `<svg viewbox="0 0 9 9"><path strokeWidth="2" STROKE-LINECAP="round"/></svg>`,
    );
    expect(code).toContain('viewBox="0 0 9 9"');
    expect(code).toContain('strokewidth: "2"');
    expect(code).toContain('strokeLinecap="round"');
    expect(verified).toBe(true);
  });
});
