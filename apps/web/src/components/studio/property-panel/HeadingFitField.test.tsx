import { DEFAULT_GLOBAL_STYLES, type EmailDocument, type TextBlock, type TextDoc } from "@flock/email-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/*
  552px is the 600px column less the default 24px section padding a side,
  which is what a text block straight under a section gets.
*/
vi.mock("./usePanelDispatch", () => ({
  useCommitBlockProperties: () => vi.fn(),
  useCommitText: () => vi.fn(),
  useEndCoalescing: () => vi.fn(),
  useResolvedGlobals: () => DEFAULT_GLOBAL_STYLES,
  useTextBlockMeasure: () => 552,
}));

const { TextPanel } = await import("./block-panels");
const { estimateTextBlockMeasure, planHeadingFit } = await import("./heading-fit");

const LONG_HEADLINE = "The making of the Lightweight Synchilla Snap-T Pullover for cold mornings";
const SHORT_HEADLINE = "The Season Sale";

function textBlock(text: TextDoc): TextBlock {
  return { id: "txt_a1b2", type: "text", parentId: "sec_a1b2", childrenIds: [], properties: { text } };
}

function headingDoc({ headline, fontSize }: { headline: string; fontSize?: number }): TextDoc {
  const marks = fontSize === undefined ? undefined : [{ type: "textStyle" as const, attrs: { fontSize: `${fontSize}px` } }];
  return {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: headline, ...(marks ? { marks } : {}) }] },
      { type: "paragraph", content: [{ type: "text", text: "Body copy stays as it is." }] },
    ],
  };
}

function renderTextPanel(text: TextDoc): string {
  return renderToStaticMarkup(<TextPanel block={textBlock(text)} />);
}

/*
  The <button> whose visible label is `label`, or "" when there is none.
*/
function buttonLabelled(markup: string, label: string): string {
  return new RegExp(`<button[^>]*>${label}</button>`).exec(markup)?.[0] ?? "";
}

function headingRunSizes(text: TextDoc): Array<string | undefined> {
  const heading = text.content[0];
  if (heading?.type !== "heading") {
    return [];
  }
  return (heading.content ?? []).map((inline) => {
    if (inline.type !== "text") {
      return undefined;
    }
    const textStyle = inline.marks?.find((mark) => mark.type === "textStyle");
    return textStyle?.type === "textStyle" ? textStyle.attrs.fontSize : undefined;
  });
}

describe("TextPanel heading fit", () => {
  it("is absent when the block holds only paragraphs", () => {
    const markup = renderTextPanel({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: LONG_HEADLINE }] }],
    });
    expect(markup).not.toContain("Fit heading");
    expect(markup).not.toContain("Fit to 3 lines");
  });

  it("offers to fit a long 52px heading, and fitting commits a smaller size on every run", () => {
    const text: TextDoc = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [
            { type: "text", text: "The making of the ", marks: [{ type: "textStyle", attrs: { fontSize: "52px" } }] },
            {
              type: "text",
              text: "Lightweight Synchilla Snap-T Pullover",
              marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontSize: "52px", color: "#c0392b" } }],
            },
            { type: "text", text: " for cold mornings" },
          ],
        },
      ],
    };
    const markup = renderTextPanel(text);
    expect(buttonLabelled(markup, "Fit to 3 lines")).not.toContain(" disabled=\"\"");

    const plan = planHeadingFit({ text, measure: 552, maxLines: 3 });
    expect(plan?.currentFontSize).toBe(52);
    expect(plan?.currentLineCount).toBeGreaterThan(3);
    const nextText = plan?.nextText;
    expect(nextText).toBeDefined();
    const sizes = headingRunSizes(nextText!);
    expect(new Set(sizes).size).toBe(1);
    expect(Number.parseInt(sizes[0] ?? "", 10)).toBeLessThan(52);
    /*
      The other marks on a run survive: only the size changes.
    */
    const styledRun = nextText!.content[0]?.type === "heading" ? nextText!.content[0].content?.[1] : undefined;
    expect(styledRun).toMatchObject({
      marks: [{ type: "bold" }, { type: "textStyle", attrs: { color: "#c0392b", fontSize: sizes[0] } }],
    });
  });

  it("leaves a short heading unchanged and says it already fits", () => {
    const text = headingDoc({ headline: SHORT_HEADLINE, fontSize: 52 });
    const markup = renderTextPanel(text);
    expect(buttonLabelled(markup, "Fits in 2 lines")).toContain(" disabled=\"\"");
    expect(buttonLabelled(markup, "Fits in 3 lines")).toContain(" disabled=\"\"");
    expect(markup).not.toContain("Fit to 3 lines");

    const plan = planHeadingFit({ text, measure: 552, maxLines: 2 });
    expect(plan?.isFitting).toBe(true);
    expect(plan?.nextText).toBeUndefined();
  });

  it("reads an unmarked heading at its level's renderer size", () => {
    const plan = planHeadingFit({ text: headingDoc({ headline: SHORT_HEADLINE }), measure: 552, maxLines: 3 });
    expect(plan?.currentFontSize).toBe(36);
  });
});

describe("estimateTextBlockMeasure", () => {
  it("narrows the measure to the column a heading sits in", () => {
    const document = {
      sec_a1b2: { id: "sec_a1b2", type: "section", parentId: "root", childrenIds: ["row_a1b2"], properties: {} },
      row_a1b2: { id: "row_a1b2", type: "row", parentId: "sec_a1b2", childrenIds: ["col_a1b2", "col_c3d4"], properties: {} },
      col_a1b2: { id: "col_a1b2", type: "column", parentId: "row_a1b2", childrenIds: ["txt_a1b2"], properties: {} },
      col_c3d4: { id: "col_c3d4", type: "column", parentId: "row_a1b2", childrenIds: [], properties: {} },
    } as unknown as EmailDocument;
    const inSection = estimateTextBlockMeasure({
      document,
      block: textBlock(headingDoc({ headline: SHORT_HEADLINE })),
      globals: undefined,
    });
    const inColumn = estimateTextBlockMeasure({
      document,
      block: { ...textBlock(headingDoc({ headline: SHORT_HEADLINE })), parentId: "col_a1b2" },
      globals: undefined,
    });
    expect(inSection).toBe(552);
    expect(inColumn).toBe(276);
  });

  it("measures a heading in a row nested inside a column", () => {
    const document = {
      sec_a1b2: { id: "sec_a1b2", type: "section", parentId: "root", childrenIds: ["row_a1b2"], properties: {} },
      row_a1b2: { id: "row_a1b2", type: "row", parentId: "sec_a1b2", childrenIds: ["col_a1b2"], properties: {} },
      col_a1b2: {
        id: "col_a1b2",
        type: "column",
        parentId: "row_a1b2",
        childrenIds: ["row_c3d4"],
        properties: { paddingLeft: 16, paddingRight: 16 },
      },
      row_c3d4: { id: "row_c3d4", type: "row", parentId: "col_a1b2", childrenIds: ["col_c3d4", "col_e5f6"], properties: {} },
      col_c3d4: { id: "col_c3d4", type: "column", parentId: "row_c3d4", childrenIds: ["txt_a1b2"], properties: {} },
      col_e5f6: { id: "col_e5f6", type: "column", parentId: "row_c3d4", childrenIds: [], properties: {} },
    } as unknown as EmailDocument;
    const measure = estimateTextBlockMeasure({
      document,
      block: { ...textBlock(headingDoc({ headline: SHORT_HEADLINE })), parentId: "col_c3d4" },
      globals: undefined,
    });
    /*
      552 less the host column's 32px of side padding, then half of that.
    */
    expect(measure).toBe(260);
  });
});
