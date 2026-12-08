import { describe, expect, it } from "vitest";
import { getDaysLeft, getExpiryWarning } from "./unclaimed-work";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const NOW_MS = Date.UTC(2026, 11, 8, 12);

describe("the guest countdown", () => {
  it("stays quiet while more than 3 days are left", () => {
    expect(getExpiryWarning(NOW_MS - 1 * MS_PER_DAY, NOW_MS)).toBeNull();
  });

  it("warns once 3 days or fewer are left", () => {
    expect(getExpiryWarning(NOW_MS - 4 * MS_PER_DAY, NOW_MS)).toBe("Expires in 3 days");
    expect(getExpiryWarning(NOW_MS - 6.5 * MS_PER_DAY, NOW_MS)).toBe("Expires in 1 day");
  });

  /*
    The cron runs daily, so work can outlive day 7 by a few hours. The
    countdown must never claim it has 0 days while it is still on screen.
  */
  it("never counts below 1 day while the work still exists", () => {
    expect(getDaysLeft(NOW_MS - 8 * MS_PER_DAY, NOW_MS)).toBe(1);
  });
});
