import type { LayerShadow } from "@flock/email-sdk";
import type { ArtLayer, LayeredArt } from "./recipe";
import { buildShapePath, isOpenShape } from "./shapes";
import { drawText, getFontKey, type LayerFonts } from "./text";

/*
  Layers as SVG markup. The editor shows this very markup and the server
  rasterizes it, with each image's address swapped for its bytes. Built from
  numbers, checked hex colors, font outlines and escaped addresses.
*/

function attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

const SHADOWS: Record<Exclude<LayerShadow, "none">, { y: number; blur: number; opacity: number }> = {
  soft: { y: 2, blur: 3, opacity: 0.18 },
  lifted: { y: 8, blur: 9, opacity: 0.22 },
};

function outline(layer: Extract<ArtLayer, { type: "shape" | "image" }>): string {
  const dash = layer.isDashed ? ` stroke-dasharray="${round(layer.strokeWidth * 3)} ${round(layer.strokeWidth * 2)}"` : "";
  return ` stroke="${layer.stroke}" stroke-width="${round(layer.strokeWidth)}" stroke-linejoin="round"${dash}`;
}

function paint({ layer, fonts, id, resolveHref }: { layer: ArtLayer; fonts: LayerFonts; id: string; resolveHref: (url: string) => string }): { defs: string; body: string } {
  if (layer.type === "text") {
    const face = fonts.get(getFontKey(layer));
    return { defs: "", body: face === undefined ? "" : `<path d="${drawText({ layer, face })}" fill="${layer.fill}"/>` };
  }
  const path = buildShapePath(layer);
  if (layer.type === "image") {
    const image = `<image href="${attribute(resolveHref(layer.src))}" width="${round(layer.width)}" height="${round(layer.height)}" preserveAspectRatio="xMidYMid slice"/>`;
    const isPlain = (layer.shape === "box" && layer.radius === 0) || isOpenShape(layer.shape);
    const border = layer.strokeWidth === 0 ? "" : `<path d="${isOpenShape(layer.shape) ? buildShapePath({ ...layer, shape: "box" }) : path}" fill="none"${outline(layer)}/>`;
    return isPlain ? { defs: "", body: image + border } : { defs: `<clipPath id="${id}-clip"><path d="${path}"/></clipPath>`, body: `<g clip-path="url(#${id}-clip)">${image}</g>${border}` };
  }
  if (isOpenShape(layer.shape)) {
    const width = layer.strokeWidth === 0 ? 4 : layer.strokeWidth;
    const dash = layer.isDashed ? ` stroke-dasharray="${round(width * 2.5)} ${round(width * 2.5)}"` : "";
    const color = layer.fill === "none" ? layer.stroke : layer.fill;
    return { defs: "", body: `<path d="${buildShapePath({ ...layer, strokeWidth: width })}" fill="none" stroke="${color}" stroke-width="${round(width)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>` };
  }
  return { defs: "", body: `<path d="${path}" fill="${layer.fill}"${layer.strokeWidth === 0 ? "" : outline(layer)}/>` };
}

export function buildLayeredSvg({
  art,
  fonts,
  idPrefix = "art",
  scale = 1,
  resolveHref = (url) => url,
}: {
  art: LayeredArt;
  fonts: LayerFonts;
  /*
    Unique per drawing when several share a page.
  */
  idPrefix?: string;
  scale?: number;
  resolveHref?: (url: string) => string;
}): string {
  const defs: string[] = [];
  const body: string[] = art.background === "transparent" ? [] : [`<rect width="${art.width}" height="${art.height}" fill="${art.background}"/>`];
  art.layers.forEach((layer, index) => {
    if (layer.isHidden) {
      return;
    }
    const id = `${idPrefix}-${index}`;
    const painted = paint({ layer, fonts, id, resolveHref });
    if (painted.defs !== "") {
      defs.push(painted.defs);
    }
    const centerX = layer.width / 2;
    const transform = [
      `translate(${round(layer.x)} ${round(layer.y)})`,
      layer.rotation === 0 ? "" : ` rotate(${round(layer.rotation)} ${round(centerX)} ${round(layer.height / 2)})`,
      layer.isFlipped ? ` translate(${round(layer.width)} 0) scale(-1 1)` : "",
    ].join("");
    let drawn = `<g transform="${transform}">${painted.body}</g>`;
    if (layer.shadow !== "none") {
      /*
        The shadow is added after the tilt, so it always falls straight down.
      */
      const { y, blur, opacity } = SHADOWS[layer.shadow];
      defs.push(
        `<filter id="${id}-shadow" filterUnits="userSpaceOnUse" x="-60" y="-60" width="${art.width + 120}" height="${art.height + 120}" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="${y}" stdDeviation="${blur}" flood-color="#000000" flood-opacity="${opacity}"/></filter>`,
      );
      drawn = `<g filter="url(#${id}-shadow)">${drawn}</g>`;
    }
    body.push(layer.opacity === 1 ? drawn : `<g opacity="${round(layer.opacity)}">${drawn}</g>`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}" width="${round(art.width * scale)}" height="${round(art.height * scale)}">${defs.length === 0 ? "" : `<defs>${defs.join("")}</defs>`}${body.join("")}</svg>`;
}
