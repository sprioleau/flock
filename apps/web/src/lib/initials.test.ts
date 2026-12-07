import { describe, expect, it } from "vitest";
import { initialsFor } from "./initials";

describe("initialsFor", () => {
  it("uses the first letter of the first two words for the avatar", () => {
    expect(initialsFor("Lucky Otter")).toBe("LO");
    expect(initialsFor("  ada   lovelace byron ")).toBe("AL");
  });

  it("gives one letter for a one-word name", () => {
    expect(initialsFor("Sam")).toBe("S");
  });
});
