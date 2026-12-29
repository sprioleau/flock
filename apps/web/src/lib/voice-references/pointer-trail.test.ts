import { describe, expect, it } from "vitest";
import { liftRestingTarget } from "./pointer-trail";

describe("liftRestingTarget", () => {
  it("keeps an image or a button as the thing pointed at", () => {
    const button = { documentId: "d", sectionId: "s", blockId: "b", blockType: "button" };
    expect(liftRestingTarget(button)).toEqual(button);
  });

  it("reads a paragraph as the section around it", () => {
    expect(liftRestingTarget({ documentId: "d", sectionId: "s", blockId: "t", blockType: "text" })).toEqual({
      documentId: "d",
      sectionId: "s",
      blockId: "s",
      blockType: "section",
    });
  });

  it("reads the space between sections as the draft", () => {
    expect(liftRestingTarget({ documentId: "d" })).toEqual({ documentId: "d" });
  });
});
