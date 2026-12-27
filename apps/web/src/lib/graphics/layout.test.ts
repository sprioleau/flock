import { GRAPHIC_LAYOUT_IDS, GRAPHIC_SIZE_IDS, type GraphicPatch } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { checkGraphic } from "./checks";
import { computeGraphicLayout, contrastBetween } from "./layout";
import { createGraphicRecipe } from "./recipe";
import { DARK_LOGO, SCREENSHOT, createTestBrand, loadTestFonts } from "./test-support/graphic-fixtures";

const fonts = loadTestFonts();

function layOut(patch: GraphicPatch, brand = createTestBrand()) {
  const recipe = createGraphicRecipe({ brand, patch: { headline: "Every draft, on *one canvas.*", ...patch } });
  const layout = computeGraphicLayout({ recipe, product: SCREENSHOT, fonts });
  return { recipe, layout, findings: checkGraphic({ recipe, layout, fonts }) };
}

describe("graphic layouts", () => {
  it("starts the logo, headline, supporting line and product on one edge", () => {
    const { layout } = layOut({ layout: "corner", sub: "You and your agent edit the same email." });
    const edge = layout.logo!.x;
    expect(Math.abs(layout.metrics.headlineBox.x - edge)).toBeLessThanOrEqual(3);
    expect(Math.abs(layout.product!.x - edge)).toBeLessThanOrEqual(3);
  });

  it("runs an app screen off the right and bottom edges", () => {
    const { layout } = layOut({ layout: "corner" });
    const { x, y, width, height } = layout.product!;
    expect(x).toBeGreaterThan(0);
    expect(x + width).toBeGreaterThan(layout.canvas.width);
    expect(y + height).toBeGreaterThan(layout.canvas.height);
  });

  it.each(GRAPHIC_SIZE_IDS.flatMap((size) => GRAPHIC_LAYOUT_IDS.map((layout) => ({ size, layout }))))(
    "needs no correcting by default: $layout in $size",
    ({ size, layout }) => {
      const problems = layOut({ size, layout }).findings.filter((finding) => finding.id !== "small");
      expect(problems).toEqual([]);
    },
  );

  it("recolors a dark logo on a dark ground and leaves it alone on a light one", () => {
    const onDark = layOut({ ground: "dark" }).layout;
    expect(contrastBetween(onDark.logo!.tint!, onDark.ground)).toBeGreaterThan(4);
    expect(layOut({ ground: "light" }).layout.logo!.tint).toBeNull();
  });

  it("prefers the brand's own light logo over recoloring the dark one", () => {
    const lightLogo = { ...DARK_LOGO, url: "https://brand.test/logo-light.png", color: "#ffffff" };
    const { layout } = layOut({ ground: "dark" }, createTestBrand({ logos: [DARK_LOGO, lightLogo] }));
    expect(layout.logo).toMatchObject({ source: { url: lightLogo.url }, tint: null });
  });

  it("shows only words in the words-only layout", () => {
    expect(layOut({ layout: "type" }).layout.product).toBeNull();
  });
});

describe("graphic checks", () => {
  it("catches a product pulled away from the edge and offers the way back", () => {
    const gap = layOut({ layout: "corner", productX: -30 }).findings.find((finding) => finding.id === "gap");
    expect(gap?.fix).toEqual({ productX: 0, productY: 0, productScale: 1 });
  });

  it("catches a product dragged over the words", () => {
    expect(layOut({ layout: "corner", sub: "A line", productY: -30 }).findings.map((finding) => finding.id)).toContain("cover");
  });

  it("catches a logo that fades and offers the readable version", () => {
    const logo = layOut({ ground: "dark", logoTone: "original" }).findings.find((finding) => finding.id === "logo");
    expect(logo?.fix).toEqual({ logoTone: "auto" });
  });

  it("warns when a headline gets too small to read on a phone", () => {
    const findings = layOut({ size: "banner", layout: "closeup", textScale: 0.6 }).findings;
    expect(findings).toContainEqual(expect.objectContaining({ id: "small", fix: { textScale: 1 } }));
  });
});
