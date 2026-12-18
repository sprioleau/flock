import { describe, expect, it } from "vitest";
import { render } from "react-email";
import type { SectionBlock } from "../../schema/blocks";
import { resolveBlockStyles } from "../styles";
import { SectionBlockView } from "./SectionBlockView";

function sectionBlock(properties: SectionBlock["properties"] = {}): SectionBlock {
  return {
    id: "sec_a1b2",
    type: "section",
    parentId: "root",
    childrenIds: [],
    properties,
  };
}

describe("SectionBlockView", () => {
  it("renders a section background image on the content container with a color fallback", async () => {
    const block = sectionBlock({
      innerBackgroundColor: "#f8f7f2",
      outerBackgroundColor: "#101010",
      backgroundImageUrl: "https://cdn.example.com/hero.jpg",
      backgroundSize: "cover",
      backgroundPosition: "top center",
      backgroundRepeat: "no-repeat",
    });
    const html = await render(
      <SectionBlockView block={block} resolvedStyles={resolveBlockStyles(undefined, block)} />,
    );
    expect(html).toContain("background-color:#101010");
    expect(html).toContain("background-color:#f8f7f2");
    expect(html).toContain("background-image:url(&quot;https://cdn.example.com/hero.jpg&quot;)");
    expect(html).toContain("background-size:cover");
    expect(html).toContain("background-position:top center");
    expect(html).toContain("background-repeat:no-repeat");
  });

  it("renders a section without an overlay exactly as before overlays existed", async () => {
    const block = sectionBlock({
      innerBackgroundColor: "#f8f7f2",
      backgroundImageUrl: "https://cdn.example.com/hero.jpg",
      backgroundSize: "cover",
      paddingTop: 48,
    });
    const html = await render(
      <SectionBlockView block={block} resolvedStyles={resolveBlockStyles(undefined, block)}>
        <p>Headline</p>
      </SectionBlockView>,
    );
    expect(html).toMatchInlineSnapshot(`"<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><!--$--><table align="center" width="100%" border="0" cellPadding="0" cellSpacing="0" role="presentation" style="background-color:#f4f4f4"><tbody><tr><td><table align="center" width="100%" border="0" cellPadding="0" cellSpacing="0" role="presentation" style="max-width:600px;width:100%;background-color:#f8f7f2;background-image:url(&quot;https://cdn.example.com/hero.jpg&quot;);background-size:cover"><tbody><tr style="width:100%"><td style="padding-top:48px;padding-bottom:12px;padding-left:24px;padding-right:24px"><p>Headline</p></td></tr></tbody></table></td></tr></tbody></table><!--/$-->"`);
  });

  it("lays a translucent scrim over the photo and falls back to the solid scrim color", async () => {
    const block = sectionBlock({
      innerBackgroundColor: "#f8f7f2",
      backgroundImageUrl: "https://cdn.example.com/hero.jpg",
      backgroundSize: "cover",
      backgroundOverlay: { color: "#000000", opacity: 0.45 },
      paddingTop: 48,
    });
    const html = await render(
      <SectionBlockView block={block} resolvedStyles={resolveBlockStyles(undefined, block)}>
        <p>Headline</p>
      </SectionBlockView>,
    );
    /*
      Images off, or a client without CSS background images: the content
      area is the solid scrim color, so light text stays readable.
    */
    expect(html).toContain("background-color:#000000");
    expect(html).not.toContain("background-color:#f8f7f2");
    expect(html).toContain("background-image:url(&quot;https://cdn.example.com/hero.jpg&quot;)");
    /*
      Images on: a translucent layer of the scrim color sits between the
      photo and the content, and it carries the section padding so the
      scrim covers the whole band.
    */
    expect(html).toMatch(/<td[^>]*style="[^"]*background-color:rgba\(0,0,0,0\.45\)[^"]*padding-top:48px/);
    expect(html.indexOf("rgba(0,0,0,0.45)")).toBeLessThan(html.indexOf("Headline"));
  });

  it("ignores an overlay when the section has no background image", async () => {
    const withOverlay = sectionBlock({ backgroundOverlay: { color: "#000000", opacity: 0.45 } });
    const without = sectionBlock();
    const [overlayHtml, plainHtml] = await Promise.all([
      render(<SectionBlockView block={withOverlay} resolvedStyles={resolveBlockStyles(undefined, withOverlay)} />),
      render(<SectionBlockView block={without} resolvedStyles={resolveBlockStyles(undefined, without)} />),
    ]);
    expect(overlayHtml).toBe(plainHtml);
  });
});
