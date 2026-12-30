import { describe, expect, it } from "vitest";
import { getInstantCommandPhrases, matchInstantCommand, normalizeUtterance } from "./instant-commands";

describe("matchInstantCommand", () => {
  it("matches a bare command", () => {
    expect(matchInstantCommand("undo")).toBe("undo");
    expect(matchInstantCommand("zoom out")).toBe("zoomOut");
    expect(matchInstantCommand("light mode")).toBe("lightMode");
  });

  it("ignores case, punctuation and the browser's capitalisation", () => {
    expect(matchInstantCommand("Undo that.")).toBe("undo");
    expect(matchInstantCommand("  Zoom   In! ")).toBe("zoomIn");
    expect(matchInstantCommand("Never mind")).toBe("discard");
  });

  it("strips filler words from the ends only", () => {
    expect(matchInstantCommand("um okay undo that please")).toBe("undo");
    expect(matchInstantCommand("hey flock zoom out for me")).toBe("zoomOut");
    expect(matchInstantCommand("could you switch to dark mode please")).toBe("darkMode");
  });

  it("sends anything longer than a known phrase to the agent", () => {
    expect(matchInstantCommand("undo the colour change on the hero")).toBeNull();
    expect(matchInstantCommand("zoom in on the second one")).toBeNull();
    expect(matchInstantCommand("make the hero red")).toBeNull();
    expect(matchInstantCommand("")).toBeNull();
  });

  it("acts on the pointed-at or selected block for short edits", () => {
    expect(matchInstantCommand("delete this")).toBe("deleteTarget");
    expect(matchInstantCommand("Remove that image.")).toBe("deleteTarget");
    expect(matchInstantCommand("delete")).toBe("deleteTarget");
    expect(matchInstantCommand("duplicate this section")).toBe("duplicateTarget");
    expect(matchInstantCommand("move this up")).toBe("moveUp");
    expect(matchInstantCommand("move it down")).toBe("moveDown");
    expect(matchInstantCommand("move up")).toBe("moveUp");
    expect(matchInstantCommand("make this two columns")).toBe("twoColumns");
    expect(matchInstantCommand("make it a 2-column grid")).toBe("twoColumns");
    expect(matchInstantCommand("make 2 columns")).toBe("twoColumns");
  });

  it("leaves edits that name where or what to the agent", () => {
    expect(matchInstantCommand("delete the story section")).toBeNull();
    expect(matchInstantCommand("move this above the hero")).toBeNull();
    expect(matchInstantCommand("duplicate the first draft")).toBeNull();
    expect(matchInstantCommand("move the picture from the first draft to the second one")).toBeNull();
  });

  it("leaves the email's theme to the agent", () => {
    expect(matchInstantCommand("use the dark theme for this email")).toBeNull();
    expect(matchInstantCommand("dark theme")).toBeNull();
  });

  it("does not treat a dialog's cancel as a discard", () => {
    expect(matchInstantCommand("cancel")).toBeNull();
    expect(matchInstantCommand("stop")).toBeNull();
  });

  it("does not match filler on its own", () => {
    expect(matchInstantCommand("um")).toBeNull();
    expect(matchInstantCommand("please")).toBeNull();
  });
});

describe("normalizeUtterance", () => {
  it("keeps contractions as one word", () => {
    expect(normalizeUtterance("Don't  do that!")).toBe("dont do that");
  });
});

describe("getInstantCommandPhrases", () => {
  it("has no phrase that maps to two commands", () => {
    const phrases = getInstantCommandPhrases();
    expect(new Set(phrases).size).toBe(phrases.length);
    for (const phrase of phrases) {
      expect(normalizeUtterance(phrase)).toBe(phrase);
    }
  });
});
