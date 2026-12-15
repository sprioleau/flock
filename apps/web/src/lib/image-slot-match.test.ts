import { describe, expect, it } from "vitest";
import { buildImageDescriptions, buildSlotMatcher, isNamingDescription, readFileNameWords } from "./image-slot-match";

const FELLOW = new Set(["fellow"]);

describe("isNamingDescription", () => {
  it("reads product titles as naming a product", () => {
    expect(isNamingDescription({ text: "Corvo EKG Electric Kettle", brandTokens: FELLOW })).toBe(true);
    expect(isNamingDescription({ text: "Carter Move Mug in Electric Cobalt", brandTokens: FELLOW })).toBe(true);
    expect(isNamingDescription({ text: "“Frizzle” High Heat Cooking Oil", brandTokens: FELLOW })).toBe(true);
  });

  it("reads scene descriptions and brand photos as naming nothing", () => {
    expect(isNamingDescription({ text: "Fellow holiday gifts", brandTokens: FELLOW })).toBe(false);
    expect(isNamingDescription({ text: "Woman pouring coffee at a kitchen counter", brandTokens: FELLOW })).toBe(false);
    expect(isNamingDescription({ text: "IMG 1234", brandTokens: FELLOW })).toBe(false);
  });
});

describe("readFileNameWords", () => {
  it("keeps readable words and drops storage ids", () => {
    expect(readFileNameWords("https://cdn.test/files/graza-frizzle-2.jpg?v=1")).toBe("graza frizzle");
    expect(readFileNameWords("https://x.convex.cloud/api/storage/ee0c5d97-3ef8-40df-a901")).toBe("");
  });
});

describe("buildSlotMatcher", () => {
  const titled = (id: string, title: string) => ({ id, copy: { alt: "", title, caption: "" }, isProductNamed: true });

  it("matches on the words that tell one product from the others, not the words they share", () => {
    const descriptions = new Map([
      ["drizzle", "Drizzle extra virgin olive oil"],
      ["sizzle", "Sizzle extra virgin olive oil"],
    ]);
    const matcher = buildSlotMatcher({
      slots: [titled("d", "Drizzle Extra Virgin Olive Oil"), titled("s", "Sizzle Extra Virgin Olive Oil")],
      descriptions,
      brandName: "Graza",
    });
    expect(matcher.match({ slotId: "d", src: "drizzle" }).tier).toBe(0);
    expect(matcher.match({ slotId: "d", src: "sizzle" }).isExcluded).toBe(true);
  });

  it("lets a hero take a named product only after photos no product slot names", () => {
    const descriptions = new Map([
      ["kettle", "Corvo EKG Electric Kettle"],
      ["mug", "Carter Move Mug"],
    ]);
    const matcher = buildSlotMatcher({
      slots: [{ id: "hero", copy: { alt: "", title: "Gifts for the hard to shop for", caption: "" }, isProductNamed: false }, titled("m", "Carter Move Mug")],
      descriptions,
    });
    const kettle = matcher.match({ slotId: "hero", src: "kettle" });
    const mug = matcher.match({ slotId: "hero", src: "mug" });
    expect(kettle.isExcluded || mug.isExcluded).toBe(false);
    expect(kettle.tier).toBeLessThan(mug.tier);
  });

  it("joins every description of one address", () => {
    const descriptions = buildImageDescriptions({
      sourceImages: [{ url: "a", alt: "Frizzle bottle" }],
      libraryImages: [{ url: "a", name: "frizzle.jpg", prompt: "" }],
    });
    expect(descriptions.get("a")).toBe("Frizzle bottle. frizzle.jpg");
  });
});
