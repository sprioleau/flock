import { describe, expect, it } from "vitest";
import { isScopedBy, scanReferences } from "./scan-references";

function kinds(text: string, fromIndex?: number) {
  return scanReferences({ text, fromIndex }).map((match) => [match.kind, match.text]);
}

describe("scanReferences", () => {
  it("finds a pointing word with and without a noun", () => {
    expect(kinds("Copy this section into here")).toEqual([
      ["pointer", "this section"],
      ["pointer", "here"],
    ]);
    const [match] = scanReferences({ text: "make this image smaller" });
    expect(match).toMatchObject({ kind: "pointer", level: "block", blockKind: "image" });
  });

  it("reads a bare 'this' as level-free so the pointer decides", () => {
    const [match] = scanReferences({ text: "remix this" });
    expect(match).toMatchObject({ kind: "pointer", word: "this", level: null, blockKind: null });
  });

  it("takes email, design, frame and version all to mean a draft", () => {
    for (const noun of ["email", "design", "frame", "version", "draft"]) {
      expect(scanReferences({ text: `copy it from the first ${noun}` }).at(-1)).toMatchObject({
        kind: "ordinal",
        text: `the first ${noun}`,
      });
      expect(scanReferences({ text: `use this ${noun}` })[0]).toMatchObject({ kind: "pointer", level: "draft" });
    }
    expect(scanReferences({ text: "move the picture to design 2" }).at(-1)).toMatchObject({ kind: "ordinal", position: 1 });
    expect(scanReferences({ text: "make this pic bigger" })[0]).toMatchObject({ level: "block", blockKind: "image" });
    expect(scanReferences({ text: "first, zoom in" })).toEqual([]);
  });

  it("reads the pointer said in so many words", () => {
    expect(kinds("I like the theme of the email that my mouse is over")).toEqual([
      ["pointer", "the email that my mouse is over"],
    ]);
    expect(scanReferences({ text: "move the image I'm pointing at up" })[0]).toMatchObject({
      kind: "pointer",
      level: "block",
      blockKind: "image",
    });
    expect(scanReferences({ text: "delete the section under my cursor" })[0]).toMatchObject({
      kind: "pointer",
      level: "section",
    });
  });

  it("ignores a bare 'that' used as a conjunction", () => {
    expect(kinds("make it so that the button pops")).toEqual([]);
    expect(kinds("use that one")).toEqual([["pointer", "that one"]]);
  });

  it("reads ordinals and draft numbers", () => {
    expect(scanReferences({ text: "the third one" })[0]).toMatchObject({ kind: "ordinal", position: 2 });
    expect(scanReferences({ text: "the last email" })[0]).toMatchObject({ kind: "ordinal", position: "last" });
    expect(scanReferences({ text: "open draft two" })[0]).toMatchObject({ kind: "ordinal", position: 1 });
  });

  it("reads sides", () => {
    expect(scanReferences({ text: "like the one on the right" })[0]).toMatchObject({ kind: "side", side: "right" });
  });

  it("prefers the longest looks phrase over its parts", () => {
    const matches = scanReferences({ text: "use the section with the blue background from the third email" });
    expect(matches.map((match) => match.kind)).toEqual(["looks", "ordinal"]);
    expect(matches[0]).toMatchObject({ color: "blue", attribute: "background", level: "section" });
  });

  it("maps 'the one with the green heading' to a draft and 'the coral button' to a block", () => {
    expect(scanReferences({ text: "the one with the green heading" })[0]).toMatchObject({
      kind: "looks",
      color: "green",
      attribute: "heading",
      level: "draft",
    });
    expect(scanReferences({ text: "the coral button" })[0]).toMatchObject({
      kind: "looks",
      attribute: "button",
      level: "block",
    });
    expect(scanReferences({ text: "the greenish section" })[0]).toMatchObject({ color: "green" });
  });

  it("only counts 'it' after something it can refer to", () => {
    expect(kinds("make it pop")).toEqual([]);
    expect(kinds("take this and remix it")).toEqual([
      ["pointer", "this"],
      ["anaphora", "it"],
    ]);
  });

  it("skips matches before fromIndex (typed text)", () => {
    const text = "this is typed. copy this";
    expect(scanReferences({ text, fromIndex: 15 }).map((match) => match.start)).toEqual([20]);
  });

  it("keys matches by position and words so bindings survive re-renders", () => {
    const first = scanReferences({ text: "copy this" });
    const second = scanReferences({ text: "copy this section" });
    expect(first[0].key).toBe("5|this");
    expect(second[0].key).toBe("5|this section");
  });
});

describe("isScopedBy", () => {
  it("ties a looks phrase to a following draft reference", () => {
    const text = "the blue section from the third email";
    const [looks, ordinal] = scanReferences({ text });
    expect(isScopedBy({ text, match: looks, next: ordinal })).toBe(true);
    const unrelated = "the blue section and the third email";
    const [a, b] = scanReferences({ text: unrelated });
    expect(isScopedBy({ text: unrelated, match: a, next: b })).toBe(false);
  });
});
