import { describe, expect, it } from "vitest";
import { separateGluedSentences } from "./separate-glued-sentences";

describe("separateGluedSentences", () => {
  it("splits steps that a saved turn glued together", () => {
    expect(separateGluedSentences("Updating the selected block.Done.")).toBe(
      "Updating the selected block.\n\nDone.",
    );
  });

  it("leaves ordinary prose with spaces untouched", () => {
    const text = "I changed the label. It now reads Shop now! Want another?";
    expect(separateGluedSentences(text)).toBe(text);
  });

  it("never splits code spans or fenced code", () => {
    const text = "Use `React.Component` here.\n\n```ts\nfoo.Bar();\n```";
    expect(separateGluedSentences(text)).toBe(text);
  });

  it("keeps abbreviations and version numbers whole", () => {
    const text = "Made in the U.S.A. on v2.5 of the kit.";
    expect(separateGluedSentences(text)).toBe(text);
  });
});
