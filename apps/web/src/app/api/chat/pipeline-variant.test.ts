import { describe, expect, test } from "vitest";
import { resolvePipelineVariant } from "./constants";

describe("resolvePipelineVariant", () => {
  test("runs markup when the variable is unset, blank or unknown", () => {
    expect(resolvePipelineVariant(undefined)).toBe("markup");
    expect(resolvePipelineVariant("")).toBe("markup");
    expect(resolvePipelineVariant("  ")).toBe("markup");
    expect(resolvePipelineVariant("not-a-variant")).toBe("markup");
  });

  test("keeps the other variants selectable for comparison", () => {
    expect(resolvePipelineVariant("single-pass")).toBe("single-pass");
    expect(resolvePipelineVariant("skills")).toBe("skills");
    expect(resolvePipelineVariant(" skills ")).toBe("skills");
  });
});
