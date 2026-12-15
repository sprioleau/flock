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

describe("buildSlotMatcher: a shared word is not the same product (batch 03)", () => {
  const titled = (id: string, title: string) => ({ id, copy: { alt: "", title, caption: "" }, isProductNamed: true });

  it("keeps espresso glasses away from an espresso machine's caption", () => {
    const descriptions = new Map([["glasses", "Two green Pirch Espresso Glasses by Fellow"]]);
    const matcher = buildSlotMatcher({
      slots: [titled("machine", "Espresso Series 1"), titled("grinder", "Opus 2 Conical Burr Grinder"), titled("scale", "Tally Pro Studio Edition")],
      descriptions,
      brandName: "Fellow",
    });
    expect(matcher.match({ slotId: "machine", src: "glasses" }).isExcluded).toBe(true);
  });

  it("keeps a shoe named for its tree material away from a eucalyptus fiber caption", () => {
    const descriptions = new Map([["runner", "Women's Tree Runner NZ - Medium Grey (Blizzard Sole)"]]);
    const matcher = buildSlotMatcher({
      slots: [titled("wool", "Merino wool"), titled("tree", "Eucalyptus tree fiber"), titled("cane", "Sugar cane")],
      descriptions,
      brandName: "Allbirds",
    });
    expect(matcher.match({ slotId: "tree", src: "runner" }).isExcluded).toBe(true);
  });

  it("still matches a product whose photo names it with a color and audience", () => {
    const descriptions = new Map([
      ["runner", "Women's Tree Runner NZ - Medium Grey (Blizzard Sole)"],
      ["kettle", "Fellow Corvo EKG Electric Kettle in matte green"],
      ["frizzle", "“Frizzle” Squeeze"],
    ]);
    const matcher = buildSlotMatcher({
      slots: [titled("tree", "Tree Runner"), titled("corvo", "Corvo EKG Electric Kettle"), titled("oil", "Frizzle High Heat Cooking Oil")],
      descriptions,
      brandName: "Fellow",
    });
    expect(matcher.match({ slotId: "tree", src: "runner" }).tier).toBe(0);
    expect(matcher.match({ slotId: "corvo", src: "kettle" }).tier).toBe(0);
    expect(matcher.match({ slotId: "oil", src: "frizzle" }).tier).toBe(0);
  });

  it("treats a photo described only by its camera file name as neutral", () => {
    const descriptions = buildImageDescriptions({
      sourceImages: [
        { url: "https://x.convex.cloud/api/storage/a", alt: "IMG_1019.JPG" },
        { url: "https://x.convex.cloud/api/storage/b", alt: "_87A1476.jpg" },
        { url: "https://x.convex.cloud/api/storage/c", alt: "A280D50C-BF36-44E1-803D-29AF2D875D95.JPG" },
      ],
    });
    const matcher = buildSlotMatcher({
      slots: [titled("bread", "Bread"), titled("pastry", "Pastry"), titled("subscription", "Subscription")],
      descriptions,
      brandName: "Sea Wolf",
    });
    for (const src of ["a", "b", "c"]) {
      expect(matcher.match({ slotId: "pastry", src: `https://x.convex.cloud/api/storage/${src}` })).toEqual({ tier: 2, strength: 0, isExcluded: false });
    }
  });
});
