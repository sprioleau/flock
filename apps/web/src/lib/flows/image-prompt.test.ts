import { describe, expect, it } from "vitest";
import { NO_TEXT_IN_IMAGE_LINE, withNoTextInImage, withoutBrandName } from "./image-prompt";

describe("withoutBrandName", () => {
  it("swaps every mention of the brand name, in any case, for a neutral phrase", () => {
    expect(
      withoutBrandName({ prompt: "Brand visual contract for Patagonia. PATAGONIA jackets.", brandName: "Patagonia" }),
    ).toBe("Brand visual contract for the brand. the brand jackets.");
  });

  it("treats names with symbols as plain text", () => {
    expect(withoutBrandName({ prompt: "Shop at A+B (Co.) today", brandName: "A+B (Co.)" })).toBe("Shop at the brand today");
  });

  it("leaves the prompt alone when there is no brand", () => {
    expect(withoutBrandName({ prompt: "A red jacket", brandName: null })).toBe("A red jacket");
  });
});

describe("withNoTextInImage", () => {
  it("ends every image prompt with the no-text rule", () => {
    expect(withNoTextInImage("A hiker on a ridge ").endsWith(`A hiker on a ridge\n\n${NO_TEXT_IN_IMAGE_LINE}`)).toBe(true);
  });
});
