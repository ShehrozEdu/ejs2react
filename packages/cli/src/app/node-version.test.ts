import { expect, it } from "vitest";
import { minimumNode } from "./node-version";

it("the app's own minimum wins when it's newer than ours", () => {
  expect(minimumNode({ node: ">=24.0.0" })).toBe("24");
  expect(minimumNode({ node: "24.x" })).toBe("24");
  expect(minimumNode({ node: "^24.3.1" })).toBe("24.3");
});

it("ours otherwise", () => {
  for (const node of [">=18", "22", "22.22.0", ">=18 <25", "^20 || >=24", "*"])
    expect(minimumNode({ node })).toBe("22.22");
  expect(minimumNode(undefined)).toBe("22.22");
  expect(minimumNode({ npm: ">=9" })).toBe("22.22");
});
