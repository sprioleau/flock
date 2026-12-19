import type { GraphicPatch } from "@flock/email-sdk";
import { contrastBetween, type Box, type GraphicFonts, type GraphicLayout } from "./layout";
import type { GraphicRecipe } from "./recipe";

/*
  A second look at the picture, by measuring it: would a reader on a phone
  see the logo, read the words and recognize the product? Each finding comes
  with the change that fixes it. People get a Fix button, the agent gets the
  fixes applied before it hands the picture over.
*/

export type GraphicCheckId = "logo" | "small" | "overflow" | "product" | "gap" | "cover" | "glyphs";

export interface GraphicFinding {
  id: GraphicCheckId;
  message: string;
  fix: GraphicPatch | null;
}

/*
  A 600px email on a 390px phone, less the usual gutters.
*/
const PHONE_WIDTH = 358;
const MIN_PHONE_HEADLINE = 18;

const CENTERED: GraphicPatch = { productX: 0, productY: 0, productScale: 1 };

function overlap(first: Box, second: Box): number {
  const width = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
  const height = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
  return Math.max(0, width) * Math.max(0, height);
}

/*
  What to let go of first when the words do not fit: extra size, then the
  drawn button (an email has a real one), then the supporting line.
*/
function trimWords(recipe: GraphicRecipe): GraphicPatch | null {
  if (recipe.textScale > 1) {
    return { textScale: 1 };
  }
  if (recipe.cta !== "") {
    return { cta: "" };
  }
  return recipe.sub === "" ? null : { sub: "" };
}

export function checkGraphic({ recipe, layout, fonts }: { recipe: GraphicRecipe; layout: GraphicLayout; fonts: GraphicFonts }): GraphicFinding[] {
  const findings: GraphicFinding[] = [];
  const { width, height } = layout.canvas;
  const canvasBox = { x: 0, y: 0, width, height };
  const { metrics } = layout;

  const behindLogo = layout.panel?.color ?? layout.ground;
  if (layout.logo !== null) {
    const ratio = contrastBetween(layout.logo.tint ?? layout.logo.source.color, behindLogo);
    if (ratio < 3 && !layout.logo.source.isOpaque) {
      findings.push({ id: "logo", message: "The logo fades into the background", fix: recipe.logoTone === "auto" ? null : { logoTone: "auto" } });
    }
  }

  if (!fonts.headline.canDraw(`${recipe.headline.replace(/\*/g, "")}${recipe.sub}${recipe.tag}${recipe.cta}`)) {
    findings.push({ id: "glyphs", message: "The brand font is missing a character you used", fix: null });
  }

  const phoneHeadline = metrics.headlineSize * (PHONE_WIDTH / width);
  const right = metrics.wordsBox.x + metrics.wordsBox.width;
  const bottom = metrics.wordsBox.y + metrics.wordsBox.height;
  if (metrics.isHeadlineClipped || right > width + 1 || bottom > height + 1 || metrics.wordsBox.y < 0) {
    findings.push({
      id: "overflow",
      message: recipe.textScale > 1 ? "The headline outgrew its space" : "There are too many words for this layout",
      fix: trimWords(recipe),
    });
  } else if (phoneHeadline < MIN_PHONE_HEADLINE) {
    findings.push({
      id: "small",
      message: `The headline is only ${Math.round(phoneHeadline)}px tall on a phone`,
      fix: recipe.textScale < 1 ? { textScale: 1 } : null,
    });
  }

  const { product } = layout;
  if (product !== null) {
    const isMoved = recipe.productX !== 0 || recipe.productY !== 0 || recipe.productScale !== 1;
    const visibleShare = overlap(product, canvasBox) / (width * height);
    if (visibleShare < (product.source.isCutout ? 0.08 : 0.16)) {
      findings.push({ id: "product", message: "Too little of the product shows", fix: isMoved ? CENTERED : null });
    } else if (metrics.shouldBleed && !product.source.isCutout) {
      const leaves = product.x < 0 || product.y < 0 || product.x + product.width > width || product.y + product.height > height;
      const rightGap = width - (product.x + product.width);
      const hasRightGap = (recipe.layout === "corner" || recipe.layout === "tilt") && rightGap > 1 && product.source.width * product.source.crop.width > product.source.height * product.source.crop.height;
      if (!leaves || hasRightGap) {
        findings.push({ id: "gap", message: "The product stops short of the edge", fix: isMoved ? CENTERED : null });
      }
    }
    if (layout.panel === null && overlap(product, metrics.wordsBox) > metrics.wordsBox.width * metrics.wordsBox.height * 0.02) {
      findings.push({ id: "cover", message: "The product runs under the words", fix: isMoved ? CENTERED : recipe.textScale > 1 ? { textScale: 1 } : null });
    }
  }
  return findings;
}
