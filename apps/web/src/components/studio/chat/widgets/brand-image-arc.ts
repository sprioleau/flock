/*
  Where each website image sits in the brand card's fanned arc. The arc is
  always centered on however many images the scan found: one image stands
  upright in the middle, two lean apart as a mirrored pair, three fan out
  around an upright middle image and so on up to five. Hovering the card
  spreads the fan a little wider.
*/
export interface BrandImageArcPlacement {
  offsetXPx: number;
  topPx: number;
  rotateDeg: number;
  hoverOffsetXPx: number;
  hoverTopPx: number;
  hoverRotateDeg: number;
  zIndex: number;
}

/*
  Horizontal distance between neighboring images, by image count. Fewer
  images get more room so a small arc still reads as a fan.
*/
const STEP_X_PX_BY_COUNT: Record<number, number> = { 2: 44, 3: 52, 4: 40, 5: 34 };
const HOVER_SPREAD = 1.55;
const CENTER_TOP_PX = 36;
const HOVER_CENTER_TOP_PX = 20;

function getOuterRotationDeg(count: number): number {
  return count === 2 ? 8 : 12;
}

/*
  How far the outermost images drop below the middle one, so the row curves.
*/
function getOuterDropPx(count: number): number {
  if (count <= 2) {
    return 6;
  }
  return count === 3 ? 12 : 28;
}

export function getBrandImageArcPlacements(count: number): BrandImageArcPlacement[] {
  const middle = (count - 1) / 2;
  const stepXPx = STEP_X_PX_BY_COUNT[count] ?? STEP_X_PX_BY_COUNT[5];
  const outerRotationDeg = getOuterRotationDeg(count);
  const outerDropPx = getOuterDropPx(count);

  return Array.from({ length: count }, (_, index) => {
    const offset = index - middle;
    const sign = offset < 0 ? -1 : 1;
    const distance = Math.abs(offset);
    const reach = middle === 0 ? 0 : distance / middle;
    const curve = reach * reach;
    const offsetXPx = distance === 0 ? 0 : sign * Math.round(distance * stepXPx);
    const rotateDeg = distance === 0 ? 0 : sign * Math.round(reach * outerRotationDeg);

    return {
      offsetXPx,
      topPx: Math.round(CENTER_TOP_PX + curve * outerDropPx),
      rotateDeg,
      hoverOffsetXPx: distance === 0 ? 0 : sign * Math.round(distance * stepXPx * HOVER_SPREAD),
      hoverTopPx: Math.round(HOVER_CENTER_TOP_PX + curve * (outerDropPx + 16)),
      hoverRotateDeg: distance === 0 ? 0 : sign * Math.round(reach * outerRotationDeg * 1.5),
      zIndex: 40 - Math.round(distance * 10),
    };
  });
}
