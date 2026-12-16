/*
  An image's pixel size from the first bytes of its file, without decoding
  it. Kits scanned before the scan stored sizes, and photos a caller passes
  in, arrive with no width or height; the first few kilobytes are enough to
  tell a hero photo from a 250 by 164 logo cutout or a banner strip.

  PNG, GIF, JPEG and WebP carry their size in the header. An SVG is
  reported as such with no size: it is a drawing, never a photo.
*/

export type ImageHeaderFormat = "png" | "gif" | "jpeg" | "webp" | "svg";

export interface ImageHeaderSize {
  format: ImageHeaderFormat;
  width?: number;
  height?: number;
  /*
    True for a PNG stored with an alpha channel (grey plus alpha or RGBA):
    a cutout or a mark, rarely a photograph.
  */
  hasAlpha?: boolean;
}

function readUint16BigEndian(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readUint32BigEndian(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 24) >>> 0) + (bytes[offset + 1]! << 16) + (bytes[offset + 2]! << 8) + bytes[offset + 3]!;
}

function readUint16LittleEndian(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
}

function hasAscii({ bytes, offset, text }: { bytes: Uint8Array; offset: number; text: string }): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

function readPng(bytes: Uint8Array): ImageHeaderSize | null {
  if (bytes.byteLength < 26 || !hasAscii({ bytes, offset: 12, text: "IHDR" })) {
    return null;
  }
  const colorType = bytes[25]!;
  return {
    format: "png",
    width: readUint32BigEndian(bytes, 16),
    height: readUint32BigEndian(bytes, 20),
    hasAlpha: colorType === 4 || colorType === 6,
  };
}

function readJpeg(bytes: Uint8Array): ImageHeaderSize | null {
  let offset = 2;
  while (offset + 9 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      return { format: "jpeg", height: readUint16BigEndian(bytes, offset + 5), width: readUint16BigEndian(bytes, offset + 7) };
    }
    offset += 2 + readUint16BigEndian(bytes, offset + 2);
  }
  return { format: "jpeg" };
}

function readWebp(bytes: Uint8Array): ImageHeaderSize | null {
  if (bytes.byteLength < 30) {
    return { format: "webp" };
  }
  if (hasAscii({ bytes, offset: 12, text: "VP8 " })) {
    return {
      format: "webp",
      width: readUint16LittleEndian(bytes, 26) & 0x3fff,
      height: readUint16LittleEndian(bytes, 28) & 0x3fff,
    };
  }
  if (hasAscii({ bytes, offset: 12, text: "VP8L" })) {
    const bits = readUint32BigEndian(new Uint8Array([bytes[24]!, bytes[23]!, bytes[22]!, bytes[21]!]), 0);
    return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (hasAscii({ bytes, offset: 12, text: "VP8X" })) {
    return {
      format: "webp",
      width: readUint24LittleEndian(bytes, 24) + 1,
      height: readUint24LittleEndian(bytes, 27) + 1,
      hasAlpha: (bytes[20]! & 0x10) !== 0,
    };
  }
  return { format: "webp" };
}

function isSvgText(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.byteLength, 512))).trimStart().toLowerCase();
  return head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"));
}

/*
  The size the header declares, or null when the bytes are not an image
  this knows (or too few of them arrived).
*/
export function readImageHeaderSize({ bytes, contentType = "" }: { bytes: Uint8Array; contentType?: string }): ImageHeaderSize | null {
  if (bytes.byteLength >= 8 && bytes[0] === 0x89 && hasAscii({ bytes, offset: 1, text: "PNG" })) {
    return readPng(bytes);
  }
  if (bytes.byteLength >= 10 && hasAscii({ bytes, offset: 0, text: "GIF8" })) {
    return { format: "gif", width: readUint16LittleEndian(bytes, 6), height: readUint16LittleEndian(bytes, 8) };
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return readJpeg(bytes);
  }
  if (bytes.byteLength >= 12 && hasAscii({ bytes, offset: 0, text: "RIFF" }) && hasAscii({ bytes, offset: 8, text: "WEBP" })) {
    return readWebp(bytes);
  }
  if (contentType.toLowerCase().startsWith("image/svg") || isSvgText(bytes)) {
    return { format: "svg" };
  }
  return null;
}
