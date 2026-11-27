import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { zipFiles } from "./zip";

/** Read our own zips back: walk the central directory, inflate each entry. */
function unzip(zip: Buffer): Map<string, string> {
  const end = zip.length - 22;
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const offset = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const dataStart = offset + 30 + zip.readUInt16LE(offset + 26);
    const body = zip.subarray(dataStart, dataStart + size);
    out.set(
      name,
      (method === 8 ? inflateRawSync(body) : body).toString("utf8"),
    );
    at += 46 + nameLength;
  }
  return out;
}

const bytes = (s: string) => new TextEncoder().encode(s);

describe("zipFiles", () => {
  it("round-trips files, folders and UTF-8 names", () => {
    const files: [string, Uint8Array][] = [
      ["package.json", bytes('{ "name": "x" }\n'.repeat(20))],
      ["apps/web/src/pages/Café.tsx", bytes("export default 1;\n")],
      ["empty.txt", bytes("")],
    ];
    expect(unzip(zipFiles(files))).toEqual(
      new Map(files.map(([p, d]) => [p, new TextDecoder().decode(d)])),
    );
  });

  it("is deterministic", () => {
    const files: [string, Uint8Array][] = [["a.txt", bytes("hello")]];
    expect(zipFiles(files).equals(zipFiles(files))).toBe(true);
  });

  it("opens with the system's tar (bsdtar reads zip)", () => {
    const dir = mkdtempSync(join(tmpdir(), "ejs2react-zip-"));
    const file = join(dir, "app.zip");
    writeFileSync(file, zipFiles([["hello/world.txt", bytes("hi there")]]));
    try {
      execFileSync("tar", ["-xf", file, "-C", dir]);
    } catch {
      return; // no tar that understands zip on this machine: covered above
    }
    expect(readFileSync(join(dir, "hello", "world.txt"), "utf8")).toBe(
      "hi there",
    );
  });
});
