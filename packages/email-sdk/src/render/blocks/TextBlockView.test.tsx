import { describe, expect, it } from "vitest";
import { render } from "react-email";
import type { TextBlock } from "../../schema/blocks";
import type { TextDoc } from "../../schema/text";
import { resolveBlockStyles } from "../styles";
import { TextBlockView } from "./TextBlockView";
import { PARAGRAPH_FONT_SIZE_PX } from "./shared";

function textBlockWithDoc(doc: TextDoc): TextBlock {
  return {
    id: "txt_a1b2",
    type: "text",
    parentId: "sec_a1b2",
    childrenIds: [],
    properties: { text: doc },
  };
}

async function renderDoc(doc: TextDoc, globals?: Parameters<typeof resolveBlockStyles>[0]) {
  const block = textBlockWithDoc(doc);
  return render(
    <TextBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} />,
  );
}

describe("TextBlockView", () => {
  /*
    An empty paragraph is the blank line between two paragraphs. Paragraph
    margins are zeroed, so an empty <p> would collapse and the two
    paragraphs would run together: it has to hold one line.
  */
  it("keeps an empty paragraph one line tall so a blank line shows as a gap", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "First" }] },
        { type: "paragraph" },
        { type: "paragraph", content: [{ type: "text", text: "Second" }] },
      ],
    });
    const paragraphs = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((match) => match[1]);
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[1]).toMatch(/<br\s*\/?>|&nbsp;|\u00a0/);
  });

  it("renders heading nodes as h1/h2/h3 with level-scoped global styles", async () => {
    const html = await renderDoc(
      {
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "One" }] },
          { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Two" }] },
          { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Three" }] },
        ],
      },
      { heading2TextColor: "#22aa22" },
    );
    expect(html).toContain("<h1");
    expect(html).toContain("<h2");
    expect(html).toContain("<h3");
    expect(html).toMatch(/<h2[^>]*color:#22aa22/);
  });

  /*
    Owner, calibration round 2: "more heading vs body size contrast". The
    level-1 heading stands at least two and a half times the 14px body.
  */
  it("sets a level-1 heading at least 2.5 times the paragraph size", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Head" }] },
        { type: "paragraph", content: [{ type: "text", text: "Body" }] },
      ],
    });
    const headingPx = Number(/<h1[^>]*font-size:(\d+)px/.exec(html)?.[1]);
    expect(headingPx / PARAGRAPH_FONT_SIZE_PX).toBeGreaterThanOrEqual(2.5);
  });

  it("applies a node's textAlign attr as inline text-align, over the block default", async () => {
    /*
      The owner scenario: one text block with a centered heading above a
      paragraph that keeps the block's (left) alignment.
    */
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2, textAlign: "center" },
          content: [{ type: "text", text: "Centered heading" }],
        },
        { type: "paragraph", content: [{ type: "text", text: "Left body" }] },
      ],
    });
    expect(html).toMatch(/<h2[^>]*text-align:center/);
    expect(html).toMatch(/<p[^>]*text-align:left/);
  });

  it("lets an explicit textAlign:left beat a centered block-level default", async () => {
    const block: TextBlock = {
      ...textBlockWithDoc({
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { textAlign: "left" },
            content: [{ type: "text", text: "Explicit left" }],
          },
          { type: "paragraph", content: [{ type: "text", text: "Inherits center" }] },
        ],
      }),
    };
    block.properties.textAlign = "center";
    const html = await render(
      <TextBlockView block={block} resolvedStyles={resolveBlockStyles(undefined, block)} />,
    );
    expect(html).toMatch(/<p[^>]*text-align:left[^>]*>Explicit left/);
    expect(html).toMatch(/<p[^>]*text-align:center[^>]*>Inherits center/);
  });

  it("renders paragraph nodes as <p> via React Email Text", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
    });
    expect(html).toMatch(/<p[^>]*>Hello<\/p>/);
  });

  it("maps bold → <strong> and italic → <em>", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "B", marks: [{ type: "bold" }] },
            { type: "text", text: "I", marks: [{ type: "italic" }] },
          ],
        },
      ],
    });
    expect(html).toContain("<strong>B</strong>");
    expect(html).toContain("<em>I</em>");
  });

  it("maps underline and strike to text-decoration spans", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "U", marks: [{ type: "underline" }] },
            { type: "text", text: "S", marks: [{ type: "strike" }] },
          ],
        },
      ],
    });
    expect(html).toMatch(/<span[^>]*text-decoration:underline[^>]*>U<\/span>/);
    expect(html).toMatch(/<span[^>]*text-decoration:line-through[^>]*>S<\/span>/);
  });

  it("maps link marks to <a> colored by globals.linkTextColor", async () => {
    const html = await renderDoc(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "docs",
                marks: [{ type: "link", attrs: { href: "https://example.com/docs" } }],
              },
            ],
          },
        ],
      },
      { linkTextColor: "#ff6600" },
    );
    expect(html).toMatch(/<a[^>]*href="https:\/\/example\.com\/docs"/);
    expect(html).toMatch(/<a[^>]*color:#ff6600/);
  });

  it("nests stacked marks (bold + italic + link) around one run", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "all",
              marks: [
                { type: "bold" },
                { type: "italic" },
                { type: "link", attrs: { href: "https://example.com" } },
              ],
            },
          ],
        },
      ],
    });
    expect(html).toMatch(/<a[^>]*><em><strong>all<\/strong><\/em><\/a>/);
  });

  it("maps textStyle attrs to inline font-family / color / font-size on a span", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "styled",
              marks: [
                {
                  type: "textStyle",
                  attrs: {
                    fontFamily: "Georgia, 'Times New Roman', serif",
                    color: "#c0392b",
                    fontSize: "18px",
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(html).toMatch(
      /<span[^>]*font-family:Georgia, &#x27;Times New Roman&#x27;, serif[^>]*>styled<\/span>/,
    );
    expect(html).toMatch(/<span[^>]*color:#c0392b[^>]*>styled<\/span>/);
    expect(html).toMatch(/<span[^>]*font-size:18px[^>]*>styled<\/span>/);
  });

  it("emits only the textStyle attrs that are present", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "red", marks: [{ type: "textStyle", attrs: { color: "#ff0000" } }] },
          ],
        },
      ],
    });
    expect(html).toMatch(/<span style="color:#ff0000">red<\/span>/);
    expect(html).not.toContain("font-family:undefined");
    expect(html).not.toContain("font-size:undefined");
  });

  it("maps highlight to an inline background-color span", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "hi", marks: [{ type: "highlight", attrs: { color: "#fff3a3" } }] },
          ],
        },
      ],
    });
    expect(html).toMatch(/<span[^>]*background-color:#fff3a3[^>]*>hi<\/span>/);
  });

  it("nests textStyle and highlight with the classic marks", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "all",
              marks: [
                { type: "bold" },
                { type: "textStyle", attrs: { color: "#0044cc" } },
                { type: "highlight", attrs: { color: "#fff3a3" } },
              ],
            },
          ],
        },
      ],
    });
    expect(html).toMatch(
      /<span[^>]*background-color:#fff3a3[^>]*><span[^>]*color:#0044cc[^>]*><strong>all<\/strong><\/span><\/span>/,
    );
  });

  it("renders hardBreak as <br", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "line one" },
            { type: "hardBreak" },
            { type: "text", text: "line two" },
          ],
        },
      ],
    });
    expect(html).toMatch(/line one<br\s*\/?>line two/);
  });

  it("applies the block's letter spacing, line height and uppercase to headings and paragraphs", async () => {
    const block: TextBlock = {
      ...textBlockWithDoc({
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Summer drop" }] },
          { type: "paragraph", content: [{ type: "text", text: "New colors" }] },
        ],
      }),
    };
    block.properties = { ...block.properties, letterSpacing: 2, lineHeight: 1.1, textTransform: "uppercase" };
    const html = await render(<TextBlockView block={block} resolvedStyles={resolveBlockStyles(undefined, block)} />);

    const heading = /<h1[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";
    const paragraph = /<p[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";
    for (const style of [heading, paragraph]) {
      expect(style).toContain("letter-spacing:2px");
      expect(style).toContain("line-height:1.1");
      expect(style).toContain("text-transform:uppercase");
    }
    expect(heading).not.toContain("line-height:1.3");
  });

  it("keeps the default line heights and adds no typography when the block sets none", async () => {
    const html = await renderDoc({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Summer drop" }] },
        { type: "paragraph", content: [{ type: "text", text: "New colors" }] },
      ],
    });
    expect(html).toMatch(/<h1[^>]*line-height:1.3/);
    expect(html).not.toContain("letter-spacing");
    expect(html).not.toContain("text-transform");
  });

  describe("font size marks (the panel's font size field)", () => {
    const sized = (fontSize: string): TextDoc => ({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Head", marks: [{ type: "textStyle", attrs: { fontSize } }] }] },
        { type: "paragraph", content: [{ type: "text", text: "Body", marks: [{ type: "textStyle", attrs: { fontSize } }] }] },
      ],
    });

    it("renders the size inline on the run in headings and paragraphs", async () => {
      const html = await renderDoc(sized("18px"));
      expect(html).toMatch(/<h1[^>]*>\s*<span style="font-size:18px">Head<\/span>/);
      expect(html).toMatch(/<p[^>]*>\s*<span style="font-size:18px">Body<\/span>/);
    });

    it("gives a paragraph run larger than its fixed 24px line its own line height", async () => {
      const html = await renderDoc(sized("32px"));
      expect(html).toMatch(/<p[^>]*>\s*<span[^>]*style="font-size:32px;line-height:1.2"[^>]*>Body/);
      /*
        Headings already scale their line (1.3, unitless).
      */
      expect(html).toMatch(/<h1[^>]*>\s*<span[^>]*style="font-size:32px"[^>]*>Head/);
    });

    it("leaves runs that fit the line, and blocks with their own line height, alone", async () => {
      expect(await renderDoc(sized("20px"))).not.toContain("line-height:1.2");
      const block = textBlockWithDoc(sized("40px"));
      block.properties.lineHeight = 1.5;
      const html = await render(<TextBlockView block={block} resolvedStyles={resolveBlockStyles(undefined, block)} />);
      expect(html).not.toContain("line-height:1.2");
      expect(html).toMatch(/<p[^>]*line-height:1.5/);
    });
  });
});
