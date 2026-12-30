import { getCorners } from "./geometry";
import type { LayeredArt } from "./recipe";
import { getFontKey, getWidestWord, type LayerFonts } from "./text";

/*
  What would look wrong in an inbox. A person sees these under the picture
  and the agent gets them with the result.
*/

export interface LayeredArtFinding {
  layerId: string;
  message: string;
}

const SMALLEST_READABLE_SIZE = 11;
const EDGE_TOLERANCE = 1;

export function checkLayeredArt({ art, fonts }: { art: LayeredArt; fonts: LayerFonts }): LayeredArtFinding[] {
  return art.layers.flatMap((layer) => {
    if (layer.type !== "text" || layer.isHidden) {
      return [];
    }
    const words = `"${layer.text.replace(/\s+/g, " ").slice(0, 28)}"`;
    const face = fonts.get(getFontKey(layer));
    const findings: LayeredArtFinding[] = [];
    if (layer.size < SMALLEST_READABLE_SIZE) {
      findings.push({ layerId: layer.id, message: `${words} is too small to read on a phone` });
    }
    if (face !== undefined && getWidestWord({ layer, face }) > layer.width + 0.5) {
      findings.push({ layerId: layer.id, message: `${words} is wider than its box` });
    }
    const isOutside = getCorners(layer).every(({ x, y }) => x < 0 || y < 0 || x > art.width || y > art.height);
    const bottom = Math.max(...getCorners(layer).map(({ y }) => y));
    const top = Math.min(...getCorners(layer).map(({ y }) => y));
    const slack = (layer.size * layer.lineHeight - layer.size) / 2 + EDGE_TOLERANCE;
    if (isOutside || bottom > art.height + slack || top < -slack) {
      findings.push({ layerId: layer.id, message: `${words} runs off the picture` });
    }
    return findings;
  });
}
