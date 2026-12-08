import { describe, expect, it } from "vitest";
import { classifyStartFailure } from "./DemoBrandBootstrap";

describe("/start failure copy", () => {
  it("reads a rate limit or a refused sign-in as busy, not as a broken connection", () => {
    expect(classifyStartFailure(new Error("[CONVEX M(brandKits:saveBrandKit)] Rate limit exceeded"))).toBe("busy");
    expect(classifyStartFailure(new Error("You're signed out. Sign in to continue."))).toBe("busy");
    expect(classifyStartFailure(new TypeError("Failed to fetch"))).toBe("unreachable");
  });
});
