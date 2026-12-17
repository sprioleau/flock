import { describe, expect, it } from "vitest";
import { headlineArtSource, withNewPicture } from "./headline-art-properties";

describe("headlineArtSource", () => {
  it("re-renders a changed headline from the clean art, not the picture with the old type", () => {
    expect(headlineArtSource({ src: "https://x/with-type.png", headlineArt: { artSrc: "https://x/clean.png" } })).toBe("https://x/clean.png");
  });

  it("uses the block's picture when no headline was set yet", () => {
    expect(headlineArtSource({ src: "https://x/clean.png", headlineArt: undefined })).toBe("https://x/clean.png");
  });
});

describe("withNewPicture", () => {
  const properties = { src: "https://x/with-type.png", alt: "Is it AI?", width: 600, headlineArt: { artSrc: "https://x/clean.png" } };

  it("drops the old headline when another picture is put in the block, keeping its other settings", () => {
    expect(withNewPicture({ properties, src: "https://x/photo.png", alt: "A photo" })).toEqual({ src: "https://x/photo.png", alt: "A photo", width: 600 });
  });

  it("records the new headline with the picture it was set into", () => {
    const next = withNewPicture({ properties, src: "https://x/new-type.png", alt: "Know in seconds", headlineArt: { artSrc: "https://x/clean.png", headline: "Know in seconds" } });
    expect(next.headlineArt).toEqual({ artSrc: "https://x/clean.png", headline: "Know in seconds" });
    expect(next.width).toBe(600);
  });
});
