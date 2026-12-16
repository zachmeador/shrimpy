import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import type { FileToSend } from "../../contracts/chat/index.ts";

const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const sized = Buffer.alloc(4);
  sized.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([sized, body, check]);
};

const aPngOf = (width: number, height: number, pixels: Buffer): Uint8Array => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]),
  );
};

/** A real PNG, `width` by `height`, all one color, which a picture processor can decode. */
export function aPng(width: number, height: number): Uint8Array {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x7f)]);
  return aPngOf(width, height, deflateSync(Buffer.concat(Array.from({ length: height }, () => row))));
}

/** A real PNG of random pixels, `width` by `height`: it doesn't compress away, so a test has a picture over the size limits. */
export function aNoisyPng(width: number, height: number): Uint8Array {
  const rows = Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), randomBytes(width * 3)]));
  return aPngOf(width, height, deflateSync(Buffer.concat(rows)));
}

export const pngs = (prefix: string, count: number): FileToSend[] =>
  Array.from({ length: count }, (_, index) => ({ name: `${prefix}-${String(index + 1)}.png`, mediaType: "image/png", bytes: aPng(40, 30) }));
