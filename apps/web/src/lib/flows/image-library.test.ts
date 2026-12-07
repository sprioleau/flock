import { describe, expect, it } from "vitest";
import { buildImageLibraryItems, fileNameFromUrl, formatBytes, splitFileName } from "./image-library";

describe("buildImageLibraryItems", () => {
  it("lists the brand's pictures before the library and never repeats a picture", () => {
    const items = buildImageLibraryItems({
      brandKit: {
        name: "Starbucks",
        logoUrl: "https://flock.test/demo-brands/starbucks/logo.svg",
        sourceImages: [{ url: "https://flock.test/demo-brands/starbucks/hero.jpg", width: 1600, height: 900 }],
      },
      assets: [
        { _id: "a1", url: "https://flock.test/demo-brands/starbucks/hero.jpg", name: "hero.jpg", mimeType: "image/jpeg" },
        { _id: "a2", url: "https://files.test/cup.png", name: "cup.png", mimeType: "image/png", sizeBytes: 2048 },
        { _id: "a3", url: "https://files.test/brief.pdf", name: "brief.pdf", mimeType: "application/pdf" },
      ],
    });
    expect(items.map((item) => [item.group, item.name])).toEqual([
      ["brand", "logo.svg"],
      ["brand", "hero.jpg"],
      ["library", "cup.png"],
    ]);
    expect(items[1]).toMatchObject({ width: 1600, height: 900 });
  });

  it("still offers the library when there is no brand kit", () => {
    const items = buildImageLibraryItems({
      brandKit: null,
      assets: [{ _id: "a2", url: "https://files.test/cup.png", name: "cup.png" }],
    });
    expect(items).toHaveLength(1);
  });
});

describe("file names", () => {
  it("reads a readable name from a link, without its query", () => {
    expect(fileNameFromUrl("https://cdn.test/a/winter%20hero.png?w=400")).toBe("winter hero.png");
  });

  it("keeps the extension apart so the middle of a long name can be cut", () => {
    expect(splitFileName("winter-hero-banner.png")).toEqual({ stem: "winter-hero-banner", extension: ".png" });
    expect(splitFileName("README")).toEqual({ stem: "README", extension: "" });
  });

  it("writes sizes the way people read them", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
