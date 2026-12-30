import { describe, expect, it } from "vitest";
import { getStudioFontHead } from "./EmailWebFonts";

describe("getStudioFontHead", () => {
  it("loads stylesheets from font services only and font files from anywhere", () => {
    const head = getStudioFontHead([
      { family: "Poppins", url: "https://fonts.googleapis.com/css2?family=Poppins" },
      { family: "Sneaky", url: "https://example.com/theme.css" },
      { family: "House", url: "https://cdn.example.com/house.woff2" },
    ]);
    expect(head.stylesheets).toEqual(["https://fonts.googleapis.com/css2?family=Poppins"]);
    expect(head.fontFaces).toContain("https://cdn.example.com/house.woff2");
  });
});
