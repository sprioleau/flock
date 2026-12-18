import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { removeBackgroundRequestBodySchema } from "./contract";
import { closestAspectRatio, fetchImageBytes, keyPlainBackdrop } from "./removal";

async function productOnWhite() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120">
    <rect width="160" height="120" fill="#ffffff"/><circle cx="80" cy="60" r="35" fill="#2b4c7e"/></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).jpeg().toBuffer());
}

async function busyPhoto() {
  const pixels = Buffer.alloc(100 * 100 * 3);
  for (let index = 0; index < pixels.length; index += 1) {
    pixels[index] = (index * 7919) % 251;
  }
  return new Uint8Array(await sharp(pixels, { raw: { width: 100, height: 100, channels: 3 } }).png().toBuffer());
}

describe("keyPlainBackdrop", () => {
  it("keys a product shot on white without the model", async () => {
    const outcome = await keyPlainBackdrop(await productOnWhite());
    expect(outcome.isKeyed).toBe(true);
    if (!outcome.isKeyed) return;
    const metadata = await sharp(Buffer.from(outcome.base64, "base64")).metadata();
    expect(metadata.format).toBe("png");
    expect(metadata.hasAlpha).toBe(true);
  });

  it("sends a busy backdrop to the redraw path", async () => {
    expect(await keyPlainBackdrop(await busyPhoto())).toEqual({ isKeyed: false, reason: "busy_backdrop" });
  });

  it("refuses bytes that are not an image", async () => {
    expect(await keyPlainBackdrop(new Uint8Array([1, 2, 3]))).toEqual({ isKeyed: false, reason: "unreadable" });
  });
});

describe("fetchImageBytes", () => {
  it("refuses links to local hosts", async () => {
    const outcome = await fetchImageBytes({ url: "http://localhost/secret.png", fetchImpl: () => Promise.reject(new Error("no")) });
    expect(outcome.isFetched).toBe(false);
  });

  it("refuses an image over the size limit before reading it", async () => {
    const fetchImpl = (() =>
      Promise.resolve(new Response("x", { headers: { "content-length": String(16 * 1024 * 1024) } }))) as typeof fetch;
    const outcome = await fetchImageBytes({ url: "https://example.com/big.png", fetchImpl });
    expect(outcome).toEqual({ isFetched: false, message: "The image is too large (15 MB at most)." });
  });
});

describe("closestAspectRatio", () => {
  it("picks the supported proportion nearest the image's own", () => {
    expect(closestAspectRatio({ width: 1000, height: 1000 })).toBe("1:1");
    expect(closestAspectRatio({ width: 1600, height: 820 })).toBe("2:1");
    expect(closestAspectRatio({ width: 800, height: 1060 })).toBe("3:4");
    expect(closestAspectRatio({ width: 1920, height: 1080 })).toBe("16:9");
  });
});

describe("removeBackgroundRequestBodySchema", () => {
  it("needs an image link and nothing else", () => {
    expect(removeBackgroundRequestBodySchema.safeParse({ imageUrl: "https://example.com/a.png" }).success).toBe(true);
    expect(removeBackgroundRequestBodySchema.safeParse({}).success).toBe(false);
    expect(removeBackgroundRequestBodySchema.safeParse({ imageUrl: "ftp://example.com/a.png" }).success).toBe(false);
  });
});
