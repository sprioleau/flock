import { describe, expect, it } from "vitest";
import { collapseRepeatedPhrases } from "./collapse-repeats";

describe("collapseRepeatedPhrases", () => {
  it("reads a looping recogniser's runaway phrase as one", () => {
    const looped = `${"ignore that ".repeat(40)}${"undo ".repeat(60)}it`;
    expect(collapseRepeatedPhrases(looped)).toBe("ignore that undo it");
  });

  it("leaves ordinary speech alone, including a word said twice", () => {
    const sentences = [
      "zoom in",
      "no no make it red",
      "move the picture from the first draft to the second one",
      "that that is fine",
    ];
    for (const sentence of sentences) {
      expect(collapseRepeatedPhrases(sentence)).toBe(sentence);
    }
  });

  it("ignores case and punctuation when spotting the loop", () => {
    expect(collapseRepeatedPhrases("Undo. undo, UNDO undo")).toBe("Undo.");
  });
});
