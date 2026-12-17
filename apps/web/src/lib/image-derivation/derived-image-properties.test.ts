import { describe, expect, it } from "vitest";
import { derivationSource, withNewPicture } from "./derived-image-properties";

describe("derivationSource", () => {
  it("re-runs a tool from the source it recorded, not from its own result", () => {
    expect(derivationSource({ src: "https://x/with-type.png", derivedFrom: { src: "https://x/clean.png", tool: "set_image_headline" }, tool: "set_image_headline" })).toBe("https://x/clean.png");
  });

  it("starts from the picture itself when a different tool made it", () => {
    expect(derivationSource({ src: "https://x/cropped.png", derivedFrom: { src: "https://x/full.png", tool: "crop" }, tool: "set_image_headline" })).toBe("https://x/cropped.png");
  });

  it("uses the block's picture when nothing derived it", () => {
    expect(derivationSource({ src: "https://x/clean.png", derivedFrom: undefined, tool: "set_image_headline" })).toBe("https://x/clean.png");
  });
});

describe("withNewPicture", () => {
  const properties = { src: "https://x/with-type.png", alt: "Is it AI?", width: 600, derivedFrom: { src: "https://x/clean.png", tool: "set_image_headline", params: {} } };

  it("drops the old derivation when another picture is put in the block, keeping its other settings", () => {
    expect(withNewPicture({ properties, src: "https://x/photo.png", alt: "A photo" })).toEqual({ src: "https://x/photo.png", alt: "A photo", width: 600 });
  });

  it("records the new derivation with the picture it produced", () => {
    const derivedFrom = { src: "https://x/clean.png", tool: "set_image_headline", params: { headline: "Know in seconds" } };
    const next = withNewPicture({ properties, src: "https://x/new-type.png", alt: "Know in seconds", derivedFrom });
    expect(next.derivedFrom).toEqual(derivedFrom);
    expect(next.width).toBe(600);
  });
});
