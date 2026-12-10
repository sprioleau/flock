import { isDarkColor, type ProductShotPalette } from "./palette";
import {
  resolveProductShotColor,
  type ProductShotColorRole,
  type ProductShotPreset,
} from "./presets";

/*
  The product-shot renderer: one pure function from (preset, palette, canvas
  size, source dimensions) to geometry, and one from that geometry to an SVG
  document. The SERVER renders the SVG with sharp (librsvg) after embedding
  the pre-cropped source as a data URI; the BRAND KIT PICKER renders the very
  same markup inline in the browser with the source's https URL. One builder
  means the preview is the output, not an approximation of it.

  The source image is never resampled by a model or redrawn: it is scaled
  once, cropped from the top when it is taller than its slot (a long page
  keeps its above-the-fold UI), and clipped to rounded corners.
*/

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProductShotLayout {
  canvas: { width: number; height: number };
  /*
    The whole framed object (title bar / mat included). May extend past the
    canvas bottom for bottom-anchored presets; the canvas clips it.
  */
  frame: Rect;
  /*
    Where the visible part of the source is drawn, in canvas pixels.
  */
  image: Rect;
  /*
    The whole source at its drawn scale (>= image; larger when a crop
    applies). The browser preview draws this and clips it to `image`.
  */
  fullImage: { width: number; height: number };
  /*
    The visible part of the source, in source pixels (always from the top
    left corner).
  */
  sourceCrop: Rect;
  chromeHeight: number;
  matte: number;
  radius: number;
  tiltDeg: number;
}

/*
  A screenshot taller than its slot is cropped from the top, but never to
  less than this share of its height; past that the frame narrows instead.
*/
export const MIN_VISIBLE_SOURCE_FRACTION = 0.62;
const WINDOW_CHROME_HEIGHT = 40;
const MATTE_WIDTH = 18;
/*
  A bottom-anchored shot whose top margin would grow past this share of the
  canvas floats in the center instead (a wide source in a tall canvas).
*/
const MAX_BOTTOM_ANCHOR_TOP_SHARE = 0.3;
/*
  Tilted shots shrink a little so their rotated corners stay on the canvas.
*/
const TILT_SHRINK = 0.92;

function round(value: number): number {
  return Math.round(value);
}

export function computeProductShotLayout({
  preset,
  canvas,
  source,
}: {
  preset: ProductShotPreset;
  canvas: { width: number; height: number };
  source: { width: number; height: number };
}): ProductShotLayout {
  const { width: W, height: H } = canvas;
  const sourceWidth = Math.max(1, source.width);
  const sourceHeight = Math.max(1, source.height);
  const aspect = sourceWidth / sourceHeight;
  const chromeHeight = preset.frame === "window" ? WINDOW_CHROME_HEIGHT : 0;
  const matte = preset.frame === "matte" ? MATTE_WIDTH : 0;
  const pad = round(W * preset.paddingRatio);
  const shrink = preset.tiltDeg === 0 ? 1 : TILT_SHRINK;
  const bleed = preset.radius + 6;
  /*
    A hard offset shadow is part of the object's visual weight: shift the
    object up-left by half of it so the pair reads as centered.
  */
  const opticalDx = preset.shadow.kind === "offset" ? -preset.shadow.dx / 2 : 0;
  const opticalDy = preset.shadow.kind === "offset" ? -preset.shadow.dy / 2 : 0;

  /*
    Assemble the result from the frame's position and the source's drawn
    size; the visible part is whatever of the drawn source lies inside the
    frame and the canvas (plus the bleed that hides off-canvas corners).
  */
  const finish = ({
    frameX,
    frameY,
    frameWidth,
    frameHeight,
    contentWidth,
    contentHeight,
  }: {
    frameX: number;
    frameY: number;
    frameWidth: number;
    frameHeight: number;
    contentWidth: number;
    contentHeight: number;
  }): ProductShotLayout => {
    const imageX = frameX + matte;
    const imageY = frameY + matte + chromeHeight;
    const visibleWidth = Math.min(contentWidth, frameWidth - 2 * matte, W + bleed - imageX);
    const visibleHeight = Math.min(contentHeight, frameHeight - 2 * matte - chromeHeight, H + bleed - imageY);
    return {
      canvas: { width: W, height: H },
      frame: { x: round(frameX), y: round(frameY), width: round(frameWidth), height: round(frameHeight) },
      image: { x: round(imageX), y: round(imageY), width: round(visibleWidth), height: round(visibleHeight) },
      fullImage: { width: round(contentWidth), height: round(contentHeight) },
      sourceCrop: {
        x: 0,
        y: 0,
        width: Math.max(1, Math.min(sourceWidth, Math.round((sourceWidth * visibleWidth) / contentWidth))),
        height: Math.max(1, Math.min(sourceHeight, Math.round((sourceHeight * visibleHeight) / contentHeight))),
      },
      chromeHeight,
      matte,
      radius: preset.radius,
      tiltDeg: preset.tiltDeg,
    };
  };

  /*
    Corner bleed: a wide screenshot in a square or tall canvas is shown
    large, entering from the top left and running off the right and bottom
    edges, instead of shrinking to a strip with empty bands around it.
  */
  if (preset.tallCanvasLayout === "corner-bleed" && W / H <= 1 && aspect >= 1.2) {
    const frameX = pad;
    const frameY = round(pad * 1.15);
    const reachWidth = W + bleed - frameX - 2 * matte;
    const reachHeight = H + bleed - frameY - chromeHeight - matte;
    let contentHeight = reachHeight;
    let contentWidth = contentHeight * aspect;
    if (reachWidth / contentWidth < MIN_VISIBLE_SOURCE_FRACTION) {
      contentWidth = reachWidth / MIN_VISIBLE_SOURCE_FRACTION;
      contentHeight = contentWidth / aspect;
    }
    const frameWidth = Math.min(contentWidth, reachWidth) + 2 * matte;
    const frameHeight = Math.min(contentHeight, reachHeight) + chromeHeight + 2 * matte;
    /*
      Too wide to also reach the bottom at that zoom: it runs off the right
      edge only, centered vertically.
    */
    const isShort = contentHeight < reachHeight;
    return finish({
      frameX,
      frameY: isShort ? (H - frameHeight) / 2 : frameY,
      frameWidth,
      frameHeight,
      contentWidth,
      contentHeight,
    });
  }

  const maxFrameWidth = (W - 2 * pad) * shrink;

  if (preset.anchor === "bottom") {
    const top = round(pad * 1.15);
    const contentWidth = maxFrameWidth - 2 * matte;
    const contentHeight = contentWidth / aspect;
    const naturalFrameHeight = contentHeight + chromeHeight + 2 * matte;
    const frameY = Math.max(top, H - naturalFrameHeight + bleed);
    const visibleHeight = Math.min(contentHeight, H + bleed - frameY - chromeHeight - matte);
    /*
      Too wide (big top margin) or too tall (most of a long page would be
      cut away): float it in the center instead.
    */
    if (frameY <= H * MAX_BOTTOM_ANCHOR_TOP_SHARE && visibleHeight >= contentHeight * MIN_VISIBLE_SOURCE_FRACTION) {
      return finish({
        frameX: (W - maxFrameWidth) / 2,
        frameY,
        frameWidth: maxFrameWidth,
        frameHeight: visibleHeight + chromeHeight + 2 * matte,
        contentWidth,
        contentHeight,
      });
    }
  }

  /*
    Centered: fit the slot; a source taller than the slot is cropped from
    the top down to MIN_VISIBLE_SOURCE_FRACTION, and narrows past that.
  */
  const maxFrameHeight = (H - 2 * pad) * shrink;
  const extraHeight = chromeHeight + 2 * matte;
  const maxContentHeight = maxFrameHeight - extraHeight;
  let contentWidth = maxFrameWidth - 2 * matte;
  let contentHeight = contentWidth / aspect;
  let visibleHeight = contentHeight;
  if (contentHeight > maxContentHeight) {
    if (contentHeight * MIN_VISIBLE_SOURCE_FRACTION <= maxContentHeight) {
      visibleHeight = maxContentHeight;
    } else {
      contentHeight = maxContentHeight / MIN_VISIBLE_SOURCE_FRACTION;
      contentWidth = contentHeight * aspect;
      visibleHeight = maxContentHeight;
    }
  }
  const frameWidth = contentWidth + 2 * matte;
  const frameHeight = visibleHeight + extraHeight;
  return finish({
    frameX: (W - frameWidth) / 2 + opticalDx,
    frameY: (H - frameHeight) / 2 + opticalDy,
    frameWidth,
    frameHeight,
    contentWidth,
    contentHeight,
  });
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function linearGradientEnds({
  angleDeg,
  width,
  height,
}: {
  angleDeg: number;
  width: number;
  height: number;
}): { x1: number; y1: number; x2: number; y2: number } {
  /*
    CSS convention: 0deg points up, 90deg right, 135deg to the bottom right.
    The line is sized so both canvas corners sit on the end stops.
  */
  const radians = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const halfLength = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
  const cx = width / 2;
  const cy = height / 2;
  return {
    x1: round(cx - dx * halfLength),
    y1: round(cy - dy * halfLength),
    x2: round(cx + dx * halfLength),
    y2: round(cy + dy * halfLength),
  };
}

function roundedRect({ rect, radius, attributes }: { rect: Rect; radius: number; attributes: string }): string {
  return `<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="${radius}" ry="${radius}" ${attributes}/>`;
}

export interface BuildProductShotSvgInput {
  preset: ProductShotPreset;
  palette: ProductShotPalette;
  layout: ProductShotLayout;
  /*
    The source image's href: a data URI of the ALREADY CROPPED visible part
    (server), or the full source URL (browser preview), in which case
    `isSourceCropped` is false and the full image is drawn and clipped.
  */
  sourceHref: string;
  isSourceCropped: boolean;
  /*
    Unique per inline SVG on a page: gradient/filter ids are document-global.
  */
  idPrefix?: string;
}

export function buildProductShotSvg({
  preset,
  palette,
  layout,
  sourceHref,
  isSourceCropped,
  idPrefix = "ps",
}: BuildProductShotSvgInput): string {
  const id = (name: string): string => `${idPrefix.replace(/[^a-zA-Z0-9_-]/g, "")}-${name}`;
  const color = (role: ProductShotColorRole): string => resolveProductShotColor(role, palette);
  const { width: W, height: H } = layout.canvas;
  const { frame, image, chromeHeight, matte, radius } = layout;
  const defs: string[] = [];
  const body: string[] = [];

  /*
    Ground.
  */
  const background = preset.background;
  const groundColor = background.kind === "flat" ? color(background.color) : color(background.to);
  if (background.kind === "linear") {
    const ends = linearGradientEnds({ angleDeg: background.angleDeg, width: W, height: H });
    defs.push(
      `<linearGradient id="${id("bg")}" gradientUnits="userSpaceOnUse" x1="${ends.x1}" y1="${ends.y1}" x2="${ends.x2}" y2="${ends.y2}">` +
        `<stop offset="0" stop-color="${color(background.from)}"/>` +
        `<stop offset="1" stop-color="${color(background.to)}"/>` +
        `</linearGradient>`,
    );
    body.push(`<rect width="${W}" height="${H}" fill="url(#${id("bg")})"/>`);
  } else {
    body.push(`<rect width="${W}" height="${H}" fill="${groundColor}"/>`);
  }

  /*
    Glows: eased radial falloff (four stops) so the wash has no visible edge.
  */
  preset.glows.forEach((glow, index) => {
    const glowId = id(`glow${index}`);
    const glowColor = color(glow.color);
    defs.push(
      `<radialGradient id="${glowId}" gradientUnits="userSpaceOnUse" cx="${round(glow.cx * W)}" cy="${round(glow.cy * H)}" r="${round(glow.r * W)}">` +
        `<stop offset="0" stop-color="${glowColor}" stop-opacity="${glow.opacity}"/>` +
        `<stop offset="0.35" stop-color="${glowColor}" stop-opacity="${(glow.opacity * 0.62).toFixed(3)}"/>` +
        `<stop offset="0.7" stop-color="${glowColor}" stop-opacity="${(glow.opacity * 0.2).toFixed(3)}"/>` +
        `<stop offset="1" stop-color="${glowColor}" stop-opacity="0"/>` +
        `</radialGradient>`,
    );
    body.push(`<rect width="${W}" height="${H}" fill="url(#${glowId})"/>`);
  });

  /*
    Film grain: deterministic (fixed seed) fractal noise, mid-gray, low alpha.
  */
  if (preset.grain > 0) {
    defs.push(
      `<filter id="${id("grain")}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
        `<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" stitchTiles="stitch" result="noise"/>` +
        `<feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  2.2 0 0 0 -0.9"/>` +
        `</filter>`,
    );
    body.push(`<rect width="${W}" height="${H}" filter="url(#${id("grain")})" opacity="${(preset.grain * 2.5).toFixed(3)}"/>`);
  }

  /*
    The framed object, rotated about its own center.
  */
  const object: string[] = [];
  const shadow = preset.shadow;
  if (shadow.kind === "soft") {
    const spread = shadow.spread ?? 0;
    const shadowRect: Rect = {
      x: frame.x - spread,
      y: frame.y - spread + shadow.offsetY,
      width: frame.width + 2 * spread,
      height: frame.height + 2 * spread,
    };
    defs.push(
      `<filter id="${id("shadow")}" x="-40%" y="-40%" width="180%" height="180%" color-interpolation-filters="sRGB">` +
        `<feGaussianBlur stdDeviation="${shadow.blur}"/>` +
        `</filter>`,
    );
    object.push(
      roundedRect({
        rect: shadowRect,
        radius: radius + spread,
        attributes: `fill="${color(shadow.color)}" fill-opacity="${shadow.opacity}" filter="url(#${id("shadow")})"`,
      }),
    );
    /*
      A tight contact shadow under the long soft one gives the object weight.
    */
    defs.push(
      `<filter id="${id("contact")}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">` +
        `<feGaussianBlur stdDeviation="${Math.max(3, round(shadow.blur / 8))}"/>` +
        `</filter>`,
    );
    object.push(
      roundedRect({
        rect: { x: frame.x + 6, y: frame.y + Math.max(2, round(shadow.offsetY / 6)), width: frame.width - 12, height: frame.height },
        radius,
        attributes: `fill="${color(shadow.color)}" fill-opacity="${Math.min(0.3, shadow.opacity * 0.45).toFixed(3)}" filter="url(#${id("contact")})"`,
      }),
    );
  } else {
    object.push(
      roundedRect({
        rect: { ...frame, x: frame.x + shadow.dx, y: frame.y + shadow.dy },
        radius,
        attributes: `fill="${color(shadow.color)}"`,
      }),
    );
  }

  defs.push(
    `<clipPath id="${id("frame")}">${roundedRect({ rect: frame, radius, attributes: "" })}</clipPath>`,
  );
  const innerRadius = Math.max(0, radius - matte * 0.6);
  defs.push(
    `<clipPath id="${id("image")}">${
      preset.frame === "window"
        ? `<rect x="${image.x}" y="${image.y}" width="${image.width}" height="${image.height}"/>`
        : roundedRect({ rect: image, radius: preset.frame === "matte" ? innerRadius : radius, attributes: "" })
    }</clipPath>`,
  );

  const framed: string[] = [];
  if (preset.frame === "window") {
    framed.push(roundedRect({ rect: frame, radius, attributes: `fill="#f6f6f8"` }));
    const dotY = frame.y + chromeHeight / 2;
    ["#ff5f57", "#febc2e", "#28c840"].forEach((dotColor, index) => {
      framed.push(`<circle cx="${frame.x + 24 + index * 21}" cy="${dotY}" r="6.5" fill="${dotColor}"/>`);
    });
    framed.push(
      `<rect x="${frame.x}" y="${frame.y + chromeHeight - 1}" width="${frame.width}" height="1" fill="#000" fill-opacity="0.08"/>`,
    );
  } else if (preset.frame === "matte") {
    framed.push(
      roundedRect({ rect: frame, radius, attributes: `fill="#ffffff" fill-opacity="0.72"` }),
    );
  }

  const href = escapeAttribute(sourceHref);
  /*
    Uncropped (browser) sources are drawn at their full scaled height and the
    image clip keeps only the visible top part, matching the server crop.
  */
  const drawWidth = isSourceCropped ? image.width : layout.fullImage.width;
  const drawHeight = isSourceCropped ? image.height : layout.fullImage.height;
  framed.push(
    `<g clip-path="url(#${id("image")})"><image x="${image.x}" y="${image.y}" width="${drawWidth}" height="${drawHeight}" preserveAspectRatio="none" href="${href}" xlink:href="${href}"/></g>`,
  );

  object.push(`<g clip-path="url(#${id("frame")})">${framed.join("")}</g>`);

  /*
    Edges: a hairline that separates the object from its ground (light on
    dark grounds, dark on light ones), or the preset's solid outline.
  */
  if (preset.outline !== undefined) {
    const half = preset.outline.width / 2;
    object.push(
      roundedRect({
        rect: { x: frame.x - half, y: frame.y - half, width: frame.width + 2 * half, height: frame.height + 2 * half },
        radius: radius + half,
        attributes: `fill="none" stroke="${color(preset.outline.color)}" stroke-width="${preset.outline.width}"`,
      }),
    );
  } else {
    const isDarkGround = isDarkColor(groundColor);
    object.push(
      roundedRect({
        rect: { x: frame.x + 0.5, y: frame.y + 0.5, width: frame.width - 1, height: frame.height - 1 },
        radius,
        attributes: `fill="none" stroke="${isDarkGround ? "#ffffff" : "#000000"}" stroke-opacity="${isDarkGround ? 0.28 : 0.1}" stroke-width="1.5"`,
      }),
    );
  }

  const centerX = frame.x + frame.width / 2;
  const centerY = frame.y + frame.height / 2;
  body.push(
    layout.tiltDeg === 0
      ? `<g>${object.join("")}</g>`
      : `<g transform="rotate(${layout.tiltDeg} ${round(centerX)} ${round(centerY)})">${object.join("")}</g>`,
  );

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs>${defs.join("")}</defs>` +
    body.join("") +
    `</svg>`
  );
}
