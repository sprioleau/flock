import {
  DIVIDER_BASE_WIDTH,
  DIVIDER_PIXEL_RATIO,
  getDividerHeight,
  getEffectiveLineWidth,
  getEffectiveRoundness,
  type DividerSpec,
} from "./divider-spec";

/*
  The divider as an SVG document: the bottom color fills the whole picture
  and the top color fills everything above the edge. The server rasterizes
  this to the PNG an email shows (email clients do not render SVG), and the
  editor can show it directly. Pure and deterministic: the same spec always
  produces the same string.
*/

interface EdgePoint {
  x: number;
  y: number;
}

/*
  One sample per email pixel is smooth at the 2x PNG for curves and waves.
*/
const CURVE_SAMPLE_COUNT = DIVIDER_BASE_WIDTH;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/*
  How far a curve has risen at `fraction` of the width: 0 at both ends, 1 in
  the middle. Without roundness it is a sine arc. With it, the slice of an
  ellipse whose half-width is (width / 2) / (roundness / 100): a low value is
  a shallow slice, 100 is the whole half, vertical at the ends.
*/
function getCurveLevel({ fraction, roundness }: { fraction: number; roundness: number }): number {
  if (roundness === 0) {
    return Math.sin(Math.PI * fraction);
  }
  const reach = roundness / 100;
  const atEnds = Math.sqrt(1 - reach * reach);
  const here = Math.sqrt(Math.max(0, 1 - ((2 * fraction - 1) * reach) ** 2));
  return (here - atEnds) / (1 - atEnds);
}

/*
  The edge from left to right, as y positions within the drawable band
  [inset, inset + depth]. `inset` keeps half an accent line clear of the
  picture's top and bottom.
*/
export function buildDividerEdge(spec: DividerSpec): EdgePoint[] {
  const width = DIVIDER_BASE_WIDTH;
  const inset = getEffectiveLineWidth(spec) / 2;
  const { depth } = spec;
  const isDown = spec.direction === "down";

  switch (spec.shape) {
    case "straight": {
      const y = inset + depth / 2;
      return [
        { x: 0, y },
        { x: width, y },
      ];
    }
    case "slant":
      return isDown
        ? [
            { x: 0, y: inset },
            { x: width, y: inset + depth },
          ]
        : [
            { x: 0, y: inset + depth },
            { x: width, y: inset },
          ];
    case "zigzag": {
      const points: EdgePoint[] = [];
      const toothWidth = width / spec.count;
      for (let tooth = 0; tooth <= spec.count * 2; tooth += 1) {
        const isPeak = tooth % 2 === 1;
        /*
          "down" teeth hang from the section above into the one below.
        */
        const isLow = isDown ? isPeak : !isPeak;
        points.push({ x: (tooth * toothWidth) / 2, y: inset + (isLow ? depth : 0) });
      }
      return points;
    }
    case "curve":
    case "wave": {
      const points: EdgePoint[] = [];
      for (let sample = 0; sample <= CURVE_SAMPLE_COUNT; sample += 1) {
        const fraction = sample / CURVE_SAMPLE_COUNT;
        const level =
          spec.shape === "curve"
            ? getCurveLevel({ fraction, roundness: getEffectiveRoundness(spec) })
            : /*
                0 at both ends of each wave, 1 at its middle.
              */
              (1 - Math.cos(2 * Math.PI * spec.count * fraction)) / 2;
        const offset = isDown ? level : 1 - level;
        points.push({ x: fraction * width, y: inset + offset * depth });
      }
      return points;
    }
  }
}

function formatPoints(points: readonly EdgePoint[]): string {
  return points.map((point) => `${round(point.x)},${round(point.y)}`).join(" ");
}

export function buildDividerSvg(spec: DividerSpec): string {
  const width = DIVIDER_BASE_WIDTH;
  const height = getDividerHeight(spec);
  const edge = buildDividerEdge(spec);
  const lineWidth = getEffectiveLineWidth(spec);
  /*
    The top region: down the left side, along the edge, up the right side.
    It starts a hair above 0 so antialiasing never leaves a faint seam
    against the section above.
  */
  const topRegion = [{ x: 0, y: -1 }, ...edge, { x: width, y: -1 }];
  const line =
    lineWidth > 0 && spec.lineColor !== undefined
      ? `<polyline points="${formatPoints(edge)}" fill="none" stroke="${spec.lineColor}" stroke-width="${lineWidth}" stroke-linejoin="round" stroke-linecap="square"/>`
      : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * DIVIDER_PIXEL_RATIO}" height="${height * DIVIDER_PIXEL_RATIO}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">`,
    /*
      The side that cuts into a photo is left undrawn. The bottom color then
      needs its own region, starting a hair below the picture for the same
      reason the top one starts above it.
    */
    spec.cutsInto === "above"
      ? `<polygon points="${formatPoints([{ x: 0, y: height + 1 }, ...edge, { x: width, y: height + 1 }])}" fill="${spec.bottomColor}"/>`
      : spec.cutsInto === "below"
        ? ""
        : `<rect x="0" y="0" width="${width}" height="${height}" fill="${spec.bottomColor}"/>`,
    spec.cutsInto === "above" ? "" : `<polygon points="${formatPoints(topRegion)}" fill="${spec.topColor}"/>`,
    line,
    "</svg>",
  ].join("");
}
