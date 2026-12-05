import { describe, expect, it } from "vitest";
import { chooseDemoBrandSlug, readDemoBrandCookie } from "./demo-brand-choice";

const SLUGS = ["patagonia", "starbucks", "aesop"];

describe("chooseDemoBrandSlug", () => {
  it("keeps showing a returning visitor the brand they first saw", () => {
    expect(
      chooseDemoBrandSlug({
        requestedSlug: null,
        rememberedSlug: "starbucks",
        availableSlugs: SLUGS,
        random: () => 0,
      }),
    ).toBe("starbucks");
  });

  it("lets the switcher override the remembered brand", () => {
    expect(
      chooseDemoBrandSlug({
        requestedSlug: "aesop",
        rememberedSlug: "starbucks",
        availableSlugs: SLUGS,
        random: () => 0,
      }),
    ).toBe("aesop");
  });

  it("picks across every brand for first-time visitors", () => {
    const picks = [0, 0.4, 0.99].map((value) =>
      chooseDemoBrandSlug({
        requestedSlug: null,
        rememberedSlug: null,
        availableSlugs: SLUGS,
        random: () => value,
      }),
    );
    expect(picks).toEqual(SLUGS);
  });

  it("ignores a remembered brand that no longer exists", () => {
    expect(
      chooseDemoBrandSlug({
        requestedSlug: "retired",
        rememberedSlug: "retired",
        availableSlugs: SLUGS,
        random: () => 0.5,
      }),
    ).toBe("starbucks");
  });
});

describe("readDemoBrandCookie", () => {
  it("finds the brand among other cookies", () => {
    expect(readDemoBrandCookie("a=1; flock_demo_brand=patagonia; b=2")).toBe("patagonia");
  });

  it("answers null when there is no choice yet", () => {
    expect(readDemoBrandCookie("a=1")).toBeNull();
  });
});
