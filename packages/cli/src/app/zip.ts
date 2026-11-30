// A small .zip writer (deflate, UTF-8 names), enough for the converted app.
// Node 22 has crc32 and raw deflate built in, so no dependency is needed.
// Format: each file is a local header + data; a central directory lists them.

import { crc32, deflateRawSync } from "node:zlib";

/** 1980-01-01 00:00 in MS-DOS format: fixed, so the same input gives the same zip. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_NAMES = 0x0800;

export function zipFiles(
  files: Iterable<[path: string, data: Uint8Array]>,
): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  let count = 0;

  for (const [path, data] of files) {
    const name = Buffer.from(path, "utf8");
    const deflated = deflateRawSync(data);
    // Already-compressed files (images, fonts) can get bigger: store those
    const stored = deflated.length >= data.length;
    const body = stored ? Buffer.from(data) : deflated;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed (2.0)
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8); // 0 = stored, 8 = deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra field length

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); // central directory header signature
    entry.writeUInt16LE(20, 4); // version made by
    entry.writeUInt16LE(20, 6); // version needed
    entry.writeUInt16LE(UTF8_NAMES, 8);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt16LE(DOS_TIME, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    // extra, comment, disk number, internal/external attributes: all 0
    entry.writeUInt32LE(offset, 42);

    chunks.push(local, name, body);
    central.push(entry, name);
    offset += local.length + name.length + body.length;
    count++;
    if (offset > 0xffffffff || count > 0xffff)
      throw new Error(
        "The app is too big for a plain .zip; write a folder instead.",
      );
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory signature
  end.writeUInt16LE(count, 8); // entries on this disk
  end.writeUInt16LE(count, 10); // entries in total
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16); // where the directory starts
  return Buffer.concat([...chunks, directory, end]);
}
