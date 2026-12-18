import { textDocSchema } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { copyToTextDoc } from "./copy-to-text-doc";

describe("copyToTextDoc", () => {
  it("turns a blank line into a visible gap: an empty paragraph between the two", () => {
    const doc = copyToTextDoc({ text: "First paragraph.\n\nSecond paragraph.", marks: [] });
    expect(doc.content.map((node) => node.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(doc.content[1]!.content ?? []).toHaveLength(0);
    expect(textDocSchema.safeParse(doc).success).toBe(true);
  });

  it("keeps a single newline as a line break inside one paragraph", () => {
    const doc = copyToTextDoc({ text: "One\ntwo", marks: [] });
    expect(doc.content).toHaveLength(1);
    expect(doc.content[0]!.content!.map((run) => run.type)).toEqual(["text", "hardBreak", "text"]);
  });

  it("sets **double-starred** words in bold and drops the stars", () => {
    const doc = copyToTextDoc({ text: "**16.7M** Display Colors", marks: [{ type: "textStyle", attrs: { color: "#222222" } }] });
    const runs = doc.content[0]!.content as Array<{ text: string; marks?: Array<{ type: string }> }>;
    expect(runs.map((run) => run.text)).toEqual(["16.7M", " Display Colors"]);
    expect(runs[0]!.marks!.map((mark) => mark.type)).toEqual(["textStyle", "bold"]);
    expect(runs[1]!.marks!.map((mark) => mark.type)).toEqual(["textStyle"]);
    expect(textDocSchema.safeParse(doc).success).toBe(true);
  });

  it("leaves a lone star or an unclosed pair as plain text", () => {
    const doc = copyToTextDoc({ text: "5* rated, **so good", marks: [] });
    expect((doc.content[0]!.content as Array<{ text: string }>).map((run) => run.text).join("")).toBe("5* rated, **so good");
  });
});
