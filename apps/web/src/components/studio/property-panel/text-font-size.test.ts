import { getSchema } from "@tiptap/core";
import { textDocSchema, type TextDoc } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { createTextBlockExtensions } from "../text-editor/text-block-extensions";
import {
  applyFontSizeToTextDoc,
  proseMirrorFontSizeRuns,
  summarizeFontSize,
  textDocFontSizeRuns,
} from "./text-font-size";

const headingAndParagraph: TextDoc = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Big news" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Read ", marks: [{ type: "bold" }] },
        { type: "text", text: "more", marks: [{ type: "textStyle", attrs: { color: "#c0392b" } }] },
      ],
    },
  ],
};

const paragraphOnly: TextDoc = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
};

describe("font size summary", () => {
  it("reads an untouched paragraph as its 14px default, unset", () => {
    expect(summarizeFontSize(textDocFontSizeRuns(paragraphOnly))).toMatchObject({ value: undefined, effective: 14 });
  });

  it("reads a heading by its level default", () => {
    const heading: TextDoc = {
      type: "doc",
      content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Hi" }] }],
    };
    expect(summarizeFontSize(textDocFontSizeRuns(heading)).effective).toBe(24);
  });

  it("reads a heading plus paragraph as mixed, stepping from the largest", () => {
    expect(summarizeFontSize(textDocFontSizeRuns(headingAndParagraph))).toEqual({
      value: undefined,
      effective: undefined,
      largest: 32,
    });
  });

  it("counts an empty paragraph at its default", () => {
    expect(summarizeFontSize(textDocFontSizeRuns({ type: "doc", content: [{ type: "paragraph" }] })).effective).toBe(14);
  });
});

describe("applyFontSizeToTextDoc (no selection: the whole block)", () => {
  it("sizes every run, heading and paragraph alike, keeping other marks", () => {
    const next = applyFontSizeToTextDoc(headingAndParagraph, 18);
    expect(textDocSchema.safeParse(next).success).toBe(true);
    expect(summarizeFontSize(textDocFontSizeRuns(next))).toMatchObject({ value: 18, effective: 18 });
    const paragraph = next.content[1]!;
    expect(paragraph.content).toEqual([
      { type: "text", text: "Read ", marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontSize: "18px" } }] },
      { type: "text", text: "more", marks: [{ type: "textStyle", attrs: { color: "#c0392b", fontSize: "18px" } }] },
    ]);
  });

  it("clearing removes only the size, dropping a textStyle left empty", () => {
    const sized = applyFontSizeToTextDoc(headingAndParagraph, 18);
    const cleared = applyFontSizeToTextDoc(sized, undefined);
    expect(textDocSchema.safeParse(cleared).success).toBe(true);
    expect(cleared).toEqual(headingAndParagraph);
  });

  it("replaces an existing size", () => {
    const next = applyFontSizeToTextDoc(applyFontSizeToTextDoc(paragraphOnly, 40), 22);
    expect(next.content[0]!.content).toEqual([
      { type: "text", text: "Hello", marks: [{ type: "textStyle", attrs: { fontSize: "22px" } }] },
    ]);
  });
});

describe("proseMirrorFontSizeRuns (a selection in the open editor)", () => {
  const schema = getSchema(createTextBlockExtensions());
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Title" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "small " },
          { type: "text", text: "big", marks: [{ type: "textStyle", attrs: { fontSize: "28px" } }] },
        ],
      },
    ],
  });
  /*
    Positions: heading "Title" spans 1..6; the paragraph opens at 7, so
    "small " is 8..14 and "big" 14..17.
  */
  it("reads only the selected runs", () => {
    expect(summarizeFontSize(proseMirrorFontSizeRuns(doc, { from: 15, to: 17 }))).toMatchObject({ value: 28, effective: 28 });
    expect(summarizeFontSize(proseMirrorFontSizeRuns(doc, { from: 8, to: 12 }))).toMatchObject({ value: undefined, effective: 14 });
    expect(summarizeFontSize(proseMirrorFontSizeRuns(doc, { from: 2, to: 4 }))).toMatchObject({ effective: 32 });
  });

  it("reads a selection across sizes as mixed", () => {
    expect(summarizeFontSize(proseMirrorFontSizeRuns(doc, { from: 10, to: 16 }))).toMatchObject({
      value: undefined,
      effective: undefined,
      largest: 28,
    });
  });
});
