import { describe, expect, it } from "vitest";
import { animateImagesRequestBodySchema } from "./contract";

const frame = "https://example.com/a.png";

describe("animateImagesRequestBodySchema", () => {
  it("takes two to six frames and a frame time from 0.1s to 3s", () => {
    expect(animateImagesRequestBodySchema.safeParse({ frameUrls: [frame, frame], frameMs: 600 }).success).toBe(true);
    expect(animateImagesRequestBodySchema.safeParse({ frameUrls: [frame], frameMs: 600 }).success).toBe(false);
    expect(animateImagesRequestBodySchema.safeParse({ frameUrls: Array(7).fill(frame), frameMs: 600 }).success).toBe(false);
    expect(animateImagesRequestBodySchema.safeParse({ frameUrls: [frame, frame], frameMs: 50 }).success).toBe(false);
    expect(animateImagesRequestBodySchema.safeParse({ frameUrls: [frame, frame], frameMs: 4000 }).success).toBe(false);
  });
});
