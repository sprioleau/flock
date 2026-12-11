import { describe, expect, it } from "vitest";
import {
  formatAllowanceCaption,
  formatAllowanceMenuDetail,
  formatAllowanceResetTime,
  formatAllowanceTitle,
} from "./allowance-copy";

/*
  The sidebar account menu's Credits row carries the reset time that used to
  live only in the studio header's account menu (removed). Same clock as the
  Settings caption, so the two never disagree.
*/
describe("allowance copy", () => {
  const resetsAtMs = new Date(2026, 11, 10, 15, 15).getTime();

  it("puts the count and the reset time on the menu's Credits row", () => {
    const detail = formatAllowanceMenuDetail({ remaining: 25, resetsAtMs });
    expect(detail.remaining).toBe("25 left today");
    expect(detail.resets).toBe(`Resets ${formatAllowanceResetTime(resetsAtMs)}`);
    expect(detail.resets).toMatch(/3:15/);
  });

  it("uses the same reset clock as the Settings caption", () => {
    const resetTime = formatAllowanceResetTime(resetsAtMs);
    expect(formatAllowanceCaption({ resetsAtMs, isClaimedTier: true })).toBe(`Resets at ${resetTime}.`);
    expect(formatAllowanceCaption({ resetsAtMs, isClaimedTier: false })).toBe(
      `Resets at ${resetTime}. Saving your work raises it.`,
    );
  });

  it("drops the save promise where sign in is turned off", () => {
    const resetTime = formatAllowanceResetTime(resetsAtMs);
    expect(formatAllowanceCaption({ resetsAtMs, isClaimedTier: false }, { canSaveWork: false })).toBe(
      `Resets at ${resetTime}.`,
    );
  });

  it("counts one request in the singular", () => {
    expect(formatAllowanceTitle({ remaining: 1 })).toBe("1 AI request left today");
    expect(formatAllowanceTitle({ remaining: 25 })).toBe("25 AI requests left today");
  });
});
