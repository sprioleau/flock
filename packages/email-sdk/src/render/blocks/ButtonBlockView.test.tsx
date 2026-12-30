import { describe, expect, it } from "vitest";
import { applyOperation } from "../../operations/apply";
import { createSampleDocument } from "../../store/document";
import { renderToHTML } from "../render-to-html";

async function renderButton(properties: Record<string, unknown>): Promise<string> {
  const result = applyOperation(createSampleDocument(), {
    name: "updateBlockProperties",
    blockId: "btn_t9u0",
    properties,
  });
  if (!result.isOk) throw new Error(JSON.stringify(result.errors));
  const html = await renderToHTML(result.doc);
  return /<a\b[^>]*>/.exec(html.slice(html.lastIndexOf("<a", html.indexOf("mso-font-width"))))![0];
}

describe("button label and fill", () => {
  it("adds nothing to a button that sets none of them", async () => {
    const anchor = await renderButton({});
    for (const css of ["font-size", "font-weight", "letter-spacing", "box-shadow", "background-image"]) {
      expect(anchor).not.toContain(css);
    }
  });

  it("writes size, weight, spacing, shadow and gradient as inline styles with a solid fallback", async () => {
    const anchor = await renderButton({
      backgroundColor: "#ffd95e",
      fontSize: 22,
      fontWeight: 700,
      letterSpacing: 1,
      shadow: { x: 0, y: 6, blur: 14, color: "#00000040" },
      backgroundGradient: { from: "#ffd95e", to: "#ff9f1c", angle: 90 },
    });
    expect(anchor).toContain("font-size:22px");
    expect(anchor).toContain("font-weight:700");
    expect(anchor).toContain("letter-spacing:1px");
    expect(anchor).toContain("box-shadow:0px 6px 14px #00000040");
    expect(anchor).toContain("background-image:linear-gradient(90deg, #ffd95e, #ff9f1c)");
    expect(anchor).toContain("background-color:#ffd95e");
  });

  it("refuses sizes outside 10 to 40", async () => {
    await expect(renderButton({ fontSize: 9 })).rejects.toThrow();
    await expect(renderButton({ fontSize: 41 })).rejects.toThrow();
  });
});
