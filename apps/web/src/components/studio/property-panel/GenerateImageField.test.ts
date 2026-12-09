import { describe, expect, it } from "vitest";
import { isRealImageSrc } from "./GenerateImageField";

/*
  Which current image becomes a reference by default: a real picture does,
  the starter's grey placehold.co boxes and non-https sources don't.
*/
describe("isRealImageSrc", () => {
  it("treats a stored or web image as real", () => {
    expect(isRealImageSrc("https://savory-bass-839.convex.cloud/api/storage/abc")).toBe(true);
  });

  it("skips placeholders, empty and non-https sources", () => {
    expect(isRealImageSrc("https://placehold.co/1200x600.png")).toBe(false);
    expect(isRealImageSrc(undefined)).toBe(false);
    expect(isRealImageSrc("http://example.com/a.png")).toBe(false);
  });
});
