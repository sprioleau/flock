import { describe, expect, it } from "vitest";
import { layoutComposeText, placeComposeLogo, resolveTextAnchor } from "./compose-layout";

describe("placeComposeLogo anchors", () => {
  it("centers the logo on the middle anchors and ignores the inset on that axis", () => {
    const place = placeComposeLogo({
      canvas: { width: 1000, height: 500 },
      logo: { width: 100, height: 100 },
      corner: "center",
      size: 10,
      offsetX: 20,
      offsetY: 20,
    });
    expect(place).toEqual({ left: 450, top: 200, width: 100, height: 100 });
    const bottomCenter = placeComposeLogo({
      canvas: { width: 1000, height: 500 },
      logo: { width: 100, height: 100 },
      corner: "bottom-center",
      size: 10,
      offsetY: 10,
    });
    expect(bottomCenter.left).toBe(450);
    expect(bottomCenter.top).toBe(500 - 50 - 100);
  });
});

describe("layoutComposeText", () => {
  it("keeps old flows that only set textPosition where they were", () => {
    expect(resolveTextAnchor({ textPosition: "top" })).toBe("top-center");
    expect(resolveTextAnchor({})).toBe("bottom-center");
    expect(resolveTextAnchor({ textPosition: "top", textAnchor: "middle-left" })).toBe("middle-left");
  });

  it("sizes the box, type and overlay from the settings", () => {
    const layout = layoutComposeText({
      canvas: { width: 1000, height: 800 },
      data: { textAnchor: "top-left", textWidth: 50, textSize: 8, lineHeight: 1.4, textOffsetX: 10, overlay: "tint", overlayStrength: 40 },
      brandColors: [],
    });
    expect(layout).toMatchObject({
      row: "top",
      column: "left",
      align: "left",
      paddingX: 80,
      boxWidth: 420,
      fontSize: 80,
      lineHeight: 1.4,
      overlay: "rgba(0,0,0,0.4)",
    });
  });

  it("uses the brand's primary color for a brand overlay and drops the overlay at zero strength", () => {
    const brand = layoutComposeText({
      canvas: { width: 1000, height: 800 },
      data: { overlay: "tint", overlayColor: "brand" },
      brandColors: [{ hex: "#ff6600", category: "primary" }],
    });
    expect(brand.overlay).toBe("rgba(255,102,0,0.35)");
    expect(
      layoutComposeText({ canvas: { width: 10, height: 10 }, data: { overlayStrength: 0 }, brandColors: [] }).overlay,
    ).toBeNull();
  });
});
