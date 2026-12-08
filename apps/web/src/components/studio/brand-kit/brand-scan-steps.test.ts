import { describe, expect, it } from "vitest";
import { describeBrandScanSteps, getBrandScanSubtitle } from "./brand-scan-steps";

describe("describeBrandScanSteps", () => {
  it("marks the first step failed when the scan fails before it starts", () => {
    const steps = describeBrandScanSteps({ status: "failed", currentIndex: -1 });
    expect(steps.map((step) => step.state)).toEqual(["failed", "pending", "pending", "pending"]);
    expect(steps.map((step) => step.label)).toEqual([
      "Open the website",
      "Find the visual identity",
      "Build colors, fonts and imagery",
      "Save the brand kit",
    ]);
  });

  it("marks the step it stopped on and keeps finished steps in the past tense", () => {
    const steps = describeBrandScanSteps({ status: "failed", currentIndex: 2 });
    expect(steps.map((step) => step.state)).toEqual(["done", "done", "failed", "pending"]);
    expect(steps[0]?.label).toBe("Opened the website");
    expect(steps[2]?.label).toBe("Build colors, fonts and imagery");
  });

  it("shows every step done once the scan succeeds", () => {
    const steps = describeBrandScanSteps({ status: "succeeded", currentIndex: 4 });
    expect(steps.every((step) => step.state === "done")).toBe(true);
    expect(steps[3]?.label).toBe("Saved the brand kit");
  });
});

describe("getBrandScanSubtitle", () => {
  it("says the scan stopped once it failed", () => {
    expect(getBrandScanSubtitle("failed")).toBe("Scan stopped");
    expect(getBrandScanSubtitle("running")).toBe("Building in the background");
  });
});
