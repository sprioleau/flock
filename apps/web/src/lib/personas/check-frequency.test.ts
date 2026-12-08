import { describe, expect, it } from "vitest";
import { formatCheckFrequency } from "./check-frequency";

describe("formatCheckFrequency", () => {
  it("never promises checks faster than the once-a-minute agent limit", () => {
    expect(formatCheckFrequency(20)).toBe("Checks about once a minute");
    expect(formatCheckFrequency(60)).toBe("Checks about once a minute");
  });

  it("states slower agents in seconds or minutes", () => {
    expect(formatCheckFrequency(90)).toBe("Checks about every 90 seconds");
    expect(formatCheckFrequency(180)).toBe("Checks about every 3 minutes");
  });
});
