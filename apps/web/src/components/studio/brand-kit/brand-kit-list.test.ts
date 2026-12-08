import { describe, expect, it } from "vitest";
import { getBrandKitListLabel } from "./brand-kit-list";

describe("getBrandKitListLabel", () => {
  it("labels the untouched starter kit as the Flock starter", () => {
    expect(getBrandKitListLabel({ name: "Flock", isStarterKit: true })).toBe("Flock starter");
  });

  it("uses the kit's own name once it is someone's brand", () => {
    expect(getBrandKitListLabel({ name: "Acme Outdoors", isStarterKit: false })).toBe(
      "Acme Outdoors",
    );
  });

  it("never shows a blank row for a kit with no name", () => {
    expect(getBrandKitListLabel({ name: "  ", isStarterKit: false })).toBe("Untitled kit");
  });
});
