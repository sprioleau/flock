import { describe, expect, it } from "vitest";
import { buildGraphicBrand, resolveGraphicFont } from "./brand";
import { applyGraphicPatch, createGraphicRecipe, describeGraphic, parseGraphicRecipe } from "./recipe";
import { createTestBrand } from "./test-support/graphic-fixtures";

const recipe = createGraphicRecipe({ brand: createTestBrand(), patch: { headline: "Fresh *today*", sub: "Roasted this morning", productX: 12 } });

describe("graphic recipes", () => {
  it("keeps a nudge while the words change and drops it for a new layout", () => {
    expect(applyGraphicPatch({ recipe, patch: { headline: "Hi" } }).productX).toBe(12);
    expect(applyGraphicPatch({ recipe, patch: { layout: "tilt" } }).productX).toBe(0);
  });

  it("puts every word of the picture in the alt text, without the accent marks", () => {
    expect(describeGraphic({ ...recipe, tag: "New" })).toBe("New. Fresh today. Roasted this morning.");
  });

  it("opens a saved graphic and refuses anything else", () => {
    expect(parseGraphicRecipe(JSON.stringify(recipe))).toEqual(recipe);
    expect(parseGraphicRecipe('{"version":1}')).toBeNull();
    expect(parseGraphicRecipe("not json")).toBeNull();
  });
});

describe("graphic brand", () => {
  it("uses the brand's exact color as the ground", () => {
    const brand = buildGraphicBrand({ name: "H", colors: [{ hex: "#1f6f54", category: "primary" }], headingStack: "Arial", logos: [] });
    expect(brand.colors.brand.toLowerCase()).toBe("#1f6f54");
  });

  it("takes the heading web font over the email-safe stack", () => {
    const webFonts = [
      { family: "Inter", url: "https://fonts.test/inter", roles: ["body"] },
      { family: "Fraunces", url: "https://fonts.test/fraunces", roles: ["heading"] },
    ];
    expect(resolveGraphicFont({ headingStack: "Georgia, serif", webFonts }).family).toBe("Fraunces");
  });
});
