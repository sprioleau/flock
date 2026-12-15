import { describe, expect, it } from "vitest";
import { readImageHeaderSize } from "./image-header-size";

function ascii(text: string): number[] {
  return [...text].map((character) => character.charCodeAt(0));
}

function uint32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function pngHeader({ width, height, colorType }: { width: number; height: number; colorType: number }): Uint8Array {
  return new Uint8Array([0x89, ...ascii("PNG\r\n\x1a\n"), ...uint32(13), ...ascii("IHDR"), ...uint32(width), ...uint32(height), 8, colorType, 0, 0, 0]);
}

describe("readImageHeaderSize", () => {
  it("reads a PNG's size and whether it has an alpha channel", () => {
    expect(readImageHeaderSize({ bytes: pngHeader({ width: 250, height: 164, colorType: 4 }) })).toEqual({
      format: "png",
      width: 250,
      height: 164,
      hasAlpha: true,
    });
    expect(readImageHeaderSize({ bytes: pngHeader({ width: 1500, height: 1000, colorType: 3 }) })).toMatchObject({
      width: 1500,
      height: 1000,
      hasAlpha: false,
    });
  });

  it("reads a JPEG's size from its frame header past the metadata segments", () => {
    const app1 = [0xff, 0xe1, 0x00, 0x08, ...ascii("Exif\0\0")];
    const frame = [0xff, 0xc2, 0x00, 0x11, 0x08, ...[0x03, 0xe8], ...[0x05, 0xdc], 0x03];
    const bytes = new Uint8Array([0xff, 0xd8, ...app1, ...frame, ...new Array(12).fill(0)]);
    expect(readImageHeaderSize({ bytes })).toEqual({ format: "jpeg", width: 1500, height: 1000 });
  });

  it("reads a GIF's size", () => {
    const bytes = new Uint8Array([...ascii("GIF89a"), 0xf4, 0x01, 0xc8, 0x00]);
    expect(readImageHeaderSize({ bytes })).toEqual({ format: "gif", width: 500, height: 200 });
  });

  it("reads an extended WebP's canvas size", () => {
    const bytes = new Uint8Array([
      ...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii("VP8X"), 10, 0, 0, 0,
      0x10, 0, 0, 0, 0x7f, 0x02, 0x00, 0x2b, 0x01, 0x00,
    ]);
    expect(readImageHeaderSize({ bytes })).toEqual({ format: "webp", width: 640, height: 300, hasAlpha: true });
  });

  it("calls an SVG a drawing with no pixel size", () => {
    const bytes = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(readImageHeaderSize({ bytes })).toEqual({ format: "svg" });
  });

  it("returns null for bytes that are not an image", () => {
    expect(readImageHeaderSize({ bytes: new TextEncoder().encode("<html><body>Not found</body></html>") })).toBeNull();
  });
});
