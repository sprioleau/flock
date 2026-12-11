import { describe, expect, it, vi } from "vitest";
import { layoutComposeText } from "@flock/flows";
import { renderComposeTextOverlay } from "./compose-text-overlay";

describe("renderComposeTextOverlay", () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));

  it.each(["gradient", "tint", "none"] as const)("draws the headline with a %s overlay", async (overlay) => {
    const layout = layoutComposeText({
      canvas: { width: 400, height: 300 },
      data: { overlay, textAnchor: "middle-left" },
      brandColors: [],
    });
    const png = await renderComposeTextOverlay({ width: 400, height: 300, text: "Worn wear, repaired", layout });
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  });
});
