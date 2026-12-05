import { describe, expect, it } from "vitest";
import { resolveWelcomeDestination } from "./welcome-destination";

/*
  A claimed canvas must bring its owner back to the draft, and the `next`
  parameter must never turn the magic-link landing into an open redirect.
*/
describe("resolveWelcomeDestination", () => {
  it("returns a verified claimant to the draft they were editing", () => {
    expect(
      resolveWelcomeDestination({ isVerified: true, next: "/studio?doc=abc123" }),
    ).toBe("/studio?doc=abc123");
  });

  it("falls back to the dashboard when no draft was named", () => {
    expect(resolveWelcomeDestination({ isVerified: true, next: null })).toBe("/dashboard");
  });

  it("sends a failed link to the sign-in page, ignoring any draft", () => {
    expect(
      resolveWelcomeDestination({ isVerified: false, next: "/studio?doc=abc123" }),
    ).toBe("/login");
  });

  it.each([
    "https://evil.example/studio",
    "//evil.example/studio",
    "/\\evil.example",
    "/studio\\@evil.example",
    "/dashboard?x=1",
    "/studiox",
  ])("refuses %s as a destination", (next) => {
    expect(resolveWelcomeDestination({ isVerified: true, next })).toBe("/dashboard");
  });
});
