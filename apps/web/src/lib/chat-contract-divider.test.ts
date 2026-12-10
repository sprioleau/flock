import { describe, expect, it } from "vitest";
import { validateAndClassifyOp } from "./chat-contract";

/*
  The browser's gate for addSectionDivider: the edge-addressed form the model
  is now taught ("a slant at the top of the band") must pass, and a section
  named without its edge must come back as a retryable repair hint, not a
  silent no-op.
*/
describe("validateAndClassifyOp — addSectionDivider", () => {
  it("accepts a section edge and the legacy afterSectionId", () => {
    expect(
      validateAndClassifyOp({ name: "addSectionDivider", sectionId: "sec_szmc", edge: "top", shape: "slant", direction: "down" })
        .isValid,
    ).toBe(true);
    expect(
      validateAndClassifyOp({ name: "addSectionDivider", afterSectionId: "sec_szmc", shape: "slant", direction: "down" })
        .isValid,
    ).toBe(true);
  });

  it("asks for the edge, retryably, when only the section is named", () => {
    const result = validateAndClassifyOp({ name: "addSectionDivider", sectionId: "sec_szmc", shape: "slant", direction: "down" });
    expect(result.isValid).toBe(false);
    if (result.isValid) return;
    expect(result.failureKind).toBe("retryable");
    expect(result.errors[0]?.message).toMatch(/edge/);
  });
});
