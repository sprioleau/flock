import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { createImageCandidateStore, fitImageForCache, type CandidateCache } from "./image-candidates";

function createMapCache(): CandidateCache {
  const entries = new Map<string, unknown>();
  return {
    get: async (key) => entries.get(key) ?? null,
    set: async (key, value) => {
      entries.set(key, value);
    },
    delete: async (key) => {
      entries.delete(key);
    },
  };
}

const image = { base64: "aGVsbG8=", mimeType: "image/png", alt: "A shoe", prompt: "a shoe" };

describe("image candidate store", () => {
  it("returns a candidate only to the person who generated it", async () => {
    const store = createImageCandidateStore({ cache: createMapCache() });
    const candidate = await store.put({ ...image, ownerUserId: "alice" });
    expect((await store.get({ candidateId: candidate.candidateId, ownerUserId: "alice" }))?.alt).toBe("A shoe");
    expect(await store.get({ candidateId: candidate.candidateId, ownerUserId: "bob" })).toBeNull();
  });

  it("forgets a candidate once it is applied", async () => {
    const store = createImageCandidateStore({ cache: createMapCache() });
    const candidate = await store.put({ ...image, ownerUserId: "alice" });
    await store.delete(candidate.candidateId);
    expect(await store.get({ candidateId: candidate.candidateId, ownerUserId: "alice" })).toBeNull();
  });
});

describe("fitting an image into one cache item", () => {
  it("re-encodes an image too big for the cache as a smaller JPEG", async () => {
    const noise = Buffer.alloc(512 * 512 * 3);
    for (let index = 0; index < noise.length; index += 1) {
      noise[index] = Math.floor(Math.random() * 256);
    }
    const png = await sharp(noise, { raw: { width: 512, height: 512, channels: 3 } }).png().toBuffer();
    const base64 = png.toString("base64");
    const fitted = await fitImageForCache({ base64, mimeType: "image/png", maxBase64Length: base64.length / 2 });
    expect(fitted.mimeType).toBe("image/jpeg");
    expect(fitted.base64.length).toBeLessThanOrEqual(base64.length / 2);
  });

  it("passes an image that already fits through untouched", async () => {
    expect(await fitImageForCache({ base64: "aGVsbG8=", mimeType: "image/png" })).toEqual({
      base64: "aGVsbG8=",
      mimeType: "image/png",
    });
  });
});
