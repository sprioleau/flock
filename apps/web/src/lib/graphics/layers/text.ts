import type { GraphicFontFace } from "../font-face";
import type { TextLayer } from "./recipe";

/*
  Breaks a text layer into lines at its width and draws them as outlines, so
  the editor and the baked file agree to the pixel.
*/

export function getFontKey(layer: Pick<TextLayer, "font" | "weight">): string {
  return `${layer.font.family}|${layer.font.url ?? ""}|${layer.weight}`;
}

export type LayerFonts = ReadonlyMap<string, GraphicFontFace>;

export function breakLines({ layer, face }: { layer: TextLayer; face: GraphicFontFace }): string[] {
  const tracking = layer.letterSpacing / layer.size;
  function fits(text: string) {
    return face.measure({ text, size: layer.size, tracking }) <= layer.width + 0.5;
  }
  return layer.text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let current = "";
    for (const word of paragraph.split(" ")) {
      const candidate = current === "" ? word : `${current} ${word}`;
      if (current !== "" && !fits(candidate)) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    return [...lines, current];
  });
}

export function measureTextHeight({ layer, face }: { layer: TextLayer; face: GraphicFontFace }): number {
  return Math.ceil(breakLines({ layer, face }).length * layer.size * layer.lineHeight);
}

/*
  Capital letters sit in the middle of their line, which is what makes words
  look centered on a sign.
*/
export function drawText({ layer, face }: { layer: TextLayer; face: GraphicFontFace }): string {
  const tracking = layer.letterSpacing / layer.size;
  const step = layer.size * layer.lineHeight;
  return breakLines({ layer, face })
    .map((text, index) => {
      const width = face.measure({ text, size: layer.size, tracking });
      const x = layer.align === "left" ? 0 : layer.align === "right" ? layer.width - width : (layer.width - width) / 2;
      const y = index * step + step / 2 + (face.capHeight * layer.size) / 2;
      return face.draw({ text, x, y, size: layer.size, tracking });
    })
    .join("");
}

export function getWidestWord({ layer, face }: { layer: TextLayer; face: GraphicFontFace }): number {
  return Math.max(0, ...layer.text.split(/\s+/).map((text) => face.measure({ text, size: layer.size, tracking: layer.letterSpacing / layer.size })));
}
