import { describe, expect, it } from "vitest";
import { withoutBrandName } from "./image-prompt";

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
