import type { ImageAspect, ImageBlock, ImageFocalPoint, ImageShape } from "../schema/blocks";
import { DEFAULT_FOCAL_POINT, getFocalCropRect, type FocalCropRect } from "./focal-crop";
import { getImageShapeCornerSpec } from "./image-shape";
import { getActiveImageCrop, getShapeCropAspect } from "./shape-crop";

/*
  SAFE ZONES. Every image is analysed once (apps/web lib/image-regions) and
  the parts that must never be cut are stored as boxes: text baked into the
  picture, faces and logos. A subject box and a focal point say where the
  picture's interest is. Every later crop decision is the pure geometry in
  this module: given the boxes, the image's size and a mask (a shape's
  corners and the proportion it crops to), does the mask keep every box,
  keep them once the crop slides to another point, or cut one?

  Boxes are fractions (0 to 1) of the whole image, measured from its top
  left, like a focal point.

  A box counts as kept when a grid of points over it, pulled in by
  KEEP_BOX_INSET on every side, all sit inside the mask. Detected boxes run
  a little loose, and a circle grazing the outer edge of a face box is not
  a cut face, so the inset is the tolerance.
*/

export interface RegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageRegions {
  text: RegionBox[];
  faces: RegionBox[];
  logo: RegionBox[];
  subject: RegionBox[];
}

export interface ImageSafeZone {
  regions: ImageRegions;
  focalPoint?: ImageFocalPoint;
  /*
    The image's own size in px.
  */
  width: number;
  height: number;
  /*
    False for a flat color block, a gradient, a pattern or a placeholder.
    Unknown (undefined) counts as a photo.
  */
  isPhoto?: boolean;
}

/*
  The regions a crop must keep, most important first. The subject only
  guides the focal point: cutting the edge of a product is a crop, not a
  defect.
*/
export const KEEP_REGION_KINDS = ["text", "faces", "logo"] as const;
export type KeepRegionKind = (typeof KEEP_REGION_KINDS)[number];

export const KEEP_BOX_INSET = 0.08;
const SAMPLES_PER_SIDE = 5;

/*
  Where the focal point may slide along the cropped axis.
*/
const SHIFT_STEPS = 100;

export type ImageFit =
  | { fit: "ok" }
  | { fit: "shift"; focalPoint: ImageFocalPoint }
  | { fit: "clips"; region: KeepRegionKind };

export interface CornerRadius {
  rx: number;
  ry: number;
}

export type MaskCorners = readonly [CornerRadius, CornerRadius, CornerRadius, CornerRadius];
type Corners = MaskCorners;

export function getHasSafeZoneSize(safeZone: Pick<ImageSafeZone, "width" | "height">): boolean {
  return safeZone.width > 0 && safeZone.height > 0;
}

export function getHasKeepRegions(safeZone: Pick<ImageSafeZone, "regions">): boolean {
  return KEEP_REGION_KINDS.some((kind) => safeZone.regions[kind].length > 0);
}

/*
  The four corner radii of an image's mask in window units (the crop window
  is `width` wide and `height` tall), after the browser's rule that scales
  every radius down by one factor when two on an edge add up to more than
  the edge. A shape's roundness of 100 is half the shorter side; a corner
  that keeps the image's own corner radius is that radius in px at
  `displayWidth`.
*/
export function getMaskCorners({
  properties,
  width,
  height,
  cornerRadius,
  displayWidth,
}: {
  properties: ImageBlock["properties"];
  width: number;
  height: number;
  cornerRadius: number;
  displayWidth: number;
}): Corners {
  const spec = getImageShapeCornerSpec(properties) ?? (["corner", "corner", "corner", "corner"] as const);
  const half = Math.min(width, height) / 2;
  const cornerInWindow = (Math.max(0, cornerRadius) / Math.max(1, displayWidth)) * width;
  const radii = spec.map((corner) => {
    const radius = corner === "corner" ? cornerInWindow : (Math.min(Math.max(corner, 0), 100) / 100) * half;
    return { rx: radius, ry: radius };
  });
  if (properties.shape === "circle" && properties.shapeCorners === undefined) {
    /*
      A circle is border-radius 50%: an ellipse on a frame that is not square.
    */
    return [0, 1, 2, 3].map(() => ({ rx: width / 2, ry: height / 2 })) as unknown as Corners;
  }
  const [topLeft, topRight, bottomRight, bottomLeft] = radii as unknown as Corners;
  const factor = Math.min(
    1,
    width / Math.max(1e-9, topLeft.rx + topRight.rx),
    width / Math.max(1e-9, bottomLeft.rx + bottomRight.rx),
    height / Math.max(1e-9, topLeft.ry + bottomLeft.ry),
    height / Math.max(1e-9, topRight.ry + bottomRight.ry),
  );
  return radii.map((radius) => ({ rx: radius.rx * factor, ry: radius.ry * factor })) as unknown as Corners;
}

/*
  Is a point (window units, from the top left) inside a rounded rectangle
  `width` by `height` with these corners?
*/
export function getIsPointInsideMask({
  x,
  y,
  width,
  height,
  corners,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  corners: Corners;
}): boolean {
  const epsilon = 1e-9;
  if (x < -epsilon || y < -epsilon || x > width + epsilon || y > height + epsilon) return false;
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const centres: { radius: CornerRadius; cx: number; cy: number; isInZone: boolean }[] = [
    { radius: topLeft, cx: topLeft.rx, cy: topLeft.ry, isInZone: x < topLeft.rx && y < topLeft.ry },
    { radius: topRight, cx: width - topRight.rx, cy: topRight.ry, isInZone: x > width - topRight.rx && y < topRight.ry },
    {
      radius: bottomRight,
      cx: width - bottomRight.rx,
      cy: height - bottomRight.ry,
      isInZone: x > width - bottomRight.rx && y > height - bottomRight.ry,
    },
    { radius: bottomLeft, cx: bottomLeft.rx, cy: height - bottomLeft.ry, isInZone: x < bottomLeft.rx && y > height - bottomLeft.ry },
  ];
  for (const { radius, cx, cy, isInZone } of centres) {
    if (!isInZone || radius.rx <= 0 || radius.ry <= 0) continue;
    const dx = (x - cx) / radius.rx;
    const dy = (y - cy) / radius.ry;
    if (dx * dx + dy * dy > 1 + 1e-6) return false;
  }
  return true;
}

function getIsBoxKept({
  box,
  window,
  imageRatio,
  corners,
}: {
  box: RegionBox;
  window: FocalCropRect;
  imageRatio: number;
  corners: Corners;
}): boolean {
  const width = window.width * imageRatio;
  const height = window.height;
  const insetX = box.width * KEEP_BOX_INSET;
  const insetY = box.height * KEEP_BOX_INSET;
  const left = box.x + insetX;
  const top = box.y + insetY;
  const innerWidth = Math.max(0, box.width - insetX * 2);
  const innerHeight = Math.max(0, box.height - insetY * 2);
  for (let column = 0; column < SAMPLES_PER_SIDE; column++) {
    for (let row = 0; row < SAMPLES_PER_SIDE; row++) {
      const imageX = left + (innerWidth * column) / (SAMPLES_PER_SIDE - 1);
      const imageY = top + (innerHeight * row) / (SAMPLES_PER_SIDE - 1);
      const isInside = getIsPointInsideMask({
        x: (imageX - window.x) * imageRatio,
        y: imageY - window.y,
        width,
        height,
        corners,
      });
      if (!isInside) return false;
    }
  }
  return true;
}

/*
  The first keep region (in KEEP_REGION_KINDS order) the window and mask
  cut, or null when they keep every one. The window is in fractions of the
  image; the corners in window units (the window is its width times the
  image's ratio wide and its height tall). Exported for checks that read a
  crop back from rendered HTML (the quality bench).
*/
export function findClippedRegion({
  safeZone,
  window,
  corners,
}: {
  safeZone: ImageSafeZone;
  window: FocalCropRect;
  corners: Corners;
}): KeepRegionKind | null {
  const imageRatio = safeZone.width / safeZone.height;
  for (const kind of KEEP_REGION_KINDS) {
    for (const box of safeZone.regions[kind]) {
      if (!getIsBoxKept({ box, window, imageRatio, corners })) return kind;
    }
  }
  return null;
}

function getStartFocalPoint({
  properties,
  safeZone,
}: {
  properties: ImageBlock["properties"];
  safeZone: ImageSafeZone;
}): ImageFocalPoint {
  return properties.focalPoint ?? safeZone.focalPoint ?? DEFAULT_FOCAL_POINT;
}

/*
  Does this image, masked and cropped the way `properties` ask, keep every
  text, face and logo box?

  - ok: as it stands (around the block's focal point, else the analysed
    one, else the default).
  - shift: only once the crop slides to `focalPoint`, the nearest point
    along the cropped axis that keeps them all.
  - clips: no slide keeps them; `region` names what gets cut first.

  An image with a crop the person saved, or one with no size, is ok: the
  person chose that crop, and nothing is known about the other.
*/
export function assessImageFit({
  properties,
  safeZone,
  cornerRadius = properties.borderRadius ?? 0,
  displayWidth = properties.width ?? 600,
}: {
  properties: ImageBlock["properties"];
  safeZone: ImageSafeZone;
  cornerRadius?: number;
  displayWidth?: number;
}): ImageFit {
  if (getActiveImageCrop(properties) !== null || !getHasSafeZoneSize(safeZone) || !getHasKeepRegions(safeZone)) {
    return { fit: "ok" };
  }
  const imageRatio = safeZone.width / safeZone.height;
  const cropRatio = getShapeCropAspect(properties)?.ratio ?? imageRatio;
  const start = getStartFocalPoint({ properties, safeZone });
  function windowFor(focalPoint: ImageFocalPoint): FocalCropRect {
    return getFocalCropRect({ imageRatio, cropRatio, focalPoint });
  }
  /*
    The same focal point read the way CSS reads it before the image's size
    is known (render/focal-crop getFocalObjectPosition): object-position at
    the focal point's own percentages. Exported HTML that is not cut by
    the image proxy is shown that way, so a crop only counts as keeping a
    box when both readings keep it.
  */
  function cssWindowFor(focalPoint: ImageFocalPoint): FocalCropRect {
    const exact = windowFor(focalPoint);
    return {
      ...exact,
      x: Math.min(Math.max(focalPoint.x, 0), 1) * (1 - exact.width),
      y: Math.min(Math.max(focalPoint.y, 0), 1) * (1 - exact.height),
    };
  }
  const startWindow = windowFor(start);
  const corners = getMaskCorners({
    properties,
    width: startWindow.width * imageRatio,
    height: startWindow.height,
    cornerRadius,
    displayWidth,
  });
  function clippedAt(focalPoint: ImageFocalPoint): KeepRegionKind | null {
    return (
      findClippedRegion({ safeZone, window: windowFor(focalPoint), corners }) ??
      findClippedRegion({ safeZone, window: cssWindowFor(focalPoint), corners })
    );
  }
  const clipped = clippedAt(start);
  if (clipped === null) return { fit: "ok" };
  const isCroppingWidth = startWindow.width < 1;
  const isCroppingHeight = startWindow.height < 1;
  if (!isCroppingWidth && !isCroppingHeight) return { fit: "clips", region: clipped };
  let best: { focalPoint: ImageFocalPoint; distance: number } | null = null;
  for (let step = 0; step <= SHIFT_STEPS; step++) {
    const position = step / SHIFT_STEPS;
    const focalPoint = isCroppingWidth ? { x: position, y: start.y } : { x: start.x, y: position };
    const distance = isCroppingWidth ? Math.abs(position - start.x) : Math.abs(position - start.y);
    if (best !== null && distance >= best.distance) continue;
    if (clippedAt(focalPoint) === null) {
      best = { focalPoint, distance };
    }
  }
  return best === null ? { fit: "clips", region: clipped } : { fit: "shift", focalPoint: best.focalPoint };
}

/*
  The masks the model is told about, as the image properties that ask for
  them.
*/
const HINT_TARGETS: readonly { label: string; shape?: ImageShape; aspect?: ImageAspect }[] = [
  { label: "circle", shape: "circle" },
  { label: "arch", shape: "arch-top" },
  { label: "16:9", aspect: "16:9" },
];

const REGION_HINT_WORDS: Record<KeepRegionKind, string> = {
  text: "text",
  faces: "face",
  logo: "logo",
};

/*
  A few tokens per image for the model: which masks keep everything
  (a shift counts, the renderer slides the crop), which cut what, and
  whether the picture already has words in it. For example
  "ok circle/16:9; arch cuts face; has text", about ten tokens.
*/
export function formatImageFitHint(safeZone: ImageSafeZone): string {
  const fitting: string[] = [];
  const cutting = new Map<KeepRegionKind, string[]>();
  for (const target of HINT_TARGETS) {
    const fit = assessImageFit({
      properties: {
        src: "",
        alt: "",
        ...(target.shape === undefined ? {} : { shape: target.shape }),
        ...(target.aspect === undefined ? {} : { aspect: target.aspect }),
      },
      safeZone,
    });
    if (fit.fit === "clips") {
      cutting.set(fit.region, [...(cutting.get(fit.region) ?? []), target.label]);
    } else {
      fitting.push(target.label);
    }
  }
  const parts: string[] = [];
  if (fitting.length > 0) parts.push(`ok ${fitting.join("/")}`);
  for (const [region, labels] of cutting) {
    parts.push(`${labels.join("/")} ${labels.length === 1 ? "cuts" : "cut"} ${REGION_HINT_WORDS[region]}`);
  }
  if (safeZone.regions.text.length > 0) parts.push("has text");
  if (safeZone.isPhoto === false) parts.push("not a photo");
  return parts.join("; ");
}

/*
  Does the picture carry words of its own (a poster, a banner with a
  headline)? Overlay type and captions stay off it.
*/
export function getImageHasText(safeZone: Pick<ImageSafeZone, "regions"> | undefined): boolean {
  return safeZone !== undefined && safeZone.regions.text.length > 0;
}

/*
  MASK SUITABILITY. Fitting (nothing kept gets cut) is not the same as
  suiting: a leaf on a landscape of a crowd keeps every face and still reads
  as an arbitrary blob. Each mask suits a kind of content, judged from the
  subject (or, without one, the faces):

  - circle: one compact subject, roughly as wide as tall (a face, a cup).
  - arch: a tall subject standing near the middle (a bottle, a person).
  - pill: a wide subject or a wide picture (a row of shoes, a landscape).
  - leaf: a compact, roughly square subject well inside the frame,
    leaving the two cut corners empty.
  - 16:9: a wide picture or a subject spread across.

  With no subject and no faces (a texture, a flat lay) every mask that fits
  suits. Composition picks masks by `suits`, never by `fits` alone.
*/
export const SUITABILITY_MASKS = ["circle", "arch", "pill", "leaf", "16:9"] as const;
export type SuitabilityMask = (typeof SUITABILITY_MASKS)[number];

export interface MaskVerdict {
  fits: boolean;
  suits: boolean;
}

const MASK_PROPERTIES: Record<SuitabilityMask, { shape?: ImageShape; aspect?: ImageAspect }> = {
  circle: { shape: "circle" },
  arch: { shape: "arch-top" },
  pill: { shape: "pill" },
  leaf: { shape: "leaf" },
  "16:9": { aspect: "16:9" },
};

function unionOf(boxes: readonly RegionBox[]): RegionBox | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function getDoesMaskSuit({
  mask,
  subject,
  imageRatio,
}: {
  mask: SuitabilityMask;
  subject: RegionBox | null;
  imageRatio: number;
}): boolean {
  if (subject === null) return true;
  /*
    The subject's own proportion in px, and where its middle sits.
  */
  const subjectRatio = (subject.width * imageRatio) / Math.max(1e-6, subject.height);
  const centreX = subject.x + subject.width / 2;
  const centreY = subject.y + subject.height / 2;
  const isCentredAcross = centreX >= 0.3 && centreX <= 0.7;
  switch (mask) {
    case "circle":
      return subjectRatio >= 0.6 && subjectRatio <= 1.7 && subject.width * subject.height <= 0.6;
    case "arch":
      return subjectRatio <= 0.85 && isCentredAcross;
    case "pill":
      return subjectRatio >= 1.3 || (imageRatio >= 1.6 && subject.height <= 0.8);
    case "leaf":
      return (
        subjectRatio >= 0.6 &&
        subjectRatio <= 1.6 &&
        subject.width * subject.height <= 0.4 &&
        isCentredAcross &&
        centreY >= 0.3 &&
        centreY <= 0.7
      );
    case "16:9":
      return imageRatio >= 1.3 || subjectRatio >= 1.2;
  }
}

export function getMaskVerdicts(safeZone: ImageSafeZone): Record<SuitabilityMask, MaskVerdict> {
  const imageRatio = getHasSafeZoneSize(safeZone) ? safeZone.width / safeZone.height : 1;
  const subject = unionOf(safeZone.regions.subject.length > 0 ? safeZone.regions.subject : safeZone.regions.faces);
  const verdicts = {} as Record<SuitabilityMask, MaskVerdict>;
  for (const mask of SUITABILITY_MASKS) {
    const fit = assessImageFit({ properties: { src: "", alt: "", ...MASK_PROPERTIES[mask] }, safeZone });
    const fits = fit.fit !== "clips";
    verdicts[mask] = { fits, suits: fits && getDoesMaskSuit({ mask, subject, imageRatio }) };
  }
  return verdicts;
}

/*
  OVERLAY. Where a centred overlay heading sits on a hero photo, as
  fractions of the photo.
*/
export const OVERLAY_TEXT_AREA: RegionBox = { x: 0.2, y: 0.25, width: 0.6, height: 0.5 };

/*
  A subject may reach into the text area by this share of the area before
  the heading counts as covering it.
*/
const OVERLAY_SUBJECT_TOLERANCE = 0.1;

function overlapArea(a: RegionBox, b: RegionBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/*
  May a heading sit over this photo? Only when it is a photo, carries no
  words of its own, no face is in the text area and no main subject fills
  it: "nothing in the image is the main subject" there.
*/
export function getIsOverlaySafe(safeZone: ImageSafeZone | undefined): boolean {
  if (safeZone === undefined || safeZone.isPhoto === false || safeZone.regions.text.length > 0) return false;
  if (safeZone.regions.faces.some((face) => overlapArea(face, OVERLAY_TEXT_AREA) > 0)) return false;
  const areaSize = OVERLAY_TEXT_AREA.width * OVERLAY_TEXT_AREA.height;
  const covered = safeZone.regions.subject.reduce((sum, box) => sum + overlapArea(box, OVERLAY_TEXT_AREA), 0);
  return covered <= areaSize * OVERLAY_SUBJECT_TOLERANCE;
}
