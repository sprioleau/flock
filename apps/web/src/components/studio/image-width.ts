/*
  The image panel's width slider, as pure arithmetic.

  100% is the image's CONTAINER: the widest it can render where it sits
  (its column, less paddings and gutters; the SDK's getImageAvailableWidth),
  not the email's content width. An image in the 45% column of a split hero
  is at most ~236px wide, and a slider whose 100% meant 600px moved nothing
  from 100% all the way down to 40%.

  Storage does not change: `width` stays pixels, the number the renderer
  writes into <img width> (Outlook sizes by it) and caps with max-width:100%.
  So an existing image stored wider than its column (width=600 in a 236px
  column) still renders at 236px, reads as 100% / 236px, and only changes
  when someone moves the slider, which then stores real pixels.
*/

export const MIN_IMAGE_WIDTH_PERCENT = 10;

export interface ImageWidthSliderState {
  /*
    Undefined while the image has no width of its own (natural size).
  */
  valuePercent: number | undefined;
  /*
    The pixels the image really renders at, for the readout.
  */
  renderedWidth: number | undefined;
  availableWidth: number;
}

export function getImageWidthSliderState({
  width,
  availableWidth,
}: {
  width: number | undefined;
  availableWidth: number;
}): ImageWidthSliderState {
  if (width === undefined) {
    return { valuePercent: undefined, renderedWidth: undefined, availableWidth };
  }
  const renderedWidth = Math.min(width, availableWidth);
  return {
    valuePercent: Math.max(MIN_IMAGE_WIDTH_PERCENT, Math.round((renderedWidth / availableWidth) * 100)),
    renderedWidth,
    availableWidth,
  };
}

/*
  The pixels to store for a slider position: a share of the container,
  never below one pixel.
*/
export function getImageWidthForPercent({ percent, availableWidth }: { percent: number; availableWidth: number }): number {
  return Math.max(1, Math.round((percent / 100) * availableWidth));
}
