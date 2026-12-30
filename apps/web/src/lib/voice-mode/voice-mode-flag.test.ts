import { describe, expect, it } from "vitest";
import { parseVoiceModeOverride, resolveIsVoiceModeEnabled } from "./voice-mode-flag";

describe("resolveIsVoiceModeEnabled", () => {
  it("is off with no override and no flag", () => {
    expect(resolveIsVoiceModeEnabled({ override: null, isFlagEnabled: false })).toBe(false);
  });

  it("follows the flag when there is no override", () => {
    expect(resolveIsVoiceModeEnabled({ override: null, isFlagEnabled: true })).toBe(true);
  });

  it("lets the override win in both directions", () => {
    expect(resolveIsVoiceModeEnabled({ override: "on", isFlagEnabled: false })).toBe(true);
    expect(resolveIsVoiceModeEnabled({ override: "off", isFlagEnabled: true })).toBe(false);
  });
});

describe("parseVoiceModeOverride", () => {
  it("accepts only on and off", () => {
    expect(parseVoiceModeOverride("on")).toBe("on");
    expect(parseVoiceModeOverride("off")).toBe("off");
    expect(parseVoiceModeOverride("1")).toBeNull();
    expect(parseVoiceModeOverride(null)).toBeNull();
  });
});
